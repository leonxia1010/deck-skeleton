import { describe, expect, test } from "bun:test";
import type { Element } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  box,
  children,
  EMU,
  find,
  findAll,
  parse,
  render,
  renderFixture,
  type Rendered,
  rId,
  shapes,
  text,
} from "./forge.ts";
import { pixels } from "./png.ts";

const IMAGES = join(import.meta.dir, "fixtures", "images");
const PHOTO = readFileSync(join(IMAGES, "photo.png"));
const WEBP = readFileSync(join(IMAGES, "photo.webp"));
const CHECK =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5" /></svg>';

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function related(rendered: Rendered, id: string | null): string {
  return `ppt/${rendered.rels(1)[id!]!.target.replace("../", "")}`;
}

function table(frame: Element | undefined): Element {
  return find(frame, "a:graphic/a:graphicData/a:tbl")!;
}

function cell(tbl: Element, row: number, column: number): Element {
  return findAll(findAll(tbl, "a:tr")[row], "a:tc")[column]!;
}

function cellText(tc: Element): string {
  return findAll(tc, "a:txBody/a:p")
    .map(paragraph =>
      findAll(paragraph, "a:r/a:t")
        .map(node => node.textContent)
        .join(""),
    )
    .join("\n");
}

function flag(element: Element | undefined, fallback: boolean): boolean {
  const value = element?.getAttribute("val");
  return value === null || value === undefined ? fallback : value === "1" || value === "true";
}

function emu(element: Element | undefined, name: string): number {
  return Number(element!.getAttribute(name)) / EMU;
}

function pngSize(png: Uint8Array): number[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

function chartSpace(rendered: Rendered, frame: Element): Element {
  return parse(
    rendered.files[related(rendered, rId(find(frame, "a:graphic/a:graphicData/c:chart")))]!,
  );
}

function chartType(space: Element): string {
  const plot = children(find(space, "c:chart/c:plotArea")).find(kid =>
    kid.localName!.endsWith("Chart"),
  )!;
  if (plot.localName === "barChart")
    return `${find(plot, "c:barDir")!.getAttribute("val") === "col" ? "COLUMN" : "BAR"}_${find(plot, "c:grouping")!.getAttribute("val")!.toUpperCase()}`;
  if (plot.localName === "lineChart")
    return findAll(plot, "c:ser").every(
      series => find(series, "c:marker/c:symbol")?.getAttribute("val") === "none",
    )
      ? "LINE"
      : "LINE_MARKERS";
  return plot.localName!.replace("Chart", "").toUpperCase();
}

function plot(space: Element): Element {
  return children(find(space, "c:chart/c:plotArea")).find(kid => kid.localName!.endsWith("Chart"))!;
}

function seriesName(series: Element): string {
  return find(series, "c:tx/c:strRef/c:strCache/c:pt/c:v")!.textContent!;
}

describe("转 PPT 的表格", () => {
  test("合并格、边线和格子样式", () => {
    const blocks = [
      {
        table: [
          {
            tr: [{ text: "Head", colspan: 2, fill: "#051C2C", st: "#FFFFFF" }, { merged: true }],
            bw_bottom: 1.5,
          },
          { tr: [{ text: "Tall", rowspan: 2, alignment: "center" }, 1.5] },
          { tr: [{ merged: true }, ["two", "paragraphs"]] },
        ],
        bbox: [58, 160, 400, 120],
        col_widths: [250, 150],
        row_heights: [30, 40, 50],
        st: "Arial, 12pt, #333333",
        v_alignment: "center",
        margin: [5, 5, 2, 2],
        bw_bottom: 0.5,
        stroke: "#CCCCCC",
      },
    ];
    const { slide, warnings } = render(blocks);
    expect(warnings).toEqual([]);
    const tbl = table(shapes(slide)[0]);
    expect(findAll(tbl, "a:tr").map(row => emu(row, "h"))).toEqual([30, 40, 50]);
    const head = cell(tbl, 0, 0);
    const tall = cell(tbl, 1, 0);
    expect([
      head.getAttribute("gridSpan"),
      head.hasAttribute("hMerge"),
      tall.getAttribute("rowSpan"),
    ]).toEqual(["2", false, "2"]);
    expect([
      cell(tbl, 0, 1).getAttribute("hMerge"),
      cell(tbl, 2, 0).getAttribute("vMerge"),
    ]).toEqual(["1", "1"]);
    expect(cellText(cell(tbl, 1, 1))).toBe("1.5");
    expect(cellText(cell(tbl, 2, 1))).toBe("two\nparagraphs");

    const headProperties = find(head, "a:tcPr")!;
    expect(
      Object.fromEntries(
        ["marL", "marR", "marT", "marB", "anchor"].map(key => [
          key,
          headProperties.getAttribute(key),
        ]),
      ),
    ).toEqual({
      marL: "63500",
      marR: "63500",
      marT: "25400",
      marB: "25400",
      anchor: "ctr",
    });
    expect(find(headProperties, "a:lnB")!.getAttribute("w")).toBe("19050");
    expect(find(headProperties, "a:lnB/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("CCCCCC");
    expect(find(headProperties, "a:lnL/a:noFill")).toBeDefined();
    expect(find(headProperties, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("051C2C");
    expect(find(head, "a:txBody/a:p/a:r/a:rPr/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe(
      "FFFFFF",
    );
    expect(find(tall, "a:txBody/a:p/a:pPr")!.getAttribute("algn")).toBe("ctr");
    expect(find(tall, "a:tcPr/a:lnT")!.getAttribute("w")).toBe("19050");
    expect(find(cell(tbl, 2, 1), "a:tcPr/a:lnT")!.getAttribute("w")).toBe("6350");
    expect(find(cell(tbl, 2, 1), "a:tcPr/a:lnB")!.getAttribute("w")).toBe("6350");
  });

  test("跨行格子下面那行的上边线", () => {
    const blocks = [
      {
        table: [
          { tr: [{ text: "A", rowspan: 2 }, "x"] },
          { tr: [{ merged: true }, "y"] },
          { tr: ["B", "z"] },
        ],
        bbox: [0, 0, 200, 90],
        bw_bottom: 0.5,
        stroke: "#2B2650",
      },
    ];
    const belowSpan = find(cell(table(shapes(render(blocks).slide)[0]), 2, 0), "a:tcPr/a:lnT")!;
    expect(belowSpan.getAttribute("w")).toBe("6350");
    expect(find(belowSpan, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("2B2650");
  });

  test("对不上行列数的宽高单子报出来，改成平分", () => {
    const block = {
      table: [{ tr: ["a", "b"] }, { tr: ["c", "d"] }],
      bbox: [0, 0, 200, 40],
      col_widths: [50],
      row_heights: [10, 10, 10],
    };
    const { slide, warnings } = render([block]);
    const tbl = table(shapes(slide)[0]);
    expect(findAll(tbl, "a:tblGrid/a:gridCol").map(column => emu(column, "w"))).toEqual([100, 100]);
    expect(findAll(tbl, "a:tr").map(row => emu(row, "h"))).toEqual([20, 20]);
    expect(warnings).toEqual([
      "[slide 1] blocks/0: col_widths must list 2 numbers; an even split was used instead",
      "[slide 1] blocks/0: row_heights must list 2 numbers; an even split was used instead",
    ]);
  });

  test("表格样式：块、行、格自己写的盖过样式；样式的线照自己的颜色；不认识的块名报出来", () => {
    const rows = [
      ["头", "头"],
      [{ text: "改", fill: "#00FF00", bw_bottom: 4 }, "乙"],
    ];
    const { slide, warnings } = render([
      {
        table: rows,
        bbox: [0, 0, 200, 60],
        col_widths: [100, 100],
        row_heights: [30, 30],
        table_style: {
          all: { fill: "#111111", stroke: "#222222", bw_inside_v: 1 },
          first_row: { st: "bold, #FFFFFF" },
          footer: {},
        },
      },
    ]);
    const tbl = table(shapes(slide)[0]);
    const tone = (row: number, column: number, path: string) =>
      find(cell(tbl, row, column), `a:tcPr/${path}/a:srgbClr`)?.getAttribute("val");
    expect([
      tone(0, 0, "a:solidFill"),
      tone(1, 0, "a:solidFill"),
      tone(1, 1, "a:solidFill"),
    ]).toEqual(["111111", "00FF00", "111111"]);
    expect([
      tone(1, 0, "a:lnR/a:solidFill"),
      tone(1, 0, "a:lnB/a:solidFill"),
      tone(1, 1, "a:lnB/a:solidFill"),
    ]).toEqual(["222222", "222222", undefined]);
    expect(find(cell(tbl, 0, 0), "a:txBody/a:p/a:r/a:rPr")!.getAttribute("b")).toBe("1");
    expect(warnings).toEqual([
      expect.stringContaining("table_style has no region footer; the regions are all, odd_rows"),
    ]);
  });

  test("空格子留着字号", () => {
    const blocks = [{ table: [{ tr: ["", "x"] }], bbox: [0, 0, 200, 20], st: "Arial, 9pt" }];
    const empty = find(
      cell(table(shapes(render(blocks).slide)[0]), 0, 0),
      "a:txBody/a:p/a:endParaRPr",
    )!;
    expect(empty.getAttribute("sz")).toBe("900");
  });
});

describe("转 PPT 的图片", () => {
  test("PNG、WebP、SVG 和裁切", () => {
    const blocks = [
      { image: "photo.png", bbox: [10, 10, 80, 40], desc: "Red swatch" },
      { image: "photo.webp", bbox: [10, 60, 80, 40], opacity: 0.5 },
      { image: "lucide/check.svg", bbox: [10, 110, 24, 24], stroke: "#FF0000" },
      {
        image: "photo.png",
        bbox: [200, 0, 200, 100],
        clip: { rect: "", bbox: [200, 25, 200, 50], corner_radius: 10 },
      },
      { image: "photo.png", bbox: [420, 0, 100, 50], clip: { circle: "" } },
    ];
    const rendered = render(
      blocks,
      {},
      { "photo.png": PHOTO, "photo.webp": WEBP, "lucide/check.svg": CHECK },
    );
    expect(rendered.warnings).toEqual([]);
    const all = shapes(rendered.slide);
    expect(all.map(shape => shape.localName)).toEqual(["pic", "pic", "pic", "pic", "pic"]);
    const [png, webp, svg, cropped, round] = all as [Element, Element, Element, Element, Element];
    const media = (picture: Element) =>
      related(rendered, find(picture, "p:blipFill/a:blip")!.getAttributeNS(R, "embed"));
    expect(box(png)).toEqual([10, 10, 80, 40]);
    expect(find(png, "p:nvPicPr/p:cNvPr")!.getAttribute("descr")).toBe("Red swatch");
    expect(find(webp, "p:nvPicPr/p:cNvPr")!.hasAttribute("descr")).toBe(false);
    expect(media(webp)).toEndWith(".png");
    expect(find(webp, "p:blipFill/a:blip/a:alphaModFix")!.getAttribute("amt")).toBe("50000");

    const icon = rendered.files[media(svg)]!;
    expect(media(svg)).toEndWith(".png");
    expect(pngSize(icon)).toEqual([256, 256]);
    const inked = pixels(icon).filter(pixel => (pixel[3] ?? 255) > 200);
    expect(inked.length).toBeGreaterThan(0);
    expect(inked.every(pixel => pixel[0] === 255 && pixel[1] === 0 && pixel[2] === 0)).toBe(true);

    expect(box(cropped)).toEqual([200, 25, 200, 50]);
    const crop = find(cropped, "p:blipFill/a:srcRect")!;
    expect(["l", "t", "r", "b"].map(side => Number(crop.getAttribute(side) ?? 0) / 100000)).toEqual(
      [0, 0.25, 0, 0.25],
    );
    const geometry = find(cropped, "p:spPr/a:prstGeom")!;
    expect([
      geometry.getAttribute("prst"),
      find(geometry, "a:avLst/a:gd")!.getAttribute("fmla"),
    ]).toEqual(["roundRect", "val 20000"]);
    expect(find(round, "p:spPr/a:prstGeom")!.getAttribute("prst")).toBe("ellipse");
  });

  test("找不到的图片画占位框并警告", () => {
    const { slide, warnings } = render([
      { image: "media/nope.webp", bbox: [10, 10, 80, 40], desc: "Team photo" },
    ]);
    expect(warnings).toEqual([
      "[slide 1] blocks/0: image not found: 'media/nope.webp'; a placeholder was drawn instead",
    ]);
    const placeholder = shapes(slide)[0]!;
    expect([placeholder.localName, find(placeholder, "p:spPr/a:prstGeom") !== undefined]).toEqual([
      "sp",
      true,
    ]);
    expect(text(placeholder)).toBe("Team photo");
    expect(find(placeholder, "p:spPr/a:ln/a:prstDash")!.getAttribute("val")).toBe("dash");
  });

  test("拉变形的图片报出来", () => {
    const blocks = [
      { image: "wide.png", bbox: [480, 160, 100, 100] },
      { image: "wide.png", bbox: [0, 0, 204, 100] },
      {
        image: "wide.png",
        bbox: [0, 200, 400, 200],
        clip: { rect: "", bbox: [100, 250, 100, 100] },
      },
    ];
    const { slide, warnings } = render(blocks, {}, { "wide.png": PHOTO });
    expect(shapes(slide)).toHaveLength(3);
    expect(warnings).toEqual([
      "[slide 1] blocks/0: image 'wide.png' changes aspect ratio from 2.00 to 1.00 (2.00x distortion); adjust width/height to match the source ratio or add a clip window",
    ]);
  });
});

describe("转 PPT 的图表", () => {
  test("图表样例", () => {
    const rendered = renderFixture("chart.forge");
    expect(rendered.warnings).toEqual([
      "[slide 1] blocks/5: chart engine 'vega_lite' is not supported yet; a placeholder was drawn instead",
      "[slide 1] blocks/6: chart engine 'smartart' is not supported yet; a placeholder was drawn instead",
    ]);
    const all = shapes(rendered.slides[0]!);
    const frames = all.filter(
      shape => find(shape, "a:graphic/a:graphicData/c:chart") !== undefined,
    );
    const charts = frames.map(frame => chartSpace(rendered, frame));
    expect(charts.map(chartType)).toEqual([
      "COLUMN_CLUSTERED",
      "COLUMN_CLUSTERED",
      "DOUGHNUT",
      "LINE",
    ]);
    expect(box(all[1]!)).toEqual([58, 100, 420, 180]);
    expect(all.slice(5).map(text)).toEqual(["chart (vega_lite)", "chart (smartart)"]);

    const [simple, styled, doughnut, line] = charts as [Element, Element, Element, Element];
    const [series] = findAll(plot(simple), "c:ser");
    expect(
      findAll(series, "c:cat/c:strRef/c:strCache/c:pt/c:v").map(node => node.textContent),
    ).toEqual(["Q1", "Q2"]);
    expect([
      seriesName(series!),
      findAll(series, "c:val/c:numRef/c:numCache/c:pt/c:v").map(node => Number(node.textContent)),
    ]).toEqual(["Revenue", [12.5, 18.2]]);
    expect([find(simple, "c:chart/c:legend"), find(simple, "c:chart/c:title")]).toEqual([
      undefined,
      undefined,
    ]);
    expect(find(simple, "c:chart/c:plotArea/c:valAx/c:majorGridlines")).toBeUndefined();
    expect(find(plot(simple), "c:varyColors")!.getAttribute("val")).toBe("0");
    expect(find(series!, "c:invertIfNegative")!.getAttribute("val")).toBe("0");

    const styledSeries = find(plot(styled), "c:ser")!;
    expect(find(styledSeries, "c:spPr/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("211C3C");
    const point = find(styledSeries, "c:dPt")!;
    expect(find(point, "c:idx")!.getAttribute("val")).toBe("1");
    expect(find(point, "c:spPr/a:gradFill/a:lin")!.getAttribute("ang")).toBe("5400000");
    const labels = find(styledSeries, "c:dLbls")!;
    expect(find(labels, "c:numFmt")!.getAttribute("formatCode")).toBe("0.0");
    expect(find(labels, "c:dLblPos")!.getAttribute("val")).toBe("outEnd");
    expect(find(labels, "c:txPr/a:p/a:pPr/a:defRPr")!.getAttribute("sz")).toBe("1200");
    expect(find(plot(styled), "c:gapWidth")!.getAttribute("val")).toBe("40");
    const valueAxis = find(styled, "c:chart/c:plotArea/c:valAx")!;
    expect(flag(find(valueAxis, "c:delete"), true)).toBe(true);
    expect(
      ["c:scaling/c:min", "c:scaling/c:max"].map(path =>
        Number(find(valueAxis, path)!.getAttribute("val")),
      ),
    ).toEqual([0, 25]);
    expect(flag(find(styled, "c:chart/c:plotArea/c:catAx/c:delete"), true)).toBe(false);

    expect(find(doughnut, "c:chart/c:legend")).toBeDefined();
    expect(findAll(doughnut, ".//c:dPt")).toHaveLength(3);
    expect(findAll(plot(line), "c:ser").map(seriesName)).toEqual(["2023", "2024"]);
    expect(
      findAll(plot(line), "c:ser").map(lineSeries =>
        find(lineSeries, "c:spPr/a:ln/a:solidFill/a:srgbClr")!.getAttribute("val"),
      ),
    ).toEqual(["7AA9D6", "051C2C"]);

    for (const chart of charts)
      expect(findAll(chart, ".//c:axId").every(node => Number(node.getAttribute("val")) > 0)).toBe(
        true,
      );
  });

  test("带图片和图表的文件里，每个部件都登记了自己的类型", () => {
    const { files } = render(
      [
        { image: "photo.png", bbox: [0, 0, 80, 40] },
        {
          chart: {
            type: "bar",
            data: {
              table: [
                ["k", "A"],
                ["x", 3],
              ],
            },
          },
          bbox: [0, 60, 300, 200],
        },
      ],
      {},
      { "photo.png": PHOTO },
    );
    const types = new Map(
      children(parse(files["[Content_Types].xml"]!)).map(node => [
        node.getAttribute("PartName") ?? `*.${node.getAttribute("Extension")}`,
        node.getAttribute("ContentType"),
      ]),
    );
    const typeOf = (part: string) =>
      types.get(`/${part}`) ?? types.get(`*${part.slice(part.lastIndexOf("."))}`);
    expect(
      Object.keys(files).filter(
        part =>
          part !== "[Content_Types].xml" && [undefined, "application/xml"].includes(typeOf(part)!),
      ),
    ).toEqual([]);
    const office = "application/vnd.openxmlformats-officedocument";
    expect(
      [
        "ppt/slides/slide1.xml",
        "ppt/charts/chart1.xml",
        "ppt/embeddings/Microsoft_Excel_Sheet1.xlsx",
        "ppt/media/image1.png",
      ].map(typeOf),
    ).toEqual([
      `${office}.presentationml.slide+xml`,
      `${office}.drawingml.chart+xml`,
      `${office}.spreadsheetml.sheet`,
      "image/png",
    ]);
  });

  test("图表写的每个单元格范围，在内嵌的 Excel 里都是图上的那些字和数", () => {
    const rendered = renderFixture("chart.forge");
    const links = shapes(rendered.slides[0]!).flatMap(frame =>
      findAll(frame, "a:graphic/a:graphicData/c:chart"),
    );
    expect(links).toHaveLength(4);
    for (const link of links) {
      const part = related(rendered, rId(link));
      const space = parse(rendered.files[part]!);
      const workbook = children(
        parse(rendered.files[`ppt/charts/_rels/${basename(part)}.rels`]!),
      ).find(rel => rel.getAttribute("Id") === rId(find(space, "c:externalData")))!;
      const book = unzipSync(rendered.files[join("ppt/charts", workbook.getAttribute("Target")!)]!);
      const strings = children(parse(book["xl/sharedStrings.xml"]!)).map(item => item.textContent);
      const cells = new Map(
        Array.from(
          parse(book["xl/worksheets/sheet1.xml"]!).getElementsByTagNameNS("*", "c"),
          cell => [
            cell.getAttribute("r"),
            cell.getAttribute("t") === "s" ? strings[Number(cell.textContent)] : cell.textContent,
          ],
        ),
      );
      const ranges = [
        ...findAll(space, ".//c:strRef").map(ref => [ref, "c:strCache", String] as const),
        ...findAll(space, ".//c:numRef").map(ref => [ref, "c:numCache", Number] as const),
      ];
      expect(ranges).toHaveLength(findAll(plot(space), "c:ser").length * 3);
      for (const [ref, cache, read] of ranges) {
        const range = find(ref, "c:f")!.textContent!;
        const [, column, first, last = first] = /^Sheet1!\$([A-Z]+)\$(\d+)(?::\$\1\$(\d+))?$/.exec(
          range,
        )!;
        const named = Array.from({ length: Number(last) - Number(first) + 1 }, (_, k) =>
          read(cells.get(`${column}${Number(first) + k}`)),
        );
        expect([range, named]).toEqual([
          range,
          findAll(ref, `${cache}/c:pt/c:v`).map(value => read(value.textContent)),
        ]);
      }
    }
  });

  test("堆叠和横条图：方向、摆法、两条轴的位置、标签不写堆叠图不认的位置", () => {
    const data = {
      table: [
        ["k", "A", "B"],
        ["x", 4, 2],
        ["y", -2, 6],
      ],
    };
    const made = (look: Record<string, unknown>) => {
      const rendered = render([
        {
          chart: {
            type: "bar",
            data,
            series: [{ value: "A", labels: { position: "outside" } }, "B"],
            ...look,
          },
          chart_engine: "mso",
          bbox: [0, 0, 300, 200],
        },
      ]);
      expect(rendered.warnings).toEqual([]);
      const chart = chartSpace(rendered, shapes(rendered.slide)[0]!),
        area = "c:chart/c:plotArea",
        val = (path: string) => find(chart, path)?.getAttribute("val");
      return [
        ...["barDir", "grouping", "overlap", "ser/c:dLbls/c:dLblPos"].map(name =>
          val(`${area}/c:barChart/c:${name}`),
        ),
        val(`${area}/c:catAx/c:axPos`),
        val(`${area}/c:valAx/c:axPos`),
        find(chart, `${area}/c:valAx/c:numFmt`)?.getAttribute("formatCode"),
      ];
    };
    expect(made({})).toEqual(["col", "clustered", undefined, "outEnd", "b", "l", undefined]);
    expect(made({ stacked: true })).toEqual([
      "col",
      "stacked",
      "100",
      undefined,
      "b",
      "l",
      undefined,
    ]);
    expect(made({ horizontal: true })).toEqual([
      "bar",
      "clustered",
      undefined,
      "outEnd",
      "l",
      "b",
      undefined,
    ]);
    expect(made({ horizontal: true, stacked: "percent" })).toEqual([
      "bar",
      "percentStacked",
      "100",
      undefined,
      "l",
      "b",
      "0%",
    ]);
  });

  test("图表数据表里的分类名和系列名照原样是字：等号开头的不变成公式，带 mailto: 的不丢前缀，只写 file:// 的照样转得出来", () => {
    const labels = [
        "=1+1",
        "mailto:a@example.com",
        "internal:Sheet2!A1",
        "http://example.com/x",
        "file://",
      ],
      name = "=SUM(1,2)";
    const rendered = render([
      {
        chart: {
          type: "bar",
          data: { table: [["k", name], ...labels.map((label, k) => [label, k + 1])] },
        },
        chart_engine: "mso",
        bbox: [0, 0, 300, 200],
      },
    ]);
    expect(rendered.warnings).toEqual([]);
    const book = unzipSync(rendered.files["ppt/embeddings/Microsoft_Excel_Sheet1.xlsx"]!),
      sheet = strFromU8(book["xl/worksheets/sheet1.xml"]!),
      strings = [...strFromU8(book["xl/sharedStrings.xml"]!).matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(
        found => found[1],
      ),
      written = (ref: string) => {
        const cell = new RegExp(`<c r="${ref}"[^>]*t="s"><v>(\\d+)</v></c>`).exec(sheet);
        return cell ? strings[Number(cell[1])] : undefined;
      };
    expect(["A2", "A3", "A4", "A5", "A6", "B1"].map(written)).toEqual([...labels, name]);
    expect(sheet).not.toContain("<f");
  });

  const lone = (chart: Record<string, unknown>) => {
    const rendered = render([
      {
        chart: {
          data: {
            table: [
              ["k", "A"],
              ["x", 3],
              ["y", 2],
              ["z", 4],
            ],
          },
          ...chart,
        },
        bbox: [0, 0, 300, 200],
      },
    ]);
    const frame = shapes(rendered.slide).find(shape =>
      find(shape, "a:graphic/a:graphicData/c:chart"),
    );
    return {
      warnings: rendered.warnings,
      drawn: frame ? plot(chartSpace(rendered, frame)) : undefined,
    };
  };

  test("图表里超出范围的数取最近的一头，图照样在，说一次", () => {
    const value = (drawn: Element | undefined, path: string, name = "val") =>
      find(drawn, path)?.getAttribute(name);
    for (const [chart, path, name, used, said] of [
      [
        { type: "bar", bar_gap: 600 },
        "c:gapWidth",
        "val",
        "500",
        "chart bar_gap must be 0 to 500, not 600; 500 was used",
      ],
      [
        { type: "column", bar_gap: -5 },
        "c:gapWidth",
        "val",
        "0",
        "chart bar_gap must be 0 to 500, not -5; 0 was used",
      ],
      [
        { type: "line", series: [{ value: "A", marker: { size: 1 } }] },
        "c:ser/c:marker/c:size",
        "val",
        "2",
        "marker size must be 2 to 72, not 1; 2 was used",
      ],
      [
        { type: "bar", series: [{ value: "A", labels: { st: "5000pt" } }] },
        "c:ser/c:dLbls/c:txPr/a:p/a:pPr/a:defRPr",
        "sz",
        "400000",
        "chart font size must be 1 to 4000, not 5000; 4000 was used",
      ],
    ] as const) {
      const { warnings, drawn } = lone(chart);
      expect([value(drawn, path, name), warnings]).toEqual([used, [`[slide 1] blocks/0: ${said}`]]);
    }
  });

  test("单独上色的点：柱子、折线、饼图和环形图写进这个点，面积图不写并说一声；对不上类别的不写，图照样在", () => {
    const colours = (type: string, index: number) => {
      const { warnings, drawn } = lone({
        type,
        series: [{ value: "A", points: [{ index, fill: "#FF0000" }] }],
      });
      return [
        findAll(drawn, "c:ser/c:dPt").map(point => [
          find(point, "c:idx")!.getAttribute("val"),
          findAll(point, ".//a:srgbClr").map(node => node.getAttribute("val")),
        ]),
        warnings,
      ];
    };
    for (const type of ["bar", "column", "line", "pie", "doughnut"])
      expect([type, colours(type, 1)]).toEqual([type, [[["1", ["FF0000"]]], []]]);
    expect(colours("area", 1)).toEqual([
      [],
      ["[slide 1] blocks/0: series points do not work on area; ignored"],
    ]);
    for (const index of [-1, 3]) {
      expect(
        lone({ type: "bar", series: [{ value: "A", points: [{ index }] }] }).drawn,
      ).toBeDefined();
      expect(colours("bar", index)).toEqual([
        [],
        [
          `[slide 1] blocks/0: series points index must be a whole number from 0 to 2, not ${index}; ignored`,
        ],
      ]);
    }
  });

  test("没有数据的图表跳过", () => {
    const { slide, warnings } = render([
      { chart: { type: "bar" }, chart_engine: "mso", bbox: [0, 0, 100, 50] },
    ]);
    expect(shapes(slide)).toHaveLength(0);
    expect(warnings[0]).toContain(
      "chart could not be rendered (ValueError: an mso chart needs `data.table`",
    );
  });

  test("不认识的图表类型画占位框", () => {
    const chart = { type: "radar", data: { table: [{ tr: ["a", "b"] }, { tr: ["x", 1] }] } };
    const { slide, warnings } = render([{ chart, chart_engine: "mso", bbox: [0, 0, 100, 50] }]);
    expect(text(shapes(slide)[0]!)).toBe("chart (radar)");
    expect(warnings).toEqual([
      "[slide 1] blocks/0: chart type 'radar' is not supported yet; a placeholder was drawn instead",
    ]);
  });

  test("面积图的数值轴带着第一组数的格式，单位才写得到轴上", () => {
    const chart = {
      type: "area",
      data: {
        table: [
          ["k", "v"],
          ["a", 1],
        ],
        col_formats: ["", 'General"万元"'],
      },
    };
    const rendered = render([{ chart, chart_engine: "mso", bbox: [0, 0, 300, 200] }]);
    expect(
      find(
        find(chartSpace(rendered, shapes(rendered.slide)[0]!), ".//c:valAx"),
        "c:numFmt",
      )?.getAttribute("formatCode"),
    ).toBe('General"万元"');
  });

  test("面积图里空着的点照样落到 0，但不标数：按规范把这一个点的标签写成删掉的", () => {
    const labels = (type: string, value: number | null) => {
      const chart = {
        type,
        series: [{ value: "v", labels: { st: "9pt" } }],
        data: {
          table: [
            ["k", "v"],
            ["a", 1],
            ["b", value],
            ["c", 3],
          ],
        },
      };
      const rendered = render([{ chart, chart_engine: "mso", bbox: [0, 0, 300, 200] }]),
        space = chartSpace(rendered, shapes(rendered.slide)[0]!);
      const own = children(find(find(space, ".//c:ser"), "c:dLbls")!);
      return {
        gone: own
          .filter(node => node.localName === "dLbl")
          .map(node => children(node).map(kid => [kid.localName, kid.getAttribute("val")])),
        first: own[0]!.localName,
        blanks: find(space, "c:chart/c:dispBlanksAs")!.getAttribute("val"),
      };
    };
    expect(labels("area", null)).toEqual({
      gone: [
        [
          ["idx", "1"],
          ["delete", "1"],
        ],
      ],
      first: "dLbl",
      blanks: "zero",
    });
    expect(labels("area", 0).gone).toEqual([]);
    for (const type of ["line", "bar"]) expect([type, labels(type, null).gone]).toEqual([type, []]);
  });

  test("标签写 show: false 就不标数", () => {
    const shown = (labels: object) => {
      const rendered = render([
        {
          chart: {
            type: "bar",
            series: [{ value: "v", labels }],
            data: {
              table: [
                ["k", "v"],
                ["a", 1],
              ],
            },
          },
          chart_engine: "mso",
          bbox: [0, 0, 300, 200],
        },
      ]);
      return find(
        find(chartSpace(rendered, shapes(rendered.slide)[0]!), ".//c:dLbls"),
        "c:showVal",
      )?.getAttribute("val");
    };
    expect([shown({ st: "9pt" }), shown({ st: "9pt", show: false })]).toEqual(["1", undefined]);
  });

  test("图表的字体照规范顺序写拉丁、东亚、复杂文种", () => {
    const chart = {
      type: "bar",
      series: [{ value: "v", labels: { st: "lt+ea+cs:微软雅黑, 12pt" } }],
      data: { table: [{ tr: ["k", "v"] }, { tr: ["a", 1] }] },
    };
    const rendered = render([{ chart, chart_engine: "mso", bbox: [0, 0, 300, 200] }]);
    const labels = find(chartSpace(rendered, shapes(rendered.slide)[0]!), ".//c:dLbls")!;
    const defaults = find(labels, "c:txPr/a:p/a:pPr/a:defRPr")!;
    expect(children(defaults).map(node => [node.localName, node.getAttribute("typeface")])).toEqual(
      [
        ["latin", "微软雅黑"],
        ["ea", "微软雅黑"],
        ["cs", "微软雅黑"],
      ],
    );
  });
});
