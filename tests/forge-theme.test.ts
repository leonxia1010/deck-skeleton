import type { Element } from "@xmldom/xmldom";
import { describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { attempt, children, find, findAll, parse, render, renderSource, shapes } from "./forge.ts";
import { REPO } from "./harness.ts";
import { brandTemplate, DARK_MASTER_THEME } from "./theme.ts";

const EMPTY_TEMPLATE = join(REPO, "src", "pptx", "pptx-defaults", "default.pptx");
const THEME = {
  colors: {
    tx1: "#1a1a1a",
    bg1: "#fffdf8",
    tx2: "#666666",
    bg2: "#f6f7f9",
    accent1: "#2457d6",
    accent2: "#12a594",
    hlink: "#2457d6",
    folHlink: "#6b7280",
  },
  fonts: { major: { latin: "Georgia", ea: "Songti SC" }, minor: { latin: "Verdana" } },
};

const FIRST_THEME = "ppt/theme/theme1.xml";

function slots(files: Record<string, Uint8Array>, part = FIRST_THEME): Record<string, string> {
  const scheme = find(parse(files[part]!), "a:themeElements/a:clrScheme");
  return Object.fromEntries(
    children(scheme).map(slot => {
      const color = children(slot)[0]!;
      return [
        slot.localName!,
        color.localName === "sysClr"
          ? `sys:${color.getAttribute("lastClr")}`
          : color.getAttribute("val")!,
      ];
    }),
  );
}

function faces(files: Record<string, Uint8Array>, part = FIRST_THEME): Record<string, string[]> {
  const fonts = find(parse(files[part]!), "a:themeElements/a:fontScheme");
  const face = (tag: string) =>
    ["a:majorFont", "a:minorFont"].map(font =>
      find(find(fonts, font), tag)!.getAttribute("typeface")!,
    );
  return { latin: face("a:latin"), ea: face("a:ea"), cs: face("a:cs") };
}

function colorOf(holder: Element | undefined): [string, string | null] {
  const color = children(holder)[0]!;
  return [
    `${color.localName}:${color.getAttribute("val")}`,
    find(color, "a:alpha")?.getAttribute("val") ?? null,
  ];
}

function source(panels: object[], header: object = {}): string {
  return JSON.stringify({
    schema_version: "forge.v1",
    unit: "pt",
    width: 960,
    height: 540,
    ...header,
    panels,
  });
}

describe("转 PPT 的主题", () => {
  test("写了主题：颜色和字体进 PPT 的主题，没写的那几格留着原来的", () => {
    const { files } = render([], { theme: THEME });
    expect(slots(files)).toEqual({
      dk1: "1A1A1A",
      lt1: "FFFDF8",
      dk2: "666666",
      lt2: "F6F7F9",
      accent1: "2457D6",
      accent2: "12A594",
      accent3: "9BBB59",
      accent4: "8064A2",
      accent5: "4BACC6",
      accent6: "F79646",
      hlink: "2457D6",
      folHlink: "6B7280",
    });
    expect(faces(files)).toEqual({
      latin: ["Georgia", "Verdana"],
      ea: ["Songti SC", ""],
      cs: ["", ""],
    });
  });

  test("没写主题：还是空白模板的主题", () => {
    const { files } = render([]);
    expect(slots(files)).toMatchObject({ dk1: "sys:000000", lt1: "sys:FFFFFF", accent1: "4F81BD" });
    expect(faces(files).latin).toEqual(["Arial", "Arial"]);
  });

  test("主题只写一部分也行：只写中文字体时西文字体留着原来的", () => {
    const { files } = render([], {
      theme: { colors: { accent3: "#00AA55" }, fonts: { minor: { ea: "Microsoft YaHei" } } },
    });
    expect(slots(files)).toMatchObject({ accent1: "4F81BD", accent3: "00AA55" });
    expect(faces(files)).toEqual({
      latin: ["Arial", "Arial"],
      ea: ["", "Microsoft YaHei"],
      cs: ["", ""],
    });
  });

  test.each([
    ["不认识的格子", { colors: { accent7: "#000000" } }, "theme/colors/accent7"],
    ["色值带透明度", { colors: { accent1: "#80000000" } }, "theme/colors/accent1"],
    ["不认识的字体位置", { fonts: { body: { latin: "Arial" } } }, "theme/fonts/body"],
    ["字体只写了名字，没分西文中文", { fonts: { major: "Arial" } }, "theme/fonts/major"],
    ["不认识的字体种类", { fonts: { major: { cs: "Arial" } } }, "theme/fonts/major/cs"],
    ["多出来的键", { colours: {} }, "theme/colours"],
  ])("主题写错（%s）就报错，不出文件", (_, theme, where) => {
    const done = attempt(source([{ blocks: [] }], { theme }));
    expect([done.code, done.wrote]).toEqual([1, false]);
    expect(done.err).toContain(where);
  });

  test("底版的母版把文字和背景对调了：主题色写到对调后的格子里", () => {
    const entries = unzipSync(readFileSync(EMPTY_TEMPLATE));
    const master = strFromU8(entries["ppt/slideMasters/slideMaster1.xml"]!);
    expect(master).toContain('bg1="lt1" tx1="dk1"');
    entries["ppt/slideMasters/slideMaster1.xml"] = strToU8(
      master.replace('bg1="lt1" tx1="dk1"', 'bg1="dk1" tx1="lt1"'),
    );
    const blocks = [{ rect: "", bbox: [0, 0, 100, 100], fill: "#bg1" }];
    const { files, slides } = renderSource(
      source([{ blocks }], {
        template: "template.pptx",
        theme: { colors: { bg1: "#101820", tx1: "#F2F2F2" } },
      }),
      { "template.pptx": zipSync(entries) },
    );
    expect(slots(files)).toMatchObject({ dk1: "101820", lt1: "F2F2F2" });
    expect(colorOf(find(shapes(slides[0]!)[0], "p:spPr/a:solidFill"))).toEqual([
      "schemeClr:bg1",
      null,
    ]);
  });
  test("底版有两个母版：每个母版的主题都写进去，文字和背景按各自母版的对照表落格", () => {
    const theme = {
      colors: { bg1: "#101820", tx1: "#F2F2F2", accent1: "#C8102E" },
      fonts: { major: { latin: "Georgia" } },
    };
    const blocks = [{ rect: "", bbox: [0, 0, 100, 100], fill: "#bg1" }];
    const panels = [{ blocks }, { layout: "Dark Blank", blocks }];
    const { files, slides } = renderSource(source(panels, { template: "brand.pptx", theme }), {
      "brand.pptx": brandTemplate({ darkMaster: true }),
    });
    expect(slots(files)).toMatchObject({ dk1: "F2F2F2", lt1: "101820", accent1: "C8102E" });
    expect(slots(files, DARK_MASTER_THEME)).toMatchObject({
      dk1: "101820",
      lt1: "F2F2F2",
      accent1: "C8102E",
    });
    expect([faces(files).latin, faces(files, DARK_MASTER_THEME).latin]).toEqual([
      ["Georgia", "Verdana"],
      ["Georgia", "Verdana"],
    ]);
    expect(slides.map(slide => colorOf(find(shapes(slide)[0], "p:spPr/a:solidFill")))).toEqual([
      ["schemeClr:bg1", null],
      ["schemeClr:bg1", null],
    ]);
  });
});

describe("转 PPT 的主题色引用", () => {
  test("颜色写主题色的名字：填充、边线、字、阴影、页面底色都引用主题色，半透明的带着透明度", () => {
    const blocks = [
      {
        rect: "字",
        bbox: [40, 40, 300, 100],
        fill: "#accent1",
        stroke: "#80tx1",
        line_width: 2,
        st: "24pt, #bg1",
        shadow: { blur: 4, dist: 2, angle: 90, color: "#40tx2" },
      },
      { rect: "", bbox: [400, 40, 200, 100], fill: "#accent1,#33accent2@90", opacity: 0.5 },
      { line: "0,0->100,0", bbox: [40, 300, 0, 0], stroke: "#accent2", line_width: 2 },
    ];
    const { slides } = renderSource(source([{ bg_color: "#bg2", blocks }], { theme: THEME }));
    const slide = slides[0]!;
    const [box, graded, line] = shapes(slide);
    expect(colorOf(find(slide, "p:cSld/p:bg/p:bgPr/a:solidFill"))).toEqual(["schemeClr:bg2", null]);
    expect(colorOf(find(box, "p:spPr/a:solidFill"))).toEqual(["schemeClr:accent1", null]);
    expect(colorOf(find(box, "p:spPr/a:ln/a:solidFill"))).toEqual(["schemeClr:tx1", "50196"]);
    expect(colorOf(find(box, "p:spPr/a:effectLst/a:outerShdw"))).toEqual([
      "schemeClr:tx2",
      "25098",
    ]);
    expect(colorOf(find(box, "p:txBody/a:p/a:r/a:rPr/a:solidFill"))).toEqual([
      "schemeClr:bg1",
      null,
    ]);
    expect(findAll(graded, "p:spPr/a:gradFill/a:gsLst/a:gs").map(colorOf)).toEqual([
      ["schemeClr:accent1", "50000"],
      ["schemeClr:accent2", "10000"],
    ]);
    expect(colorOf(find(line, "p:spPr/a:ln/a:solidFill"))).toEqual(["schemeClr:accent2", null]);
    expect(findAll(slide, ".//a:srgbClr")).toEqual([]);
  });

  test("没写主题也能引用：用的是空白模板的主题色", () => {
    const { slide } = render([{ rect: "", bbox: [0, 0, 100, 100], fill: "#accent3" }]);
    expect(colorOf(find(shapes(slide)[0], "p:spPr/a:solidFill"))).toEqual([
      "schemeClr:accent3",
      null,
    ]);
  });

  test("色值照旧写死", () => {
    const { slide } = render([{ rect: "", bbox: [0, 0, 100, 100], fill: "#802457D6" }], {
      theme: THEME,
    });
    expect(colorOf(find(shapes(slide)[0], "p:spPr/a:solidFill"))).toEqual([
      "srgbClr:2457D6",
      "50196",
    ]);
  });

  test("原生图表的系列色、坐标轴、字也引用主题色", () => {
    const chart = {
      type: "column",
      series: [{ value: "甲", fill: "#accent1", labels: { st: "12pt, #tx2" } }],
      axes: { x: { show: true, stroke: "#tx1", labels: { st: "12pt, #tx2" } }, y: { show: false } },
      legend: { show: true, position: "bottom", st: "12pt, #tx1" },
      data: {
        table: [{ tr: ["", "甲"] }, { tr: ["一", 1] }, { tr: ["二", 2] }],
        col_types: ["text", "number"],
        col_formats: ["", "General"],
      },
    };
    const { files } = render([{ chart, chart_engine: "mso", bbox: [40, 40, 400, 300] }], {
      theme: THEME,
    });
    const name = Object.keys(files).find(file => /^ppt\/charts\/chart\d+\.xml$/.test(file))!;
    const used = findAll(parse(files[name]!), ".//a:schemeClr").map(color =>
      color.getAttribute("val"),
    );
    expect(new Set(used)).toEqual(new Set(["accent1", "tx1", "tx2"]));
    expect(findAll(parse(files[name]!), ".//a:srgbClr")).toEqual([]);
  });

  test("不是主题色的名字当成写错的颜色", () => {
    const { slide, warnings } = render([{ rect: "", bbox: [0, 0, 100, 100], fill: "#accent7" }]);
    expect(shapes(slide)).toEqual([]);
    expect(warnings.join("\n")).toContain("invalid colour '#accent7'");
  });
});
