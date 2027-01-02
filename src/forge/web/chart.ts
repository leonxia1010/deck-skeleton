import {
  type Bars,
  barsOf,
  gapOf,
  gridOf,
  type Marker,
  markerOf,
  pointPaints,
  sizedStyle,
  THIN,
} from "../../pptx/blocks/chart.ts";
import {
  type Bar,
  guessEngine,
  label as cellLabel,
  labelsOf,
  number as cellNumber,
  resolveSeries,
  stacksOf,
  table,
  TYPES,
} from "../../pptx/chart-data.ts";
import { isGradient, type Paint, parsePaint } from "../../pptx/color.ts";
import { type Context, resolveBbox, warn } from "../../pptx/context.ts";
import { DEFAULT_SIZE, LINE_FACTOR } from "../../pptx/defaults.ts";
import { repr, str, truthy, ValueError } from "../../python.ts";
import { num } from "../../num.ts";
import { type Block, isObject, type Json, type JsonObject } from "../../pptx/schema.ts";
import { mergeStyle, parseSt, type Style } from "../../pptx/style.ts";
import { formatNumber } from "../number-format.ts";
import { nextId, type Part, placeholder, type Web } from "./blocks.ts";
import { colorCss, escapeHtml, gradientSvg, px, type Rect } from "./paint.ts";
import { family } from "./text.ts";

type Series = Readonly<{
  name: string;
  values: readonly (number | null)[];
  format: string;
  spec: JsonObject;
  points: ReadonlyMap<number, Paint>;
}>;
type Box = { left: number; top: number; right: number; bottom: number };
type Text = Readonly<{
  x: number;
  y: number;
  text: string;
  style: Style;
  anchor: "start" | "middle" | "end";
}>;
type Draw = Readonly<{ web: Web; ctx: Context; defs: string[]; out: string[] }>;
type Axes = Readonly<{
  plot: Box;
  at: (value: number) => number;
  x: (index: number) => number;
  slot: number;
}>;
type Laid = Readonly<{
  spec: JsonObject;
  bars: Bars | null;
  stacks: readonly (readonly (Bar | null)[])[] | null;
  markers: readonly (Marker | null)[];
}>;

const PAD = 6.5;
const INSET = 10.6;
const TICK = 3.5;
const VALUE_GAP = 8.7;
const LEGEND_SIDE = 12;
const LEGEND_SIDE_EM = 0.38;
const LEGEND_SIDE_SHARE = 0.38;
const LEGEND_ROW = 1.5;
const LEGEND_BAND = 11.94;
const LEGEND_BAND_EM = 1.108;
const LINE_WIDTH = 2.25;
const AXIS_WIDTH = 0.75;
const PERCENT = "0%";
const TICK_ROOM = 1;
const THIN_MARK = 0.3;
const NEARLY_WHOLE = -0.999;
const LEGEND_PITCH = 1.7;
const DEFAULT_GAP = 150;
const LABEL_OFFSET = 3;
const LINE_LABEL_GAP = 8.5;
const EDGE_SLACK = 1e-6;
const HOLE = 0.5;
const LABELLED_SHARE = 0.859;
const MAX_STEPS = 10;
const TICK_PITCH = 1.14;
const TICK_TRIM = 6.62;
const TICK_TRIM_EM = 0.3;
const LIFT_SHARE = 6;
const HEADROOM = 0.05;
const TOP_ROOM = 0.42;
const CATEGORY_DROP = 0.56;
const CATEGORY_ROOM = 1.76;
const ACCENTS = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
const WIDTHS: Readonly<Record<string, number>> = Object.fromEntries(
  [
    ..." !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~",
  ].map((char, index) => [
    char,
    [
      278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
      556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722,
      667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
      667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
      500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334,
      584,
    ][index]! / 1000,
  ]),
);

function textWidth(text: string, style: Style): number {
  const size = style.sizePt ?? DEFAULT_SIZE;
  const em = [...text].reduce(
    (sum, char) => sum + (WIDTHS[char] ?? (char.charCodeAt(0) > 0x2e80 ? 1 : 0.6)),
    0,
  );
  return em * size * (style.bold ? 1.06 : 1);
}

function lineHeight(style: Style): number {
  return (style.sizePt ?? DEFAULT_SIZE) * LINE_FACTOR;
}

function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map(step => step * power).find(step => step >= rough * (1 - 1e-9))!;
}

function maxSteps(height: number, size: number): number {
  return Math.min(
    MAX_STEPS,
    Math.max(1, Math.floor((height - TICK_TRIM - TICK_TRIM_EM * size) / (TICK_PITCH * size))),
  );
}

function scale(
  values: readonly number[],
  given: JsonObject,
  steps: number,
): readonly [number, number, number] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const spread = high - low || Math.abs(high);
  const fixedMin = typeof given.min === "number" ? given.min : null;
  const fixedMax = typeof given.max === "number" ? given.max : null;
  const lifted = (edge: number) => spread < Math.abs(edge) / LIFT_SHARE;
  const floor = fixedMin ?? (low >= 0 ? (lifted(high) ? low - spread / 2 : 0) : null);
  const ceiling = fixedMax ?? (high <= 0 ? (lifted(low) ? high + spread / 2 : 0) : null);
  const bottom = floor ?? low - HEADROOM * ((ceiling ?? high) - low);
  let top = ceiling ?? high + HEADROOM * (high - (floor ?? low));
  if (top <= bottom) top = bottom + 1;
  const step = niceStep((top - bottom) / steps);
  const min = fixedMin ?? Math.floor(bottom / step + 1e-9) * step;
  const max = fixedMax ?? Math.ceil(top / step - 1e-9) * step;
  return [min, max > min ? max : min + step, step];
}

const ticksOf = (min: number, max: number, step: number) =>
  Array.from(
    { length: Math.floor((max - min) / step + 1e-9) + 1 },
    (_, index) => min + index * step,
  );

function rangeOf(
  series: readonly Series[],
  { bars, stacks }: Laid,
  given: JsonObject,
): readonly [values: readonly number[], given: JsonObject] {
  if (!stacks)
    return [
      series.flatMap(item => item.values.filter((value): value is number => value !== null)),
      given,
    ];
  const values = stacks.flat().flatMap(bar => (bar ? [bar.to] : []));
  if (bars?.stacked !== "percent") return [values, given];
  const [lowest, highest] = [Math.min(0, ...values), Math.max(0, ...values)];
  return [
    values,
    {
      ...(lowest === 0 || lowest < NEARLY_WHOLE ? { min: Math.round(lowest) } : {}),
      max: highest > 0 ? 1 : 0,
      ...given,
    },
  ];
}

function markerSvg(x: number, y: number, marker: Marker | null, draw: Draw): void {
  if (!marker) return;
  const { symbol, size, fill, stroke } = marker,
    half = size / 2,
    box = [x - half, y - half, size, size] as const;
  const paint = (value: Paint | null) =>
    escapeHtml(value === null ? "none" : fillOf(value, "tx1", draw, box));
  const [l, r, t, b, thin] = [x - half, x + half, y - half, y + half, size * THIN_MARK].map(
    num,
  ) as [string, string, string, string, string];
  const [cx, cy] = [num(x), num(y)];
  const cross = `M${l},${t} L${r},${b} M${r},${t} L${l},${b}`,
    line = `stroke="${paint(stroke)}" stroke-width="${num(THIN)}"`;
  const closed = (d: string) => `<path d="${d}" fill="${paint(fill)}" ${line}/>`,
    open = (d: string) => `<path d="${d}" fill="none" ${line}/>`,
    bar = (left: number, width: number) =>
      `<rect x="${num(left)}" y="${num(y - (size * THIN_MARK) / 2)}" width="${num(width)}" height="${thin}" fill="${paint(fill)}" ${line}/>`;
  const shapes: Readonly<Record<Marker["symbol"], () => string>> = {
    circle: () => `<circle cx="${cx}" cy="${cy}" r="${num(half)}" fill="${paint(fill)}" ${line}/>`,
    square: () => closed(`M${l},${t} L${r},${t} L${r},${b} L${l},${b} Z`),
    diamond: () => closed(`M${cx},${t} L${r},${cy} L${cx},${b} L${l},${cy} Z`),
    triangle: () => closed(`M${cx},${t} L${r},${b} L${l},${b} Z`),
    x: () => open(cross),
    plus: () => open(`M${cx},${t} L${cx},${b} M${l},${cy} L${r},${cy}`),
    star: () => open(`${cross} M${cx},${t} L${cx},${b}`),
    dash: () => bar(x - half, size),
    dot: () => bar(x, half),
  };
  draw.out.push(shapes[symbol]());
}

function paintOf(value: Json | undefined): Paint | null {
  return typeof value === "string" ? parsePaint(value) : null;
}

function fillOf(paint: Paint | null, fallback: string, draw: Draw, box: Rect): string {
  if (paint === null) return `var(--${fallback})`;
  if (!isGradient(paint)) return colorCss(paint);
  const id = nextId(draw.web, "c");
  draw.defs.push(gradientSvg(id, paint, box, draw.ctx.env.scheme));
  return `url(#${id})`;
}

function textSvg(text: Text, draw: Draw): void {
  const style = text.style;
  const color = style.color && !isGradient(style.color) ? colorCss(style.color) : "var(--tx1)";
  const families = [style.font ?? draw.web.look.latin, style.eaFont ?? draw.web.look.ea]
    .filter(Boolean)
    .map(name => family(name, "'"))
    .join(", ");
  const attributes = [
    `x="${num(text.x)}"`,
    `y="${num(text.y)}"`,
    `text-anchor="${text.anchor}"`,
    `dominant-baseline="central"`,
    `font-size="${num(style.sizePt ?? DEFAULT_SIZE)}"`,
    `font-family="${escapeHtml(families)}"`,
    `fill="${escapeHtml(color)}"`,
  ];
  if (style.bold) attributes.push(`font-weight="700"`);
  if (style.italic) attributes.push(`font-style="italic"`);
  draw.out.push(`<text ${attributes.join(" ")}>${escapeHtml(text.text)}</text>`);
}

function lineSvg(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  draw: Draw,
  width = AXIS_WIDTH,
): void {
  draw.out.push(
    `<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}" stroke="${escapeHtml(color)}" stroke-width="${num(width)}"/>`,
  );
}

function axisColor(spec: JsonObject): string | null {
  const stroke = spec.stroke;
  if (stroke === "none") return null;
  const paint = paintOf(stroke);
  return paint !== null && !isGradient(paint) ? colorCss(paint) : "#000000";
}

function shown(spec: JsonObject): boolean {
  return !Object.hasOwn(spec, "show") || truthy(spec.show);
}

function legendEntries(
  kind: string,
  series: readonly Series[],
  categories: readonly string[],
): readonly (readonly [string, number])[] {
  return kind === "pie" || kind === "doughnut"
    ? categories.map((name, index) => [name, index] as const)
    : series.map((item, index) => [item.name, index] as const);
}

function drawLegend(
  entries: readonly (readonly [string, number])[],
  colorOf: (index: number, box: Rect) => string,
  position: string,
  style: Style,
  area: Box,
  draw: Draw,
  asLine: boolean,
  markers: readonly (Marker | null)[],
): Box {
  const size = style.sizePt ?? DEFAULT_SIZE;
  const key = asLine ? size * 2 : size * 0.45;
  const gap = size * 0.17;
  const across = lineHeight(style);
  const widths = entries.map(([name]) => key + gap + textWidth(name, style));
  const plot = { ...area };
  const drawEntry = (x: number, y: number, name: string, index: number) => {
    if (asLine) {
      lineSvg(x, y, x + key, y, colorOf(index, [x, y, key, 0]), draw, LINE_WIDTH);
      markerSvg(x + key / 2, y, markers[index] ?? null, draw);
    } else
      draw.out.push(
        `<rect x="${num(x)}" y="${num(y - key / 2)}" width="${num(key)}" height="${num(key)}" fill="${escapeHtml(colorOf(index, [x, y - key / 2, key, key]))}"/>`,
      );
    textSvg({ x: x + key + gap, y, text: name, style, anchor: "start" }, draw);
  };
  const width = Math.max(...widths);
  if (position === "bottom" || position === "top") {
    const spacing = size;
    const sum = (list: readonly number[]) =>
      list.reduce((total, item) => total + item, 0) + spacing * (list.length - 1);
    const room = area.right - area.left;
    const perRow =
      sum(widths) <= room
        ? entries.length
        : Math.max(1, Math.floor((room + spacing) / (width + spacing)));
    const rows = Math.ceil(entries.length / perRow);
    const pitch = LEGEND_ROW * size;
    const first =
      position === "bottom" ? area.bottom - across / 2 - (rows - 1) * pitch : area.top + across / 2;
    for (let row = 0; row < rows; row++) {
      const slice = entries.slice(row * perRow, (row + 1) * perRow);
      const sizes = perRow === entries.length ? widths : slice.map(() => width);
      let x = (area.left + area.right - sum(sizes)) / 2;
      slice.forEach(([name, index], at) => {
        drawEntry(x, first + row * pitch, name, index);
        x += sizes[at]! + spacing;
      });
    }
    const band = LEGEND_BAND + LEGEND_BAND_EM * size + (rows - 1) * pitch;
    if (position === "bottom") plot.bottom = area.bottom - band;
    else plot.top = area.top + band;
    return plot;
  }
  const pitch = size * LEGEND_PITCH;
  const height = pitch * entries.length;
  const x = position === "left" ? area.left : area.right - width;
  const top = (area.top + area.bottom - height) / 2;
  entries.forEach(([name, index], at) => drawEntry(x, top + pitch * (at + 0.5), name, index));
  const taken = Math.min(
    width + LEGEND_SIDE_EM * size + LEGEND_SIDE,
    LEGEND_SIDE_SHARE * (area.right - area.left + 2 * INSET),
  );
  if (position === "left") plot.left = area.left + taken;
  else plot.right = area.right - taken;
  return plot;
}

function dataLabel(
  spec: JsonObject,
  base: Style,
  ctx: Context,
): readonly [JsonObject, Style] | null {
  const labels = labelsOf(spec);
  return labels && [labels, mergeStyle(base, sizedStyle(parseSt(labels.st), ctx))];
}

function drawAxes(
  kind: string,
  series: readonly Series[],
  categories: readonly string[],
  laid: Laid,
  style: Style,
  area: Box,
  outer: Box,
  draw: Draw,
  grid: string[],
): Axes {
  const axes = isObject(laid.spec.axes) ? laid.spec.axes : {};
  const xSpec = isObject(axes.x) ? axes.x : {};
  const ySpec = isObject(axes.y) ? axes.y : {};
  const axisStyle = ({ labels }: JsonObject) =>
    sizedStyle(parseSt(isObject(labels) ? labels.st : undefined), draw.ctx);
  const xStyle = mergeStyle(style, axisStyle(xSpec));
  const yStyle = mergeStyle(style, axisStyle(ySpec));
  const yShown = shown(ySpec);
  const xShown = shown(xSpec);
  const [ySize, xSize] = [yStyle.sizePt ?? DEFAULT_SIZE, xStyle.sizePt ?? DEFAULT_SIZE];
  const top = yShown ? Math.max(area.top, outer.top + TOP_ROOM * ySize) : area.top;
  const bottom = xShown ? outer.bottom - CATEGORY_ROOM * xSize : area.bottom;
  const [values, limits] = rangeOf(kind === "area" ? grounded(series) : series, laid, ySpec);
  const format = laid.bars?.stacked === "percent" ? PERCENT : (series[0]?.format ?? "General");
  const gridPaint = gridOf(axes),
    gridLine = (x1: number, y1: number, x2: number, y2: number) =>
      gridPaint &&
      lineSvg(x1, y1, x2, y2, fillOf(gridPaint, "tx1", draw, [x1, y1, x2 - x1, y2 - y1]), {
        ...draw,
        out: grid,
      });
  if (laid.bars?.horizontal)
    return drawLying(
      categories,
      values.length ? values : [0],
      limits,
      format,
      xSpec,
      ySpec,
      xStyle,
      yStyle,
      area,
      outer,
      draw,
      gridLine,
    );
  const [min, max, step] = scale(
    values.length ? values : [0],
    limits,
    maxSteps(bottom - top, ySize),
  );
  const ticks = ticksOf(min, max, step);
  const labelWidth = yShown
    ? Math.max(...ticks.map(value => textWidth(formatNumber(value, format), yStyle)))
    : 0;
  const plot: Box = {
    left: Math.max(
      yShown ? Math.max(area.left, outer.left + labelWidth + VALUE_GAP) : area.left,
      xShown && kind === "area" && categories.length
        ? area.left + textWidth(categories[0]!, xStyle) / 2
        : 0,
    ),
    top,
    right:
      xShown && kind === "area" && categories.length
        ? area.right - textWidth(categories.at(-1)!, xStyle) / 2
        : area.right,
    bottom,
  };
  const y = (value: number) =>
    plot.bottom - ((value - min) / (max - min)) * (plot.bottom - plot.top);
  const between = kind !== "area";
  const slots = Math.max(categories.length, 1);
  const slot = (plot.right - plot.left) / (between ? slots : Math.max(slots - 1, 1));
  const x = (index: number) => plot.left + slot * (between ? index + 0.5 : index);
  const baseline = y(Math.max(min, Math.min(0, max)));
  for (const value of ticks) gridLine(plot.left, y(value), plot.right, y(value));
  const yColor = axisColor(ySpec);
  if (yShown) {
    if (yColor !== null) {
      lineSvg(plot.left, plot.top, plot.left, plot.bottom, yColor, draw);
      for (const value of ticks)
        lineSvg(plot.left - TICK, y(value), plot.left, y(value), yColor, draw);
    }
    for (const value of ticks)
      textSvg(
        {
          x: plot.left - VALUE_GAP,
          y: y(value),
          text: formatNumber(value, format),
          style: yStyle,
          anchor: "end",
        },
        draw,
      );
  }
  const xColor = axisColor(xSpec);
  if (xShown) {
    if (xColor !== null) {
      lineSvg(plot.left, baseline, plot.right, baseline, xColor, draw);
      const marks = between ? slots + 1 : slots;
      for (let index = 0; index < marks; index += 1) {
        const at = between ? plot.left + slot * index : x(index);
        lineSvg(at, baseline, at, baseline + TICK, xColor, draw);
      }
    }
    categories.forEach((name, index) =>
      textSvg(
        {
          x: x(index),
          y: baseline + (CATEGORY_ROOM - CATEGORY_DROP) * xSize,
          text: name,
          style: xStyle,
          anchor: "middle",
        },
        draw,
      ),
    );
  }
  return { plot, at: y, x, slot };
}

function drawLying(
  categories: readonly string[],
  values: readonly number[],
  limits: JsonObject,
  format: string,
  xSpec: JsonObject,
  ySpec: JsonObject,
  xStyle: Style,
  yStyle: Style,
  area: Box,
  outer: Box,
  draw: Draw,
  gridLine: (x1: number, y1: number, x2: number, y2: number) => void,
): Axes {
  const [xShown, yShown] = [shown(xSpec), shown(ySpec)];
  const ySize = yStyle.sizePt ?? DEFAULT_SIZE;
  const widest = Math.max(0, ...categories.map(name => textWidth(name, xStyle)));
  const [left, bottom] = [
    xShown ? Math.max(area.left, outer.left + widest + VALUE_GAP) : area.left,
    yShown ? outer.bottom - CATEGORY_ROOM * ySize : area.bottom,
  ];
  const tickWidth = (ticks: readonly number[]) =>
    Math.max(...ticks.map(value => textWidth(formatNumber(value, format), yStyle)));
  const steps = Math.min(
    MAX_STEPS,
    Math.max(1, Math.floor((area.right - left) / (tickWidth(values) + TICK_ROOM * ySize))),
  );
  const [min, max, step] = scale(values, limits, steps);
  const ticks = ticksOf(min, max, step);
  const plot: Box = {
    left,
    top: area.top,
    right: yShown
      ? Math.min(
          area.right,
          outer.right - textWidth(formatNumber(ticks.at(-1)!, format), yStyle) / 2,
        )
      : area.right,
    bottom,
  };
  const at = (value: number) =>
    plot.left + ((value - min) / (max - min)) * (plot.right - plot.left);
  const slot = (plot.bottom - plot.top) / Math.max(categories.length, 1);
  const x = (index: number) => plot.bottom - slot * (index + 0.5);
  const baseline = at(Math.max(min, Math.min(0, max)));
  for (const value of ticks) gridLine(at(value), plot.top, at(value), plot.bottom);
  if (yShown) {
    const color = axisColor(ySpec);
    if (color !== null) {
      lineSvg(plot.left, plot.bottom, plot.right, plot.bottom, color, draw);
      for (const value of ticks)
        lineSvg(at(value), plot.bottom, at(value), plot.bottom + TICK, color, draw);
    }
    for (const value of ticks)
      textSvg(
        {
          x: at(value),
          y: plot.bottom + (CATEGORY_ROOM - CATEGORY_DROP) * ySize,
          text: formatNumber(value, format),
          style: yStyle,
          anchor: "middle",
        },
        draw,
      );
  }
  if (xShown) {
    const color = axisColor(xSpec);
    if (color !== null) {
      lineSvg(baseline, plot.top, baseline, plot.bottom, color, draw);
      for (let index = 0; index <= categories.length; index += 1)
        lineSvg(
          baseline - TICK,
          plot.bottom - slot * index,
          baseline,
          plot.bottom - slot * index,
          color,
          draw,
        );
    }
    categories.forEach((name, index) =>
      textSvg(
        { x: baseline - VALUE_GAP, y: x(index), text: name, style: xStyle, anchor: "end" },
        draw,
      ),
    );
  }
  return { plot, at, x, slot };
}

function colorAt(
  item: Series,
  point: number | null,
  accent: number,
  draw: Draw,
  box: Rect,
): string {
  const own = point === null ? undefined : item.points.get(point);
  return fillOf(own ?? paintOf(item.spec.fill), ACCENTS[accent % ACCENTS.length]!, draw, box);
}

function drawCartesian(
  kind: string,
  series: readonly Series[],
  categories: readonly string[],
  laid: Laid,
  style: Style,
  area: Box,
  outer: Box,
  draw: Draw,
): void {
  const [front, back]: [string[], string[]] = [[], []];
  const axes = drawAxes(
    kind,
    series,
    categories,
    laid,
    style,
    area,
    outer,
    { ...draw, out: front },
    back,
  );
  draw.out.push(...back);
  if (laid.bars) drawBars(series, laid.spec, laid.bars, laid.stacks, style, axes, draw);
  else drawPaths(kind, series, laid.markers, style, axes, draw);
  draw.out.push(...front);
}

function drawBars(
  series: readonly Series[],
  spec: JsonObject,
  { horizontal }: Bars,
  stacks: Laid["stacks"],
  style: Style,
  { plot, at, x, slot }: Axes,
  draw: Draw,
): void {
  const clamp = (value: number) =>
    horizontal
      ? Math.max(plot.left, Math.min(plot.right, value))
      : Math.max(plot.top, Math.min(plot.bottom, value));
  const gap = gapOf(spec, draw.ctx) ?? DEFAULT_GAP;
  const beside = stacks ? 1 : series.length;
  const width = slot / (beside + gap / 100);
  const labels: Text[] = [];
  series.forEach((item, seriesIndex) => {
    const label = dataLabel(item.spec, style, draw.ctx);
    item.values.forEach((value, index) => {
      if (value === null) return;
      const { from, to } = stacks?.[seriesIndex]![index] ?? { from: 0, to: value };
      const [start, end] = [clamp(at(from)), clamp(at(to))];
      const across = (slot - width * beside) / 2 + width * (stacks ? 0 : seriesIndex);
      const side = horizontal
        ? x(index) + slot / 2 - across - width
        : plot.left + slot * index + across;
      const [first, length] = [Math.min(end, start), Math.abs(start - end)] as const;
      const box: Rect = horizontal ? [first, side, length, width] : [side, first, width, length],
        [left, top, wide, high] = box;
      const color = colorAt(item, index, seriesIndex, draw, box);
      draw.out.push(
        `<rect x="${num(left)}" y="${num(top)}" width="${num(wide)}" height="${num(high)}" fill="${escapeHtml(color)}"/>`,
      );
      if (label === null) return;
      const [options, labelStyle] = label;
      const asked = str(options.position ?? (stacks ? "center" : "outside")),
        position = stacks && asked === "outside" ? "center" : asked;
      const text = formatNumber(value, truthy(options.format) ? str(options.format!) : item.format);
      const middle = side + width / 2,
        away = end > start ? -1 : 1;
      if (horizontal) {
        const ahead = end < start || (end === start && value < 0) ? -1 : 1;
        const spot =
          position === "center"
            ? (end + start) / 2
            : end + (position === "inside" ? -ahead : ahead) * LABEL_OFFSET;
        const anchor =
          position === "center"
            ? "middle"
            : (position === "inside") === ahead > 0
              ? "end"
              : "start";
        labels.push({ x: spot, y: middle, text, style: labelStyle, anchor });
        return;
      }
      const half = lineHeight(labelStyle) / 2;
      const spot =
        position === "inside"
          ? end + away * (half + LABEL_OFFSET)
          : position === "center"
            ? (end + start) / 2
            : end - away * (half + LABEL_OFFSET);
      labels.push({ x: middle, y: spot, text, style: labelStyle, anchor: "middle" });
    });
  });
  labels.forEach(label => textSvg(label, draw));
}

const grounded = (series: readonly Series[]) =>
  series.map(item => ({ ...item, values: item.values.map(value => value ?? 0) }));

function unbroken(
  values: readonly (number | null)[],
): (readonly [index: number, value: number])[][] {
  const runs: [number, number][][] = [[]];
  values.forEach((value, index) =>
    value === null ? runs.push([]) : runs.at(-1)!.push([index, value]),
  );
  return runs.filter(run => run.length);
}

type Point = readonly [x: number, y: number];

function around(points: readonly Point[]): Rect {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}

const crossing = (points: readonly Point[], edge: number): Point[] =>
  points.flatMap(([x, y], index) => {
    const [px, py] = points[index - 1] ?? [x, y];
    return (py - edge) * (y - edge) < 0
      ? [
          [px + ((edge - py) / (y - py)) * (x - px), edge],
          [x, y],
        ]
      : [[x, y]];
  });

type Stroke = Readonly<{ own: Paint | undefined; points: Point[] }>;

function strokesOf(paints: readonly (Paint | undefined)[], points: readonly Point[]): Stroke[] {
  const strokes: Stroke[] = [{ own: undefined, points: points.slice(0, 1) }];
  points.slice(1).forEach((point, before) => {
    const own = paints[before + 1],
      last = strokes.at(-1)!;
    if (own || last.own) strokes.push({ own, points: [points[before]!, point] });
    else last.points.push(point);
  });
  return points.length > 1 ? strokes.filter(stroke => stroke.points.length > 1) : strokes;
}

function drawPaths(
  kind: string,
  series: readonly Series[],
  markers: readonly (Marker | null)[],
  style: Style,
  { plot, at, x }: Axes,
  draw: Draw,
): void {
  const clamp = (py: number) => Math.max(plot.top, Math.min(plot.bottom, py)),
    inside = (py: number) => clamp(py) === py;
  const y = (value: number) =>
    [plot.top, plot.bottom].find(edge => Math.abs(at(value) - edge) < EDGE_SLACK) ?? at(value);
  const crossed = (points: readonly Point[]) => crossing(crossing(points, plot.top), plot.bottom);
  const within = (points: readonly Point[]) =>
    unbroken(points.map(([, py]) => (inside(py) ? py : null))).map(run =>
      run.map(([index, py]): Point => [points[index]![0], py]),
    );
  const through = (points: readonly Point[]) =>
    points.map(([px, py], index) => `${index ? "L" : "M"}${num(px)},${num(py)}`).join(" ");
  series.forEach((item, seriesIndex) => {
    const runs = unbroken(item.values).map(run =>
      run.map(([index, value]): Point => [x(index), y(value)]),
    );
    if (!runs.length) return;
    if (kind === "area") {
      const edge = crossed(item.values.map((value, index): Point => [x(index), y(value ?? 0)])).map(
        ([px, py]): Point => [px, clamp(py)],
      );
      const outline: Point[] = [
        ...edge,
        [edge.at(-1)![0], clamp(y(0))],
        [edge[0]![0], clamp(y(0))],
      ];
      draw.out.push(
        `<path d="${through(outline)} Z" fill="${escapeHtml(colorAt(item, null, seriesIndex, draw, around(outline)))}"/>`,
      );
    } else {
      const strokes = unbroken(item.values)
        .flatMap(run =>
          strokesOf(
            run.map(([index]) => item.points.get(index)),
            run.map(([index, value]) => [x(index), y(value)]),
          ),
        )
        .map(({ own, points }) => ({ own, parts: within(crossed(points)) }));
      const stroke = (parts: readonly Point[][], color: string) =>
        draw.out.push(
          `<path d="${parts.map(through).join(" ")}" fill="none" stroke="${escapeHtml(color)}" stroke-width="${LINE_WIDTH}" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      const plain = strokes.flatMap(({ own, parts }) => (own ? [] : parts)),
        whole = around(strokes.flatMap(({ parts }) => parts.flat()));
      if (plain.length) stroke(plain, colorAt(item, null, seriesIndex, draw, whole));
      for (const { own, parts } of strokes)
        if (own && parts.length) stroke(parts, fillOf(own, "tx1", draw, around(parts.flat())));
    }
    for (const [px, py] of runs.flat())
      if (inside(py)) markerSvg(px, py, markers[seriesIndex] ?? null, draw);
    const label = dataLabel(item.spec, style, draw.ctx);
    if (label === null) return;
    const [options, labelStyle] = label;
    item.values.forEach((value, index) => {
      if (value === null || !inside(y(value))) return;
      const text = formatNumber(value, truthy(options.format) ? str(options.format!) : item.format);
      if (kind === "line")
        textSvg(
          { x: x(index) + LINE_LABEL_GAP, y: y(value), text, style: labelStyle, anchor: "start" },
          draw,
        );
      else
        textSvg(
          {
            x: x(index),
            y: y(value) - lineHeight(labelStyle) / 2 - LABEL_OFFSET,
            text,
            style: labelStyle,
            anchor: "middle",
          },
          draw,
        );
    });
  });
}

const onCircle = (cx: number, cy: number, radius: number, angle: number): Point => [
  cx + radius * Math.sin(angle),
  cy - radius * Math.cos(angle),
];

function wedgeBox(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  from: number,
  to: number,
): Rect {
  const quarters = [0.5, 1, 1.5].map(turn => turn * Math.PI).filter(at => at > from && at < to);
  return around([
    ...[from, ...quarters, to].map(angle => onCircle(cx, cy, outer, angle)),
    ...[from, to].map(angle => onCircle(cx, cy, inner, angle)),
  ]);
}

function wedge(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  from: number,
  to: number,
): string {
  const point = (radius: number, angle: number) => onCircle(cx, cy, radius, angle).map(num).join();
  const large = to - from > Math.PI ? 1 : 0;
  if (to - from >= 2 * Math.PI - 1e-9) {
    const ring = (radius: number, sweep: number) =>
      `M${point(radius, 0)} A${num(radius)},${num(radius)} 0 1 ${sweep} ${point(radius, Math.PI)} A${num(radius)},${num(radius)} 0 1 ${sweep} ${point(radius, 0)} Z`;
    return inner > 0 ? `${ring(outer, 1)} ${ring(inner, 0)}` : ring(outer, 1);
  }
  const outerArc = `M${point(outer, from)} A${num(outer)},${num(outer)} 0 ${large} 1 ${point(outer, to)}`;
  if (inner <= 0) return `${outerArc} L${num(cx)},${num(cy)} Z`;
  return `${outerArc} L${point(inner, to)} A${num(inner)},${num(inner)} 0 ${large} 0 ${point(inner, from)} Z`;
}

function drawRound(
  kind: string,
  series: readonly Series[],
  style: Style,
  plot: Box,
  draw: Draw,
): void {
  const fit = Math.min(plot.right - plot.left, plot.bottom - plot.top);
  const rings = kind === "pie" ? series.slice(0, 1) : series;
  const labelled = rings.some(item => labelsOf(item.spec));
  const radius = Math.max((fit / 2) * (labelled ? LABELLED_SHARE : 1), 1);
  const [cx, cy] = [(plot.left + plot.right) / 2, (plot.top + plot.bottom) / 2];
  const hole = kind === "doughnut" ? radius * HOLE : 0;
  const thickness = (radius - hole) / Math.max(rings.length, 1);
  rings.forEach((item, ring) => {
    const values = item.values.map(value => (value !== null && value > 0 ? value : 0));
    const total = values.reduce((sum, value) => sum + value, 0) || 1;
    const outer = radius - ring * thickness;
    const inner = kind === "pie" ? 0 : outer - thickness;
    const label = dataLabel(item.spec, style, draw.ctx);
    let angle = 0;
    values.forEach((value, index) => {
      const sweep = (value / total) * 2 * Math.PI;
      const slice = [cx, cy, outer, inner, angle, angle + sweep] as const;
      if (sweep > 0)
        draw.out.push(
          `<path d="${wedge(...slice)}" fill="${escapeHtml(colorAt(item, index, index, draw, wedgeBox(...slice)))}" fill-rule="evenodd"/>`,
        );
      if (label !== null && sweep > 0) {
        const [options, labelStyle] = label;
        const middle = angle + sweep / 2;
        const distance =
          kind === "pie"
            ? outer * (str(options.position ?? "") === "outside" ? 1.15 : 0.65)
            : (outer + inner) / 2;
        const text = formatNumber(
          item.values[index]!,
          truthy(options.format) ? str(options.format!) : item.format,
        );
        textSvg(
          {
            x: cx + distance * Math.sin(middle),
            y: cy - distance * Math.cos(middle),
            text,
            style: labelStyle,
            anchor: "middle",
          },
          draw,
        );
      }
      angle += sweep;
    });
  });
}

export function renderChart(block: Block, ctx: Context, web: Web): Part | null {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "chart has no usable bbox; skipped");
    return null;
  }
  const spec = block.chart!;
  if (!isObject(spec)) throw new ValueError("chart payload must be an object");
  const engine = truthy(block.chart_engine) ? block.chart_engine! : guessEngine(spec);
  if (engine !== "mso") {
    warn(ctx, `chart engine ${repr(engine)} is not supported yet; a placeholder was drawn instead`);
    return placeholder(bbox, `chart (${str(engine)})`);
  }
  const kind = Object.hasOwn(spec, "type") ? str(spec.type!) : "bar";
  if (!Object.hasOwn(TYPES, kind)) {
    warn(ctx, `chart type ${repr(kind)} is not supported yet; a placeholder was drawn instead`);
    return placeholder(bbox, `chart (${kind})`);
  }
  const [header, rows, formats] = table(spec.data);
  const categories = rows.map(row => (row.length ? cellLabel(row[0]!) : ""));
  const series: Series[] = resolveSeries(spec.series, header).map(
    ({ name, column, spec: own }) => ({
      name,
      values: rows.map(row => (column < row.length ? cellNumber(row[column]!) : null)),
      format: str(formats.get(column) ?? "General"),
      spec: own,
      points: pointPaints(own, rows.length, kind, ctx),
    }),
  );
  const [, , width, height] = bbox;
  const draw: Draw = { web, ctx, defs: [], out: [] };
  const style = sizedStyle(ctx.style, ctx);
  const round = kind === "pie" || kind === "doughnut";
  const bars = barsOf(kind, spec, ctx);
  const laid: Laid = {
    spec,
    bars,
    stacks:
      bars && bars.stacked !== "no"
        ? stacksOf(series, rows.length, bars.stacked === "percent")
        : null,
    markers: series.map((item, index) => markerOf(item.spec, index, kind, ctx)),
  };
  const legend = isObject(spec.legend) ? spec.legend : {};
  const outer: Box = { left: PAD, top: PAD, right: width - PAD, bottom: height - PAD };
  let area: Box = { left: INSET, top: INSET, right: width - INSET, bottom: height - INSET };
  if (truthy(Object.hasOwn(legend, "show") ? legend.show! : round || series.length > 1)) {
    const legendStyle = mergeStyle(style, sizedStyle(parseSt(legend.st), ctx));
    const colorOf = (index: number, box: Rect) =>
      round
        ? colorAt(series[0]!, index, index, draw, box)
        : colorAt(series[index]!, null, index, draw, box);
    const position = str(legend.position ?? "right"),
      entries = legendEntries(kind, series, categories);
    const upward =
      bars !== null &&
      bars.horizontal !== (bars.stacked !== "no") &&
      position !== "bottom" &&
      position !== "top";
    area = drawLegend(
      upward ? entries.toReversed() : entries,
      colorOf,
      position,
      legendStyle,
      area,
      draw,
      kind === "line",
      laid.markers,
    );
  }
  const labels: Box = {
    left: area.left === INSET ? outer.left : area.left,
    top: outer.top + area.top - INSET,
    right: area.right === width - INSET ? outer.right : area.right,
    bottom: outer.bottom - (height - INSET - area.bottom),
  };
  if (round) drawRound(kind, series, style, area, draw);
  else drawCartesian(kind, series, categories, laid, style, area, labels, draw);
  const defs = draw.defs.length ? `<defs>${draw.defs.join("")}</defs>` : "";
  return {
    rect: bbox,
    inner: `<svg class="g" style="width:${px(width)};height:${px(height)}" viewBox="0 0 ${num(width)} ${num(height)}">${defs}${draw.out.join("")}</svg>`,
  };
}
