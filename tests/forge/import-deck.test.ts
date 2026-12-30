import { describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { find, findAll, FIXTURES, shapes, text } from "../forge.ts";
import { REPO, spawn, tempDir } from "../harness.ts";
import {
  drawn,
  exportDeck,
  FORGE_CLI,
  importDeck,
  type Imported,
  moves,
  type Raw,
  roundTrip,
} from "../roundtrip.ts";
import { only } from "./web/web.ts";
import { box, frame, picture, rel, sp, withSlides, words, xfrm } from "../slides.ts";
import { BRAND, editTemplate, NIGHT, PNG_BASE64, twoMasters } from "../template.ts";

const PNG = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
const page = (blocks: Raw[], header: Raw = {}): Raw => ({
  schema_version: "forge.v1",
  unit: "pt",
  width: 960,
  height: 540,
  st: "18pt, #tx1",
  panels: [{ blocks }],
  ...header,
});

function same(document: Raw, assets: Record<string, Uint8Array> = {}): Raw[] {
  const { before, back, after } = roundTrip(document, assets);
  expect(back.pages).toHaveLength(document.panels.length);
  document.panels.forEach((_: Raw, k: number) => {
    expect(drawn(after, k)).toEqual(drawn(before, k));
    expect(moves(after, k)).toEqual(moves(before, k));
  });
  return back.pages.map(raw => raw.zh);
}

describe("画一遍、导入、再画一遍，两份 PPTX 逐块对得上", () => {
  for (const name of ["macros.forge", "simple.forge"])
    test(name, () => {
      same({ st: "18pt, #tx1", ...JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) });
    });

  test("chart.forge：柱状图、环形图、折线图的数字、颜色、标签、图例、坐标轴", () => {
    const document: Raw = JSON.parse(readFileSync(join(FIXTURES, "chart.forge"), "utf8"));
    const native = (b: Raw) => b.chart_engine === undefined || b.chart_engine === "mso";
    same({
      st: "18pt, #tx1",
      ...document,
      panels: document.panels.map((panel: Raw) => ({
        ...panel,
        blocks: panel.blocks.filter(native),
      })),
    });
  });

  test("形状、线、图片、组：位置、填充、边线、虚线、箭头、圆角、阴影、透明度、旋转、翻转", () => {
    same(
      page([
        {
          rect: "",
          bbox: [10, 10, 100, 40],
          fill: "#accent1",
          stroke: "#tx2",
          line_width: 2,
          dash: "dashed",
        },
        {
          rect: "",
          bbox: [120, 10, 100, 40],
          fill: "#FF0000, #0000FF @45",
          corner_radius: 10,
          shadow: { blur: 6, dist: 2, angle: 45, color: "#80000000" },
        },
        {
          ellipse: "圆",
          bbox: [230, 10, 60, 40],
          fill: "#80accent2",
          rot: 30,
          st: "12pt, #bg1",
          alignment: "center",
          v_alignment: "center",
        },
        { preset: "star5", text: "", bbox: [300, 10, 40, 40], fill: "#FFCC00", opacity: 0.5 },
        { home_plate: "下一步", bbox: [350, 10, 120, 40], fill: "#bg2", st: "bold, 14pt, #tx1" },
        { arrow: "", bbox: [480, 10, 60, 40], direction: "left", fill: "#accent3" },
        { rect: "转过的", bbox: [550, 10, 100, 40], rot: 15, flip: "h", fill: "#EEEEEE" },
        {
          line: "0,0->200,30",
          bbox: [10, 80, 200, 30],
          stroke: "#accent1",
          line_width: 1.5,
          line_ends: ["none", "triangle"],
        },
        {
          line: "0,0->0,60",
          bbox: [230, 80, 0, 60],
          stroke: "#000000",
          line_width: 1,
          dash: "dotted",
          line_ends: ["none", "none", "round"],
        },
        { lines: "0,0 40,30 80,0", bbox: [260, 80, 80, 30], stroke: "#accent4", line_width: 3 },
        { path: "M0,0 L60,0 L30,50 Z", bbox: [360, 80, 60, 50], fill: "#accent5" },
        { image: "assets/dot.png", bbox: [440, 80, 60, 50] },
        {
          image: "assets/dot.png",
          bbox: [520, 70, 100, 80],
          clip: { rect: "", bbox: [530, 80, 60, 50] },
        },
        {
          image: "assets/dot.png",
          bbox: [640, 80, 50, 50],
          clip: { ellipse: "", bbox: [640, 80, 50, 50] },
          opacity: 0.4,
        },
        {
          group: [
            { rect: "左", bbox: [0, 0, 50, 40], fill: "#accent1" },
            { tbox: "右", bbox: [60, 0, 50, 40] },
          ],
          local_coord: true,
          bbox: [10, 200, 110, 40],
        },
        {
          group: [{ rect: "", bbox: [0, 0, 50, 40], fill: "#accent1" }],
          local_coord: true,
          bbox: [200, 200, 50, 40],
          rot: 20,
        },
      ]),
      { "assets/dot.png": PNG },
    );
  });

  test("字：分段、段里换行、一段里几种写法、对齐、行距、段前段后、字距、竖排、内边距、不换行", () => {
    const [zh] = same(
      page([
        {
          tbox: "一段\n两段",
          bbox: [10, 10, 200, 60],
          st: "20pt, bold, #accent1",
          alignment: "center",
          line_spacing: 1.5,
        },
        {
          tbox: { runs: [{ text: "四家", st: "bold, #accent1" }, { text: "在上海\n一家在杭州" }] },
          bbox: [220, 10, 200, 60],
          st: "16pt, #tx2",
        },
        {
          tbox: [
            { text: "标题", st: "24pt, bold, lt:Georgia, ea:SimSun" },
            {
              text: "正文",
              alignment: "right",
              space_before: 6,
              space_after: 3,
              line_spacing: "20pt",
            },
            { text: "" },
            { text: "末段", st: "italic, underline, strike" },
          ],
          bbox: [430, 10, 200, 120],
        },
        {
          rect: "窄",
          bbox: [10, 100, 100, 40],
          margin: [2, 3, 4, 5],
          v_alignment: "bottom",
          word_wrap: false,
          char_spacing: 2,
        },
        { tbox: "竖着写", bbox: [120, 100, 40, 100], text_dir: "vert" },
        { tbox: { runs: [{ field: "page" }] }, bbox: [900, 500, 40, 20], alignment: "right" },
      ]),
    );
    expect(zh!.blocks[0]).toEqual({
      id: expect.any(String),
      tbox: "一段\n两段",
      bbox: [10, 10, 200, 60],
      st: "20pt, bold, #accent1",
      alignment: "center",
      line_spacing: 1.5,
    });
    expect(zh!.blocks[5]).toMatchObject({
      tbox: { runs: [{ field: "page" }] },
      alignment: "right",
    });
  });
});

const SMART_ART = "http://schemas.openxmlformats.org/drawingml/2006/diagram";

function made(...slides: Parameters<typeof withSlides>): Imported {
  const back = importDeck(withSlides(...slides));
  expect(back.err).toBe("");
  expect(back.code).toBe(0);
  return back;
}

function importAgain({ dir }: Imported): Imported {
  exportDeck(dir);
  return importDeck(join(dir, "internal.pptx"));
}

const holder = (id: number, name: string, ph: string, body: string, look = "") =>
  sp(id, name, look, body, `<p:ph ${ph}/>`);
const title = (body: string, look = "", ph = 'type="title"') =>
  holder(2, "Title 1", ph, body, look);
const TITLE_AT = [36, 21.63, 648, 90],
  BODY_AT = [36, 126, 648, 356.38];

describe("画一遍、导入、再画一遍，列表、链接、分栏", () => {
  test("项目符号和编号：层数、符号、缩进、颜色、字号；链接；分栏；文字框跟着字变大小", () => {
    const [zh] = same(
      page([
        {
          tbox: [
            { text: "点", list: "ul" },
            { text: "横", list: "ul, –" },
            { text: "二层", list: "ul1" },
            { text: "宽", list: "ul", list_indent: 24 },
            {
              text: "红点",
              list: { type: "bullet", level: 0, marker: { text: "■", st: "10pt, #FF0000" } },
            },
          ],
          bbox: [10, 10, 200, 200],
        },
        {
          tbox: [
            { text: "一", list: "ol" },
            { text: "二", list: "ol" },
            { text: "甲", list: "ol1, a@{})" },
            { text: "括号", list: "ol, 1@({})" },
            { text: "罗马", list: "ol, I" },
          ],
          bbox: [220, 10, 200, 200],
        },
        {
          tbox: {
            runs: [
              { text: "看" },
              { text: "官网", href: "https://example.com/a?b=1&c=2", st: "#hlink" },
            ],
          },
          bbox: [430, 10, 200, 40],
        },
        {
          tbox: "左栏\n右栏",
          bbox: [430, 60, 200, 100],
          columns: 2,
          column_gap: 20,
          autofit: "shape",
        },
      ]),
    );
    expect(zh!.blocks[0].tbox.map((p: Raw) => p.list)).toEqual([
      "ul",
      "ul, –",
      "ul1",
      "ul",
      { type: "bullet", level: 0, marker: { text: "■", st: "10pt, #FF0000" } },
    ]);
    expect(zh!.blocks[1].tbox.map((p: Raw) => p.list)).toEqual([
      "ol",
      "ol",
      "ol1, a@{})",
      "ol, 1@({})",
      "ol, I",
    ]);
  });

  test("PowerPoint 自己的写法：Wingdings 符号换成看得见的字，没有的编号样式点名，链接用链接色，全大写，缩小过的字和行距", () => {
    const item = (text: string, bullet: string) =>
      words(text, "", `<a:pPr marL="228600" indent="-228600">${bullet}</a:pPr>`);
    const wing = '<a:buFont typeface="Wingdings"/><a:buChar char="Ø"/>';
    const link = (id: string, extra = "") => ` u="sng"><a:hlinkClick r:id="${id}"${extra}/>`;
    const back = made([
      {
        shapes: [
          sp(
            2,
            "列表",
            `${xfrm([10, 10, 200, 100])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
            item("箭头", wing) + item("一", '<a:buAutoNum type="ea1ChsPeriod" startAt="3"/>'),
            "",
            ' txBox="1"',
          ),
          sp(
            3,
            "链接",
            `${xfrm([10, 120, 200, 30])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
            words("官网", link("rId9")) +
              words("下一页", link("rId8", ' action="ppaction://hlinksldjump"')),
            "",
            ' txBox="1"',
          ),
          sp(
            4,
            "缩过",
            `${xfrm([10, 160, 200, 30])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
            `<a:bodyPr><a:normAutofit fontScale="50000" lnSpcReduction="20000"/></a:bodyPr><a:lstStyle/>${words("abc", ' sz="2000" cap="all">')}`,
            "",
            ' txBox="1"',
          ),
        ].join(""),
        rels:
          rel("rId9", "hyperlink", "https://example.com/", true) +
          rel("rId8", "slide", "slide1.xml"),
      },
    ]);
    const [list, links, small] = back.pages[0]!.zh.blocks as Raw[];
    expect(list!.tbox).toEqual([
      { text: "箭头", list: "ul, ➢" },
      { text: "一", list: "ol" },
    ]);
    expect(links!.tbox).toEqual([
      { runs: [{ text: "官网", href: "https://example.com/" }] },
      { text: "下一页" },
    ]);
    expect(links!.st).toBe("18pt, underline, #hlink");
    expect(small).toMatchObject({
      tbox: "ABC",
      st: "10pt, #tx1",
      line_spacing: 0.8,
      autofit: "text",
    });
    for (const said of [
      "「列表」的编号是 PowerPoint 的「ea1ChsPeriod」，搬成了 1. 2. 3.",
      "「列表」的编号从 3 开始，搬成了从 1 开始",
      "「链接」有链接指到稿子里别的页，链接没搬",
    ])
      expect(back.out).toContain(said);
  });
});

describe("页面上的占位符是内容：没写的位置和写法照版式、母版、母版文字样式往上找", () => {
  test("什么都没写的标题：位置是版式的，字号、对齐、上下居中、标题字体是母版的；标题写进 title，也当页面名字", () => {
    const back = made([
      { shapes: title(words("年度 复盘：2026"), "", 'type="ctrTitle"'), layout: 1 },
      { shapes: title(words("年度 复盘：2026")), layout: 2 },
    ]);
    expect(back.files).toEqual(["01-年度-复盘-2026.forge", "02-年度-复盘-2026-2.forge"]);
    expect(back.pages[0]!.zh).toEqual({
      title: "年度 复盘：2026",
      blocks: [
        {
          id: "b2",
          tbox: "年度 复盘：2026",
          bbox: [54, 167.75, 612, 115.75],
          st: "44pt, #tx1, lt:Calibri, ea:宋体",
          alignment: "center",
          v_alignment: "center",
          autofit: "text",
        },
      ],
    });
    expect(back.pages[1]!.zh.blocks[0].bbox).toEqual(TITLE_AT);
    expect(back.out).toContain("第 1 页「年度 复盘：2026」：搬了 1 块");
  });

  test("只写了位置：字的写法还是继承来的；只写了字号和颜色：位置还是继承来的", () => {
    const [first, second] = made([
      { shapes: title(words("挪过"), xfrm([10, 20, 300, 40])), layout: 2 },
      {
        shapes: title(
          words("改过", ' sz="2000" b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>'),
        ),
        layout: 2,
      },
    ]).pages;
    expect(first!.zh.blocks[0]).toMatchObject({
      bbox: [10, 20, 300, 40],
      st: "44pt, #tx1, lt:Calibri, ea:宋体",
      alignment: "center",
    });
    expect(second!.zh.blocks[0]).toMatchObject({
      bbox: TITLE_AT,
      st: "20pt, bold, #FF0000, lt:Calibri, ea:宋体",
    });
  });

  test("正文各层：第二层用第二层的字号、缩进和符号；形状自己的 lstStyle 盖过母版；段落自己写的再盖过它", () => {
    const at = (n: number, extra = "") => `<a:pPr lvl="${n}"${extra || "/>"}`;
    const body = `${words("一层")}${words("二层", "", at(1))}${words("三层", "", at(2, ' algn="r"><a:buNone/></a:pPr>'))}`;
    const list =
      '<a:bodyPr anchor="b"/><a:lstStyle><a:lvl2pPr><a:defRPr sz="1500" i="1"/></a:lvl2pPr></a:lstStyle>';
    const back = made([
      { shapes: holder(3, "正文", 'idx="1"', body), layout: 2 },
      { shapes: holder(3, "正文", 'idx="1"', list + body), layout: 2 },
    ]);
    const [plain, styled] = back.pages.map(page => page.zh.blocks[0]);
    expect(plain.bbox).toEqual(BODY_AT);
    expect(plain.tbox).toEqual([
      { text: "一层", st: "32pt, #tx1", space_before: 7.68, list: "ul", list_indent: 27 },
      {
        text: "二层",
        st: "28pt, #tx1",
        space_before: 6.72,
        list: "ul2, –@Arial",
        list_indent: 19.5,
      },
      { text: "三层", st: "24pt, #tx1", alignment: "right", space_before: 5.76 },
    ]);
    expect(styled.v_alignment).toBe("bottom");
    expect(styled.tbox.map((p: Raw) => p.st)).toEqual([
      "32pt, #tx1",
      "15pt, italic, #tx1",
      "24pt, #tx1",
    ]);
    expect(back.out).toContain("第 1 页里的「正文」有几段没有项目符号却有缩进，缩进没搬");
    const margins = findAll(shapes(exportDeck(back.dir).slides[0]!)[0], "p:txBody/a:p/a:pPr").map(
      node => [node.getAttribute("marL"), node.getAttribute("indent")],
    );
    expect(margins).toEqual([
      ["342900", "-342900"],
      ["742950", "-247650"],
      [null, null],
    ]);
  });

  test("副标题：版式自己的居中、没有符号、淡色盖过母版正文样式；同一种缩进的几段变成左内边距", () => {
    const [page] = made([
      {
        shapes: holder(
          3,
          "副标题",
          'type="subTitle" idx="1"',
          words("甲", "", '<a:pPr lvl="1"/>') + words("乙", "", '<a:pPr lvl="1"/>'),
        ),
        layout: 1,
      },
    ]).pages;
    expect(page!.zh.blocks[0]).toMatchObject({
      tbox: [
        { text: "甲", space_before: 6.72 },
        { text: "乙", space_before: 6.72 },
      ],
      bbox: [108, 306, 504, 138],
      alignment: "center",
      margin: [43.2, 7.2, 3.6, 3.6],
    });
    expect(page!.zh.blocks[0].st).toMatch(/^28pt, #[0-9A-F]{6}$/);
  });

  test("页码、页脚、日期占位符照搬；空的占位符不出块；形状、版式、母版都对不上编号时按种类找", () => {
    const number =
      '<a:p><a:fld id="{C1FF6DA9-008F-8B48-92A6-B652298478BF}" type="slidenum"><a:rPr lang="zh-CN"/><a:t>1</a:t></a:fld></a:p>';
    const [page] = made([
      {
        shapes: [
          title("<a:p><a:endParaRPr/></a:p>"),
          holder(3, "正文", 'idx="77"', words("找得到")),
          holder(4, "图片", 'type="pic" idx="13"', "<a:p/>"),
          holder(5, "页脚", 'type="ftr" idx="11"', words("内部资料")),
          holder(6, "页码", 'type="sldNum" idx="12"', number),
        ].join(""),
        layout: 2,
      },
    ]).pages;
    expect(page!.zh.title).toBeUndefined();
    expect(page!.zh.blocks.map((b: Raw) => [b.id, b.tbox, b.bbox])).toEqual([
      ["b3", { text: "找得到", space_before: 7.68, list: "ul", list_indent: 27 }, BODY_AT],
      ["b5", "内部资料", [246, 500.5, 228, 28.75]],
      ["b6", { runs: [{ field: "page" }] }, [516, 500.5, 168, 28.75]],
    ]);
    expect(page!.zh.blocks[2].alignment).toBe("right");
  });

  test("图片占位符里的图：没写位置和圆角时照版式的", () => {
    const pic = picture(4, "照片", [0, 0, 1, 1], "rId9")
      .replace(/<p:spPr>.*<\/p:spPr>/, "<p:spPr/>")
      .replace("<p:nvPr/>", '<p:nvPr><p:ph type="pic" idx="1"/></p:nvPr>');
    const [page] = made([
      { shapes: pic, layout: 9, rels: rel("rId9", "image", "../media/dot.png") },
    ]).pages;
    expect(page!.zh.blocks).toEqual([
      {
        id: "b4",
        image: expect.stringMatching(/^assets\/pages\/[0-9a-f]{12}\.png$/),
        bbox: [141.13, 48.25, 432, 324],
      },
    ]);
  });
});

const TABLE = "http://schemas.openxmlformats.org/drawingml/2006/table";
const grid = (properties: string, columns: readonly number[], rows: readonly string[][]) =>
  `<a:tbl><a:tblPr${properties}</a:tblPr><a:tblGrid>${columns.map(w => `<a:gridCol w="${w * 12700}"/>`).join("")}</a:tblGrid>${rows.map(cells => `<a:tr h="${30 * 12700}">${cells.join("")}</a:tr>`).join("")}</a:tbl>`;
const cell = (text: string, look = "", span = "") =>
  `<a:tc${span}><a:txBody><a:bodyPr/><a:lstStyle/>${text ? words(text) : "<a:p/>"}</a:txBody><a:tcPr${look || "/>"}</a:tc>`.replace(
    /(<a:tcPr\/>)<\/a:tc>/,
    "$1</a:tc>",
  );
const scheme = (name: string) => `<a:solidFill><a:schemeClr val="${name}"/></a:solidFill>`;
const border = (side: string, name: string, pt: number) =>
  `<a:${side}><a:ln w="${pt * 12700}">${scheme(name)}</a:ln></a:${side}>`;
const BANDED = `<a:tblStyle styleId="{AAAA0000-0000-0000-0000-000000000001}" styleName="带条纹"><a:wholeTbl><a:tcTxStyle><a:fontRef idx="minor"/><a:schemeClr val="dk1"/></a:tcTxStyle><a:tcStyle><a:tcBdr>${["left", "right", "top", "bottom", "insideH", "insideV"].map(side => border(side, "lt1", 1)).join("")}</a:tcBdr><a:fill>${scheme("accent2")}</a:fill></a:tcStyle></a:wholeTbl><a:band1H><a:tcStyle><a:tcBdr/><a:fill>${scheme("accent3")}</a:fill></a:tcStyle></a:band1H><a:firstRow><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:tcBdr>${border("bottom", "lt1", 3)}</a:tcBdr><a:fill>${scheme("accent1")}</a:fill></a:tcStyle></a:firstRow></a:tblStyle>`;

describe("表格", () => {
  test("画一遍、导入、再画一遍：合并的格、各边的线、底色、对齐、内边距、行高列宽", () => {
    const [zh] = same(
      page([
        {
          table: [
            {
              tr: ["城市", "新店", { text: "开业", alignment: "right" }],
              fill: "#accent1",
              st: "bold, 14pt, #bg1",
            },
            {
              tr: [
                { text: "华东", rowspan: 2, v_alignment: "center" },
                { runs: [{ text: "上海", st: "bold, #accent2" }, { text: " 4 家" }] },
                "3 月",
              ],
            },
            { tr: [{ merged: true }, "杭州\n宁波", { text: "", fill: "#EEEEEE" }] },
            {
              tr: [
                { text: "合计 12 家", colspan: 3, margin: [20, 2, 3, 4], fill: "#40accent3" },
                { merged: true },
                { merged: true },
              ],
            },
          ],
          bbox: [40, 60, 480, 130],
          col_widths: [200, 120, 160],
          row_heights: [40, 30, 30, 30],
          bw_bottom: 0.75,
          bw_left: 1.5,
          stroke: "#tx2",
        },
      ]),
    );
    expect(zh!.blocks[0].table[2].tr[0]).toEqual({ merged: true });
    expect(zh!.blocks[0].table[3]).toMatchObject({
      tr: [{ text: "合计 12 家", colspan: 3 }, { merged: true }, { merged: true }],
      margin: [20, 2, 3, 4],
    });
    expect(zh!.blocks[0]).toMatchObject({
      bbox: [40, 60, 480, 130],
      col_widths: [200, 120, 160],
      row_heights: [40, 30, 30, 30],
      stroke: "#tx2",
    });
  });

  test("表格样式：标题行、条纹、里外的线按样式来，格自己写的盖过样式；样式没写在文件里就点名", () => {
    const id = (n: number) =>
      `><a:tableStyleId>{AAAA0000-0000-0000-0000-00000000000${n}}</a:tableStyleId>`;
    const rows = [
      [cell("城市"), cell("新店")],
      [cell("上海"), cell("4")],
      [cell("杭州", `>${scheme("accent6")}</a:tcPr>`), cell("2")],
    ];
    const at = [40, 60, 300, 90],
      held = (xml: string) => xml.replace("<p:nvPr/>", '<p:nvPr><p:ph idx="1"/></p:nvPr>');
    const back = made(
      [
        {
          shapes: held(
            frame(
              7,
              "门店",
              at,
              TABLE,
              grid(` firstRow="1" bandRow="1"${id(1)}`, [200, 100], rows),
            ),
          ),
          layout: 2,
        },
        { shapes: frame(8, "没样式", at, TABLE, grid(id(2), [200, 100], rows)) },
      ],
      undefined,
      {
        "ppt/tableStyles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{AAAA0000-0000-0000-0000-000000000001}">${BANDED}</a:tblStyleLst>`,
      },
    );
    const [banded, plain] = back.pages.map(page => page.zh.blocks[0]);
    expect(banded).toEqual({
      id: "b7",
      table: [
        ["城市", "新店"],
        ["上海", "4"],
        [{ text: "杭州", fill: "#accent6" }, "2"],
      ],
      bbox: [40, 60, 300, 90],
      col_widths: [200, 100],
      row_heights: [30, 30, 30],
      st: "18pt",
      table_style: {
        all: {
          fill: "#accent2",
          st: "#tx1",
          stroke: "#bg1",
          bw_left: 1,
          bw_right: 1,
          bw_top: 1,
          bw_bottom: 1,
          bw_inside_h: 1,
          bw_inside_v: 1,
        },
        odd_rows: { fill: "#accent3" },
        first_row: { fill: "#accent1", st: "bold, #bg1", stroke: "#bg1", bw_bottom: 3 },
      },
    });
    const tones = findAll(exportDeck(back.dir).slides[0], ".//a:tr").map(row =>
      findAll(row, "a:tc").map(tc =>
        find(tc, "a:tcPr/a:solidFill/a:schemeClr")!.getAttribute("val"),
      ),
    );
    expect(tones).toEqual([
      ["accent1", "accent1"],
      ["accent3", "accent3"],
      ["accent6", "accent2"],
    ]);
    expect(plain.table[0]).toEqual(["城市", "新店"]);
    expect(back.out).toContain(
      "第 2 页里的「没样式」用的表格样式没有写在文件里，样式里的底色、边线和粗体没搬",
    );
    expect(back.out).not.toContain("第 1 页里的「门店」用的表格样式");
  });

  test("PowerPoint 默认的表格样式没写在文件里也搬得过来，六种主题色都认；开关开了哪几个就搬哪几块", () => {
    const rows = [
      ["城市", "新店"],
      ["上海", "4"],
      ["杭州", "2"],
      ["合计", "6"],
    ].map(row => row.map(text => cell(text)));
    const plain = (flags: string, id: string) => ({
      shapes: frame(
        7,
        "表",
        [40, 60, 300, 120],
        TABLE,
        grid(`${flags}><a:tableStyleId>${id}</a:tableStyleId>`, [200, 100], rows),
      ),
    });
    const back = made([
      plain(' firstRow="1" bandRow="1"', "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"),
      plain(
        ' firstRow="1" lastRow="1" firstCol="1" lastCol="1" bandCol="1"',
        "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}",
      ),
      plain(' firstRow="1" bandRow="1"', "{2D5ABB26-0587-4C30-8999-92F81FD0307C}"),
    ]);
    const [first, second, none] = back.pages.map(page => page.zh.blocks[0]);
    expect(Object.keys(first.table_style)).toEqual(["all", "odd_rows", "first_row"]);
    expect(first.table_style.first_row).toEqual({
      fill: "#accent1",
      st: "bold, #bg1",
      stroke: "#bg1",
      bw_bottom: 3,
    });
    expect(Object.keys(second.table_style)).toEqual([
      "all",
      "odd_cols",
      "last_col",
      "first_col",
      "last_row",
      "first_row",
    ]);
    expect(second.table_style.last_row).toEqual({
      fill: "#accent3",
      st: "bold, #bg1",
      stroke: "#bg1",
      bw_top: 3,
    });
    expect(none.table_style).toBeUndefined();
    expect(noted(back)).toEqual([
      "第 3 页里的「表」用的表格样式没有写在文件里，样式里的底色、边线和粗体没搬",
    ]);
    expect(noted(importAgain(back))).toEqual([]);
  });

  test("自己定义的样式：四个角、整张表的底和叠在上面的半透明条纹、去掉的线、格里关掉的粗体；斜线点名", () => {
    const own = `<a:tblStyle styleId="{AAAA0000-0000-0000-0000-000000000003}" styleName="自己的"><a:tblBg><a:fill><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:fill></a:tblBg><a:wholeTbl><a:tcStyle><a:tcBdr>${border("insideH", "tx2", 1)}${border("tl2br", "tx2", 1)}</a:tcBdr></a:tcStyle></a:wholeTbl><a:band1H><a:tcStyle><a:fill><a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="20000"/></a:srgbClr></a:solidFill></a:fill></a:tcStyle></a:band1H><a:firstRow><a:tcTxStyle b="on"/><a:tcStyle/></a:firstRow><a:nwCell><a:tcStyle><a:fill>${scheme("accent4")}</a:fill></a:tcStyle></a:nwCell></a:tblStyle>`;
    const thin = cell("上海").replace("<a:rPr", '<a:rPr b="0"'),
      light = cell("新店").replace("<a:rPr", '<a:rPr b="0"');
    const back = made(
      [
        {
          shapes: frame(
            7,
            "表",
            [40, 60, 300, 60],
            TABLE,
            grid(
              ' firstRow="1" firstCol="1" bandRow="1"><a:tableStyleId>{AAAA0000-0000-0000-0000-000000000003}</a:tableStyleId>',
              [200, 100],
              [
                [cell("城市"), light],
                [thin, cell("4", '><a:lnT w="12700"><a:noFill/></a:lnT></a:tcPr>')],
              ],
            ),
          ),
        },
      ],
      undefined,
      {
        "ppt/tableStyles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="">${own}</a:tblStyleLst>`,
      },
    );
    const [block] = back.pages[0]!.zh.blocks;
    expect(block.table_style).toEqual({
      all: { fill: "#000000", stroke: "#tx2", bw_inside_h: 1 },
      odd_rows: { fill: "#333333" },
      first_col: {},
      first_row: { st: "bold" },
      top_left: { fill: "#accent4" },
    });
    expect(block.table[0][1]).toEqual({ text: "新店", st: "18pt, #tx1, -bold" });
    expect(block.table[1]).toMatchObject({
      st: "18pt, #tx1",
      tr: ["上海", { text: "4", bw_top: 0 }],
    });
    expect(noted(back)).toEqual(["第 1 页里的「表」的样式里格里的斜线没搬"]);
  });

  test("样式跟着表格走：页面上加一行，条纹接着排，合计行还在最后；网页和 PPTX 一样", () => {
    const style = {
      all: { fill: "#accent2", bw_inside_h: 1, stroke: "#FF0000" },
      odd_rows: { fill: "#accent3" },
      first_row: { fill: "#accent1", st: "bold" },
      last_row: { fill: "#accent4", bw_top: 2 },
    };
    const tones = (count: number) => {
      const table = [["头"], ...Array.from({ length: count }, (_, k) => [`行 ${k + 1}`]), ["合计"]],
        blocks = [
          {
            table,
            bbox: [0, 0, 100, 30 * table.length],
            col_widths: [100],
            row_heights: table.map(() => 30),
            table_style: style,
          },
        ];
      const cells = findAll(roundTrip(page(blocks)).before.slides[0], ".//a:tc");
      const web = only(blocks, "td").map(td => td.attrs.style!);
      const shown = cells.map(tc =>
        find(tc, "a:tcPr/a:solidFill/a:schemeClr")!.getAttribute("val")!,
      );
      expect(web.map(css => /background:var\(--(\w+)\)/.exec(css)![1]!)).toEqual(shown);
      expect(web.map(css => /border-top:([^;]+)/.exec(css)![1]!)).toEqual([
        "none",
        ...Array(count).fill("2px solid #FF0000"),
        "4px solid #FF0000",
      ]);
      return shown;
    };
    expect(tones(2)).toEqual(["accent1", "accent3", "accent2", "accent4"]);
    expect(tones(3)).toEqual(["accent1", "accent3", "accent2", "accent3", "accent4"]);
  });

  test("一格几种线色、虚线、竖排的字：照能写的写，点名改了什么", () => {
    const side = (tag: string, color: string, pt: number, dash = "") =>
      `<a:${tag} w="${pt * 12700}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${dash}</a:${tag}>`;
    const look = ` vert="vert270">${side("lnL", "FF0000", 1)}${side("lnB", "0000FF", 3, '<a:prstDash val="dash"/>')}</a:tcPr>`;
    const back = made([
      { shapes: frame(7, "杂", [10, 10, 100, 30], TABLE, grid(">", [100], [[cell("字", look)]])) },
    ]);
    expect(back.pages[0]!.zh.blocks[0]).toMatchObject({
      stroke: "#0000FF",
      bw_left: 1,
      bw_bottom: 3,
    });
    for (const said of [
      "有格的几条边线颜色不一样，一格只能有一种，用了最粗那条的",
      "的格线是虚线，搬成了实线",
      "有竖排的格，搬成了横排",
    ])
      expect(back.out).toContain(said);
  });
});

const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const point = (value: string, k: number) => `<c:pt idx="${k}"><c:v>${value}</c:v></c:pt>`;
const strings = (tag: string, values: readonly string[]) =>
  `<c:${tag}><c:strRef><c:f>S!A1</c:f><c:strCache><c:ptCount val="${values.length}"/>${values.map(point).join("")}</c:strCache></c:strRef></c:${tag}>`;
const numbers = (tag: string, values: readonly string[], format = "General") =>
  `<c:${tag}><c:numRef><c:f>S!B1</c:f><c:numCache><c:formatCode>${format}</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, k) => (v ? point(v, k) : "")).join("")}</c:numCache></c:numRef></c:${tag}>`;
const paint = (color: string) =>
  `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`;
const chartPart = (plot: string, extra = "", tail = "") =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="${CHART}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>${extra}<c:plotArea><c:layout/>${plot}</c:plotArea>${tail}</c:chart><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1100"/></a:pPr></a:p></c:txPr></c:chartSpace>`;
const AXES =
  '<c:catAx><c:axId val="1"/><c:scaling/><c:delete val="0"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:max val="20"/></c:scaling><c:delete val="0"/><c:majorGridlines/><c:crossAx val="1"/></c:valAx>';
const charts = (parts: readonly string[]) =>
  made(
    parts.map((_, k) => ({
      shapes:
        frame(5, "图", [100, 100, 400, 200], CHART, `<c:chart xmlns:c="${CHART}" r:id="rId9"/>`) +
        box(6, "旁边", [10, 10, 50, 20]),
      rels: rel("rId9", "chart", `../charts/chart${k + 1}.xml`),
    })),
    undefined,
    Object.fromEntries(parts.map((xml, k) => [`ppt/charts/chart${k + 1}.xml`, xml])),
    parts
      .map(
        (_, k) =>
          `<Override PartName="/ppt/charts/chart${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
      )
      .join(""),
  );

describe("PowerPoint 自己的图表", () => {
  test("空着的点上删掉的标签本来就不标数，不点名；别的点上删掉的照样点名", () => {
    const area = (at: number) =>
      `<c:areaChart><c:grouping val="standard"/><c:ser><c:idx val="0"/>${strings("tx", ["门店"])}<c:dLbls><c:dLbl><c:idx val="${at}"/><c:delete val="1"/></c:dLbl><c:showVal val="1"/></c:dLbls>${strings("cat", ["甲", "乙", "丙"])}<c:val><c:numRef><c:numCache><c:ptCount val="3"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="2"><c:v>3</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:areaChart>${AXES}`;
    const back = charts([chartPart(area(1)), chartPart(area(2))]);
    expect(
      back.out
        .split("\n")
        .filter(line => line.includes("单独改过的标签"))
        .map(line => line.includes("第 2 页")),
    ).toEqual([true]);
    expect(((back.pages[0]!.zh.blocks as Raw[])[0]!.chart as Raw).series).toEqual([
      { value: "门店", labels: true },
    ]);
  });

  test("单独上色的点：柱子上有这个类别的搬进来，类别删掉后剩下的和面积图上的不搬，拼装时不为它们说话", () => {
    const own = (at: number) => `<c:dPt><c:idx val="${at}"/>${paint("00FF00")}</c:dPt>`,
      one = `<c:ser><c:idx val="0"/>${strings("tx", ["门店"])}${own(1)}${own(7)}${strings("cat", ["甲", "乙"])}${numbers("val", ["3", "1"])}</c:ser>`;
    const back = charts([
      chartPart(`<c:barChart>${one}</c:barChart>${AXES}`),
      chartPart(`<c:areaChart>${one}</c:areaChart>${AXES}`),
    ]);
    expect(back.pages.map(page => (page.zh.blocks[0].chart as Raw).series)).toEqual([
      [{ value: "门店", points: [{ index: 1, fill: "#00FF00" }] }],
      undefined,
    ]);
  });

  test("数字取存下来的那份：空的点、数字格式、重名和没名字的数据、日期类别、标题、图例、标签、轴；没搬的几样点名", () => {
    const bar = `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${[
      `<c:ser><c:idx val="0"/>${strings("tx", ["门店"])}${paint("FF0000")}<c:dPt><c:idx val="1"/>${paint("00FF00")}</c:dPt><c:dLbls><c:numFmt formatCode="0.0" sourceLinked="0"/><c:dLblPos val="inEnd"/><c:showVal val="1"/></c:dLbls>${numbers("cat", ["45292", "45323", "45352"], "yyyy/m")}${numbers("val", ["8.5", "", "12"], "0.0")}</c:ser>`,
      `<c:ser><c:idx val="1"/>${strings("tx", ["门店"])}${numbers("cat", ["45292", "45323", "45352"], "yyyy/m")}${numbers("val", ["1", "2", "#N/A"])}</c:ser>`,
      `<c:ser><c:idx val="2"/><c:spPr><a:noFill/></c:spPr>${numbers("val", ["4", "5", "6"])}</c:ser>`,
    ].join("")}<c:gapWidth val="80"/></c:barChart>${AXES}`;
    const heading = `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/>${words("新店数")}</c:rich></c:tx></c:title>`;
    const back = charts([chartPart(bar, heading, '<c:legend><c:legendPos val="b"/></c:legend>')]);
    const [chart, title] = back.pages[0]!.zh.blocks as Raw[];
    expect(chart).toEqual({
      id: "b5",
      chart: {
        type: "bar",
        data: {
          table: [
            ["", "门店", "门店 2", "系列 3"],
            ["2024-01", 8.5, 1, 4],
            ["2024-02", null, 2, 5],
            ["2024-03", 12, null, 6],
          ],
          col_formats: ["", "0.0", "", ""],
        },
        series: [
          {
            value: "门店",
            fill: "#FF0000",
            points: [{ index: 1, fill: "#00FF00" }],
            labels: { position: "inside", format: "0.0" },
          },
          "门店 2",
          { value: "系列 3", fill: "#00FFFFFF" },
        ],
        bar_gap: 80,
        legend: { position: "bottom" },
        axes: { y: { grid: "#898989", max: 20 } },
      },
      bbox: [100, 123.76, 400, 176.24],
      st: "11pt, #tx1",
    });
    expect(title).toEqual({
      id: "b5_2",
      tbox: "新店数",
      bbox: [100, 100, 400, 23.76],
      alignment: "center",
      v_alignment: "center",
      st: "13.2pt, #tx1",
    });
    expect(back.out).toContain("「图」有两组数据都叫「门店」，后一组改叫「门店 2」");
    expect(back.out).not.toContain("网格线");
    expect(back.out).toContain("第 1 页：搬了 3 块");
  });

  test("只有一组数据、没写标题也没说不要标题：PowerPoint 会拿数据的名字当标题；百分比标签点名", () => {
    const pie = `<c:pieChart><c:ser><c:idx val="0"/>${strings("tx", ["占比"])}<c:dLbls><c:showPercent val="1"/></c:dLbls>${strings("cat", ["甲", "乙"])}${numbers("val", ["3", "1"])}</c:ser></c:pieChart>`;
    const back = charts([
      chartPart(pie),
      chartPart(pie, '<c:autoTitleDeleted val="1"/>', "<c:legend/>"),
    ]);
    const [auto, plain] = back.pages.map(page => page.zh.blocks);
    expect(auto[1]).toMatchObject({ tbox: "占比", st: "13.2pt, #tx1" });
    expect(auto[0].chart).toEqual({
      type: "pie",
      data: {
        table: [
          ["", "占比"],
          ["甲", 3],
          ["乙", 1],
        ],
      },
      series: [{ value: "占比", labels: true }],
      legend: { show: false },
    });
    expect(plain).toHaveLength(2);
    expect(plain[0].chart.legend).toBeUndefined();
    expect(back.out).toContain("第 1 页里的「图」的标签写的是百分比，搬成了数字本身");
  });

  test("forge 画不出的几种：点名是哪种图，放虚线框，旁边的块不受影响", () => {
    const ser = (n: number) =>
      `<c:ser><c:idx val="${n}"/>${strings("cat", ["甲"])}${numbers("val", ["3"])}</c:ser>`;
    const plots: readonly (readonly [plot: string, why: string])[] = [
      [`<c:lineChart><c:grouping val="stacked"/>${ser(0)}${ser(1)}</c:lineChart>`, "堆叠的折线图"],
      [
        `<c:areaChart><c:grouping val="percentStacked"/>${ser(0)}${ser(1)}</c:areaChart>`,
        "堆叠的面积图",
      ],
      [`<c:scatterChart>${ser(0)}</c:scatterChart>`, "散点图"],
      [
        `<c:barChart><c:barDir val="col"/>${ser(0)}</c:barChart><c:lineChart>${ser(1)}</c:lineChart>`,
        "几种图叠在一起的图表",
      ],
      ['<c:barChart><c:barDir val="col"/></c:barChart>', "没有数据的图表"],
    ];
    const back = charts([
      ...plots.map(([plot]) => chartPart(plot)),
      chartPart(
        `<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/>${ser(0)}</c:barChart>${AXES}`,
        '<c:autoTitleDeleted val="1"/>',
      ),
    ]);
    plots.forEach(([, why], k) => {
      expect(back.out).toContain(`没搬：第 ${k + 1} 页的「图」，${why}`);
      expect(back.pages[k]!.zh.blocks).toMatchObject([
        { rect: `${why}「图」没搬过来`, bbox: [100, 100, 400, 200], for: ["internal"] },
        { bbox: [10, 10, 50, 20] },
      ]);
    });
    expect(back.pages[5]!.zh.blocks[0].chart).toMatchObject({ type: "bar", stacked: true });
  });

  const QUIET = AXES.replace("<c:majorGridlines/>", "").replaceAll(
    '<c:delete val="0"/>',
    '<c:delete val="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/>',
  );
  const TITLED = '<c:autoTitleDeleted val="1"/>';
  const two = [0, 1]
    .map(
      n =>
        `<c:ser><c:idx val="${n}"/>${strings("tx", [["直营", "加盟"][n]!])}${strings("cat", ["甲", "乙"])}${numbers("val", ["3", "-1"])}</c:ser>`,
    )
    .join("");

  test("横条图、堆叠的、百分百堆叠的柱状图和横条图都搬，转出去再导进来一个字不差", () => {
    const bars = (way: string, grouping: string, overlap: string, axes = QUIET) =>
      chartPart(
        `<c:barChart><c:barDir val="${way}"/><c:grouping val="${grouping}"/>${two}${overlap && `<c:overlap val="${overlap}"/>`}</c:barChart>${axes}`,
        TITLED,
      );
    const percent = QUIET.replace(
      /(<c:valAx>.*?<c:delete val="0"\/>)/,
      '$1<c:numFmt formatCode="0%" sourceLinked="0"/>',
    );
    const back = charts([
      bars("bar", "clustered", ""),
      bars("col", "stacked", "100"),
      bars("bar", "stacked", "100"),
      bars("col", "percentStacked", "100", percent),
      bars("bar", "percentStacked", "100"),
      bars("col", "stacked", "50"),
      bars("bar", "stacked", ""),
      bars("col", "clustered", "-20").replace('<c:grouping val="clustered"/>', ""),
    ]);
    const said = (raw: Raw) => {
      const { horizontal, stacked } = raw.zh.blocks[0].chart;
      return [horizontal, stacked];
    };
    expect(back.pages.map(said)).toEqual([
      [true, undefined],
      [undefined, true],
      [true, true],
      [undefined, "percent"],
      [true, "percent"],
      [undefined, true],
      [true, true],
      [undefined, undefined],
    ]);
    expect(noted(back)).toEqual(
      [6, 7, 8].map(n => `第 ${n} 页里的「图」这张图表里的柱子之间的重叠或间隔没搬`),
    );
    const again = importAgain(back);
    expect(noted(again)).toEqual([]);
    expect(again.pages.map(raw => raw.zh.blocks[0].chart)).toEqual(
      back.pages.map(raw => raw.zh.blocks[0].chart),
    );
  });

  test("网格线：颜色照原稿，没写的用 PowerPoint 默认的灰；次要的、类别轴上的、虚的、粗的点名", () => {
    const axes = (value: string, category = "") =>
      QUIET.replace(/(<c:valAx>.*?<c:delete val="0"\/>)/, `$1${value}`).replace(
        '<c:delete val="0"/>',
        `<c:delete val="0"/>${category}`,
      );
    const lines = (tag: string, look = "") =>
        `<c:${tag}>${look && `<c:spPr>${look}</c:spPr>`}</c:${tag}>`,
      thin = `<a:ln w="9525">${scheme("accent2")}</a:ln>`;
    const cases: readonly (readonly [
      axes: string,
      grid: string | undefined,
      said: string | null,
    ])[] = [
      [axes(""), undefined, null],
      [axes(lines("majorGridlines")), "#898989", null],
      [axes(lines("majorGridlines", thin)), "#accent2", null],
      [axes(lines("majorGridlines", "<a:ln><a:noFill/></a:ln>")), undefined, null],
      [
        axes(lines("majorGridlines", thin.replace("9525", "25400"))),
        "#accent2",
        "网格线的粗细和虚线",
      ],
      [
        axes(lines("majorGridlines", thin.replace("</a:ln>", '<a:prstDash val="dash"/></a:ln>'))),
        "#accent2",
        "网格线的粗细和虚线",
      ],
      [axes(lines("majorGridlines") + lines("minorGridlines")), "#898989", "次要网格线"],
      [axes("", lines("majorGridlines")), undefined, "类别轴上的网格线"],
    ];
    const back = charts(
      cases.map(([axis]) =>
        chartPart(
          `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${two}</c:barChart>${axis}`,
          TITLED,
        ),
      ),
    );
    expect(back.pages.map(raw => raw.zh.blocks[0].chart.axes?.y?.grid)).toEqual(
      cases.map(([, color]) => color),
    );
    expect(noted(back)).toEqual(
      cases.flatMap(([, , said], k) =>
        said ? [`第 ${k + 1} 页里的「图」这张图表里的${said}没搬`] : [],
      ),
    );
    expect(noted(importAgain(back))).toEqual([]);
  });

  test("手写的图表和表格样式：转成 PPTX、导进来、再转一遍，两份对得上", () => {
    const data = {
        table: [
          ["", "直营", "加盟"],
          ["一季度", 8, -3],
          ["二季度", 9, 4],
        ],
      },
      at = [40, 40, 400, 240],
      st = "11pt, #tx1";
    const [zh] = same(
      page([
        {
          chart: {
            type: "bar",
            horizontal: true,
            stacked: true,
            data,
            series: [{ value: "直营", labels: { position: "outside" } }, "加盟"],
            axes: { y: { grid: true } },
          },
          bbox: at,
          st,
        },
        {
          chart: {
            type: "column",
            stacked: "percent",
            data,
            axes: { y: { grid: "#40accent1", show: false } },
          },
          bbox: at,
          st,
        },
        {
          chart: {
            type: "line",
            data,
            series: [
              { value: "直营", marker: true },
              {
                value: "加盟",
                fill: "#FF0000",
                marker: { symbol: "diamond", size: 9, fill: "#bg1", stroke: "none" },
              },
            ],
          },
          bbox: at,
          st,
        },
        {
          table: [
            ["城市", "新店"],
            ["上海", "4"],
          ],
          bbox: [40, 300, 300, 60],
          col_widths: [200, 100],
          row_heights: [30, 30],
          st,
          table_style: {
            all: { bw_inside_h: 1, stroke: "#tx2" },
            first_row: { fill: "#accent1", st: "bold, #bg1" },
          },
        },
      ]),
    );
    expect(zh!.blocks[0].chart).toMatchObject({
      horizontal: true,
      stacked: true,
      axes: { y: { grid: "#D9D9D9" } },
    });
    expect(zh!.blocks[1].chart).toMatchObject({
      stacked: "percent",
      axes: { y: { grid: "#40accent1", show: false } },
    });
    expect(zh!.blocks[2].chart.series).toEqual([
      { value: "直营", marker: true },
      {
        value: "加盟",
        fill: "#FF0000",
        marker: { symbol: "diamond", size: 9, fill: "#bg1", stroke: "none" },
      },
    ]);
  });
});

describe("翻页效果和逐项出现", () => {
  const paged = (blocks: Raw[], effect?: string): Raw => ({
    blocks,
    ...(effect ? { transition: { effect } } : {}),
  });
  const at = (k: number) => [10 + k * 110, 10, 100, 60];

  test("画一遍、导入、再画一遍：三种翻页效果；第几下、怎么出来、一段一段出来", () => {
    const [first] = same({
      ...page([]),
      panels: [
        paged(
          [
            { rect: "", bbox: at(0), fill: "#accent1", step: 1, enter: "fly-left" },
            {
              tbox: [{ text: "第一条" }, { text: "" }, { text: "第二条" }],
              bbox: at(1),
              step: 2,
              build: "paragraph",
            },
            { rect: "", bbox: at(2), fill: "#accent2", step: 3, enter: "zoom" },
            {
              rect: "甲\n乙",
              bbox: at(3),
              fill: "#accent3",
              step: 4,
              enter: "wipe-top",
              build: "paragraph",
            },
            {
              group: [{ rect: "", bbox: [0, 0, 40, 40], fill: "#accent1" }],
              local_coord: true,
              bbox: at(4),
              step: 6,
              enter: "appear",
            },
            { tbox: "一直在", bbox: at(5) },
          ],
          "fade",
        ),
        paged([{ rect: "", bbox: at(0), fill: "#accent1" }], "push"),
        paged([{ rect: "", bbox: at(1), fill: "#accent1" }], "morph"),
      ],
    });
    expect(first!.blocks.map(({ step, enter, build }: Raw) => [step, enter, build])).toEqual([
      [1, "fly-left", undefined],
      [2, undefined, "paragraph"],
      [3, "zoom", undefined],
      [4, "wipe-top", "paragraph"],
      [6, "appear", undefined],
      [undefined, undefined, undefined],
    ]);
  });

  test("PowerPoint 里对不上的：没有的翻页效果、自动开始、退出和强调、别的进场动画、组里的块、次序对不上的段落，逐条点名", () => {
    let id = 100;
    const effect = (spid: number, node: string, preset = 10, kind = "entr", range = "") =>
      `<p:par><p:cTn id="${++id}" presetID="${preset}" presetClass="${kind}" presetSubtype="0" nodeType="${node}"><p:childTnLst><p:set><p:cBhvr><p:cTn id="${++id}"/><p:tgtEl><p:spTgt spid="${spid}">${range && `<p:txEl><p:pRg st="${range}" end="${range}"/></p:txEl>`}</p:spTgt></p:tgtEl></p:cBhvr></p:set></p:childTnLst></p:cTn></p:par>`;
    const click = (...effects: string[]) =>
      `<p:par><p:cTn id="${++id}"><p:childTnLst><p:par><p:cTn id="${++id}"><p:childTnLst>${effects.join("")}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
    const timing = `<p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>${[
      click(effect(2, "afterEffect")),
      click(effect(3, "clickEffect", 1, "exit")),
      click(effect(3, "clickEffect", 31), effect(4, "afterEffect", 1)),
      click(effect(11, "clickEffect")),
      click(effect(5, "clickEffect", 1, "entr", "1")),
      click(effect(5, "clickEffect", 1, "entr", "0")),
      click(effect(6, "clickEffect", 1)),
    ].join("")}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="一组"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${xfrm([0, 300, 100, 80])}</p:grpSpPr>${box(11, "组里的", [0, 0, 50, 40])}</p:grpSp>`;
    const back = made([
      {
        shapes: [
          box(2, "自己来的", [0, 0, 50, 20]),
          box(3, "换一种", [0, 30, 50, 20]),
          box(4, "跟着来", [0, 60, 50, 20]),
          box(5, "倒着来", [0, 90, 50, 40], "EEEEEE", words("甲") + words("乙")),
          box(6, "末一个", [0, 140, 50, 20]),
          group,
        ].join(""),
        tail: `<p:transition advTm="3000"><p:wipe/></p:transition>${timing}`,
      },
    ]);
    expect(back.pages[0]!.transition).toBeUndefined();
    expect(
      back.pages[0]!.zh.blocks.map(({ id: name, step, enter, build }: Raw) => [
        name,
        step,
        enter,
        build,
      ]),
    ).toEqual([
      ["b2", undefined, undefined, undefined],
      ["b3", 1, undefined, undefined],
      ["b4", 1, "appear", undefined],
      ["b5", 2, "appear", undefined],
      ["b6", 3, "appear", undefined],
      ["b10", undefined, undefined, undefined],
    ]);
    for (const said of [
      "翻页效果「wipe」没有对应的，没搬",
      "到时间自动翻页的设置没搬",
      "一进页就自己动的动画没搬",
      "强调、退出、沿路径走这几类动画没搬",
      "一个接一个自动出来的，搬成了点一下一起出来",
      "「换一种」出来的动画没有对应的，换成了淡入",
      "「组里的」在组里，组里的块不能单独出来",
      "「倒着来」一段一段出来的次序对不上，搬成了整块一起出来",
    ])
      expect(back.out).toContain(said);
  });
});

const noted = (back: Imported) =>
  back.out
    .split("\n")
    .filter(line => line.startsWith("  注意，"))
    .map(line => line.slice("  注意，".length));
const PLAIN = join(REPO, "src", "pptx", "pptx-defaults", "default.pptx");
const GREEN = '<a:solidFill><a:srgbClr val="00AA00"/></a:solidFill>';
const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const SHADOW =
  '<a:outerShdw blurRad="50800" dist="38100" dir="2700000"><a:srgbClr val="000000"/></a:outerShdw>';
const spot = (k: number) => [10 + (k % 6) * 110, 10 + Math.floor(k / 6) * 60, 100, 50];
const looks = (look: string) => (id: number, name: string, at: readonly number[]) =>
  sp(id, name, `${xfrm(at)}${RECT}${GREEN}${look}`);
const says =
  (paragraph: string, body = "<a:bodyPr/><a:lstStyle/>") =>
  (id: number, name: string, at: readonly number[]) =>
    box(id, name, at, "00AA00", `${body}${paragraph}`);
const written = (attributes: string, inside = "") =>
  `<a:p><a:r><a:rPr lang="zh-CN"${attributes}>${inside}</a:rPr><a:t>字</a:t></a:r></a:p>`;
const photo =
  (blip: string, look = "") =>
  (id: number, name: string, at: readonly number[]) =>
    picture(id, name, at, "rId9")
      .replace('r:embed="rId9"/>', `r:embed="rId9">${blip}</a:blip>`)
      .replace("</p:spPr>", `${look}</p:spPr>`);
type Case = readonly [
  name: string,
  draw: (id: number, name: string, at: readonly number[]) => string,
  said: string | null,
];
const listOut = (cases: readonly Case[]) => {
  const back = made(
    [
      {
        shapes: cases.map(([name, draw], k) => draw(k + 2, name, spot(k))).join(""),
        rels: rel("rId9", "image", "../media/dot.png"),
      },
    ],
    new Uint8Array(readFileSync(PLAIN)),
    { "ppt/media/dot.png": PNG },
    '<Override PartName="/ppt/media/dot.png" ContentType="image/png"/>',
  );
  expect(noted(back).sort()).toEqual(
    cases
      .flatMap(([name, , said]) => (said === null ? [] : [`第 1 页里的「${name}」的${said}没搬`]))
      .sort(),
  );
  return back;
};

describe("原稿里的东西，要么搬过来，要么在清单里点名", () => {
  test("字、形状、图片上每一样 forge 画不出来的都点名，说清是哪一块的哪一样；画得出来的不出声", () => {
    const cases: readonly Case[] = [
      [
        "高亮",
        says(written("", '<a:highlight><a:srgbClr val="FFFF00"/></a:highlight>')),
        "字的高亮底色",
      ],
      ["小型大写", says(written(' cap="small"')), "小型大写"],
      [
        "空心字",
        says(
          written(
            "",
            '<a:ln w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln><a:noFill/>',
          ),
        ),
        "字的描边",
      ],
      [
        "发光的字",
        says(
          written(
            "",
            '<a:effectLst><a:glow rad="63500"><a:srgbClr val="FF0000"/></a:glow></a:effectLst>',
          ),
        ),
        "字的发光",
      ],
      [
        "渐变的字",
        says(
          written(
            "",
            '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>',
          ),
        ),
        "字的渐变色（只留了第一种颜色）",
      ],
      ["波浪线", says(written(' u="wavy" strike="dblStrike"')), "下划线的样式、双删除线"],
      ["转过的字", says(words("字"), '<a:bodyPr rot="5400000"/><a:lstStyle/>'), "字单独转过的角度"],
      [
        "弯的字",
        says(
          words("字"),
          '<a:bodyPr><a:prstTxWarp prst="textArchUp"><a:avLst/></a:prstTxWarp></a:bodyPr><a:lstStyle/>',
        ),
        "弯曲的艺术字",
      ],
      [
        "制表位",
        says(
          '<a:p><a:pPr><a:tabLst><a:tab pos="1828800" algn="l"/></a:tabLst></a:pPr><a:r><a:rPr lang="zh-CN"/><a:t>甲\t乙</a:t></a:r></a:p>',
        ),
        "制表位",
      ],
      [
        "没用上的制表位",
        says(
          '<a:p><a:pPr><a:tabLst><a:tab pos="1828800" algn="l"/></a:tabLst></a:pPr><a:r><a:rPr lang="zh-CN"/><a:t>甲乙</a:t></a:r></a:p>',
        ),
        null,
      ],
      [
        "日期",
        says(
          '<a:p><a:fld id="{B1}" type="datetime1"><a:rPr lang="zh-CN"/><a:t>2026/12/25</a:t></a:fld></a:p>',
        ),
        "会自己更新的日期（写成了现在存着的那个日期）",
      ],
      [
        "立体",
        looks(
          '<a:scene3d><a:camera prst="isometricTopUp"/><a:lightRig rig="threePt" dir="t"/></a:scene3d><a:sp3d extrusionH="76200"/>',
        ),
        "立体效果",
      ],
      [
        "平的",
        looks(
          '<a:effectLst/><a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></a:scene3d>',
        ),
        null,
      ],
      [
        "发光",
        looks(
          `<a:effectLst><a:glow rad="63500"><a:srgbClr val="FF0000"/></a:glow><a:softEdge rad="12700"/>${SHADOW}</a:effectLst>`,
        ),
        "发光、柔化边缘",
      ],
      [
        "斜的阴影",
        looks(`<a:effectLst>${SHADOW.replace("dist=", 'kx="-1200000" dist=')}</a:effectLst>`),
        "阴影的缩放和倾斜",
      ],
      [
        "双线框",
        looks(
          '<a:ln w="38100" cmpd="dbl"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:prstDash val="lgDashDot"/></a:ln>',
        ),
        "双线、粗细线这类边线、虚线的长短样式",
      ],
      ["灰的图", photo("<a:grayscl/>"), "灰度"],
      [
        "双色的图",
        photo('<a:duotone><a:srgbClr val="000000"/><a:srgbClr val="FFCC00"/></a:duotone>'),
        "双色调",
      ],
      ["有影子的图", photo("", `<a:effectLst>${SHADOW}</a:effectLst>`), "阴影"],
      ["半透明的图", photo('<a:alphaModFix amt="50000"/>'), null],
    ];
    const back = listOut(cases);
    expect(back.out).toContain("每一块都在，有 17 处和原稿不一样，清单里一条一条写了");
  });

  test("写在线上的字搬成同一个位置的文字框；空心字用描边的颜色，没有描边的看不见；颜色照系统的名字认", () => {
    const back = listOut([
      [
        "线",
        (id, name) =>
          sp(
            id,
            name,
            `${xfrm([10, 10, 200, 40])}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="12700">${GREEN}</a:ln>`,
            words("写在线上"),
          ),
        null,
      ],
      [
        "只有字的线",
        (id, name) =>
          sp(
            id,
            name,
            `${xfrm([10, 60, 200, 40])}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`,
            words("没画线"),
          ),
        null,
      ],
      [
        "空心",
        (id, name) =>
          box(
            id,
            name,
            [10, 110, 100, 40],
            "00AA00",
            written(
              "",
              '<a:ln><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln><a:noFill/>',
            ),
          ),
        "字的描边",
      ],
      [
        "透明",
        (id, name) => box(id, name, [10, 160, 100, 40], "00AA00", written("", "<a:noFill/>")),
        null,
      ],
      [
        "海绿",
        (id, name) =>
          sp(
            id,
            name,
            `${xfrm([10, 210, 100, 40])}${RECT}<a:solidFill><a:prstClr val="medSeaGreen"/></a:solidFill>`,
          ),
        null,
      ],
    ]);
    const blocks = back.pages[0]!.zh.blocks as Raw[];
    expect(blocks[0]).toMatchObject({ id: "b2", line: "0,0->200,40", bbox: [10, 10, 200, 40] });
    expect(blocks[1]).toMatchObject({ id: "b2_2", tbox: "写在线上", bbox: [10, 10, 200, 40] });
    expect(blocks[2]).toMatchObject({ tbox: "没画线", bbox: [10, 60, 200, 40] });
    expect(blocks[3]!.st).toContain("#FF0000");
    expect(blocks[4]!.st).toContain("#00FFFFFF");
    expect(blocks[5]!.fill).toBe("#3CB371");
    expect(shapes(exportDeck(back.dir).slides[0]!).map(text).filter(Boolean)).toEqual([
      "写在线上",
      "没画线",
      "字",
      "字",
    ]);
  });

  test("没写字却涂了底色的占位符、自己换过主题色的页、按上沿对齐的大小字：都点名；什么都没有的空占位符不出声", () => {
    const holder = (id: number, name: string, look: string) =>
      sp(id, name, look, "<a:p/>", `<p:ph type="body" idx="${id}"/>`);
    const back = made([
      {
        shapes:
          holder(2, "灰底", `${xfrm([10, 10, 100, 50])}${GREEN}`) +
          holder(3, "空的", "") +
          says('<a:p><a:pPr fontAlgn="t"/><a:r><a:rPr lang="zh-CN"/><a:t>字</a:t></a:r></a:p>')(
            4,
            "对齐",
            [10, 80, 100, 50],
          ),
        layout: 2,
        rels: rel("rId8", "themeOverride", "../theme/theme1.xml"),
      },
    ]);
    expect(noted(back)).toEqual([
      "第 1 页：这一页自己换过一套主题色，没搬，颜色照整份稿子的",
      "第 1 页里的「灰底」是没写字的占位符，它的底色和边线没搬",
      "第 1 页里的「对齐」的大小字在一行里的上下对齐没搬",
    ]);
  });

  test("导入认不出的设置，写在哪一层都点名，不会悄悄没掉", () => {
    const [attribute, element] = [' mystery="1"', "<a:riddle/>"],
      both = "「mystery」这项设置、「riddle」这项设置";
    const inject =
      (from: string, to: string) => (id: number, name: string, at: readonly number[]) => {
        const before = box(
            id,
            name,
            at,
            "00AA00",
            `<a:bodyPr></a:bodyPr><a:lstStyle/><a:p><a:pPr></a:pPr><a:r><a:rPr lang="zh-CN"></a:rPr><a:t>字</a:t></a:r></a:p>`,
          ),
          after = before.replace(from, to);
        expect(after).not.toBe(before);
        return after;
      };
    listOut([
      ["样子", inject("<p:spPr>", `<p:spPr${attribute}>${element}`), both],
      ["填充", inject("<a:solidFill>", `<a:solidFill${attribute}>${element}`), both],
      [
        "颜色",
        inject(
          '<a:srgbClr val="00AA00"/>',
          `<a:srgbClr val="00AA00"${attribute}>${element}</a:srgbClr>`,
        ),
        both,
      ],
      ["边线", inject("</p:spPr>", `<a:ln${attribute}>${GREEN}${element}</a:ln></p:spPr>`), both],
      ["文字框", inject("<a:bodyPr>", `<a:bodyPr${attribute}>${element}`), both],
      ["段落", inject("<a:pPr>", `<a:pPr${attribute}>${element}`), both],
      ["写法", inject('<a:rPr lang="zh-CN">', `<a:rPr lang="zh-CN"${attribute}>${element}`), both],
    ]);
  });

  test("图表：炸开的块、画不出的标记点、别的认不出的都点名；普通的图表不出声；标记点照原稿搬", () => {
    const pie = (inside = "") =>
      `<c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/>${inside}${strings("cat", ["甲", "乙"])}${numbers("val", ["3", "1"])}</c:ser></c:pieChart>`;
    const line = (inside: string, tail = "") =>
      `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/><c:ser><c:idx val="0"/>${inside}${strings("cat", ["甲", "乙"])}${numbers("val", ["3", "1"])}</c:ser>${tail}<c:axId val="1"/><c:axId val="2"/></c:lineChart>${AXES.replace("<c:majorGridlines/>", "").replaceAll('<c:delete val="0"/>', '<c:delete val="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/>')}`;
    const none = '<c:autoTitleDeleted val="1"/>',
      bare = '<c:marker><c:symbol val="none"/></c:marker>';
    const sign = (inside: string) => `<c:marker>${inside}</c:marker>`,
      dotted = (inside: string) =>
        `<c:dPt><c:idx val="0"/>${sign(inside)}<c:bubble3D val="0"/></c:dPt>`;
    const cases: readonly (readonly [plot: string, said: string | null, marker?: unknown])[] = [
      [pie(), null],
      [pie('<c:explosion val="25"/>'), "炸开的块"],
      [pie('<c:dPt><c:idx val="0"/><c:explosion val="25"/></c:dPt>'), "炸开的块"],
      [line(bare, '<c:marker val="1"/>'), null],
      [line("", '<c:marker val="1"/>'), null, { symbol: "diamond" }],
      [line(sign('<c:symbol val="circle"/>')), null, true],
      [
        line(
          sign(
            `<c:symbol val="square"/><c:size val="9"/><c:spPr>${scheme("bg1")}<a:ln w="9525"><a:noFill/></a:ln></c:spPr>`,
          ),
        ),
        null,
        { symbol: "square", size: 9, fill: "#bg1", stroke: "none" },
      ],
      [line(sign('<c:symbol val="picture"/>')), "用图片做的标记点（画成了圆点）", true],
      [
        line(
          sign(
            `<c:symbol val="circle"/><c:spPr><a:ln w="28575">${scheme("accent1")}</a:ln></c:spPr>`,
          ),
        ),
        "标记点边线的粗细和虚线",
        true,
      ],
      [line(sign('<c:symbol val="circle"/>') + dotted('<c:symbol val="circle"/>')), null, true],
      [
        line(sign('<c:symbol val="circle"/>') + dotted('<c:symbol val="star"/>')),
        "单独改过的标记点",
        true,
      ],
      [line(`${bare}<c:riddle/>`), "「riddle」这项设置"],
    ];
    const back = charts(cases.map(([plot]) => chartPart(plot, none)));
    expect(back.pages.map(raw => raw.zh.blocks[0].chart.series?.[0].marker)).toEqual(
      cases.map(([, , marker]) => marker),
    );
    expect(noted(back)).toEqual(
      cases.flatMap(([, said], k) =>
        said === null ? [] : [`第 ${k + 1} 页里的「图」这张图表里的${said}没搬`],
      ),
    );
  });

  test("母版和版式上的也点名，「每一块都搬过来了」只在哪儿都没有差别时才说", () => {
    const glowing =
      '<a:effectLst><a:glow rad="63500"><a:srgbClr val="FF0000"/></a:glow></a:effectLst>';
    const plain = new Uint8Array(readFileSync(PLAIN)),
      shapesOn = [{ shapes: box(2, "甲", [10, 20, 100, 50]) }];
    expect(made(shapesOn, plain).out).toContain("搬了 1 页。每一块都搬过来了");
    const back = made(
      shapesOn,
      editTemplate(plain, {
        "ppt/slideMasters/slideMaster1.xml": xml =>
          xml.replace("</p:spTree>", `${looks(glowing)(90, "角标", [600, 10, 50, 50])}</p:spTree>`),
      }),
    );
    expect(back.out).toContain("注意，模板母版里的「角标」的发光没搬");
    expect(back.out).not.toContain("每一块都搬过来了");
  });
});

const MORPH = `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159"><p:transition spd="slow"><p159:morph option="byObject"/></p:transition></mc:Choice><mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>`;
const round = (id: number, name: string, at: readonly number[]) =>
  box(id, name, at, "0000AA").replace('prst="rect"', 'prst="ellipse"');
const everyId = (blocks: Raw[]): string[] => blocks.flatMap(b => [b.id, ...everyId(b.group ?? [])]);
const grouped = (id: number, name: string, inside: string) =>
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${xfrm([300, 300, 100, 80])}</p:grpSpPr>${inside}</p:grpSp>`;

describe("块的编号和平滑切换", () => {
  test("编号整份稿不重：几页用了同样的形状编号、组里的块、铺底的图也一样", () => {
    const page = {
      shapes: box(2, "甲", [0, 0, 50, 40]) + grouped(3, "组", box(2, "里面", [0, 0, 50, 40])),
      bg: '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rId9"/><a:stretch/></a:blipFill><a:effectLst/></p:bgPr></p:bg>',
      rels: rel("rId9", "image", "../media/dot.png"),
    };
    const ids = made([page, page, page]).pages.flatMap(raw => everyId(raw.zh.blocks));
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
  });

  test("平滑切换的页：名字和种类都一样的配成一对，形状编号换过也不会配错；转出的 PPTX 里方块配方块、圆配圆", () => {
    const back = made([
      { shapes: box(2, "Box", [10, 10, 60, 60]) + round(3, "Circle", [100, 10, 60, 60]) },
      {
        shapes: round(2, "Circle", [300, 10, 60, 60]) + box(3, "Box", [400, 10, 60, 60]),
        tail: MORPH,
      },
      { shapes: box(9, "Box", [500, 10, 60, 60]), tail: MORPH },
    ]);
    const kinds = (n: number) =>
      Object.fromEntries(
        back.pages[n]!.zh.blocks.map((b: Raw) => [b.id, b.ellipse === undefined ? "方" : "圆"]),
      );
    expect(kinds(1)).toEqual(kinds(0));
    expect(Object.keys(kinds(0))).toHaveLength(2);
    expect(kinds(0)).toMatchObject(kinds(2));
    expect(back.out).not.toContain("对不上号");
    const drawnAs = exportDeck(back.dir).slides.map(root =>
      Object.fromEntries(
        shapes(root).map(shape => [
          findAll(shape, "p:nvSpPr/p:cNvPr")[0]!.getAttribute("name"),
          findAll(shape, "p:spPr/a:prstGeom")[0]!.getAttribute("prst"),
        ]),
      ),
    );
    expect(Object.keys(drawnAs[0]!).every(name => name.startsWith("!!"))).toBe(true);
    expect(drawnAs[1]).toEqual(drawnAs[0]!);
    expect(drawnAs[0]).toMatchObject(drawnAs[2]!);
  });

  test("!! 开头的名字不看种类；重名的按先后配；组整个配；名字一样种类不一样的、不是平滑切换的不配", () => {
    const first = {
      shapes:
        box(2, "!!主角", [0, 0, 50, 40]) +
        box(3, "点", [0, 50, 10, 10]) +
        box(4, "点", [20, 50, 10, 10]) +
        box(5, "变", [0, 100, 50, 40]) +
        grouped(6, "组", box(7, "里面", [0, 0, 50, 40])),
    };
    const second = {
      shapes:
        grouped(12, "组", box(17, "里面", [0, 0, 50, 40])) +
        round(13, "!!主角", [200, 0, 50, 40]) +
        box(14, "点", [200, 50, 10, 10]) +
        box(15, "点", [220, 50, 10, 10]) +
        round(16, "变", [200, 100, 50, 40]),
    };
    const back = made([first, { ...second, tail: MORPH }, second]);
    const [a, b, c] = back.pages.map(page => page.zh.blocks as Raw[]);
    const [lead, one, two, changed, group] = a!.map(block => block.id);
    expect(b!.map(block => block.id)).toEqual([group, lead, one, two, expect.anything()]);
    expect(everyId(b!)).toContain(everyId(a!).at(-1)!);
    expect(b![4]!.id).not.toBe(changed);
    const before = new Set([...everyId(a!), ...everyId(b!)]);
    expect(everyId(c!).filter(id => before.has(id))).toEqual([]);
    expect(back.out.match(/对不上号.*/g)).toEqual([
      "对不上号，会淡出淡入：上一页的「变」，这一页的「变」。想让哪两块连着动，把它们的 id 写成一样",
    ]);
  });

  test("平滑切换的页多出来的、少掉的只在一边，不算对不上；中间隔着隐藏页，和放映时的上一页配", () => {
    const back = made([
      { shapes: box(2, "留", [0, 0, 50, 40]) },
      { shapes: box(2, "藏", [0, 0, 50, 40]), attrs: ' show="0"' },
      { shapes: box(5, "留", [100, 0, 50, 40]) + box(6, "新来的", [200, 0, 50, 40]), tail: MORPH },
    ]);
    expect(back.pages[2]!.zh.blocks[0].id).toBe(back.pages[0]!.zh.blocks[0].id);
    expect(back.out).not.toContain("对不上号");
  });
});

describe("new --from 把一份 PPTX 变成稿子", () => {
  test("画布、版式、隐藏页、讲稿、底色、不显示母版、页的顺序都带过来，PPTX 留在稿子里当外壳，没有示范页", () => {
    const back = made([
      { shapes: box(2, "甲", [10, 20, 100, 50]), layout: 6, notes: ["先说结论", "再说原因"] },
      {
        shapes: box(2, "乙", [10, 20, 100, 50]),
        attrs: ' show="0" showMasterSp="0"',
        bg: '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>',
      },
    ]);
    expect(back.files).toEqual(["01-page.forge", "02-page-2.forge"]);
    expect(back.pages[0]).toEqual({
      layout: BRAND,
      zh: {
        blocks: [{ id: "b2", rect: "", bbox: [10, 20, 100, 50], fill: "#00AA00" }],
        notes: [{ text: "先说结论\n再说原因" }],
      },
    });
    expect(back.pages[1]).toEqual({
      layout: "Blank",
      hidden: true,
      master: false,
      bg_color: "#accent1",
      zh: { blocks: [{ id: "b2_2", rect: "", bbox: [10, 20, 100, 50], fill: "#00AA00" }] },
    });
    const deck = JSON.parse(readFileSync(join(back.dir, "deck.forge"), "utf8"));
    expect([
      deck.width,
      deck.height,
      deck.langs,
      deck.transition,
      deck.st,
      deck.styles,
      deck.guides,
    ]).toEqual([720, 405, ["zh"], undefined, undefined, undefined, undefined]);
    expect(deck.master.zh.map((b: Raw) => b.from)).toEqual([30]);
    expect(JSON.parse(readFileSync(join(back.dir, "deck.json"), "utf8"))).toEqual({
      title: "稿子",
      pptx: { template: "assets/tpl/原稿.pptx" },
    });
    expect(existsSync(join(back.dir, "index.html"))).toBe(true);
    expect(readdirSync(join(back.dir, "assets")).sort()).toEqual(["master", "tpl"]);
    expect(spawn(["git", "status", "--porcelain"], back.dir).out).toBe("");
    expect(back.out).toContain(
      "搬了 2 页，其中 1 页是隐藏的。每一块都在，有 3 处和原稿不一样，清单里一条一条写了",
    );
    expect(back.out).toContain(
      "原件 2 个：版式「Section Header」的「grid」（表格）、版式「Section Header」的「vector」（空的 emf 图片）",
    );
    expect(back.out).toContain("第 1 页：搬了 1 块，有讲稿");
    expect(shapes(exportDeck(back.dir).slides[0]!)).toHaveLength(1);
  });

  test("两个母版：页面认对自己的版式，第二个母版上的主题色写成色值", () => {
    const accent = box(2, "色", [10, 20, 100, 50]).replace(
      '<a:srgbClr val="00AA00"/>',
      '<a:schemeClr val="accent1"/>',
    );
    const back = made(
      [
        { shapes: accent, layout: 13 },
        { shapes: accent, layout: 7 },
      ],
      twoMasters(),
    );
    expect(back.pages.map(page => [page.layout, page.zh.blocks[0].fill])).toEqual([
      [NIGHT, "#FF00FF"],
      ["Blank", "#accent1"],
    ]);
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
    expect(back.out).toContain("没搬：第 2 页的「矢量图」，空的 emf 图片");
    const blocks = back.pages[1]!.zh.blocks as Raw[];
    expect(blocks.map(b => [b.rect, b.bbox, b.for])).toEqual([
      ["", [10, 20, 100, 50], undefined],
      ["SmartArt「组织架构」没搬过来", [100, 100, 300, 200], ["internal"]],
      ["空的 emf 图片「矢量图」没搬过来", [420, 100, 80, 60], ["internal"]],
      ["", [10, 320, 100, 50], undefined],
    ]);
    expect(blocks[1]).toMatchObject({ dash: "dashed", stroke: "#999999" });
    expect(shapes(exportDeck(back.dir, "internal").slides[1]!).map(text)).toEqual([
      "",
      "SmartArt「组织架构」没搬过来",
      "空的 emf 图片「矢量图」没搬过来",
      "",
    ]);
    expect(shapes(exportDeck(back.dir, "external").slides[1]!).map(text)).toEqual(["", ""]);
    const final = spawn([process.execPath, FORGE_CLI, "build", "--final", back.dir], back.dir);
    expect(final.code).toBe(0);
    const page = readdirSync(back.dir).find(
      name => name.endsWith(".html") && name !== "index.html",
    )!;
    expect(readFileSync(join(back.dir, page), "utf8")).not.toContain("没搬过来");
    expect(readFileSync(join(back.dir, "index.html"), "utf8")).toContain(
      "SmartArt「组织架构」没搬过来",
    );
  });

  test("组里有一块读不了：组照样是组，只有那一块换成虚线框", () => {
    const inner = `${box(11, "左", [0, 0, 50, 40])}${picture(12, "矢量图", [60, 0, 40, 40], "rId9")}`;
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="组"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1270000" y="1270000"/><a:ext cx="2540000" cy="1016000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="508000"/></a:xfrm></p:grpSpPr>${inner}</p:grpSp>`;
    const [page] = made([{ shapes: group, rels: rel("rId9", "image", "../media/old.emf") }]).pages;
    expect(page!.zh.blocks).toHaveLength(1);
    expect(page!.zh.blocks[0]).toMatchObject({
      id: "b10",
      local_coord: true,
      bbox: [100, 100, 200, 80],
      group: [
        { id: "b11", bbox: [0, 0, 100, 80] },
        { id: "b12", bbox: [120, 0, 80, 80], for: ["internal"] },
      ],
    });
  });

  test("第二个母版换了正文字体：那几页写出字体名；这一页把深浅对调：颜色写成定死的，底色跟着换", () => {
    const template = editTemplate(twoMasters(), {
      "ppt/theme/theme2.xml": xml =>
        xml.replace(/(<a:minorFont><a:latin typeface=")[^"]*/, "$1Georgia"),
      "ppt/slideMasters/slideMaster1.xml": xml =>
        xml.replace(
          /<p:bg>.*?<\/p:bg>/s,
          '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>',
        ),
    });
    const say = sp(
      2,
      "字",
      `${xfrm([10, 10, 100, 40])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
      words("字"),
      "",
      ' txBox="1"',
    );
    const swapped = `<a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" ${["accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].map(name => `${name}="${name}"`).join(" ")}/>`;
    const back = made(
      [{ shapes: say, layout: 13 }, { shapes: say }, { shapes: say, colors: swapped }],
      template,
    );
    expect(back.pages.map(page => [page.bg_color, page.zh.blocks[0].st])).toEqual([
      [undefined, "18pt, #FFFFFF, lt:Georgia"],
      [undefined, "18pt, #tx1"],
      ["#000000", "18pt, #FFFFFF"],
    ]);
    expect(back.out).toContain("第 3 页把主题色换了用法");
  });

  test("用图片填充的形状、裁成别的形状的图：图还在，字还在；铺成砖的图点名", () => {
    const look = (at: readonly number[], geometry: string, inside: string) =>
      `${xfrm(at)}${geometry}<a:blipFill><a:blip r:embed="rId9"/>${inside}</a:blipFill>`;
    const preset = (name: string) => `<a:prstGeom prst="${name}"><a:avLst/></a:prstGeom>`;
    const cut = picture(5, "六边形的图", [300, 10, 80, 60], "rId9").replace(
      'prst="rect"',
      'prst="hexagon"',
    );
    const back = made([
      {
        shapes: [
          sp(
            2,
            "照片框",
            look(
              [10, 10, 100, 50],
              preset("rect"),
              '<a:stretch><a:fillRect l="-50000" r="-50000"/></a:stretch>',
            ),
          ),
          sp(
            3,
            "带字的",
            look([120, 10, 100, 50], preset("ellipse"), "<a:stretch><a:fillRect/></a:stretch>"),
            words("看图"),
          ),
          sp(4, "砖", look([10, 80, 100, 50], preset("rect"), "<a:tile/>")),
          cut,
        ].join(""),
        rels: rel("rId9", "image", "../media/dot.png"),
      },
    ]);
    const image = expect.stringMatching(/^assets\/pages\//);
    expect(back.pages[0]!.zh.blocks).toEqual([
      { id: "b2", image, bbox: [-40, 10, 200, 50], clip: { rect: "", bbox: [10, 10, 100, 50] } },
      {
        id: "b3",
        image,
        bbox: [120, 10, 100, 50],
        clip: { ellipse: "", bbox: [120, 10, 100, 50] },
      },
      { id: "b3_2", ellipse: "看图", bbox: [120, 10, 100, 50], st: "18pt, #tx1" },
      { id: "b4", rect: "", bbox: [10, 80, 100, 50] },
      {
        id: "b5",
        image,
        bbox: [300, 10, 80, 60],
        clip: { path: expect.stringMatching(/^M/), bbox: [300, 10, 80, 60] },
      },
    ]);
    expect(back.out).toContain("「砖」用图片填充，填充没搬");
    expect(back.out).not.toContain("「照片框」");
    expect(findAll(shapes(exportDeck(back.dir).slides[0]!)[4]!, "p:spPr/a:custGeom")).toHaveLength(
      1,
    );
  });

  test("新式图表、视频、点了会跳转的形状、两个形状用了同一个编号", () => {
    const choice = `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:cx1="http://schemas.microsoft.com/office/drawing/2015/9/8/chartex"><mc:Choice Requires="cx1">${frame(5, "瀑布", [100, 100, 200, 80], "http://schemas.microsoft.com/office/drawing/2014/chartex")}</mc:Choice><mc:Fallback>${box(5, "瀑布", [100, 100, 200, 80], "EEEEEE", words("这个版本不支持"))}</mc:Fallback></mc:AlternateContent>`;
    const film = picture(6, "短片", [10, 200, 80, 60], "rId9")
      .replace("<p:nvPr/>", '<p:nvPr><a:videoFile r:link="rId8"/></p:nvPr>')
      .replace(
        'name="短片"/>',
        'name="短片"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>',
      );
    const button = box(7, "按钮", [10, 10, 50, 20]).replace(
      'name="按钮"/>',
      'name="按钮"><a:hlinkClick r:id="rId8"/></p:cNvPr>',
    );
    const back = made([
      {
        shapes: choice + film + button + box(7, "又一个", [70, 10, 50, 20]),
        rels:
          rel("rId9", "image", "../media/dot.png") +
          rel("rId8", "hyperlink", "https://example.com/", true),
      },
    ]);
    expect(back.pages[0]!.zh.blocks.map((b: Raw) => [b.id, b.bbox, b.for])).toEqual([
      ["b5", [100, 100, 200, 80], ["internal"]],
      ["b6", [10, 200, 80, 60], undefined],
      ["b7", [10, 10, 50, 20], undefined],
      ["b7_2", [70, 10, 50, 20], undefined],
    ]);
    for (const said of [
      "没搬：第 1 页的「瀑布」，新式图表（瀑布图、漏斗图这一类）",
      "「短片」是视频，只搬了封面图",
      "「按钮」点了会跳转，跳转没搬",
    ])
      expect(back.out).toContain(said);
    expect(back.out).not.toContain("「短片」点了会跳转");
  });

  test("原稿不存在、打不开、一页都没有、写了两种语言、目录里有东西：说清楚，不留半份稿子", () => {
    const dir = tempDir("forge-from-");
    const run = (...args: string[]) =>
      spawn([process.execPath, FORGE_CLI, "new", join(dir, "稿子"), ...args], dir);
    writeFileSync(join(dir, "坏的.pptx"), "不是压缩包");
    writeFileSync(join(dir, "空的.pptx"), twoMasters());
    writeFileSync(join(dir, "好的.pptx"), withSlides([{ shapes: "" }]));
    writeFileSync(join(dir, "页坏了.pptx"), withSlides([{ shapes: "<p:sp>" }]));
    for (const [args, said] of [
      [["--from", "没有.pptx"], "找不到原稿：没有.pptx"],
      [["--from", "坏的.pptx"], "打不开原稿 坏的.pptx"],
      [["--from", "页坏了.pptx"], "打不开原稿 页坏了.pptx"],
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
    expect(
      Object.keys(JSON.parse(readFileSync(join(dir, "稿子", "pages", "01-page.forge"), "utf8"))),
    ).toEqual(["layout", "en"]);
  });

  test("读不了的每一种文件：一行中文说清哪里不对、怎么办，退出码不是 0，不留目录", () => {
    const dir = tempDir("forge-broken-"),
      good = withSlides([
        { shapes: box(2, "甲", [10, 20, 100, 50]) },
        { shapes: box(2, "乙", [10, 20, 100, 50]) },
      ]);
    const edited = (change: (files: Record<string, Uint8Array>) => void) => {
      const files = unzipSync(good);
      change(files);
      return zipSync(files);
    };
    const replaced = (name: string, from: RegExp, to: string) =>
      edited(files => {
        const before = strFromU8(files[name]!),
          after = before.replace(from, to);
        expect(after).not.toBe(before);
        files[name] = strToU8(after);
      });
    const cut = (name: string) =>
      edited(files => {
        files[name] = files[name]!.slice(0, files[name]!.length / 2);
      });
    const without = (pattern: RegExp) =>
      edited(files => {
        for (const name of Object.keys(files)) if (pattern.test(name)) delete files[name];
      });
    const old = (stream: string) =>
      Buffer.concat([
        Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
        Buffer.alloc(504),
        Buffer.from(stream, "utf16le"),
        Buffer.alloc(512),
      ]);
    const typed = (type: string) =>
      replaced(
        "[Content_Types].xml",
        /presentationml\.presentation\.main/,
        `presentationml.${type}`,
      );
    const slide = "ppt/slides/slide2.xml",
      again = "重新拿一份完整的再导入",
      repair = "另存一份新的 .pptx 再导入";
    const files: readonly (readonly [bytes: Uint8Array, why: string, todo: string])[] = [
      [new Uint8Array(), "文件是空的，0 字节", again],
      [good.slice(0, good.length / 2), "文件不完整", again],
      [strToU8("不是压缩包"), "它不是 PPTX 文件", "拿错了文件"],
      [zipSync({ "a.txt": strToU8("hi") }), "它是个压缩包，但里面不是 PPTX", "拿错了文件"],
      [
        old("PowerPoint Document"),
        "它是老格式的 Office 文件（.ppt 这一类）",
        "另存为 .pptx 再导入",
      ],
      [old("EncryptedPackage"), "它设了打开密码", "去掉密码"],
      [typed("slideshow.main"), "它是放映文件（.ppsx）", "另存为 .pptx 再导入"],
      [typed("template.main"), "它是 PowerPoint 模板（.potx）", "另存为 .pptx 再导入"],
      [without(/^ppt\/slides\/slide2\.xml$/), "第 2 页的内容不在文件里", repair],
      [cut(slide), "第 2 页的内容断了或者写坏了", repair],
      [replaced(slide, /<p:cSld>.*<\/p:cSld>/s, ""), "第 2 页的内容不完整", repair],
      [
        replaced("ppt/slides/_rels/slide2.xml.rels", /slideLayout7/, "slideLayout99"),
        "第 2 页用的版式不在文件里",
        repair,
      ],
      [replaced("ppt/presentation.xml", /<p:sldSz[^>]*>/, ""), "文件里没写页面多大", repair],
      [without(/^ppt\/theme\//), "主题（整份稿子的配色和字体）不在文件里", repair],
      [cut("ppt/slideLayouts/slideLayout3.xml"), "母版和版式的内容断了或者写坏了", repair],
    ];
    for (const [bytes, why, todo] of files) {
      writeFileSync(join(dir, "坏的.pptx"), bytes);
      const done = spawn(
        [process.execPath, FORGE_CLI, "new", join(dir, "上层", "稿子"), "--from", "坏的.pptx"],
        dir,
      );
      expect(done.code).not.toBe(0);
      expect(done.err.trim().split("\n")).toEqual([
        expect.stringContaining(`打不开原稿 坏的.pptx：${why}`),
      ]);
      expect(done.err).toContain(todo);
      expect(existsSync(join(dir, "上层"))).toBe(false);
    }
  });

  test("版式没有名字：给它起一个，页面还用得上，转出的 PPTX 画在原来那个版式上", () => {
    const nameless = (name: string) => (xml: string) =>
      xml
        .replace(/<p:cSld name="[^"]*"/, "<p:cSld")
        .replace("<p:spTree>", `<p:spTree><!--${name}-->`);
    const back = made(
      [
        { shapes: box(2, "甲", [10, 20, 100, 50]), layout: 7 },
        { shapes: box(2, "乙", [10, 20, 100, 50]), layout: 2 },
      ],
      editTemplate(twoMasters(), {
        "ppt/slideLayouts/slideLayout7.xml": nameless("七"),
        "ppt/slideLayouts/slideLayout2.xml": nameless("二"),
      }),
    );
    expect(back.pages.map(page => page.layout)).toEqual(["没有名字的版式 2", "没有名字的版式"]);
    const out = exportDeck(back.dir);
    const marks = [1, 2].map(n => {
      const layout = Object.values(out.rels(n))
        .find(({ target }) => target.includes("slideLayout"))!
        .target.split("/")
        .at(-1)!;
      return /<!--(.)-->/.exec(strFromU8(out.files[`ppt/slideLayouts/${layout}`]!))?.[1];
    });
    expect(marks).toEqual(["七", "二"]);
  });

  test("建到一半失败：拿掉自己建的，别的不动；原来就有的空目录留着", () => {
    const dir = tempDir("forge-half-"),
      run = (target: string) =>
        spawn(
          [process.execPath, FORGE_CLI, "new", join(dir, target), "--langs", "zh-Hans,en"],
          dir,
        );
    mkdirSync(join(dir, "空的"));
    writeFileSync(join(dir, "旁边.txt"), "别动");
    for (const target of ["稿子", join("新的上层", "稿子"), "空的"]) {
      const done = run(target);
      expect(done.code).toBe(2);
      expect(done.err).toContain("没有 zh-Hans");
      expect(readdirSync(dir).sort()).toEqual(["旁边.txt", "空的"].sort());
      expect(readdirSync(join(dir, "空的"))).toEqual([]);
    }
  });
});
