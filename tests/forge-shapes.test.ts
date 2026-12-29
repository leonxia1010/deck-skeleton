import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  attrs,
  box,
  children,
  EMU,
  find,
  findAll,
  groupShapes,
  names,
  parse,
  render,
  renderFixture,
  renderSource,
  type Rendered,
  rId,
  shapes,
  text,
} from "./forge.ts";

const SQUARE = readFileSync(join(import.meta.dir, "fixtures", "images", "gray-progressive.jpg"));

function geometry(shape: Parameters<typeof find>[0]) {
  const preset = find(shape, "p:spPr/a:prstGeom")!;
  return [
    preset.getAttribute("prst"),
    Object.fromEntries(
      findAll(preset, "a:avLst/a:gd").map(gd => [gd.getAttribute("name"), gd.getAttribute("fmla")]),
    ),
  ];
}

describe("转 PPT 的示范稿", () => {
  let simple: Rendered;
  beforeAll(() => {
    simple = renderFixture("simple.forge");
  });

  test("页面大小、页数和版式", () => {
    expect(simple.warnings).toEqual([
      "[slide 2] blocks/5: table has no row_heights; rows share the bbox height evenly",
    ]);
    const size = find(parse(simple.files["ppt/presentation.xml"]!), "p:sldSz")!;
    expect([size.getAttribute("cx"), size.getAttribute("cy")]).toEqual(["12192000", "6858000"]);
    expect(simple.slides).toHaveLength(3);
    const layouts = [1, 2, 3].map(slide =>
      Object.values(simple.rels(slide))
        .find(rel => rel.target.includes("slideLayout"))!
        .target.replace("../", "ppt/"),
    );
    expect(
      layouts.map(layout => find(parse(simple.files[layout]!), "p:cSld")!.getAttribute("name")),
    ).toEqual(["Blank", "Blank", "Blank"]);
  });

  test("封面背景和标题", () => {
    expect(
      find(simple.slides[0], "p:cSld/p:bg/p:bgPr/a:solidFill/a:srgbClr")!.getAttribute("val"),
    ).toBe("051C2C");
    const title = shapes(simple.slides[0]!)[0]!;
    expect(box(title)).toEqual([80, 180, 800, 80]);
    expect(text(title)).toBe("Company Presentation");
    const paragraph = find(title, "p:txBody/a:p")!;
    expect(find(paragraph, "a:pPr")!.getAttribute("algn")).toBe("ctr");
    const properties = find(paragraph, "a:r/a:rPr")!;
    expect([properties.getAttribute("sz"), properties.getAttribute("b")]).toEqual(["4400", "1"]);
    expect(find(properties, "a:latin")!.getAttribute("typeface")).toBe("Georgia");
    expect(find(properties, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("FFFFFF");
  });

  test("文字框的设置写明", () => {
    const body = find(shapes(simple.slides[0]!)[0], "p:txBody/a:bodyPr")!;
    expect(
      Object.fromEntries(
        ["lIns", "rIns", "tIns", "bIns", "wrap", "anchor"].map(key => [
          key,
          body.getAttribute(key),
        ]),
      ),
    ).toEqual({
      lIns: "0",
      rIns: "0",
      tIns: "0",
      bIns: "0",
      wrap: "square",
      anchor: "t",
    });
    expect(names(body)).toEqual([]);
  });

  test("形状不带主题样式", () => {
    for (const slide of simple.slides) expect(findAll(slide, ".//p:style")).toEqual([]);
  });

  test("三张数字卡片", () => {
    const cards = shapes(simple.slides[1]!).slice(2, 5);
    expect(cards.map(box)).toEqual([
      [58, 110, 260, 120],
      [338, 110, 260, 120],
      [618, 110, 260, 120],
    ]);
    const card = cards[0]!;
    expect(geometry(card)).toEqual(["roundRect", { adj: "val 6667" }]);
    expect(find(card, "p:spPr/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("F2F2F2");
    expect(find(card, "p:spPr/a:ln/a:noFill")).toBeDefined();
    expect(find(card, "p:txBody/a:bodyPr")!.getAttribute("anchor")).toBe("ctr");
    expect(findAll(card, "p:txBody/a:p/a:r/a:t").map(node => node.textContent)).toEqual([
      "Revenue",
      "$12.5M",
    ]);
  });

  test("示范稿里的表格", () => {
    expect(simple.warnings).toEqual([
      "[slide 2] blocks/5: table has no row_heights; rows share the bbox height evenly",
    ]);
    const frame = shapes(simple.slides[1]!)[5]!;
    const table = find(frame, "a:graphic/a:graphicData/a:tbl")!;
    expect(box(frame)).toEqual([58, 260, 844, 200]);
    expect(
      findAll(table, "a:tblGrid/a:gridCol").map(column => Number(column.getAttribute("w")) / EMU),
    ).toEqual([281, 281, 282]);
    expect(findAll(table, "a:tr").map(row => Number(row.getAttribute("h")) / EMU)).toEqual([
      40, 40, 40, 40, 40,
    ]);
    const cells = findAll(table, "a:tr").map(row => findAll(row, "a:tc"));
    expect(
      cells.slice(0, 2).map(row =>
        row.map(cell =>
          findAll(cell, "a:txBody/a:p/a:r/a:t")
            .map(node => node.textContent)
            .join(""),
        ),
      ),
    ).toEqual([
      ["Quarter", "Revenue", "Growth"],
      ["Q1", "$2.8M", "+28%"],
    ]);
    const properties = find(table, "a:tblPr")!;
    expect([attrs(properties), names(properties)]).toEqual([{}, []]);
    expect(find(cells[0]![0], "a:txBody/a:p/a:r/a:rPr")!.getAttribute("b")).toBe("1");
    expect(find(cells[1]![0], "a:txBody/a:p/a:r/a:rPr")!.getAttribute("b")).toBe("0");
    const borders = findAll(cells[1]![1], "a:tcPr").flatMap(children);
    expect(borders.map(border => border.localName)).toEqual(["lnL", "lnR", "lnT", "lnB"]);
    expect(borders.every(border => find(border, "a:noFill") !== undefined)).toBe(true);
  });

  test("$for 排的一行和一条线", () => {
    const all = shapes(simple.slides[2]!);
    const steps = all.slice(1, 5);
    expect(steps.map(box)).toEqual([
      [58, 120, 199, 80],
      [273, 120, 199, 80],
      [488, 120, 199, 80],
      [703, 120, 199, 80],
    ]);
    expect(steps.map(text)).toEqual(["Discover", "Design", "Develop", "Deploy"]);
    expect(
      steps.map(step => find(step, "p:spPr/a:solidFill/a:srgbClr")!.getAttribute("val")),
    ).toEqual(["051C2C", "1A3A5C", "34587C", "7AA9D6"]);
    const line = all[5]!;
    expect(line.localName).toBe("cxnSp");
    expect(box(line)).toEqual([58, 220, 844, 0]);
    const outline = find(line, "p:spPr/a:ln")!;
    expect(outline.getAttribute("w")).toBe("6350");
    expect(find(outline, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("CCCCCC");
  });

  test("空白模板是宽屏、主题字体是 Arial", () => {
    expect(
      find(parse(simple.files["ppt/presentation.xml"]!), "p:sldSz")!.hasAttribute("type"),
    ).toBe(false);
    const theme = parse(simple.files["ppt/theme/theme1.xml"]!);
    expect(
      findAll(theme, "a:themeElements/a:fontScheme").flatMap(scheme =>
        children(scheme).map(fonts => find(fonts, "a:latin")!.getAttribute("typeface")),
      ),
    ).toEqual(["Arial", "Arial"]);
  });

  test("宏样例", () => {
    const rendered = renderFixture("macros.forge");
    expect(rendered.warnings).toEqual([
      "[slide 2] blocks/1: macro $pyramid is not supported yet; skipped",
    ]);
    const [first, second] = rendered.slides;
    const row = shapes(first!);
    expect(row.slice(0, 3).map(box)).toEqual([
      [58, 100, 258.67, 60],
      [328.67, 100, 258.67, 60],
      [599.33, 100, 258.67, 60],
    ]);
    expect(find(row[0], "p:txBody/a:p/a:r/a:rPr/a:latin")!.getAttribute("typeface")).toBe("Arial");
    expect(row.slice(3).map(text)).toEqual([
      "Step: Plan",
      "Step: Build",
      "Step: Ship",
      "Step: Learn",
    ]);
    expect(row.slice(3, 5).map(box)).toEqual([
      [58, 200, 300, 64],
      [58, 272, 300, 64],
    ]);
    const groups = shapes(second!);
    expect(groups.map(group => group.localName)).toEqual(["grpSp", "grpSp", "grpSp"]);
    expect(groups.map(box)).toEqual([
      [58, 100, 200, 120],
      [380, 100, 200, 120],
      [702, 100, 200, 120],
    ]);
    const transform = find(groups[1], "p:grpSpPr/a:xfrm")!;
    expect([
      find(transform, "a:chOff")!.getAttribute("x"),
      find(transform, "a:chOff")!.getAttribute("y"),
    ]).toEqual(["0", "0"]);
    expect(find(transform, "a:chExt")!.getAttribute("cx")).toBe(String(200 * EMU));
    const [circle, label] = groupShapes(groups[1]!);
    expect(box(circle!)).toEqual([0, 0, 40, 40]);
    expect(geometry(circle)[0]).toBe("ellipse");
    expect([text(circle!), text(label!)]).toEqual(["2", "Two"]);
  });
});

describe("转 PPT 的形状", () => {
  test("没有 local_coord 的组摊平，样式往下传", () => {
    const blocks = [
      {
        group: [
          { tbox: "left", bbox: [58, 26, 420, 10] },
          { rect: "", bbox: [58, 58, 18, 1] },
        ],
        st: "Arial, ea:Kaiti SC, 8pt, #666666",
        fill: "#051C2C",
      },
    ];
    const { slide, warnings } = render(blocks);
    expect(warnings).toEqual([]);
    const [textBox, rule] = shapes(slide);
    expect(findAll(slide, ".//p:grpSp")).toEqual([]);
    const properties = find(textBox, "p:txBody/a:p/a:r/a:rPr")!;
    expect(properties.getAttribute("sz")).toBe("800");
    expect(find(properties, "a:ea")!.getAttribute("typeface")).toBe("Kaiti SC");
    expect(find(rule, "p:spPr/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("051C2C");
  });

  test("整份和页的样式往下传", () => {
    const document = {
      width: 960,
      height: 540,
      st: "Arial, 14pt, #333333",
      margin: [7.2, 7.2, 3.6, 3.6],
      panels: [
        {
          st: "bold",
          alignment: "right",
          blocks: [{ tbox: "x", bbox: [0, 0, 100, 20], st: "20pt" }],
        },
      ],
    };
    const shape = shapes(renderSource(JSON.stringify(document)).slides[0]!)[0];
    const properties = find(shape, "p:txBody/a:p/a:r/a:rPr")!;
    expect([properties.getAttribute("sz"), properties.getAttribute("b")]).toEqual(["2000", "1"]);
    expect(find(properties, "a:latin")!.getAttribute("typeface")).toBe("Arial");
    expect(find(shape, "p:txBody/a:p/a:pPr")!.getAttribute("algn")).toBe("r");
    expect(find(shape, "p:txBody/a:bodyPr")!.getAttribute("lIns")).toBe("91440");
  });

  test("形状对上预设形状", () => {
    const blocks = [
      { circle: "1", bbox: [0, 0, 32, 32], fill: "#051C2C" },
      { ellipse: "", bbox: [0, 40, 120, 72] },
      { trapezoid: "", bbox: [0, 120, 200, 100], top_ratio: 0.5 },
      { chevron: "", bbox: [0, 230, 200, 100], tip_depth: 0.25 },
      { home_plate: "", bbox: [210, 230, 200, 100], tip_depth: 0.25 },
      {
        arrow: "",
        bbox: [0, 340, 200, 100],
        direction: "left",
        shaft_width: 0.5,
        head_length: 0.3,
      },
      { arc: "", bbox: [300, 0, 100, 100], start_angle: 270, sweep_angle: 90, stroke: "#000000" },
      { pie: "", bbox: [420, 0, 100, 100], start_angle: 0, sweep_angle: 120 },
      { barc: "", bbox: [540, 0, 100, 100], start_angle: 180, sweep_angle: 180, thickness: 0.5 },
      { preset: "ppt.chevron", text: "Takeaways", bbox: [300, 200, 140, 44], fill: "#7AA9D6" },
      { preset: "ppt.nope", text: "?", bbox: [300, 260, 140, 44] },
    ];
    const { slide, warnings } = render(blocks);
    const all = shapes(slide);
    expect(all.map(geometry)).toEqual([
      ["ellipse", {}],
      ["ellipse", {}],
      ["trapezoid", { adj: "val 50000" }],
      ["chevron", { adj: "val 50000" }],
      ["homePlate", { adj: "val 50000" }],
      ["leftArrow", { adj1: "val 50000", adj2: "val 60000" }],
      ["arc", { adj1: "val 16200000", adj2: "val 0" }],
      ["pie", { adj1: "val 0", adj2: "val 7200000" }],
      ["blockArc", { adj1: "val 10800000", adj2: "val 0", adj3: "val 25000" }],
      ["chevron", {}],
      ["rect", {}],
    ]);
    expect(text(all[9]!)).toBe("Takeaways");
    expect(warnings).toEqual([
      "[slide 1] blocks/10: unknown preset shape 'ppt.nope'; drawn as a rectangle",
    ]);
  });

  test("边线、虚线、透明度、旋转和阴影", () => {
    const blocks = [
      {
        rect: "",
        bbox: [10, 10, 100, 50],
        fill: "#FF0000",
        stroke: "#80000000",
        line_width: 2,
        dash: "dashed",
        opacity: 0.5,
        rot: 30,
        flip: "h",
        shadow: { color: "#40000000", dist: 3, angle: 90, blur: 4 },
      },
      { rect: "", bbox: [10, 80, 100, 50], stroke: "#000000" },
      { rect: "", bbox: [10, 150, 100, 50], fill: "#FFFFFF, #000000 @90" },
    ];
    const { slide, warnings } = render(blocks);
    expect(warnings).toEqual([]);
    const [styled, defaultWidth, gradient] = shapes(slide).map(shape => find(shape, "p:spPr")!);
    expect(find(styled, "a:solidFill/a:srgbClr/a:alpha")!.getAttribute("val")).toBe("50000");
    const outline = find(styled, "a:ln")!;
    expect(outline.getAttribute("w")).toBe("25400");
    expect(find(outline, "a:solidFill/a:srgbClr/a:alpha")!.getAttribute("val")).toBe("25098");
    expect(find(outline, "a:prstDash")!.getAttribute("val")).toBe("dash");
    const transform = find(styled, "a:xfrm")!;
    expect([transform.getAttribute("rot"), transform.getAttribute("flipH")]).toEqual([
      "1800000",
      "1",
    ]);
    const shadow = find(styled, "a:effectLst/a:outerShdw")!;
    expect([
      shadow.getAttribute("blurRad"),
      shadow.getAttribute("dist"),
      shadow.getAttribute("dir"),
    ]).toEqual(["50800", "38100", "5400000"]);
    expect(names(styled)).toEqual(["xfrm", "prstGeom", "solidFill", "ln", "effectLst"]);
    const strokeOnly = find(defaultWidth, "a:ln")!;
    expect(strokeOnly.hasAttribute("w")).toBe(false);
    expect(find(strokeOnly, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("000000");
    expect(find(gradient, "a:gradFill/a:lin")!.getAttribute("ang")).toBe("5400000");
  });

  test("填充：半透明纯色、三段线性渐变、径向渐变、不填", () => {
    const blocks = [
      { rect: "", bbox: [0, 0, 10, 10], fill: "#80FF0000" },
      { rect: "", bbox: [0, 0, 10, 10], fill: "#FFFFFF, #808080, #000000 @90" },
      { rect: "", bbox: [0, 0, 10, 10], fill: "#FFFFFF, #000000 @c30,70" },
      { rect: "", bbox: [0, 0, 10, 10], fill: "none" },
    ];
    const [solid, linear, radial, none] = shapes(render(blocks).slide).map(shape =>
      find(shape, "p:spPr")!,
    );
    const color = find(solid, "a:solidFill/a:srgbClr")!;
    expect([color.getAttribute("val"), find(color, "a:alpha")!.getAttribute("val")]).toEqual([
      "FF0000",
      "50196",
    ]);
    expect(
      findAll(linear, "a:gradFill/a:gsLst/a:gs").map(stop => stop.getAttribute("pos")),
    ).toEqual(["0", "50000", "100000"]);
    expect(find(linear, "a:gradFill/a:lin")!.getAttribute("ang")).toBe("5400000");
    expect(find(radial, "a:gradFill/a:path")!.getAttribute("path")).toBe("circle");
    expect(attrs(find(radial, "a:gradFill/a:path/a:fillToRect"))).toEqual({
      l: "30000",
      t: "70000",
      r: "70000",
      b: "30000",
    });
    expect(find(none, "a:noFill")).toBeDefined();
  });

  test("只圆几个角的矩形用自定义形状", () => {
    const blocks = [
      {
        rect: "",
        bbox: [0, 0, 200, 100],
        fill: "#000000",
        corner_radius: 20,
        rcorners: ["lb", "rb"],
      },
    ];
    const path = find(shapes(render(blocks).slide)[0], "p:spPr/a:custGeom/a:pathLst/a:path")!;
    expect(names(path)).toEqual([
      "moveTo",
      "lnTo",
      "lnTo",
      "cubicBezTo",
      "lnTo",
      "cubicBezTo",
      "lnTo",
      "close",
    ]);
    const firstCurve = children(findAll(path, "a:cubicBezTo")[0]).map(point => [
      point.getAttribute("x"),
      point.getAttribute("y"),
    ]);
    expect(firstCurve.at(-1)).toEqual([String(180 * EMU), String(100 * EMU)]);
  });

  test("线头、折线和路径", () => {
    const blocks = [
      {
        line: "0,0->200,50",
        bbox: [380, 240, 200, 50],
        stroke: "#051C2C",
        line_ends: ["none", "triangle"],
      },
      { line: "0,40->60,0", bbox: [10, 10, 60, 40] },
      { lines: "0,40 60,0 120,40", bbox: [58, 200, 120, 40], stroke: "#051C2C", line_width: 1.5 },
      { path: "M 0 0 L 80 0 L 100 20 L 80 40 L 0 40 Z", bbox: [58, 260, 100, 40], fill: "#7AA9D6" },
      {
        path: "M 0 20 A 20 20 0 0 1 40 20 Q 60 0 80 20 C 90 30 95 35 100 40",
        bbox: [58, 320, 100, 40],
        stroke: "#000000",
      },
    ];
    const { slide, warnings } = render(blocks);
    expect(warnings).toEqual([]);
    const [arrow, rising, polyline, polygon, curve] = shapes(slide);
    expect(box(arrow!)).toEqual([380, 240, 200, 50]);
    const outline = find(arrow, "p:spPr/a:ln")!;
    expect(find(outline, "a:headEnd")).toBeUndefined();
    expect(find(outline, "a:tailEnd")!.getAttribute("type")).toBe("triangle");
    expect(find(rising, "p:spPr/a:xfrm")!.getAttribute("flipV")).toBe("1");
    expect(find(rising, "p:spPr/a:ln/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("000000");

    const polyPath = find(polyline, "p:spPr/a:custGeom/a:pathLst/a:path")!;
    expect(polyPath.getAttribute("fill")).toBe("none");
    expect(
      findAll(polyPath, ".//a:pt").map(point => [point.getAttribute("x"), point.getAttribute("y")]),
    ).toEqual([
      ["0", String(40 * EMU)],
      [String(60 * EMU), "0"],
      [String(120 * EMU), String(40 * EMU)],
    ]);
    expect(find(polyline, "p:spPr/a:ln")!.getAttribute("w")).toBe("19050");

    const polygonPath = find(polygon, "p:spPr/a:custGeom/a:pathLst/a:path")!;
    expect([polygonPath.getAttribute("w"), polygonPath.getAttribute("h")]).toEqual([
      String(100 * EMU),
      String(40 * EMU),
    ]);
    expect(names(polygonPath)).toEqual(["moveTo", "lnTo", "lnTo", "lnTo", "lnTo", "close"]);
    expect(find(polygon, "p:spPr/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("7AA9D6");

    const curvePath = find(curve, "p:spPr/a:custGeom/a:pathLst/a:path")!;
    expect(names(curvePath)).toEqual([
      "moveTo",
      "cubicBezTo",
      "cubicBezTo",
      "quadBezTo",
      "cubicBezTo",
    ]);
    const arcEnd = children(findAll(curvePath, "a:cubicBezTo")[1]).at(-1)!;
    expect([arcEnd.getAttribute("x"), arcEnd.getAttribute("y")]).toEqual([
      String(40 * EMU),
      String(20 * EMU),
    ]);
  });

  test("坏块跳过，不留半个形状", () => {
    const blocks = [
      { tbox: { runs: [{ text: "bad", color: "not-a-colour" }] }, bbox: [0, 0, 100, 20] },
      { rect: "kept", bbox: [0, 30, 100, 20] },
      { line: "nonsense", bbox: [0, 60, 100, 1] },
      { hexagon: "", bbox: [0, 90, 100, 20] },
      { embedded: "sheet.xlsx", bbox: [0, 120, 100, 20] },
    ];
    const { slide, warnings } = render(blocks);
    expect(shapes(slide).map(text)).toEqual(["kept"]);
    expect(warnings).toHaveLength(4);
    expect(warnings[0]).toContain("blocks/0: tbox could not be rendered (ColorError");
    expect(warnings[1]).toContain("blocks/2: line could not be rendered");
    expect(warnings[2]).toContain("blocks/3: no known block type");
    expect(warnings[3]).toContain("blocks/4: block type 'embedded' is not supported yet");
  });

  test("越界只报带字的", () => {
    const blocks = [
      { tbox: "off the edge", bbox: [900, 500, 100, 100] },
      { id: "tag", rect: "label", bbox: [-20, 10, 100, 40] },
      { table: [{ tr: ["a"] }], bbox: [900, 0, 100, 20], row_heights: [20] },
      { rect: "", bbox: [900, 500, 100, 100], fill: "#000000" },
      { image: "square.jpg", bbox: [900, 480, 100, 100] },
      { line: "0,0->200,0", bbox: [900, 10, 200, 1] },
      { tbox: "fits", bbox: [0, 0, 960, 540] },
    ];
    expect(render(blocks, {}, { "square.jpg": SQUARE }).warnings).toEqual([
      "第 1 页的一块（blocks/0）超出画布：位置和大小 [900, 500, 100, 100]，画布 960×540，单位 pt。伸到外面的部分放映时看不到",
      "第 1 页的块 tag 超出画布：位置和大小 [-20, 10, 100, 40]，画布 960×540，单位 pt。伸到外面的部分放映时看不到",
      "第 1 页的一块（blocks/2）超出画布：位置和大小 [900, 0, 100, 20]，画布 960×540，单位 pt。伸到外面的部分放映时看不到",
    ]);
  });

  test("警告用原稿里的块编号", () => {
    const blocks = [
      {
        $for: "$items, row",
        items: ["ok", "ok", { runs: [{ text: "bad", color: "nope" }] }],
        bbox: [0, 0, 300, 20],
        block: { tbox: "$items" },
      },
      { $grid: "$rows", rows: [["a"]], bbox: [0, 30, 100, 20], block: { rect: "$rows" } },
      { group: [{ rect: "", bbox: [0, 60, 10, 10] }, { line: "nonsense" }], fill: "#000000" },
      { hexagon: "", bbox: [0, 90, 100, 20] },
    ];
    const { slide, warnings } = render(blocks);
    expect(warnings.map(warning => warning.split(": ")[0])).toEqual([
      "[slide 1] blocks/1",
      "[slide 1] blocks/0/block[2]",
      "[slide 1] blocks/2/group/1",
      "[slide 1] blocks/3",
    ]);
    expect(warnings[3]).toContain("no known block type among ['bbox', 'hexagon']");
    expect(shapes(slide)).toHaveLength(3);
  });

  test("单独给的边盖过 bbox，没 bbox 跳过", () => {
    const { slide, warnings } = render([
      { rect: "", bbox: [10, 10, 100, 50], left: 40, height: 20 },
      { rect: "" },
    ]);
    expect(box(shapes(slide)[0]!)).toEqual([40, 10, 100, 20]);
    expect(warnings).toEqual(["[slide 1] blocks/1: rect has no usable bbox; skipped"]);
  });

  test("文字框和表格格子里的链接成了页上的外部关系", () => {
    const runs = [{ text: "Source: " }, { text: "report", href: "https://example.com/report" }];
    const blocks = [
      { tbox: [{ runs }], bbox: [0, 0, 300, 20] },
      { table: [{ tr: [{ runs }] }], bbox: [0, 40, 300, 20], row_heights: [20] },
    ];
    const rendered = render(blocks);
    expect(rendered.warnings).toEqual([]);
    const clicks = findAll(rendered.slide, ".//a:hlinkClick");
    expect(clicks).toHaveLength(2);
    for (const click of clicks)
      expect(rendered.rels(1)[rId(click)!]).toEqual({
        target: "https://example.com/report",
        external: true,
      });
  });

  test("竖排的文字框没给边距，也写明左右 7.2pt、上下 3.6pt，不让打开它的软件跟着字转", () => {
    const blocks = ["vert", "cw", "ccw", "stacked"].map((text_dir, k) => ({
      [k % 2 ? "rect" : "tbox"]: "Tall",
      bbox: [k * 60, 0, 50, 200],
      text_dir,
    }));
    const insets = shapes(
      renderSource(JSON.stringify({ width: 960, height: 540, panels: [{ blocks }] })).slides[0]!,
    ).map(shape => attrs(find(shape, "p:txBody/a:bodyPr")!));
    const given = { lIns: "91440", rIns: "91440", tIns: "45720", bIns: "45720" };
    expect(insets).toMatchObject(
      ["eaVert", "vert", "vert270", "wordArtVert"].map(vert => ({ vert, ...given })),
    );
  });

  test("哪层都没给边距，就不写，留给 PowerPoint", () => {
    const blocks = [
      { tbox: "plain", bbox: [0, 0, 100, 20] },
      { tbox: "one side", bbox: [0, 30, 100, 20], margin_left: 10 },
      { table: [{ tr: ["a"] }], bbox: [0, 60, 100, 20] },
      { table: [{ tr: ["b"] }], bbox: [0, 90, 100, 20], margin: [5, 5, 2, 2] },
    ];
    const [plain, oneSide, bareTable, paddedTable] = shapes(
      renderSource(JSON.stringify({ width: 960, height: 540, panels: [{ blocks }] })).slides[0]!,
    );
    const insets = ["lIns", "rIns", "tIns", "bIns"];
    expect(insets.map(name => find(plain, "p:txBody/a:bodyPr")!.getAttribute(name))).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(insets.map(name => find(oneSide, "p:txBody/a:bodyPr")!.getAttribute(name))).toEqual([
      "127000",
      "91440",
      "45720",
      "45720",
    ]);
    const margins = ["marL", "marR", "marT", "marB"];
    const cellProperties = (frame: Parameters<typeof find>[0]) =>
      find(frame, "a:graphic/a:graphicData/a:tbl/a:tr/a:tc/a:tcPr")!;
    expect(margins.map(name => cellProperties(bareTable).getAttribute(name))).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(margins.map(name => cellProperties(paddedTable).getAttribute(name))).toEqual([
      "63500",
      "63500",
      "25400",
      "25400",
    ]);
  });
});
