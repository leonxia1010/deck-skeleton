import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Layer, readPart } from "../src/pptx/layer.ts";
import { firstMaster } from "../src/pptx/presentation.ts";
import { findLayout, openTemplate } from "../src/pptx/template.ts";
import { readTheme } from "../src/pptx/theme.ts";
import { tempDir } from "./harness.ts";
import { BRAND, EXTRAS, makeTemplate, PNG_BASE64 } from "./template.ts";

function rounded(value: unknown): unknown {
  if (typeof value === "number") return Math.round(value * 1000) / 1000;
  if (Array.isArray(value)) return value.map(rounded);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rounded(item)]));
  return value;
}

function parts(names: readonly string[], template = makeTemplate()): Layer[] {
  const path = join(tempDir("layer-"), "base.pptx");
  writeFileSync(path, template);
  const { presentation } = openTemplate(path);
  const theme = readTheme(presentation.pkg, presentation.part);
  return names.map(name =>
    name === "母版"
      ? readPart(presentation, firstMaster(presentation), "模板母版", theme)
      : readPart(presentation, findLayout(presentation, name)!.part, `模板版式「${name}」`, theme),
  );
}

const ROUND_LINE = { stroke: "#0F48D7", line_width: 6, line_ends: ["none", "none", "round"] };

describe("把模板的母版和版式分开读成 forge 块", () => {
  test("母版只读母版自己的形状和底色；每块带 from，写模板里形状的编号", () => {
    const [master] = parts(["母版"]);
    expect(rounded(master!.blocks)).toEqual([
      { from: 30, rect: "", bbox: [0, 395, 720, 10], fill: "#CC0000" },
    ]);
    expect(master!.bg).toBe("#336699");
  });

  test("版式只读版式自己的：色块、图片、线、缩放过的组，坐标换成 pt；占位符不读；底色是版式自己的", () => {
    const [brand] = parts([BRAND]);
    const blocks = rounded(brand!.blocks) as Record<string, unknown>[];
    const key = [...brand!.images.keys()][0]!;
    expect(blocks.slice(0, 4)).toEqual([
      { from: 4, rect: "", bbox: [0, 0, 100, 50], fill: "#132555" },
      { from: 5, image: key, bbox: [500, 20, 200, 100] },
      { from: 6, line: "0,0->300,0", bbox: [40, 380, 300, 0], ...ROUND_LINE },
      { from: 20, group: [{ line: "0,0->60,0", bbox: [600, 50, 60, 0], ...ROUND_LINE }] },
    ]);
    expect(blocks.length).toBe(5);
    expect(JSON.stringify(blocks)).not.toContain("Click to edit");
    expect(brand!.bg).toBe("#F7F7F7");
    expect(brand!.warnings).toEqual([]);
  });

  test("不是占位符的字读成段和片段：字号、粗细、颜色写进 st，页码字段换成 field: page", () => {
    const [brand] = parts([BRAND]);
    const tag = brand!.blocks.at(-1)!;
    expect(tag).toMatchObject({
      from: 8,
      bbox: [40, 20, 200, 30],
      v_alignment: "top",
      margin: [7.2, 7.2, 3.6, 3.6],
    });
    const [paragraph] = tag.rect as { runs: { text?: string; field?: string; st: string }[] }[];
    expect(paragraph!.runs.map(run => run.text ?? `{${run.field}}`)).toEqual([
      "内部资料",
      "{page}",
    ]);
    expect(paragraph!.runs[0]!.st.startsWith("12pt, bold, #tx1")).toBe(true);
    expect(paragraph!.runs[1]!.st.startsWith("12pt, #tx1")).toBe(true);
  });

  test("图片按内容记一份，路径是 assets/master/ 加内容的哈希", () => {
    const [brand] = parts([BRAND]);
    const [key, image] = [...brand!.images][0]!;
    expect(key).toMatch(/^assets\/master\/[0-9a-f]{12}\.png$/);
    expect(image!.type).toBe("image/png");
    expect(Buffer.from(image!.bytes).toString("base64")).toBe(PNG_BASE64);
  });

  test("圆角、自定义路径、主题色、调过的主题色、半透明、虚线、渐变、预设形状", () => {
    const [extras] = parts([EXTRAS]);
    const blocks = rounded(extras!.blocks) as Record<string, unknown>[];
    expect(blocks[0]).toEqual({
      from: 50,
      rect: "",
      corner_radius: 10,
      bbox: [10, 10, 100, 40],
      fill: "#00AA00",
    });
    expect(blocks[1]).toEqual({
      from: 51,
      path: "M0,100 L100,0 L200,100 Z",
      bbox: [10, 60, 200, 100],
      fill: "#123456",
    });
    expect(blocks[2]!.fill).toBe("#254061");
    expect(blocks[3]).toMatchObject({
      fill: "#80accent2",
      stroke: "#tx1",
      line_width: 1,
      dash: "dashed",
    });
    const [stops, direction] = String(blocks[4]!.fill).split("@");
    const list = stops!.split(",");
    expect([list.length, list[0], list[3], list[10], direction]).toEqual([
      11,
      "#FF0000",
      "#0000FF",
      "#00FF00",
      "90",
    ]);
    expect(blocks[5]).toEqual({
      from: 56,
      preset: "star5",
      text: "",
      bbox: [250, 170, 50, 50],
      fill: "#FFFFFF",
    });
  });

  test("藏起来的形状不读，提醒里写有几个、叫什么；表格和 emf 图片读不了，成了原件：带编号、名字、位置，清单里写清是什么", () => {
    const [extras] = parts([EXTRAS]);
    expect(rounded(extras!.blocks.slice(6))).toEqual([
      { keep: 60, name: "grid", bbox: [0, 0, 100, 50] },
      { keep: 57, name: "vector", bbox: [300, 10, 50, 50] },
    ]);
    expect(extras!.blocks.length).toBe(8);
    expect(extras!.kept).toEqual([
      { id: 60, name: "grid", why: "表格" },
      { id: 57, name: "vector", why: "emf 图片" },
    ]);
    expect(extras!.warnings).toEqual([
      "模板版式「Section Header」的藏起来的形状 1 个（「secret」）没搬",
    ]);
  });

  test("组里有读不了的形状，整组成原件", () => {
    const table =
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="71" name="inner"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="12700" cy="12700"/></p:xfrm>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`;
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="70" name="mixed"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${table}</p:grpSp>`;
    const [blank] = parts(
      ["Blank"],
      makeTemplate(720, 405, {
        "ppt/slideLayouts/slideLayout7.xml": text =>
          text.replace("</p:spTree>", `${group}</p:spTree>`),
      }),
    );
    expect(blank!.blocks.at(-1)).toMatchObject({ keep: 70, name: "mixed" });
    expect(blank!.kept).toEqual([{ id: 70, name: "mixed", why: "图表" }]);
  });

  test("版式没写底色就是 null；底色写 bgRef 时按主题的底色样式表查，颜色换成主题色的名字", () => {
    const [blank] = parts(["Blank"]);
    expect(blank!.bg).toBe(null);
    expect(rounded(blank!.blocks)).toEqual([
      { from: 40, ellipse: "", bbox: [10, 10, 20, 20], fill: "#00AA00" },
    ]);
    const template = makeTemplate(720, 405, {
      "ppt/slideMasters/slideMaster1.xml": text =>
        text.replace(
          /<p:bg>[\s\S]*?<\/p:bg>/,
          '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg2"/></p:bgRef></p:bg>',
        ),
    });
    expect(parts(["母版"], template)[0]!.bg).toBe("#bg2");
  });

  test.each([
    [
      "按线性亮度写的颜色",
      '<a:solidFill><a:scrgbClr r="50000" g="0" b="100000"/></a:solidFill>',
      "#BC00FF",
    ],
    [
      "压暗",
      '<a:solidFill><a:srgbClr val="FF8000"><a:shade val="50000"/></a:srgbClr></a:solidFill>',
      "#BC5C00",
    ],
    [
      "提亮",
      '<a:solidFill><a:srgbClr val="FF8000"><a:tint val="50000"/></a:srgbClr></a:solidFill>',
      "#FFCDBC",
    ],
    ["反色", '<a:solidFill><a:srgbClr val="123456"><a:inv/></a:srgbClr></a:solidFill>', "#EDCBA9"],
    [
      "不等距的渐变",
      '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="000000"/></a:gs><a:gs pos="25000"><a:srgbClr val="306090"/></a:gs><a:gs pos="100000"><a:srgbClr val="F0C030"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>',
      "#000000,#306090,#708070,#B0A050,#F0C030@0",
    ],
  ])("%s，红绿蓝各算各的", (_, fill, expected) => {
    const template = makeTemplate(720, 405, {
      "ppt/slideMasters/slideMaster1.xml": text =>
        text.replace(
          /<p:bg>[\s\S]*?<\/p:bg>/,
          `<p:bg><p:bgPr>${fill}<a:effectLst/></p:bgPr></p:bg>`,
        ),
    });
    expect(parts(["母版"], template)[0]!.bg).toBe(expected);
  });

  test("页码占位符不搬，位置报出来", () => {
    const [master] = parts(["母版"]);
    expect(master!.pageNumber?.bbox?.length).toBe(4);
  });
});

test.skipIf(!Bun.which("officecli"))(
  "测试用的拼装模板本身合规，拿去让 PowerPoint 打开不会弹修复框",
  () => {
    const path = join(tempDir("layer-"), `check-${Date.now()}.pptx`);
    writeFileSync(path, makeTemplate());
    const done = Bun.spawnSync(["officecli", "validate", path], { stdout: "pipe", stderr: "pipe" });
    Bun.spawnSync(["officecli", "close", path]);
    expect(done.stdout.toString() + done.stderr.toString()).toContain("Validation passed");
  },
);
