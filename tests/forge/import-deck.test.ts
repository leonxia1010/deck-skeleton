import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, shapes, text } from "../forge.ts";
import { spawn, tempDir } from "../harness.ts";
import { drawn, exportDeck, FORGE_CLI, importDeck, type Imported, type Raw, roundTrip } from "../roundtrip.ts";
import { box, frame, picture, rel, withSlides } from "../slides.ts";
import { BRAND, NIGHT, PNG_BASE64, twoMasters } from "../template.ts";

const PNG = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
const page = (blocks: Raw[], header: Raw = {}): Raw => ({ schema_version: "forge.v1", unit: "pt", width: 960, height: 540, st: "18pt, #tx1", panels: [{ blocks }], ...header });

function same(document: Raw, assets: Record<string, Uint8Array> = {}): Raw[] {
  const { before, back, after } = roundTrip(document, assets);
  expect(back.pages).toHaveLength(document.panels.length);
  document.panels.forEach((_: Raw, k: number) => expect(drawn(after, k)).toEqual(drawn(before, k)));
  return back.pages.map(raw => raw.zh);
}

describe("画一遍、导入、再画一遍，两份 PPTX 逐块对得上", () => {
  for (const name of ["macros.forge", "simple.forge"]) test(name, () => {
    const document: Raw = JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
    same({ ...document, panels: document.panels.map((panel: Raw) => ({ ...panel, blocks: panel.blocks.filter((b: Raw) => b.table === undefined) })) });
  });

  test("形状、线、图片、组：位置、填充、边线、虚线、箭头、圆角、阴影、透明度、旋转、翻转", () => {
    same(page([
      { rect: "", bbox: [10, 10, 100, 40], fill: "#accent1", stroke: "#tx2", line_width: 2, dash: "dashed" },
      { rect: "", bbox: [120, 10, 100, 40], fill: "#FF0000, #0000FF @45", corner_radius: 10, shadow: { blur: 6, dist: 2, angle: 45, color: "#80000000" } },
      { ellipse: "圆", bbox: [230, 10, 60, 40], fill: "#80accent2", rot: 30, st: "12pt, #bg1", alignment: "center", v_alignment: "center" },
      { preset: "star5", text: "", bbox: [300, 10, 40, 40], fill: "#FFCC00", opacity: 0.5 },
      { home_plate: "下一步", bbox: [350, 10, 120, 40], fill: "#bg2", st: "bold, 14pt, #tx1" },
      { arrow: "", bbox: [480, 10, 60, 40], direction: "left", fill: "#accent3" },
      { rect: "转过的", bbox: [550, 10, 100, 40], rot: 15, flip: "h", fill: "#EEEEEE" },
      { line: "0,0->200,30", bbox: [10, 80, 200, 30], stroke: "#accent1", line_width: 1.5, line_ends: ["none", "triangle"] },
      { line: "0,0->0,60", bbox: [230, 80, 0, 60], stroke: "#000000", line_width: 1, dash: "dotted", line_ends: ["none", "none", "round"] },
      { lines: "0,0 40,30 80,0", bbox: [260, 80, 80, 30], stroke: "#accent4", line_width: 3 },
      { path: "M0,0 L60,0 L30,50 Z", bbox: [360, 80, 60, 50], fill: "#accent5" },
      { image: "assets/dot.png", bbox: [440, 80, 60, 50] },
      { image: "assets/dot.png", bbox: [520, 70, 100, 80], clip: { rect: "", bbox: [530, 80, 60, 50] } },
      { image: "assets/dot.png", bbox: [640, 80, 50, 50], clip: { ellipse: "", bbox: [640, 80, 50, 50] }, opacity: 0.4 },
      { group: [{ rect: "左", bbox: [0, 0, 50, 40], fill: "#accent1" }, { tbox: "右", bbox: [60, 0, 50, 40] }], local_coord: true, bbox: [10, 200, 110, 40] },
      { group: [{ rect: "", bbox: [0, 0, 50, 40], fill: "#accent1" }], local_coord: true, bbox: [200, 200, 50, 40], rot: 20 },
    ]), { "assets/dot.png": PNG });
  });

  test("字：分段、段里换行、一段里几种写法、对齐、行距、段前段后、字距、竖排、内边距、不换行", () => {
    const [zh] = same(page([
      { tbox: "一段\n两段", bbox: [10, 10, 200, 60], st: "20pt, bold, #accent1", alignment: "center", line_spacing: 1.5 },
      { tbox: { runs: [{ text: "四家", st: "bold, #accent1" }, { text: "在上海\n一家在杭州" }] }, bbox: [220, 10, 200, 60], st: "16pt, #tx2" },
      { tbox: [{ text: "标题", st: "24pt, bold, lt:Georgia, ea:SimSun" }, { text: "正文", alignment: "right", space_before: 6, space_after: 3, line_spacing: "20pt" }, { text: "" }, { text: "末段", st: "italic, underline, strike" }], bbox: [430, 10, 200, 120] },
      { rect: "窄", bbox: [10, 100, 100, 40], margin: [2, 3, 4, 5], v_alignment: "bottom", word_wrap: false, char_spacing: 2 },
      { tbox: "竖着写", bbox: [120, 100, 40, 100], text_dir: "vert" },
      { tbox: { runs: [{ field: "page" }] }, bbox: [900, 500, 40, 20], alignment: "right" },
    ]));
    expect(zh!.blocks[0]).toEqual({ id: expect.any(String), tbox: "一段\n两段", bbox: [10, 10, 200, 60], st: "20pt, bold, #accent1", alignment: "center", line_spacing: 1.5 });
    expect(zh!.blocks[5]).toMatchObject({ tbox: { runs: [{ field: "page" }] }, alignment: "right" });
  });
});

const SMART_ART = "http://schemas.openxmlformats.org/drawingml/2006/diagram";

function made(...slides: Parameters<typeof withSlides>): Imported {
  const back = importDeck(withSlides(...slides));
  expect(back.err).toBe("");
  expect(back.code).toBe(0);
  return back;
}

describe("new --from 把一份 PPTX 变成稿子", () => {
  test("画布、版式、隐藏页、讲稿、底色、不显示母版、页的顺序都带过来，PPTX 留在稿子里当外壳，没有示范页", () => {
    const back = made([
      { shapes: box(2, "甲", [10, 20, 100, 50]), layout: 6, notes: ["先说结论", "再说原因"] },
      { shapes: box(2, "乙", [10, 20, 100, 50]), attrs: ' show="0" showMasterSp="0"', bg: '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' },
    ]);
    expect(back.files).toEqual(["01-page.forge", "02-page-2.forge"]);
    expect(back.pages[0]).toEqual({ layout: BRAND, zh: { blocks: [{ id: "b2", rect: "", bbox: [10, 20, 100, 50], fill: "#00AA00" }], notes: [{ text: "先说结论\n再说原因" }] } });
    expect(back.pages[1]).toEqual({ layout: "Blank", hidden: true, master: false, bg_color: "#accent1", zh: { blocks: [{ id: "b2", rect: "", bbox: [10, 20, 100, 50], fill: "#00AA00" }] } });
    const deck = JSON.parse(readFileSync(join(back.dir, "deck.forge"), "utf8"));
    expect([deck.width, deck.height, deck.langs, deck.transition, deck.st, deck.styles, deck.guides]).toEqual([720, 405, ["zh"], undefined, undefined, undefined, undefined]);
    expect(deck.master.zh.map((b: Raw) => b.from)).toEqual([30]);
    expect(JSON.parse(readFileSync(join(back.dir, "deck.json"), "utf8"))).toEqual({ title: "稿子", pptx: { template: "assets/tpl/原稿.pptx" } });
    expect(existsSync(join(back.dir, "index.html"))).toBe(true);
    expect(readdirSync(join(back.dir, "assets")).sort()).toEqual(["master", "tpl"]);
    expect(spawn(["git", "status", "--porcelain"], back.dir).out).toBe("");
    expect(back.out).toContain("搬了 2 页，其中 1 页是隐藏的。每一块都搬过来了");
    expect(back.out).toContain("第 1 页：搬了 1 块，有讲稿");
    expect(shapes(exportDeck(back.dir).slides[0]!)).toHaveLength(1);
  });

  test("两个母版：页面认对自己的版式，第二个母版上的主题色写成色值", () => {
    const accent = box(2, "色", [10, 20, 100, 50]).replace('<a:srgbClr val="00AA00"/>', '<a:schemeClr val="accent1"/>');
    const back = made([{ shapes: accent, layout: 13 }, { shapes: accent, layout: 7 }], twoMasters());
    expect(back.pages.map(page => [page.layout, page.zh.blocks[0].fill])).toEqual([[NIGHT, "#FF00FF"], ["Blank", "#accent1"]]);
  });

  test("SmartArt、浏览器画不了的图：清单点名第几页哪一块，原位置放只给对内看的虚线框，别的块不受影响，对外的网页和 PPTX 里没有", () => {
    const back = made([
      { shapes: box(2, "甲", [10, 20, 100, 50]) },
      {
        shapes: `${box(2, "甲", [10, 20, 100, 50])}${frame(3, "组织架构", [100, 100, 300, 200], SMART_ART)}${picture(4, "矢量图", [420, 100, 80, 60], "rId9")}${box(5, "乙", [10, 320, 100, 50])}`,
        rels: rel("rId9", "image", "../media/old.emf"),
      },
    ]);
    expect(back.out).toContain("有 2 块没搬过来");
    expect(back.out).toContain("第 2 页：搬了 2 块，没搬 2 块");
    expect(back.out).toContain("没搬：第 2 页的「组织架构」，SmartArt");
    expect(back.out).toContain("没搬：第 2 页的「矢量图」，emf 图片");
    const blocks = back.pages[1]!.zh.blocks as Raw[];
    expect(blocks.map(b => [b.rect, b.bbox, b.for])).toEqual([["", [10, 20, 100, 50], undefined], ["SmartArt「组织架构」没搬过来", [100, 100, 300, 200], ["internal"]], ["emf 图片「矢量图」没搬过来", [420, 100, 80, 60], ["internal"]], ["", [10, 320, 100, 50], undefined]]);
    expect(blocks[1]).toMatchObject({ dash: "dashed", stroke: "#999999" });
    expect(shapes(exportDeck(back.dir, "internal").slides[1]!).map(text)).toEqual(["", "SmartArt「组织架构」没搬过来", "emf 图片「矢量图」没搬过来", ""]);
    expect(shapes(exportDeck(back.dir, "external").slides[1]!).map(text)).toEqual(["", ""]);
    const final = spawn([process.execPath, FORGE_CLI, "build", "--final", back.dir], back.dir);
    expect(final.code).toBe(0);
    const page = readdirSync(back.dir).find(name => name.endsWith(".html") && name !== "index.html")!;
    expect(readFileSync(join(back.dir, page), "utf8")).not.toContain("没搬过来");
    expect(readFileSync(join(back.dir, "index.html"), "utf8")).toContain("SmartArt「组织架构」没搬过来");
  });

  test("组里有一块读不了：组照样是组，只有那一块换成虚线框", () => {
    const inner = `${box(11, "左", [0, 0, 50, 40])}${picture(12, "矢量图", [60, 0, 40, 40], "rId9")}`;
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="组"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1270000" y="1270000"/><a:ext cx="2540000" cy="1016000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="508000"/></a:xfrm></p:grpSpPr>${inner}</p:grpSp>`;
    const [page] = made([{ shapes: group, rels: rel("rId9", "image", "../media/old.emf") }]).pages;
    expect(page!.zh.blocks).toHaveLength(1);
    expect(page!.zh.blocks[0]).toMatchObject({ id: "b10", local_coord: true, bbox: [100, 100, 200, 80], group: [{ id: "b11", bbox: [0, 0, 100, 80] }, { id: "b12", bbox: [120, 0, 80, 80], for: ["internal"] }] });
  });

  test("原稿不存在、打不开、一页都没有、写了两种语言、目录里有东西：说清楚，不留半份稿子", () => {
    const dir = tempDir("forge-from-");
    const run = (...args: string[]) => spawn([process.execPath, FORGE_CLI, "new", join(dir, "稿子"), ...args], dir);
    writeFileSync(join(dir, "坏的.pptx"), "不是压缩包");
    writeFileSync(join(dir, "空的.pptx"), twoMasters());
    writeFileSync(join(dir, "好的.pptx"), withSlides([{ shapes: "" }]));
    for (const [args, said] of [
      [["--from", "没有.pptx"], "找不到原稿：没有.pptx"],
      [["--from", "坏的.pptx"], "打不开原稿 坏的.pptx"],
      [["--from", "空的.pptx"], "原稿 空的.pptx 里一页都没有"],
      [["--from", "好的.pptx", "--langs", "zh,en"], "从 PPTX 导入的稿子只有一种语言"],
    ] as const) {
      const done = run(...args);
      expect(done.code).not.toBe(0);
      expect(done.err).toContain(said);
      expect(existsSync(join(dir, "稿子"))).toBe(false);
    }
    expect(run("--from", "好的.pptx", "--langs", "en").code).toBe(0);
    expect(run("--from", "好的.pptx").err).toContain("目录已有内容，不覆盖");
    expect(Object.keys(JSON.parse(readFileSync(join(dir, "稿子", "pages", "01-page.forge"), "utf8")))).toEqual(["layout", "en"]);
  });
});
