import type { Element } from "@xmldom/xmldom";
import { elements, encodable, isXmlText, sub, walk } from "./oxml.ts";
import { CONTENT_TYPE, NS, type Package, type PartName, parseXml, REL } from "./package.ts";
import { addChartFrame } from "./presentation.ts";
import { floatStr, IndexError, str, ValueError } from "./python.ts";
import type { Json } from "./schema.ts";
import { categoryWorkbook, type SeriesColumn } from "./xlsx.ts";

export type ChartKind = "column" | "line" | "area" | "pie" | "doughnut";
export type ChartData = Readonly<{ categories: readonly string[]; series: readonly SeriesColumn[] }>;
export type Chart = Readonly<{ frame: Element; chartSpace: Element }>;

type Box = readonly [x: number, y: number, cx: number, cy: number];

const HEAD =
  "<?xml version='1.0' encoding='UTF-8' standalone='yes'?>\n" +
  '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">\n';
const TEXT_PROPERTIES = (end: string) =>
  "  <c:txPr>\n    <a:bodyPr/>\n    <a:lstStyle/>\n    <a:p>\n      <a:pPr>\n" +
  '        <a:defRPr sz="1800"/>\n' +
  `      </a:pPr>\n      ${end}\n    </a:p>\n  </c:txPr>\n</c:chartSpace>\n`;
const LEGEND = '    <c:legend>\n      <c:legendPos val="r"/>\n      <c:layout/>\n      <c:overlay val="0"/>\n    </c:legend>\n';
const NO_LABELS =
  "        <c:dLbls>\n" +
  '          <c:showLegendKey val="0"/>\n          <c:showVal val="0"/>\n          <c:showCatName val="0"/>\n' +
  '          <c:showSerName val="0"/>\n          <c:showPercent val="0"/>\n          <c:showBubbleSize val="0"/>\n';
const WELL_FORMED_TEXT = /^(?:[^<&]|&(?:amp|lt|gt|quot|apos);|&#[0-9]+;|&#x[0-9a-fA-F]+;)*$/;
const CHARACTER_REFERENCE = /&#(x[0-9a-fA-F]+|[0-9]+);/g;

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll(">", "&gt;").replaceAll("<", "&lt;");
}

function columnReference(number: number): string {
  if (number < 1 || number > 16384) throw new ValueError("column_number must be in range 1-16384");
  let reference = "";
  for (let rest = number; rest; rest = Math.floor((rest - 1) / 26)) reference = String.fromCharCode(64 + (rest % 26 || 26)) + reference;
  return reference;
}

function categoriesReference(data: ChartData): string {
  if (!data.categories.length) throw new ValueError("chart data contains no categories");
  return `Sheet1!$A$2:$A$${data.categories.length + 1}`;
}

function seriesXml(data: ChartData, index: number, between: string, after = ""): string {
  const series = data.series[index]!;
  const column = columnReference(1 + (data.categories.length ? 1 : 0) + index);
  const tx =
    "          <c:tx>\n            <c:strRef>\n" +
    `              <c:f>Sheet1!$${column}$1</c:f>\n` +
    '              <c:strCache>\n                <c:ptCount val="1"/>\n                <c:pt idx="0">\n' +
    `                  <c:v>${escape(series.name)}</c:v>\n` +
    "                </c:pt>\n              </c:strCache>\n            </c:strRef>\n          </c:tx>\n";
  const reference = categoriesReference(data);
  const categoryPoints = data.categories
    .map((label, at) => `                <c:pt idx="${at}">\n                  <c:v>${escape(label)}</c:v>\n                </c:pt>\n`)
    .join("");
  const cat =
    "          <c:cat>\n            <c:strRef>\n" +
    `              <c:f>${reference}</c:f>\n` +
    `              <c:strCache>\n                <c:ptCount val="${data.categories.length}"/>\n` +
    `${categoryPoints}              </c:strCache>\n            </c:strRef>\n          </c:cat>\n`;
  const valuePoints = series.values
    .map((value, at) => (value === null ? "" : `                <c:pt idx="${at}">\n                  <c:v>${floatStr(value)}</c:v>\n                </c:pt>\n`))
    .join("");
  const val =
    "          <c:val>\n            <c:numRef>\n" +
    `              <c:f>Sheet1!$${column}$2:$${column}$${series.values.length + 1}</c:f>\n` +
    `              <c:numCache>\n                <c:formatCode>${str(series.numberFormat)}</c:formatCode>\n` +
    `                <c:ptCount val="${series.values.length}"/>\n` +
    `${valuePoints}              </c:numCache>\n            </c:numRef>\n          </c:val>\n`;
  return `        <c:ser>\n          <c:idx val="${index}"/>\n          <c:order val="${index}"/>\n${tx}${between}${cat}${val}${after}        </c:ser>\n`;
}

function allSeries(data: ChartData, between = "", after = ""): string {
  return data.series.map((_, index) => seriesXml(data, index, between, after)).join("");
}

function categoryAxis(id: string, cross: string, numberFormat: boolean): string {
  return (
    "      <c:catAx>\n" +
    `        <c:axId val="${id}"/>\n` +
    '        <c:scaling>\n          <c:orientation val="minMax"/>\n        </c:scaling>\n' +
    '        <c:delete val="0"/>\n        <c:axPos val="b"/>\n' +
    (numberFormat ? '        <c:numFmt formatCode="General" sourceLinked="1"/>\n' : "") +
    '        <c:majorTickMark val="out"/>\n        <c:minorTickMark val="none"/>\n        <c:tickLblPos val="nextTo"/>\n' +
    `        <c:crossAx val="${cross}"/>\n` +
    '        <c:crosses val="autoZero"/>\n        <c:auto val="1"/>\n        <c:lblAlgn val="ctr"/>\n' +
    '        <c:lblOffset val="100"/>\n        <c:noMultiLvlLbl val="0"/>\n      </c:catAx>\n'
  );
}

function valueAxis(id: string, cross: string, scaling: string, numberFormat: string, crossBetween: string): string {
  return (
    "      <c:valAx>\n" +
    `        <c:axId val="${id}"/>\n${scaling}` +
    '        <c:delete val="0"/>\n        <c:axPos val="l"/>\n        <c:majorGridlines/>\n' +
    numberFormat +
    '        <c:majorTickMark val="out"/>\n        <c:minorTickMark val="none"/>\n        <c:tickLblPos val="nextTo"/>\n' +
    `        <c:crossAx val="${cross}"/>\n` +
    `        <c:crosses val="autoZero"/>\n${crossBetween}      </c:valAx>\n`
  );
}

function columnXml(data: ChartData): string {
  const series = allSeries(data);
  return (
    `${HEAD}  <c:date1904 val="0"/>\n  <c:chart>\n    <c:autoTitleDeleted val="0"/>\n    <c:plotArea>\n      <c:barChart>\n` +
    '        <c:barDir val="col"/>\n        <c:grouping val="clustered"/>\n' +
    `${series}        <c:axId val="-2068027336"/>\n        <c:axId val="-2113994440"/>\n      </c:barChart>\n` +
    categoryAxis("-2068027336", "-2113994440", false) +
    valueAxis("-2113994440", "-2068027336", "        <c:scaling/>\n", "", "") +
    '    </c:plotArea>\n    <c:dispBlanksAs val="gap"/>\n  </c:chart>\n' +
    TEXT_PROPERTIES('<a:endParaRPr lang="en-US"/>')
  );
}

function areaXml(data: ChartData): string {
  const series = allSeries(data);
  return (
    `${HEAD}  <c:date1904 val="0"/>\n  <c:roundedCorners val="0"/>\n  <c:chart>\n    <c:autoTitleDeleted val="0"/>\n` +
    '    <c:plotArea>\n      <c:layout/>\n      <c:areaChart>\n        <c:grouping val="standard"/>\n        <c:varyColors val="0"/>\n' +
    `${series}${NO_LABELS}        </c:dLbls>\n` +
    '        <c:axId val="-2101159928"/>\n        <c:axId val="-2100718248"/>\n      </c:areaChart>\n' +
    categoryAxis("-2101159928", "-2100718248", true) +
    valueAxis(
      "-2100718248",
      "-2101159928",
      '        <c:scaling>\n          <c:orientation val="minMax"/>\n        </c:scaling>\n',
      '        <c:numFmt formatCode="General" sourceLinked="1"/>\n',
      '        <c:crossBetween val="midCat"/>\n',
    ) +
    `    </c:plotArea>\n${LEGEND}` +
    '    <c:plotVisOnly val="1"/>\n    <c:dispBlanksAs val="zero"/>\n    <c:showDLblsOverMax val="0"/>\n  </c:chart>\n' +
    TEXT_PROPERTIES("<a:endParaRPr/>")
  );
}

function lineXml(data: ChartData): string {
  const series = allSeries(data, '          <c:marker>\n            <c:symbol val="none"/>\n          </c:marker>\n', '          <c:smooth val="0"/>\n');
  return (
    `${HEAD}  <c:date1904 val="0"/>\n  <c:chart>\n    <c:autoTitleDeleted val="0"/>\n    <c:plotArea>\n      <c:lineChart>\n` +
    '        <c:grouping val="standard"/>\n        <c:varyColors val="0"/>\n' +
    `${series}        <c:marker val="1"/>\n        <c:smooth val="0"/>\n` +
    '        <c:axId val="2118791784"/>\n        <c:axId val="2140495176"/>\n      </c:lineChart>\n' +
    categoryAxis("2118791784", "2140495176", false) +
    valueAxis("2140495176", "2118791784", "        <c:scaling/>\n", "", "") +
    `    </c:plotArea>\n${LEGEND}` +
    '    <c:plotVisOnly val="1"/>\n    <c:dispBlanksAs val="gap"/>\n    <c:showDLblsOverMax val="0"/>\n  </c:chart>\n' +
    TEXT_PROPERTIES('<a:endParaRPr lang="en-US"/>')
  );
}

function pieXml(data: ChartData): string {
  if (!data.series.length) throw new IndexError("list index out of range");
  return (
    `${HEAD}  <c:chart>\n    <c:autoTitleDeleted val="0"/>\n    <c:plotArea>\n      <c:pieChart>\n        <c:varyColors val="1"/>\n` +
    `${seriesXml(data, 0, "")}      </c:pieChart>\n    </c:plotArea>\n    <c:dispBlanksAs val="gap"/>\n  </c:chart>\n` +
    TEXT_PROPERTIES('<a:endParaRPr lang="en-US"/>')
  );
}

function doughnutXml(data: ChartData): string {
  const series = allSeries(data);
  return (
    `${HEAD}  <c:date1904 val="0"/>\n  <c:roundedCorners val="0"/>\n  <c:chart>\n    <c:autoTitleDeleted val="0"/>\n` +
    '    <c:plotArea>\n      <c:layout/>\n      <c:doughnutChart>\n        <c:varyColors val="1"/>\n' +
    `${series}${NO_LABELS}          <c:showLeaderLines val="1"/>\n        </c:dLbls>\n` +
    '        <c:firstSliceAng val="0"/>\n        <c:holeSize val="50"/>\n      </c:doughnutChart>\n' +
    `    </c:plotArea>\n${LEGEND}` +
    '    <c:plotVisOnly val="1"/>\n    <c:dispBlanksAs val="gap"/>\n    <c:showDLblsOverMax val="0"/>\n  </c:chart>\n' +
    TEXT_PROPERTIES("<a:endParaRPr/>")
  );
}

const WRITERS: Readonly<Record<ChartKind, (data: ChartData) => string>> = {
  column: columnXml,
  line: lineXml,
  area: areaXml,
  pie: pieXml,
  doughnut: doughnutXml,
};

export function chartXml(kind: ChartKind, data: ChartData): string {
  return WRITERS[kind](data);
}

function wellFormed(data: ChartData): boolean {
  return data.series.every(series => {
    const text = str(series.numberFormat);
    if (!WELL_FORMED_TEXT.test(text) || text.includes("]]>")) return false;
    const referenced = [...text.matchAll(CHARACTER_REFERENCE)].map(([, code]) => Number.parseInt(code!.startsWith("x") ? code!.slice(1) : code!, code!.startsWith("x") ? 16 : 10));
    return referenced.every(code => code <= 0x10ffff && isXmlText(String.fromCodePoint(code)));
  });
}

function parseChart(xml: string, data: ChartData): Element {
  encodable(xml);
  if (!isXmlText(xml) || !wellFormed(data)) throw new Error("the chart XML is not well-formed");
  const root = parseXml(xml).documentElement!;
  for (const element of walk(root)) {
    if (!elements(element).length) continue;
    for (let node = element.firstChild; node; ) {
      const next = node.nextSibling;
      if (node.nodeType === node.TEXT_NODE && !/[^ \t\n\r]/.test(node.nodeValue ?? "")) element.removeChild(node);
      node = next;
    }
  }
  return root;
}

export function addChart(pkg: Package, slide: PartName, tree: Element, kind: ChartKind, box: Box, data: ChartData): Chart {
  const chartSpace = parseChart(chartXml(kind, data), data);
  const workbook = categoryWorkbook(data.categories, data.series);
  const chartPart = pkg.nextPartname(number => `/ppt/charts/chart${number}.xml`);
  pkg.add(chartPart, CONTENT_TYPE.chart, chartSpace.ownerDocument!);
  const workbookPart = pkg.nextPartname(number => `/ppt/embeddings/Microsoft_Excel_Sheet${number}.xlsx`);
  pkg.add(workbookPart, CONTENT_TYPE.xlsx, workbook);
  const external = sub(chartSpace, "c:externalData");
  sub(external, "c:autoUpdate", { val: "0" });
  external.setAttributeNS(NS.r, "r:id", pkg.relate(chartPart, REL.package, workbookPart));
  const frame = addChartFrame(tree, pkg.relate(slide, REL.chart, chartPart), box);
  return { frame, chartSpace };
}
