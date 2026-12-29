import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { PRESETS } from "../../../src/pptx/blocks/presets.ts";
import { validateDocument } from "../../../src/pptx/parser.ts";
import type { JsonObject } from "../../../src/pptx/schema.ts";
import { renderDeckHtml, renderPanelHtml } from "../../../src/forge/web/render.ts";
import { SHELL_SCRIPT } from "../../../src/forge/web/shell.ts";
import { deck, only, select, style } from "./web.ts";

describe("forge 画成网页：页和块", () => {
  test("每页一个 section，画布 1920×1080，带页名和语言", () => {
    const rendered = deck([]);
    const [section] = select(rendered.sections[0]!, "section");
    expect(section!.attrs).toMatchObject({ class: "slide", "data-page": "01-cover", lang: "zh" });
    expect(rendered.css).toContain(".slide{position:relative;width:1920px;height:1080px");
  });

  test("块按 bbox 放到两倍大小的位置上，有 id 就带 data-id", () => {
    const [block] = only(
      [{ id: "box", rect: "", bbox: [10, 20, 100, 50], fill: "#FF0000" }],
      "div.b",
    );
    expect(block!.attrs["data-id"]).toBe("box");
    expect(style(block!)).toMatchObject({
      left: "20px",
      top: "40px",
      width: "200px",
      height: "100px",
    });
    expect(
      only([{ rect: "", bbox: [0, 0, 10, 10] }], "div.b")[0]!.attrs["data-id"],
    ).toBeUndefined();
  });

  test("主题色写成 CSS 变量，主题改了只改变量", () => {
    const rendered = deck([{ rect: "", bbox: [0, 0, 10, 10], fill: "#accent1" }], {
      theme: { colors: { accent1: "#123456" } },
    });
    expect(rendered.css).toContain("--accent1:#123456");
    expect(select(rendered.sections[0]!, "path")[0]!.attrs.fill).toBe("var(--accent1)");
  });

  test("页面脚本里的平滑切换自带块的种类对照表，不靠别处的函数", () => {
    expect(SHELL_SCRIPT).toContain(
      '{"image":"picture","html":"picture","line":"line","table":"table","chart":"chart","group":"group"}',
    );
    expect(SHELL_SCRIPT).not.toContain("morphClasses");
  });

  test("单独画一页和整份里那页一样", () => {
    const document = validateDocument({
      panels: [
        { blocks: [{ tbox: "A", bbox: [0, 0, 50, 20] }] },
        { blocks: [{ tbox: "B", bbox: [0, 0, 50, 20] }] },
      ],
    });
    const options = { baseDir: tmpdir(), pages: ["one", "two"] };
    expect(renderPanelHtml(document, 1, options).html).toBe(
      renderDeckHtml(document, options).sections[1]!,
    );
  });
});

describe("forge 画成网页：文字", () => {
  test("字号、粗细、颜色按段落和片段的样式继承", () => {
    const spans = only(
      [
        {
          tbox: { runs: [{ text: "Hello " }, { text: "world", st: "bold, #00AA00" }] },
          bbox: [0, 0, 200, 40],
          st: "12pt, #333333",
        },
      ],
      ".p > span",
    );
    expect(spans.map(span => span.text)).toEqual(["Hello ", "world"]);
    expect(style(spans[0]!)).toMatchObject({
      "font-size": "24px",
      "font-weight": "400",
      color: "#333333",
    });
    expect(style(spans[1]!)).toMatchObject({
      "font-size": "24px",
      "font-weight": "700",
      color: "#00AA00",
    });
  });

  test("行距按 1.2 倍字号乘倍数，段前段后按点数", () => {
    const [paragraph] = only(
      [
        {
          tbox: ["first", "second"],
          bbox: [0, 0, 200, 80],
          st: "10pt",
          line_spacing: 1.5,
          space_before: 6,
        },
      ],
      ".p",
    );
    expect(style(paragraph!)).toMatchObject({ "line-height": "36px", "margin-top": "12px" });
  });

  test("文字框的内边距和对齐", () => {
    const [box] = only(
      [{ tbox: "x", bbox: [0, 0, 100, 40], margin: [1, 2, 3, 4], v_alignment: "middle" }],
      ".tb",
    );
    expect(style(box!)).toMatchObject({ padding: "6px 4px 8px 2px", "justify-content": "center" });
  });

  test("页码字段写成这一页的页码", () => {
    const rendered = deck(
      [{ tbox: { runs: [{ text: "", field: "page" }] }, bbox: [0, 0, 50, 20] }],
      { page_start: 7 },
    );
    expect(select(rendered.sections[0]!, ".p > span")[0]!.text).toBe("7");
  });

  test("中文片段里的乘号用东亚字体", () => {
    const html = deck([{ tbox: "甲×乙", bbox: [0, 0, 100, 20], st: "lt:Arial, ea:Noto Sans SC" }])
      .sections[0]!;
    expect(
      select(html, ".p span span").map(found => [found.text, style(found)["font-family"]]),
    ).toEqual([["×", '"Noto Sans SC"']]);
  });

  test("中文片段里带性别符号的表情是整个的，后面单独的符号照样用东亚字体", () => {
    const html = deck([
      { tbox: "跑步🏃‍♀️♀增长", bbox: [0, 0, 200, 20], st: "lt:Arial, ea:Noto Sans SC" },
    ]).sections[0]!;
    expect(select(html, ".p span span").map(found => found.text)).toEqual(["♀"]);
    expect(html).toContain("跑步🏃‍♀️");
  });

  test("渐变字按色相过渡：红到蓝中间是品红", () => {
    const [span] = only(
      [{ tbox: { runs: [{ text: "Hi", color: "#FF0000,#0000FF@0" }] }, bbox: [0, 0, 100, 40] }],
      ".p > span",
    );
    const background = style(span!).background!;
    expect(background.startsWith("linear-gradient(90deg, #FF0000 0%")).toBe(true);
    expect(background).toContain("#FF00FF 50%");
  });

  test("项目符号和编号", () => {
    const html = deck([
      {
        tbox: [
          { text: "one", list: "ol" },
          { text: "two", list: "ol" },
          { text: "dot", list: "ul" },
        ],
        bbox: [0, 0, 200, 80],
      },
    ]).sections[0]!;
    expect(select(html, ".bu").map(found => found.text)).toEqual(["1.", "2.", "•"]);
  });

  test("项目符号跟着字走：颜色、粗细、字号和那一段的字一样", () => {
    const [mark] = only(
      [{ tbox: [{ text: "dot", list: "ul" }], bbox: [0, 0, 200, 80], st: "bold, 20pt, #FFFFFF" }],
      ".bu",
    );
    expect(style(mark!)).toMatchObject({
      color: "#FFFFFF",
      "font-weight": "700",
      "font-size": "40px",
    });
  });

  test("编号照 PowerPoint 数：同一级中间隔了圆点、没编号的段或换了编号样子就从 1 重数，下一级不打断上一级", () => {
    const marks = (items: JsonObject[]) =>
      select(deck([{ tbox: items, bbox: [0, 0, 200, 200] }]).sections[0]!, ".bu").map(
        found => found.text,
      );
    expect(
      marks([
        { text: "a", list: "ol" },
        { text: "b", list: "ol" },
        { text: "c", list: "ul" },
        { text: "d", list: "ol" },
        { text: "e", list: "ol" },
      ]),
    ).toEqual(["1.", "2.", "•", "1.", "2."]);
    expect(
      marks([
        { text: "a", list: "ol" },
        { text: "b", list: "ol" },
        { text: "c", list: "ol, a" },
        { text: "d", list: "ol, a" },
      ]),
    ).toEqual(["1.", "2.", "a.", "b."]);
    expect(
      marks([
        { text: "a", list: "ol" },
        { text: "b", list: "ol" },
        { text: "c", list: "ol, 1@({})" },
        { text: "d", list: "ol, 1@({})" },
      ]),
    ).toEqual(["1.", "2.", "(1)", "(2)"]);
    expect(
      marks([
        { text: "a", list: "ol" },
        { text: "b", list: "ol1" },
        { text: "c", list: "ol1" },
        { text: "d", list: "ol" },
        { text: "e", list: "ol1" },
      ]),
    ).toEqual(["1.", "1.", "2.", "2.", "1."]);
    expect(
      marks([
        { text: "a", list: "ol" },
        { text: "b", list: "ol" },
        { text: "plain" },
        { text: "c", list: "ol" },
      ]),
    ).toEqual(["1.", "2.", "1."]);
  });
});

describe("forge 画成网页：形状、线、图片", () => {
  test("圆角矩形和椭圆画成 SVG 路径", () => {
    const paths = only(
      [
        { rect: "", bbox: [0, 0, 100, 50], corner_radius: 10, fill: "#000000" },
        { circle: "", bbox: [0, 0, 40, 40], fill: "#000000" },
      ],
      "path",
    );
    expect(paths[0]!.attrs.d).toStartWith("M10,0 H90 A10,10");
    expect(paths[1]!.attrs.d).toStartWith("M0,20 A20,20");
  });

  test("描边的粗细和虚线", () => {
    const [path] = only(
      [{ rect: "", bbox: [0, 0, 10, 10], stroke: "#112233", line_width: 2, dash: "dashed" }],
      "path",
    );
    expect(path!.attrs).toMatchObject({
      fill: "none",
      stroke: "#112233",
      "stroke-width": "2",
      "stroke-dasharray": "8 6",
    });
  });

  test("PowerPoint 的预设形状都画出自己的样子，里面的字也画出来", () => {
    const rendered = deck(
      [...PRESETS].map(name => ({
        preset: name,
        text: name,
        bbox: [0, 0, 110, 64],
        fill: "#000000",
      })),
    );
    const html = rendered.sections[0]!;
    expect(select(html, ".ph")).toEqual([]);
    expect(select(html, ".tb").map(found => found.text)).toEqual([...PRESETS]);
    expect(select(html, "svg").length).toBe(PRESETS.size);
    expect(rendered.warnings).toEqual([]);
    const flat = deck(
      [...PRESETS].map(name => ({
        preset: name,
        text: "",
        bbox: [0, 0, 110, 0],
        stroke: "#000000",
      })),
    );
    expect(flat.warnings).toEqual([]);
    expect(flat.sections[0]!).not.toMatch(/NaN|Infinity/);
  });

  test("预设形状照 PowerPoint 的公式画，字放在 PowerPoint 的文字区域里", () => {
    const html = deck([
      { preset: "pie", text: "字", bbox: [0, 0, 100, 100], fill: "#000000" },
      { preset: "rightArrow", text: "字", bbox: [0, 0, 110, 64], fill: "#000000" },
    ]).sections[0]!;
    expect(select(html, "path")[0]!.attrs.d).toBe(
      "M100,50 A50,50 0 0 1 50,100 A50,50 0 0 1 0,50 A50,50 0 0 1 50,0 L50,50 Z",
    );
    const [pie, arrow] = select(html, ".tb").map(style);
    expect(pie).toMatchObject({
      left: "29.289px",
      top: "29.289px",
      width: "141.421px",
      height: "141.421px",
    });
    expect(arrow).toMatchObject({ left: "0px", top: "32px", width: "188px", height: "64px" });
  });

  test("预设形状的暗面和亮面按填色调暗调亮，先填完所有面再描边", () => {
    const paths = only(
      [{ preset: "cube", text: "", bbox: [0, 0, 100, 100], fill: "#336699", stroke: "#000000" }],
      "path",
    ).map(found => found.attrs);
    expect(paths.map(attrs => [attrs.fill, attrs["fill-opacity"]])).toEqual([
      ["#336699", undefined],
      ["#336699", undefined],
      ["#000000", "0.2"],
      ["#336699", undefined],
      ["#FFFFFF", "0.2"],
      ["none", undefined],
    ]);
    const cross = only(
      [
        {
          preset: "chartPlus",
          text: "",
          bbox: [0, 0, 100, 100],
          fill: "#336699",
          stroke: "#000000",
        },
      ],
      "path",
    ).map(found => found.attrs);
    expect(cross.map(attrs => [attrs.d, attrs.fill])).toEqual([
      ["M0,0 L0,100 L100,100 L100,0 Z", "#336699"],
      ["M50,0 L50,100 M0,50 L100,50", "none"],
    ]);
  });

  test("箭头线带箭头标记", () => {
    const html = deck([
      {
        line: "0,0->100,0",
        bbox: [10, 10, 100, 1],
        stroke: "#FF0000",
        line_ends: ["none", "triangle"],
      },
    ]).sections[0]!;
    expect(select(html, "marker").map(marker => `url(#${marker.attrs.id})`)).toEqual([
      select(html, "line")[0]!.attrs["marker-end"]!,
    ]);
    expect(select(html, "marker path")[0]!.attrs.fill).toBe("#FF0000");
    expect(select(html, "marker-start")).toEqual([]);
  });

  test("线头大小照 PowerPoint：线宽的 3 倍，线细于 2pt 时按 2pt 算", () => {
    const sizes = (width: number) =>
      select(
        deck([
          {
            line: "0,0->100,0",
            bbox: [10, 10, 100, 0],
            line_width: width,
            line_ends: ["oval", "diamond"],
          },
        ]).sections[0]!,
        "marker",
      ).map(m => m.attrs.markerwidth);
    expect(sizes(3)).toEqual(["9", "9"]);
    expect(sizes(0.75)).toEqual(["6", "6"]);
  });

  test("起点的箭头和终点一样尖朝外、落在端点上，线缩进箭头里不露头", () => {
    const html = deck([
      {
        line: "0,0->100,0",
        bbox: [10, 10, 100, 0],
        line_width: 4,
        line_ends: ["triangle", "arrow"],
      },
    ]).sections[0]!;
    const [start, end] = select(html, "marker");
    const svg = select(html, "svg.g")[0]!;
    const pad = -parseFloat(style(svg).left!) / 2;
    const line = select(html, "line")[0]!.attrs;
    const tip = (x: number, marker: typeof start, sign: number) =>
      x + sign * (10 - Number(marker!.attrs.refx)) * (Number(marker!.attrs.markerwidth) / 10);
    expect(
      [tip(Number(line.x1) - pad, start, -1), tip(Number(line.x2) - pad, end, 1)].map(Math.round),
    ).toEqual([0, 100]);
    expect(Number(line.x1) - pad).toBeGreaterThan(0);
    expect(Number(line.x2) - pad).toBeLessThan(100);
  });

  test("箭头里的字按 PowerPoint 的范围排：杆子那段加上伸进箭头的一截", () => {
    const [right, up] = only(
      [
        { arrow: "字", bbox: [0, 0, 200, 80] },
        { arrow: "字", direction: "up", bbox: [0, 0, 80, 200] },
      ],
      ".tb",
    );
    expect(style(right!)).toMatchObject({
      left: "0px",
      top: "40px",
      width: "360px",
      height: "80px",
    });
    expect(style(up!)).toMatchObject({ left: "40px", top: "40px", width: "80px", height: "360px" });
  });

  test("图片嵌进页面，找不到的图画占位框并报出来", () => {
    const rendered = deck([
      { image: "dot.png", bbox: [0, 0, 20, 20], clip: { circle: true } },
      { image: "missing.png", bbox: [0, 0, 20, 20] },
    ]);
    const [image] = select(rendered.sections[0]!, "img");
    expect(image!.attrs.src).toStartWith("data:image/png;base64,");
    expect(select(rendered.sections[0]!, ".ph")[0]!.text).toBe("missing.png");
    expect(rendered.warnings).toEqual([
      "[slide 1] blocks/1: image not found: 'missing.png'; a placeholder was drawn instead",
    ]);
  });
});

describe("forge 画成网页：翻转和 PowerPoint 一样", () => {
  const turn = (blocks: JsonObject[]) =>
    select(deck(blocks).sections[0]!, ".tb").map(found => style(found).transform ?? "");

  test("上下翻的形状和文本框，字转 180 度；左右翻的字不动", () => {
    expect(
      turn([
        { rect: "上下", flip: "v", bbox: [0, 0, 100, 40] },
        { tbox: "上下", flip: "v", bbox: [0, 0, 100, 40] },
        { rect: "左右", flip: "h", bbox: [0, 0, 100, 40] },
      ]),
    ).toEqual(["scale(-1,-1)", "scale(-1,-1)", ""]);
  });

  test("翻转时字的范围跟着形状翻：五边形左右翻，尖在左边，字躲开左边", () => {
    const [box] = only(
      [{ home_plate: "字", flip: "h", tip_depth: 0.25, bbox: [0, 0, 200, 40] }],
      ".tb",
    );
    expect(style(box!)).toMatchObject({ left: "50px", width: "350px" });
  });

  test("带 flip 的组整组翻过去，组里的字照样能读：左右翻的组字不镜像，上下翻的组字转 180 度", () => {
    const kids: JsonObject[] = [
      { rect: "甲", bbox: [0, 0, 50, 20] },
      { rect: "乙", flip: "v", bbox: [0, 30, 50, 20] },
    ];
    const group = (flip: string): JsonObject => ({
      group: kids,
      local_coord: true,
      bbox: [10, 10, 100, 60],
      flip,
    });
    const [h] = only([group("h")], "div.b[data-kind=group]");
    expect(style(h!).transform).toBe("scaleX(-1)");
    expect(turn([group("h")])).toEqual(["scale(-1,1)", "scale(1,-1)"]);
    expect(turn([group("v")])).toEqual(["scale(-1,1)", "scale(1,-1)"]);
  });

  test("不是 local_coord 的组在 PowerPoint 里不成组，flip 不管用，网页也不翻", () => {
    const [plain] = only(
      [{ group: [{ rect: "甲", bbox: [0, 0, 50, 20] }], flip: "h" }],
      "div.b[data-kind=group]",
    );
    expect(style(plain!).transform).toBeUndefined();
    expect(turn([{ group: [{ rect: "甲", bbox: [0, 0, 50, 20] }], flip: "h" }])).toEqual([""]);
  });
});

describe("forge 画成网页：表格", () => {
  const table: JsonObject = {
    id: "t",
    table: [
      { tr: [{ text: "Head", colspan: 2, fill: "#00FF00" }, { merged: true }], st: "bold" },
      { tr: [{ text: "Side", rowspan: 2 }, "a"] },
      { tr: [{ merged: true }, "b"] },
    ],
    bbox: [0, 0, 200, 90],
    col_widths: [80, 120],
    row_heights: [30, 30, 30],
    bw_bottom: 1,
    stroke: "#0000FF",
  };

  test("列宽、行高、合并格", () => {
    const html = deck([table]).sections[0]!;
    expect(select(html, "col").map(style)).toEqual([{ width: "160px" }, { width: "240px" }]);
    expect(select(html, "tr").map(row => style(row).height)).toEqual(["60px", "60px", "60px"]);
    expect(
      select(html, "td").map(cell => [
        cell.text,
        cell.attrs.colspan ?? null,
        cell.attrs.rowspan ?? null,
      ]),
    ).toEqual([
      ["Head", "2", null],
      ["Side", null, "2"],
      ["a", null, null],
      ["b", null, null],
    ]);
  });

  test("单元格的底色和边框", () => {
    const [head] = select(deck([table]).sections[0]!, "td");
    expect(style(head!)).toMatchObject({
      background: "#00FF00",
      "border-bottom": "2px solid #0000FF",
      "border-top": "none",
    });
  });
});
