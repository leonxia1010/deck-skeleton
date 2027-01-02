import type { Element } from "@xmldom/xmldom";
import { addChart } from "../chart.ts";
import {
  guessEngine,
  label,
  labelsOf,
  number,
  resolveSeries,
  ROUND,
  table,
  TYPES,
} from "../chart-data.ts";
import { type Color, fillElement, isGradient, isScheme, type Paint, parsePaint } from "../color.ts";
import { type Context, resolveBbox, warn } from "../context.ts";
import {
  addNext,
  elements,
  emu,
  FILL_TAGS,
  find,
  findAll,
  getOrAdd,
  insert,
  insertBefore,
  is,
  iter,
  make,
  removeChildren,
  sub,
  type Tag,
  xmlValue,
} from "../oxml.ts";
import { floatStr, lookup, repr, str, toInt, truthy, ValueError } from "../../python.ts";
import { type Block, isObject, type Json, type JsonObject } from "../schema.ts";
import { parseSt, type Style } from "../style.ts";
import type { SeriesColumn } from "../xlsx.ts";
import type { ShapeTree } from "./index.ts";
import { drawPlaceholder, finish } from "./shapes.ts";

export type Bars = Readonly<{ horizontal: boolean; stacked: "no" | "sum" | "percent" }>;
export type Marker = Readonly<{
  symbol: (typeof SYMBOLS)[number];
  size: number;
  fill: Paint | null;
  stroke: Paint | null;
}>;

export const SYMBOLS = [
  "circle",
  "square",
  "diamond",
  "triangle",
  "x",
  "plus",
  "star",
  "dash",
  "dot",
] as const;
export const MARKER_SIZE = 5;
const MARKER_RANGE = [2, 72] as const;
export const ACCENTS = 6;
const GRID = "#D9D9D9";
const PERCENT = "0%";
const FULL_OVERLAP = "100";
const POSITIONED_LABELS = new Set(["bar", "column", "pie"]);
const LEGEND_POSITIONS: Readonly<Record<string, string>> = {
  right: "r",
  left: "l",
  top: "t",
  bottom: "b",
};
export const LABEL_POSITIONS: Readonly<Record<string, string>> = {
  outside: "outEnd",
  inside: "inEnd",
  center: "ctr",
};
const GROUPINGS: Readonly<Record<Bars["stacked"], string>> = {
  no: "clustered",
  sum: "stacked",
  percent: "percentStacked",
};
const LEGEND_RIGHT = "r";
const DEFAULT_GAP = 150;
const GAP_RANGE = [0, 500] as const;
const FONT_SIZE_RANGE = [1, 4000] as const;
const EMU_PER_POINT = 12700;
const EMU_PER_CENTIPOINT = 127n;
const LINE_WIDTH = 2.25;
export const THIN = 0.75;
const FIRST_AXIS_ID = 100001;
const PLOT_TAGS: readonly Tag[] = [
  "c:barChart",
  "c:lineChart",
  "c:areaChart",
  "c:pieChart",
  "c:doughnutChart",
];

const CHART_SEQUENCE: readonly Tag[] = [
  "c:title",
  "c:autoTitleDeleted",
  "c:pivotFmts",
  "c:view3D",
  "c:floor",
  "c:sideWall",
  "c:backWall",
  "c:plotArea",
  "c:legend",
  "c:plotVisOnly",
  "c:dispBlanksAs",
  "c:showDLblsOverMax",
  "c:extLst",
];
const SERIES_SEQUENCE: readonly Tag[] = [
  "c:idx",
  "c:order",
  "c:tx",
  "c:spPr",
  "c:invertIfNegative",
  "c:pictureOptions",
  "c:marker",
  "c:explosion",
  "c:dPt",
  "c:dLbls",
  "c:trendline",
  "c:errBars",
  "c:cat",
  "c:val",
  "c:xVal",
  "c:yVal",
  "c:shape",
  "c:smooth",
  "c:bubbleSize",
  "c:bubble3D",
  "c:extLst",
];
const MARKER_SEQUENCE: readonly Tag[] = ["c:symbol", "c:size", "c:spPr", "c:extLst"];
const POINT_SEQUENCE: readonly Tag[] = [
  "c:idx",
  "c:invertIfNegative",
  "c:marker",
  "c:bubble3D",
  "c:explosion",
  "c:spPr",
  "c:pictureOptions",
  "c:extLst",
];
const LABELS_SEQUENCE: readonly Tag[] = [
  "c:dLbl",
  "c:numFmt",
  "c:spPr",
  "c:txPr",
  "c:dLblPos",
  "c:showLegendKey",
  "c:showVal",
  "c:showCatName",
  "c:showSerName",
  "c:showPercent",
  "c:showBubbleSize",
  "c:separator",
  "c:showLeaderLines",
  "c:leaderLines",
  "c:extLst",
];
const BAR_SEQUENCE: readonly Tag[] = [
  "c:barDir",
  "c:grouping",
  "c:varyColors",
  "c:ser",
  "c:dLbls",
  "c:gapWidth",
  "c:overlap",
  "c:serLines",
  "c:axId",
  "c:extLst",
];
const AXIS_HEAD: readonly Tag[] = [
  "c:axId",
  "c:scaling",
  "c:delete",
  "c:axPos",
  "c:majorGridlines",
  "c:minorGridlines",
  "c:title",
  "c:numFmt",
  "c:majorTickMark",
  "c:minorTickMark",
  "c:tickLblPos",
  "c:spPr",
  "c:txPr",
  "c:crossAx",
  "c:crosses",
  "c:crossesAt",
];
const CATEGORY_AXIS_SEQUENCE: readonly Tag[] = [
  ...AXIS_HEAD,
  "c:auto",
  "c:lblAlgn",
  "c:lblOffset",
  "c:tickLblSkip",
  "c:tickMarkSkip",
  "c:noMultiLvlLbl",
  "c:extLst",
];
const VALUE_AXIS_SEQUENCE: readonly Tag[] = [
  ...AXIS_HEAD,
  "c:crossBetween",
  "c:majorUnit",
  "c:minorUnit",
  "c:dispUnits",
  "c:extLst",
];
const SCALING_SEQUENCE: readonly Tag[] = [
  "c:logBase",
  "c:orientation",
  "c:max",
  "c:min",
  "c:extLst",
];
const LEGEND_SEQUENCE: readonly Tag[] = [
  "c:legendPos",
  "c:legendEntry",
  "c:layout",
  "c:overlay",
  "c:spPr",
  "c:txPr",
  "c:extLst",
];
const SHAPE_SEQUENCE: readonly Tag[] = [
  "a:xfrm",
  "a:custGeom",
  "a:prstGeom",
  ...FILL_TAGS,
  "a:ln",
  "a:effectLst",
  "a:effectDag",
  "a:scene3d",
  "a:sp3d",
  "a:extLst",
];
const LINE_SEQUENCE: readonly Tag[] = [
  "a:noFill",
  "a:solidFill",
  "a:gradFill",
  "a:pattFill",
  "a:prstDash",
  "a:custDash",
  "a:round",
  "a:bevel",
  "a:miter",
  "a:headEnd",
  "a:tailEnd",
  "a:extLst",
];
const LINE_FILLS: readonly Tag[] = LINE_SEQUENCE.slice(0, 4);
const RUN_SEQUENCE: readonly Tag[] = [
  ...FILL_TAGS,
  "a:effectLst",
  "a:effectDag",
  "a:highlight",
  "a:uLnTx",
  "a:uLn",
  "a:uFillTx",
  "a:uFill",
  "a:latin",
  "a:ea",
  "a:cs",
  "a:sym",
  "a:hlinkClick",
  "a:hlinkMouseOver",
  "a:rtl",
  "a:extLst",
];
const COLOR_TAGS: readonly Tag[] = [
  "a:scrgbClr",
  "a:srgbClr",
  "a:hslClr",
  "a:sysClr",
  "a:schemeClr",
  "a:prstClr",
];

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
  const { frame, chartSpace } = addChart(
    shapes.presentation.pkg,
    shapes.part,
    shapes.tree,
    TYPES[kind]!,
    box,
    { categories, series: columns },
  );
  const chart = find(chartSpace, "c:chart")!;
  renumberAxes(chartSpace);
  removeChildren(chart, ["c:title"]);
  getOrAddIn(chart, "c:autoTitleDeleted", CHART_SEQUENCE).setAttribute("val", "1");
  applyFont(defaultRunProperties(find(chartSpace, "c:txPr")!), sizedStyle(ctx.style, ctx));
  const plot = elements(find(chart, "c:plotArea")!).find(isPlot)!;
  const bars = barsOf(kind, spec, ctx);
  if (bars && (bars.horizontal || bars.stacked !== "no")) arrange(plot, bars);
  findAll(plot, "c:ser")
    .slice(0, seriesSpecs.length)
    .forEach((series, index) =>
      styleSeries(
        series,
        seriesSpecs[index]!.spec,
        kind,
        bars,
        markerOf(seriesSpecs[index]!.spec, index, kind, ctx),
        pointPaints(seriesSpecs[index]!.spec, rows.length, kind, ctx),
        kind === "area" ? blanksIn(columns[index]!) : [],
        ctx,
      ),
    );
  const gap = bars && gapOf(spec, ctx);
  if (gap !== null) setGapWidth(plot, gap);
  if (!ROUND.has(kind)) styleAxes(chart, spec.axes, bars, ctx);
  styleLegend(chart, spec.legend, ROUND.has(kind) || seriesSpecs.length > 1, ctx);
  finish(frame, block, "chart", bbox, ctx);
}

function broughtInto(
  [least, most]: readonly [number, number],
  given: number,
  what: string,
  ctx: Context,
): number {
  const used = Math.min(most, Math.max(least, given));
  if (used !== given)
    warn(ctx, `${what} must be ${least} to ${most}, not ${repr(given)}; ${used} was used`);
  return used;
}

export function gapOf({ bar_gap: gap }: JsonObject, ctx: Context): number | null {
  return typeof gap === "number" || typeof gap === "boolean"
    ? Math.trunc(broughtInto(GAP_RANGE, Number(gap), "chart bar_gap", ctx))
    : null;
}

export function sizedStyle(style: Style, ctx: Context): Style {
  return style.sizePt
    ? { ...style, sizePt: broughtInto(FONT_SIZE_RANGE, style.sizePt, "chart font size", ctx) }
    : style;
}

export function barsOf(kind: string, spec: JsonObject, ctx: Context): Bars | null {
  const upright = kind === "bar" || kind === "column";
  const stray = ["horizontal", "stacked"].filter(key => truthy(spec[key] ?? null));
  if (!upright && stray.length)
    warn(ctx, `chart ${stray.join(", ")} only works on bar and column; ignored for ${kind}`);
  if (!upright) return null;
  const stacked = spec.stacked ?? false;
  if (typeof stacked !== "boolean" && stacked !== "percent")
    warn(ctx, `chart stacked must be true or "percent", not ${repr(stacked)}; ignored`);
  return {
    horizontal: truthy(spec.horizontal ?? null),
    stacked: stacked === "percent" ? "percent" : stacked === true ? "sum" : "no",
  };
}

export function markerOf(
  spec: JsonObject,
  index: number,
  kind: string,
  ctx: Context,
): Marker | null {
  const given = spec.marker ?? false;
  if (!truthy(given)) return null;
  if (kind !== "line") {
    warn(ctx, "series marker only works on line; ignored");
    return null;
  }
  const look = isObject(given) ? given : {},
    { symbol = "circle", size = MARKER_SIZE } = look;
  const known = SYMBOLS.find(name => name === symbol);
  if (!known)
    warn(
      ctx,
      `marker symbol ${repr(symbol)} is not one of ${SYMBOLS.join(", ")}; a circle was drawn`,
    );
  const own = paintOf(spec.fill) ?? parsePaint(`#accent${(index % ACCENTS) + 1}`)!;
  const points =
    typeof size === "number"
      ? Math.round(broughtInto(MARKER_RANGE, size, "marker size", ctx))
      : MARKER_SIZE;
  return {
    symbol: known ?? "circle",
    size: points,
    fill: look.fill === "none" ? null : (paintOf(look.fill) ?? own),
    stroke: look.stroke === "none" ? null : (paintOf(look.stroke) ?? own),
  };
}

export function pointPaints(
  spec: JsonObject,
  count: number,
  kind: string,
  ctx: Context,
): ReadonlyMap<number, Paint> {
  const points = Array.isArray(spec.points) ? (spec.points as readonly Json[]) : [];
  const painted = points.flatMap(point => {
    const paint = isObject(point) ? paintOf(point.fill) : null;
    return paint ? [[(point as JsonObject).index ?? null, paint] as const] : [];
  });
  if (kind === "area") {
    if (painted.length) warn(ctx, "series points do not work on area; ignored");
    return new Map();
  }
  return new Map(
    painted.flatMap(([index, paint]) => {
      if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < count)
        return [[index, paint] as const];
      warn(
        ctx,
        `series points index must be a whole number from 0 to ${count - 1}, not ${repr(index)}; ignored`,
      );
      return [];
    }),
  );
}

export function gridOf(axes: Json | undefined): Paint | null {
  const y = isObject(axes) && isObject(axes.y) ? axes.y : {},
    grid = y.grid ?? false;
  return truthy(grid) ? parsePaint(typeof grid === "string" ? grid : GRID) : null;
}

function arrange(plot: Element, { horizontal, stacked }: Bars): void {
  getOrAddIn(plot, "c:barDir", BAR_SEQUENCE).setAttribute("val", horizontal ? "bar" : "col");
  getOrAddIn(plot, "c:grouping", BAR_SEQUENCE).setAttribute("val", GROUPINGS[stacked]);
  if (stacked !== "no")
    getOrAddIn(plot, "c:overlap", BAR_SEQUENCE).setAttribute("val", FULL_OVERLAP);
}

function drawMarker(series: Element, { symbol, size, fill, stroke }: Marker): void {
  const marker = getOrAddIn(series, "c:marker", SERIES_SEQUENCE),
    doc = series.ownerDocument!;
  getOrAddIn(marker, "c:symbol", MARKER_SEQUENCE).setAttribute("val", symbol);
  getOrAddIn(marker, "c:size", MARKER_SEQUENCE).setAttribute("val", String(size));
  const look = getOrAddIn(marker, "c:spPr", MARKER_SEQUENCE);
  look.appendChild(fillElement(doc, fill));
  sub(look, "a:ln", { w: emu(THIN) }).appendChild(fillElement(doc, stroke));
}

function isPlot(node: Element): boolean {
  return PLOT_TAGS.some(tag => is(node, tag));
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
    sub(properties, "a:ln", { w: emu(LINE_WIDTH), cap: "rnd" }).appendChild(
      fillElement(doc, paint),
    );
  } else {
    removeChildren(properties, FILL_TAGS);
    insert(properties, 0, fillElement(doc, paint));
  }
}

function pointFor(series: Element, index: number): Element {
  const point = insertBefore(
    series,
    make(series.ownerDocument!, "c:dPt"),
    after(SERIES_SEQUENCE, "c:dPt"),
  );
  sub(point, "c:idx", { val: String(index) });
  return point;
}

function newDataLabels(series: Element): Element {
  const labels = make(series.ownerDocument!, "c:dLbls");
  for (const tag of [
    "c:showLegendKey",
    "c:showVal",
    "c:showCatName",
    "c:showSerName",
    "c:showPercent",
    "c:showBubbleSize",
  ] as const)
    sub(labels, tag, { val: "0" });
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
  const paragraphProperties = getOrAdd(paragraph, "a:pPr", [
    "a:r",
    "a:br",
    "a:fld",
    "a:endParaRPr",
  ]);
  return getOrAdd(paragraphProperties, "a:defRPr", ["a:extLst"]);
}

const blanksIn = ({ values }: SeriesColumn): number[] =>
  values.flatMap((value, index) => (value === null ? [index] : []));

function styleSeries(
  series: Element,
  spec: JsonObject,
  kind: string,
  bars: Bars | null,
  marker: Marker | null,
  points: ReadonlyMap<number, Paint>,
  unlabelled: readonly number[],
  ctx: Context,
): void {
  const asLine = kind === "line";
  const fill = paintOf(spec.fill);
  if (fill !== null) setFill(series, SERIES_SEQUENCE, fill, asLine);
  if (marker) drawMarker(series, marker);
  for (const [index, paint] of points)
    setFill(pointFor(series, index), POINT_SEQUENCE, paint, asLine);
  const labels = labelsOf(spec);
  if (!labels) return;
  const dataLabels = find(series, "c:dLbls") ?? newDataLabels(series);
  for (const index of unlabelled) {
    const own = insertBefore(
      dataLabels,
      make(series.ownerDocument!, "c:dLbl"),
      after(LABELS_SEQUENCE, "c:dLbl"),
    );
    sub(own, "c:idx", { val: String(index) });
    sub(own, "c:delete", { val: "1" });
  }
  getOrAddIn(dataLabels, "c:showVal", LABELS_SEQUENCE).setAttribute("val", "1");
  if (truthy(labels.format)) {
    const numberFormat = getOrAddIn(dataLabels, "c:numFmt", LABELS_SEQUENCE);
    numberFormat.setAttribute("formatCode", xmlValue(str(labels.format!)));
    numberFormat.setAttribute("sourceLinked", "0");
  }
  const position = lookup(
    LABEL_POSITIONS,
    Object.hasOwn(labels, "position") ? labels.position! : "",
  );
  const outside = position === LABEL_POSITIONS.outside && bars !== null && bars.stacked !== "no";
  if (position !== undefined && POSITIONED_LABELS.has(kind) && !outside)
    getOrAddIn(dataLabels, "c:dLblPos", LABELS_SEQUENCE).setAttribute("val", position);
  const font = defaultRunProperties(textProperties(dataLabels, after(LABELS_SEQUENCE, "c:txPr")));
  applyFont(font, sizedStyle(parseSt(labels.st), ctx));
}

function setGapWidth(plot: Element, gap: number): void {
  const gapWidth = getOrAddIn(plot, "c:gapWidth", BAR_SEQUENCE);
  if (gap === DEFAULT_GAP) gapWidth.removeAttribute("val");
  else gapWidth.setAttribute("val", String(gap));
}

function axisSequence(axis: Element): readonly Tag[] {
  return is(axis, "c:catAx") ? CATEGORY_AXIS_SEQUENCE : VALUE_AXIS_SEQUENCE;
}

function axisLine(axis: Element): Element {
  return getOrAddIn(getOrAddIn(axis, "c:spPr", axisSequence(axis)), "a:ln", SHAPE_SEQUENCE);
}

function changeTo(
  parent: Element,
  tag: Tag,
  choices: readonly Tag[],
  successors: readonly Tag[],
): Element {
  const existing = find(parent, tag);
  if (existing) return existing;
  removeChildren(parent, choices);
  return insertBefore(parent, make(parent.ownerDocument!, tag), successors);
}

function setSolidColor(
  parent: Element,
  choices: readonly Tag[],
  successors: readonly Tag[],
  color: Color,
): void {
  const solid = changeTo(parent, "a:solidFill", choices, successors);
  if (isScheme(color))
    changeTo(solid, "a:schemeClr", COLOR_TAGS, []).setAttribute("val", color.scheme);
  else changeTo(solid, "a:srgbClr", COLOR_TAGS, []).setAttribute("val", color.rgb);
}

function styleAxes(chart: Element, axes: Json | undefined, bars: Bars | null, ctx: Context): void {
  const given = isObject(axes) ? axes : {};
  const plotArea = find(chart, "c:plotArea")!;
  const valueAxis = find(plotArea, "c:valAx")!;
  const categoryAxis = find(plotArea, "c:catAx") ?? find(plotArea, "c:dateAx") ?? valueAxis;
  removeChildren(valueAxis, ["c:majorGridlines"]);
  const grid = gridOf(axes);
  if (grid)
    sub(sub(getOrAddIn(valueAxis, "c:majorGridlines", VALUE_AXIS_SEQUENCE), "c:spPr"), "a:ln", {
      w: emu(THIN),
    }).appendChild(fillElement(chart.ownerDocument!, grid));
  if (bars?.horizontal)
    for (const [axis, side] of [
      [categoryAxis, "l"],
      [valueAxis, "b"],
    ] as const)
      getOrAddIn(axis, "c:axPos", axisSequence(axis)).setAttribute("val", side);
  if (bars?.stacked === "percent") {
    const format = getOrAddIn(valueAxis, "c:numFmt", VALUE_AXIS_SEQUENCE);
    format.setAttribute("formatCode", PERCENT);
    format.setAttribute("sourceLinked", "0");
  }
  for (const [key, axis] of [
    ["x", categoryAxis],
    ["y", valueAxis],
  ] as const) {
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
      if (color !== null && !isGradient(color))
        setSolidColor(axisLine(axis), LINE_FILLS, after(LINE_SEQUENCE, "a:pattFill"), color);
    }
    const labels = spec.labels;
    if (isObject(labels) && truthy(labels.st)) {
      const font = defaultRunProperties(textProperties(axis, after(axisSequence(axis), "c:txPr")));
      applyFont(font, sizedStyle(parseSt(labels.st), ctx));
    }
    if (key === "y") {
      const scaling = find(axis, "c:scaling")!;
      for (const [name, tag] of [
        ["min", "c:min"],
        ["max", "c:max"],
      ] as const) {
        const value = spec[name];
        if (typeof value !== "number" && typeof value !== "boolean") continue;
        removeChildren(scaling, [tag]);
        insertBefore(
          scaling,
          make(scaling.ownerDocument!, tag, { val: floatStr(Number(value)) }),
          after(SCALING_SEQUENCE, tag),
        );
      }
    }
  }
}

function styleLegend(
  chart: Element,
  legend: Json | undefined,
  shownByDefault: boolean,
  ctx: Context,
): void {
  const given = isObject(legend) ? legend : {};
  if (!truthy(Object.hasOwn(given, "show") ? given.show! : shownByDefault)) {
    removeChildren(chart, ["c:legend"]);
    return;
  }
  const element =
    find(chart, "c:legend") ??
    insertBefore(chart, make(chart.ownerDocument!, "c:legend"), after(CHART_SEQUENCE, "c:legend"));
  getOrAddIn(element, "c:overlay", LEGEND_SEQUENCE).setAttribute("val", "0");
  const position = lookup(
    LEGEND_POSITIONS,
    Object.hasOwn(given, "position") ? given.position! : "",
  );
  if (position !== undefined) {
    const legendPosition = getOrAddIn(element, "c:legendPos", LEGEND_SEQUENCE);
    if (position === LEGEND_RIGHT) legendPosition.removeAttribute("val");
    else legendPosition.setAttribute("val", position);
  }
  const font = defaultRunProperties(textProperties(element, after(LEGEND_SEQUENCE, "c:txPr")));
  applyFont(font, sizedStyle(parseSt(given.st), ctx));
}

function applyFont(properties: Element, style: Style): void {
  if (style.sizePt) {
    const centipoints = toInt(style.sizePt * EMU_PER_POINT) / EMU_PER_CENTIPOINT;
    properties.setAttribute("sz", centipoints.toString());
  }
  if (style.bold !== undefined) properties.setAttribute("b", style.bold ? "1" : "0");
  if (style.italic !== undefined) properties.setAttribute("i", style.italic ? "1" : "0");
  if (style.color && !isGradient(style.color))
    setSolidColor(properties, FILL_TAGS, after(RUN_SEQUENCE, "a:grpFill"), style.color);
  if (style.font)
    getOrAddIn(properties, "a:latin", RUN_SEQUENCE).setAttribute("typeface", xmlValue(style.font));
  if (style.eaFont) setTypeface(properties, "a:ea", style.eaFont, ["a:latin"]);
  if (style.csFont) setTypeface(properties, "a:cs", style.csFont, ["a:ea", "a:latin"]);
}

function setTypeface(
  properties: Element,
  tag: Tag,
  typeface: string,
  anchors: readonly Tag[],
): void {
  removeChildren(properties, [tag]);
  const element = make(properties.ownerDocument!, tag, { typeface });
  const anchor = anchors.map(name => find(properties, name)).find(found => found !== undefined);
  if (anchor === undefined) properties.appendChild(element);
  else addNext(anchor, element);
}
