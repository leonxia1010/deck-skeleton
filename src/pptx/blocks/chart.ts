import type { Element } from "@xmldom/xmldom";
import { addChart, type ChartKind } from "../chart.ts";
import { type Color, fillElement, isGradient, isScheme, type Paint, parsePaint } from "../color.ts";
import { type Context, resolveBbox, warn } from "../context.ts";
import { addNext, elements, emu, FILL_TAGS, find, findAll, getOrAdd, insert, insertBefore, is, iter, make, removeChildren, sub, type Tag, xmlValue } from "../oxml.ts";
import { inRange } from "../presentation.ts";
import { floatStr, iterate, lookup, repr, str, toInt, truthy, ValueError } from "../../python.ts";
import { type Block, isObject, type Json, type JsonObject } from "../schema.ts";
import { parseSt, type Style } from "../style.ts";
import type { SeriesColumn } from "../xlsx.ts";
import type { ShapeTree } from "./index.ts";
import { drawPlaceholder, finish } from "./shapes.ts";

export type SeriesSpec = Readonly<{ name: string; column: number; spec: JsonObject }>;

export const TYPES: Readonly<Record<string, ChartKind>> = { bar: "column", column: "column", line: "line", area: "area", pie: "pie", doughnut: "doughnut" };
export const ROUND = new Set(["pie", "doughnut"]);
const POSITIONED_LABELS = new Set(["bar", "column", "pie"]);
const LEGEND_POSITIONS: Readonly<Record<string, string>> = { right: "r", left: "l", top: "t", bottom: "b" };
const LABEL_POSITIONS: Readonly<Record<string, string>> = { outside: "outEnd", inside: "inEnd", center: "ctr" };
const LEGEND_RIGHT = "r";
const DEFAULT_GAP = 150n;
const GAP_RANGE = [0n, 500n] as const;
const FONT_SIZE_RANGE = [100n, 400000n] as const;
const POINT_INDEX_RANGE = [0n, 4294967295n] as const;
const EMU_PER_POINT = 12700;
const EMU_PER_CENTIPOINT = 127n;
const LINE_WIDTH = 2.25;
const FIRST_AXIS_ID = 100001;
const PLOT_TAGS: readonly Tag[] = ["c:barChart", "c:lineChart", "c:areaChart", "c:pieChart", "c:doughnutChart"];

const CHART_SEQUENCE: readonly Tag[] = ["c:title", "c:autoTitleDeleted", "c:pivotFmts", "c:view3D", "c:floor", "c:sideWall", "c:backWall", "c:plotArea", "c:legend", "c:plotVisOnly", "c:dispBlanksAs", "c:showDLblsOverMax", "c:extLst"];
const SERIES_SEQUENCE: readonly Tag[] = ["c:idx", "c:order", "c:tx", "c:spPr", "c:invertIfNegative", "c:pictureOptions", "c:marker", "c:explosion", "c:dPt", "c:dLbls", "c:trendline", "c:errBars", "c:cat", "c:val", "c:xVal", "c:yVal", "c:shape", "c:smooth", "c:bubbleSize", "c:bubble3D", "c:extLst"];
const POINT_SEQUENCE: readonly Tag[] = ["c:idx", "c:invertIfNegative", "c:marker", "c:bubble3D", "c:explosion", "c:spPr", "c:pictureOptions", "c:extLst"];
const LABELS_SEQUENCE: readonly Tag[] = ["c:dLbl", "c:numFmt", "c:spPr", "c:txPr", "c:dLblPos", "c:showLegendKey", "c:showVal", "c:showCatName", "c:showSerName", "c:showPercent", "c:showBubbleSize", "c:separator", "c:showLeaderLines", "c:leaderLines", "c:extLst"];
const BAR_SEQUENCE: readonly Tag[] = ["c:barDir", "c:grouping", "c:varyColors", "c:ser", "c:dLbls", "c:gapWidth", "c:overlap", "c:serLines", "c:axId", "c:extLst"];
const AXIS_HEAD: readonly Tag[] = ["c:axId", "c:scaling", "c:delete", "c:axPos", "c:majorGridlines", "c:minorGridlines", "c:title", "c:numFmt", "c:majorTickMark", "c:minorTickMark", "c:tickLblPos", "c:spPr", "c:txPr", "c:crossAx", "c:crosses", "c:crossesAt"];
const CATEGORY_AXIS_SEQUENCE: readonly Tag[] = [...AXIS_HEAD, "c:auto", "c:lblAlgn", "c:lblOffset", "c:tickLblSkip", "c:tickMarkSkip", "c:noMultiLvlLbl", "c:extLst"];
const VALUE_AXIS_SEQUENCE: readonly Tag[] = [...AXIS_HEAD, "c:crossBetween", "c:majorUnit", "c:minorUnit", "c:dispUnits", "c:extLst"];
const SCALING_SEQUENCE: readonly Tag[] = ["c:logBase", "c:orientation", "c:max", "c:min", "c:extLst"];
const LEGEND_SEQUENCE: readonly Tag[] = ["c:legendPos", "c:legendEntry", "c:layout", "c:overlay", "c:spPr", "c:txPr", "c:extLst"];
const SHAPE_SEQUENCE: readonly Tag[] = ["a:xfrm", "a:custGeom", "a:prstGeom", ...FILL_TAGS, "a:ln", "a:effectLst", "a:effectDag", "a:scene3d", "a:sp3d", "a:extLst"];
const LINE_SEQUENCE: readonly Tag[] = ["a:noFill", "a:solidFill", "a:gradFill", "a:pattFill", "a:prstDash", "a:custDash", "a:round", "a:bevel", "a:miter", "a:headEnd", "a:tailEnd", "a:extLst"];
const LINE_FILLS: readonly Tag[] = LINE_SEQUENCE.slice(0, 4);
const RUN_SEQUENCE: readonly Tag[] = [...FILL_TAGS, "a:effectLst", "a:effectDag", "a:highlight", "a:uLnTx", "a:uLn", "a:uFillTx", "a:uFill", "a:latin", "a:ea", "a:cs", "a:sym", "a:hlinkClick", "a:hlinkMouseOver", "a:rtl", "a:extLst"];
const COLOR_TAGS: readonly Tag[] = ["a:scrgbClr", "a:srgbClr", "a:hslClr", "a:sysClr", "a:schemeClr", "a:prstClr"];

function after(sequence: readonly Tag[], tag: Tag): readonly Tag[] {
  return sequence.slice(sequence.indexOf(tag) + 1);
}

function getOrAddIn(parent: Element, tag: Tag, sequence: readonly Tag[]): Element {
  return getOrAdd(parent, tag, after(sequence, tag));
}

export function renderChart(shapes: ShapeTree, block: Block, ctx: Context): void {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "chart has no usable bbox; skipped");
    return;
  }
  const spec = block.chart!;
  if (!isObject(spec)) throw new ValueError("chart payload must be an object");
  const engine = truthy(block.chart_engine) ? block.chart_engine! : guessEngine(spec);
  if (engine !== "mso") {
    warn(ctx, `chart engine ${repr(engine)} is not supported yet; a placeholder was drawn instead`);
    drawPlaceholder(shapes, block, "chart", bbox, `chart (${str(engine)})`, ctx);
    return;
  }
  const kind = Object.hasOwn(spec, "type") ? str(spec.type!) : "bar";
  if (!Object.hasOwn(TYPES, kind)) {
    warn(ctx, `chart type ${repr(kind)} is not supported yet; a placeholder was drawn instead`);
    drawPlaceholder(shapes, block, "chart", bbox, `chart (${kind})`, ctx);
    return;
  }

  const [header, rows, formats] = table(spec.data);
  const seriesSpecs = resolveSeries(spec.series, header);
  const categories = rows.map(row => (row.length ? label(row[0]!) : ""));
  const columns: SeriesColumn[] = seriesSpecs.map(({ name, column }) => ({
    name,
    values: rows.map(row => (column < row.length ? number(row[column]!) : null)),
    numberFormat: formats.get(column) ?? "General",
  }));

  const [left, top, width, height] = bbox;
  const box = [emu(left), emu(top), emu(width), emu(height)] as const;
  const { frame, chartSpace } = addChart(shapes.presentation.pkg, shapes.part, shapes.tree, TYPES[kind]!, box, { categories, series: columns });
  const chart = find(chartSpace, "c:chart")!;
  renumberAxes(chartSpace);
  removeChildren(chart, ["c:title"]);
  getOrAddIn(chart, "c:autoTitleDeleted", CHART_SEQUENCE).setAttribute("val", "1");
  applyFont(defaultRunProperties(find(chartSpace, "c:txPr")!), ctx.style);
  const plot = elements(find(chart, "c:plotArea")!).find(isPlot)!;
  findAll(plot, "c:ser")
    .slice(0, seriesSpecs.length)
    .forEach((series, index) => styleSeries(series, seriesSpecs[index]!.spec, kind));
  const gap = spec.bar_gap;
  if ((kind === "bar" || kind === "column") && (typeof gap === "number" || typeof gap === "boolean")) setGapWidth(plot, toInt(gap));
  if (!ROUND.has(kind)) styleAxes(chart, spec.axes);
  styleLegend(chart, spec.legend, ROUND.has(kind) || seriesSpecs.length > 1);
  finish(frame, block, "chart", bbox, ctx);
}

function isPlot(node: Element): boolean {
  return PLOT_TAGS.some(tag => is(node, tag));
}

export function guessEngine(spec: JsonObject): string {
  if (Object.hasOwn(spec, "mark") || Object.hasOwn(spec, "encoding")) return "vega_lite";
  if (Object.hasOwn(spec, "layout") || Object.hasOwn(spec, "nodes")) return "smartart";
  return "mso";
}

export function table(data: Json | undefined): readonly [header: Json[], rows: Json[][], formats: Map<number, Json>] {
  if (!isObject(data) || !Array.isArray(data.table) || !data.table.length) throw new ValueError("an mso chart needs `data.table` with a header row");
  const rows = (data.table as readonly Json[]).map(row => (isObject(row) ? iterate(Object.hasOwn(row, "tr") ? row.tr! : []) : iterate(row)));
  const given = data.col_formats;
  const formats = new Map<number, Json>();
  if (Array.isArray(given)) (given as readonly Json[]).forEach((text, index) => truthy(text) && formats.set(index, text));
  return [rows[0]!, rows.slice(1), formats];
}

export function resolveSeries(given: Json | undefined, header: readonly Json[]): SeriesSpec[] {
  const names = header.map(label);
  const items: readonly Json[] = Array.isArray(given) && given.length ? given : names.slice(1);
  return items.map((item, position) => {
    const spec = isObject(item) ? item : {};
    const name = label(isObject(item) ? (Object.hasOwn(item, "value") ? item.value! : "") : item);
    const column = names.slice(1).includes(name) ? names.indexOf(name) : position + 1;
    if (column >= names.length) throw new ValueError(`series ${repr(name)} has no column in data.table`);
    return { name: name || names[column]!, column, spec };
  });
}

export function label(value: Json): string {
  return typeof value === "number" && Number.isInteger(value) ? BigInt(value).toString() : str(value);
}

export function number(value: Json): number | null {
  return typeof value === "number" ? value : null;
}

function paintOf(value: Json | undefined): Paint | null {
  return typeof value === "string" ? parsePaint(value) : null;
}

function renumberAxes(chartSpace: Element): void {
  const renamed = new Map<string, string>();
  for (const tag of ["c:axId", "c:crossAx"] as const) {
    for (const node of iter(chartSpace, [tag])) {
      const old = node.getAttribute("val") ?? "";
      if (!renamed.has(old)) renamed.set(old, String(FIRST_AXIS_ID + renamed.size));
      node.setAttribute("val", renamed.get(old)!);
    }
  }
}

function setFill(holder: Element, sequence: readonly Tag[], paint: Paint, asLine: boolean): void {
  const properties = getOrAddIn(holder, "c:spPr", sequence);
  const doc = holder.ownerDocument!;
  if (asLine) {
    removeChildren(properties, ["a:ln"]);
    sub(properties, "a:ln", { w: emu(LINE_WIDTH), cap: "rnd" }).appendChild(fillElement(doc, paint));
  } else {
    removeChildren(properties, FILL_TAGS);
    insert(properties, 0, fillElement(doc, paint));
  }
}

function pointFor(series: Element, index: number | boolean): Element {
  const wanted = toInt(index).toString();
  const existing = findAll(series, "c:dPt").find(point => find(point, "c:idx")?.getAttribute("val") === wanted);
  if (existing) return existing;
  const point = insertBefore(series, make(series.ownerDocument!, "c:dPt"), after(SERIES_SEQUENCE, "c:dPt"));
  const idx = sub(point, "c:idx");
  const value = inRange(toInt(index), POINT_INDEX_RANGE);
  idx.setAttribute("val", typeof index === "boolean" ? (index ? "True" : "False") : value);
  return point;
}

function newDataLabels(series: Element): Element {
  const labels = make(series.ownerDocument!, "c:dLbls");
  for (const tag of ["c:showLegendKey", "c:showVal", "c:showCatName", "c:showSerName", "c:showPercent", "c:showBubbleSize"] as const) sub(labels, tag, { val: "0" });
  sub(labels, "c:showLeaderLines", { val: "1" });
  return insertBefore(series, labels, after(SERIES_SEQUENCE, "c:dLbls"));
}

function newTextProperties(parent: Element, successors: readonly Tag[]): Element {
  const properties = make(parent.ownerDocument!, "c:txPr");
  sub(properties, "a:bodyPr");
  sub(properties, "a:lstStyle");
  sub(sub(sub(properties, "a:p"), "a:pPr"), "a:defRPr");
  return insertBefore(parent, properties, successors);
}

function textProperties(parent: Element, successors: readonly Tag[]): Element {
  return find(parent, "c:txPr") ?? newTextProperties(parent, successors);
}

function defaultRunProperties(properties: Element): Element {
  const paragraph = find(properties, "a:p")!;
  const paragraphProperties = getOrAdd(paragraph, "a:pPr", ["a:r", "a:br", "a:fld", "a:endParaRPr"]);
  return getOrAdd(paragraphProperties, "a:defRPr", ["a:extLst"]);
}

function styleSeries(series: Element, spec: JsonObject, kind: string): void {
  const asLine = kind === "line";
  const fill = paintOf(spec.fill);
  if (fill !== null) setFill(series, SERIES_SEQUENCE, fill, asLine);
  const points = spec.points;
  for (const point of Array.isArray(points) ? (points as readonly Json[]) : []) {
    const pointFill = isObject(point) ? paintOf(point.fill) : null;
    const index = isObject(point) ? point.index : undefined;
    if (pointFill !== null && ((typeof index === "number" && Number.isInteger(index)) || typeof index === "boolean")) {
      setFill(pointFor(series, index), POINT_SEQUENCE, pointFill, asLine);
    }
  }
  if (!truthy(spec.labels)) return;
  const labels = isObject(spec.labels) ? spec.labels : {};
  const dataLabels = find(series, "c:dLbls") ?? newDataLabels(series);
  getOrAddIn(dataLabels, "c:showVal", LABELS_SEQUENCE).setAttribute("val", "1");
  if (truthy(labels.format)) {
    const numberFormat = getOrAddIn(dataLabels, "c:numFmt", LABELS_SEQUENCE);
    numberFormat.setAttribute("formatCode", xmlValue(str(labels.format!)));
    numberFormat.setAttribute("sourceLinked", "0");
  }
  const position = lookup(LABEL_POSITIONS, Object.hasOwn(labels, "position") ? labels.position! : "");
  if (position !== undefined && POSITIONED_LABELS.has(kind)) getOrAddIn(dataLabels, "c:dLblPos", LABELS_SEQUENCE).setAttribute("val", position);
  const font = defaultRunProperties(textProperties(dataLabels, after(LABELS_SEQUENCE, "c:txPr")));
  applyFont(font, parseSt(labels.st));
}

function setGapWidth(plot: Element, gap: bigint): void {
  const gapWidth = getOrAddIn(plot, "c:gapWidth", BAR_SEQUENCE);
  if (gap === DEFAULT_GAP) gapWidth.removeAttribute("val");
  else gapWidth.setAttribute("val", inRange(gap, GAP_RANGE));
}

function axisSequence(axis: Element): readonly Tag[] {
  return is(axis, "c:catAx") ? CATEGORY_AXIS_SEQUENCE : VALUE_AXIS_SEQUENCE;
}

function axisLine(axis: Element): Element {
  return getOrAddIn(getOrAddIn(axis, "c:spPr", axisSequence(axis)), "a:ln", SHAPE_SEQUENCE);
}

function changeTo(parent: Element, tag: Tag, choices: readonly Tag[], successors: readonly Tag[]): Element {
  const existing = find(parent, tag);
  if (existing) return existing;
  removeChildren(parent, choices);
  return insertBefore(parent, make(parent.ownerDocument!, tag), successors);
}

function setSolidColor(parent: Element, choices: readonly Tag[], successors: readonly Tag[], color: Color): void {
  const solid = changeTo(parent, "a:solidFill", choices, successors);
  if (isScheme(color)) changeTo(solid, "a:schemeClr", COLOR_TAGS, []).setAttribute("val", color.scheme);
  else changeTo(solid, "a:srgbClr", COLOR_TAGS, []).setAttribute("val", color.rgb);
}

function styleAxes(chart: Element, axes: Json | undefined): void {
  const given = isObject(axes) ? axes : {};
  const plotArea = find(chart, "c:plotArea")!;
  const valueAxis = find(plotArea, "c:valAx")!;
  const categoryAxis = find(plotArea, "c:catAx") ?? find(plotArea, "c:dateAx") ?? valueAxis;
  removeChildren(valueAxis, ["c:majorGridlines"]);
  for (const [key, axis] of [["x", categoryAxis], ["y", valueAxis]] as const) {
    const spec = given[key];
    if (!isObject(spec)) continue;
    if (Object.hasOwn(spec, "show")) {
      const deleted = getOrAddIn(axis, "c:delete", axisSequence(axis));
      if (truthy(spec.show)) deleted.setAttribute("val", "0");
      else deleted.removeAttribute("val");
    }
    const stroke = spec.stroke;
    if (stroke === "none") {
      changeTo(axisLine(axis), "a:noFill", LINE_FILLS, after(LINE_SEQUENCE, "a:pattFill"));
    } else {
      const color = paintOf(stroke);
      if (color !== null && !isGradient(color)) setSolidColor(axisLine(axis), LINE_FILLS, after(LINE_SEQUENCE, "a:pattFill"), color);
    }
    const labels = spec.labels;
    if (isObject(labels) && truthy(labels.st)) {
      const font = defaultRunProperties(textProperties(axis, after(axisSequence(axis), "c:txPr")));
      applyFont(font, parseSt(labels.st));
    }
    if (key === "y") {
      const scaling = find(axis, "c:scaling")!;
      for (const [name, tag] of [["min", "c:min"], ["max", "c:max"]] as const) {
        const value = spec[name];
        if (typeof value !== "number" && typeof value !== "boolean") continue;
        removeChildren(scaling, [tag]);
        insertBefore(scaling, make(scaling.ownerDocument!, tag, { val: floatStr(Number(value)) }), after(SCALING_SEQUENCE, tag));
      }
    }
  }
}

function styleLegend(chart: Element, legend: Json | undefined, shownByDefault: boolean): void {
  const given = isObject(legend) ? legend : {};
  if (!truthy(Object.hasOwn(given, "show") ? given.show! : shownByDefault)) {
    removeChildren(chart, ["c:legend"]);
    return;
  }
  const element = find(chart, "c:legend") ?? insertBefore(chart, make(chart.ownerDocument!, "c:legend"), after(CHART_SEQUENCE, "c:legend"));
  getOrAddIn(element, "c:overlay", LEGEND_SEQUENCE).setAttribute("val", "0");
  const position = lookup(LEGEND_POSITIONS, Object.hasOwn(given, "position") ? given.position! : "");
  if (position !== undefined) {
    const legendPosition = getOrAddIn(element, "c:legendPos", LEGEND_SEQUENCE);
    if (position === LEGEND_RIGHT) legendPosition.removeAttribute("val");
    else legendPosition.setAttribute("val", position);
  }
  const font = defaultRunProperties(textProperties(element, after(LEGEND_SEQUENCE, "c:txPr")));
  applyFont(font, parseSt(given.st));
}

function applyFont(properties: Element, style: Style): void {
  if (style.sizePt) {
    const centipoints = toInt(style.sizePt * EMU_PER_POINT) / EMU_PER_CENTIPOINT;
    properties.setAttribute("sz", inRange(centipoints, FONT_SIZE_RANGE));
  }
  if (style.bold !== undefined) properties.setAttribute("b", style.bold ? "1" : "0");
  if (style.italic !== undefined) properties.setAttribute("i", style.italic ? "1" : "0");
  if (style.color && !isGradient(style.color)) setSolidColor(properties, FILL_TAGS, after(RUN_SEQUENCE, "a:grpFill"), style.color);
  if (style.font) getOrAddIn(properties, "a:latin", RUN_SEQUENCE).setAttribute("typeface", xmlValue(style.font));
  if (style.eaFont) setTypeface(properties, "a:ea", style.eaFont, ["a:latin"]);
  if (style.csFont) setTypeface(properties, "a:cs", style.csFont, ["a:ea", "a:latin"]);
}

function setTypeface(properties: Element, tag: Tag, typeface: string, anchors: readonly Tag[]): void {
  removeChildren(properties, [tag]);
  const element = make(properties.ownerDocument!, tag, { typeface });
  const anchor = anchors.map(name => find(properties, name)).find(found => found !== undefined);
  if (anchor === undefined) properties.appendChild(element);
  else addNext(anchor, element);
}

