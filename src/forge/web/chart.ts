import { guessEngine, label as cellLabel, number as cellNumber, resolveSeries, table, TYPES } from "../../pptx/blocks/chart.ts";
import { isGradient, type Paint, parsePaint } from "../../pptx/color.ts";
import { type Context, resolveBbox, warn } from "../../pptx/context.ts";
import { repr, str, truthy, ValueError } from "../../python.ts";
import { type Block, isObject, type Json, type JsonObject } from "../../pptx/schema.ts";
import { mergeStyle, parseSt, type Style } from "../../pptx/style.ts";
import { type Part, placeholder, type Web } from "./blocks.ts";
import { colorCss, escapeHtml, gradientStops, num, px } from "./paint.ts";
import { DEFAULT_SIZE } from "./text.ts";

type Series = Readonly<{ name: string; values: readonly (number | null)[]; format: string; spec: JsonObject }>;
type Box = { left: number; top: number; right: number; bottom: number };
type Text = Readonly<{ x: number; y: number; text: string; style: Style; anchor: "start" | "middle" | "end" }>;
type Draw = Readonly<{ web: Web; ctx: Context; defs: string[]; out: string[] }>;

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
const LINE_HEIGHT = 1.2;
const LEGEND_PITCH = 1.7;
const DEFAULT_GAP = 150;
const LABEL_OFFSET = 3;
const LINE_LABEL_GAP = 8.5;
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
  [...' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~'].map((char, index) => [
    char,
    [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584][index]! / 1000,
  ]),
);

function textWidth(text: string, style: Style): number {
  const size = style.sizePt ?? DEFAULT_SIZE;
  const em = [...text].reduce((sum, char) => sum + (WIDTHS[char] ?? (char.charCodeAt(0) > 0x2e80 ? 1 : 0.6)), 0);
  return em * size * (style.bold ? 1.06 : 1);
}

function lineHeight(style: Style): number {
  return (style.sizePt ?? DEFAULT_SIZE) * LINE_HEIGHT;
}

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatNumber(value: number, code: string): string {
  const format = code.split(";")[0]!.replace(/"([^"]*)"/g, "$1").replace(/\\(.)/g, "$1");
  const match = /^(.*?)([#0,]*0(?:\.[0#]+)?|#(?:,##)?#?(?:\.[0#]+)?)(.*)$/.exec(format);
  if (!format || format.toLowerCase() === "general" || match === null) return String(Number(value.toPrecision(10)));
  const [, prefix, pattern, suffix] = match as unknown as [string, string, string, string];
  const percent = suffix.includes("%");
  const decimals = pattern.includes(".") ? pattern.split(".")[1]!.length : 0;
  const scaled = percent ? value * 100 : value;
  const fixed = Math.abs(scaled).toFixed(decimals);
  const [whole, fraction] = fixed.split(".") as [string, string | undefined];
  const body = (pattern.includes(",") ? group(whole) : whole) + (fraction ? `.${fraction}` : "");
  return `${scaled < 0 && Number(fixed) !== 0 ? "-" : ""}${prefix}${body}${suffix}`;
}

function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map(step => step * power).find(step => step >= rough * (1 - 1e-9))!;
}

function maxSteps(height: number, size: number): number {
  return Math.min(MAX_STEPS, Math.max(1, Math.floor((height - TICK_TRIM - TICK_TRIM_EM * size) / (TICK_PITCH * size))));
}

function scale(values: readonly number[], given: JsonObject, steps: number): readonly [number, number, number] {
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

function paintOf(value: Json | undefined): Paint | null {
  return typeof value === "string" ? parsePaint(value) : null;
}

function fillOf(paint: Paint | null, fallback: string, draw: Draw, box: readonly [number, number, number, number]): string {
  if (paint === null) return `var(--${fallback})`;
  if (!isGradient(paint)) return colorCss(paint);
  const id = `${draw.web.prefix}c${(draw.web.ids.next += 1)}`;
  const stops = gradientStops(paint, draw.ctx.env.scheme).map(([offset, color, alpha]) => `<stop offset="${num(offset)}" stop-color="${color}"${alpha < 1 ? ` stop-opacity="${num(alpha)}"` : ""}/>`).join("");
  const angle = (paint.angle * Math.PI) / 180;
  const [x, y, w, h] = box;
  const half = (Math.abs(w * Math.cos(angle)) + Math.abs(h * Math.sin(angle))) / 2;
  const [cx, cy] = [x + w / 2, y + h / 2];
  draw.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(cx - Math.cos(angle) * half)}" y1="${num(cy - Math.sin(angle) * half)}" x2="${num(cx + Math.cos(angle) * half)}" y2="${num(cy + Math.sin(angle) * half)}">${stops}</linearGradient>`);
  return `url(#${id})`;
}

function textSvg(text: Text, draw: Draw): void {
  const style = text.style;
  const color = style.color && !isGradient(style.color) ? colorCss(style.color) : "var(--tx1)";
  const family = [style.font ?? draw.web.look.latin, style.eaFont ?? draw.web.look.ea].filter(Boolean).map(name => `'${name}'`).join(", ");
  const attributes = [
    `x="${num(text.x)}"`,
    `y="${num(text.y)}"`,
    `text-anchor="${text.anchor}"`,
    `dominant-baseline="central"`,
    `font-size="${num(style.sizePt ?? DEFAULT_SIZE)}"`,
    `font-family="${escapeHtml(family)}"`,
    `fill="${escapeHtml(color)}"`,
  ];
  if (style.bold) attributes.push(`font-weight="700"`);
  if (style.italic) attributes.push(`font-style="italic"`);
  draw.out.push(`<text ${attributes.join(" ")}>${escapeHtml(text.text)}</text>`);
}

function lineSvg(x1: number, y1: number, x2: number, y2: number, color: string, draw: Draw, width = AXIS_WIDTH): void {
  draw.out.push(`<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}" stroke="${escapeHtml(color)}" stroke-width="${num(width)}"/>`);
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

function legendEntries(kind: string, series: readonly Series[], categories: readonly string[]): readonly (readonly [string, number])[] {
  return kind === "pie" || kind === "doughnut" ? categories.map((name, index) => [name, index] as const) : series.map((item, index) => [item.name, index] as const);
}

function drawLegend(entries: readonly (readonly [string, number])[], colorOf: (index: number) => string, position: string, style: Style, area: Box, draw: Draw, asLine: boolean): Box {
  const size = style.sizePt ?? DEFAULT_SIZE;
  const key = asLine ? size * 2 : size * 0.45;
  const gap = size * 0.17;
  const across = lineHeight(style);
  const widths = entries.map(([name]) => key + gap + textWidth(name, style));
  const plot = { ...area };
  const drawEntry = (x: number, y: number, name: string, index: number) => {
    if (asLine) lineSvg(x, y, x + key, y, colorOf(index), draw, LINE_WIDTH);
    else draw.out.push(`<rect x="${num(x)}" y="${num(y - key / 2)}" width="${num(key)}" height="${num(key)}" fill="${escapeHtml(colorOf(index))}"/>`);
    textSvg({ x: x + key + gap, y, text: name, style, anchor: "start" }, draw);
  };
  const width = Math.max(...widths);
  if (position === "bottom" || position === "top") {
    const spacing = size;
    const sum = (list: readonly number[]) => list.reduce((total, item) => total + item, 0) + spacing * (list.length - 1);
    const room = area.right - area.left;
    const perRow = sum(widths) <= room ? entries.length : Math.max(1, Math.floor((room + spacing) / (width + spacing)));
    const rows = Math.ceil(entries.length / perRow);
    const pitch = LEGEND_ROW * size;
    const first = position === "bottom" ? area.bottom - across / 2 - (rows - 1) * pitch : area.top + across / 2;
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
  const taken = Math.min(width + LEGEND_SIDE_EM * size + LEGEND_SIDE, LEGEND_SIDE_SHARE * (area.right - area.left + 2 * INSET));
  if (position === "left") plot.left = area.left + taken;
  else plot.right = area.right - taken;
  return plot;
}

function dataLabel(spec: JsonObject, base: Style): readonly [JsonObject, Style] | null {
  if (!truthy(spec.labels)) return null;
  const labels = isObject(spec.labels) ? spec.labels : {};
  return [labels, mergeStyle(base, parseSt(labels.st))];
}

function drawAxes(kind: string, series: readonly Series[], categories: readonly string[], axes: JsonObject, style: Style, area: Box, outer: Box, draw: Draw): readonly [Box, (value: number) => number, (index: number) => number, number] {
  const xSpec = isObject(axes.x) ? axes.x : {};
  const ySpec = isObject(axes.y) ? axes.y : {};
  const xStyle = mergeStyle(style, parseSt(isObject(xSpec.labels) ? xSpec.labels.st : undefined));
  const yStyle = mergeStyle(style, parseSt(isObject(ySpec.labels) ? ySpec.labels.st : undefined));
  const yShown = shown(ySpec);
  const xShown = shown(xSpec);
  const [ySize, xSize] = [yStyle.sizePt ?? DEFAULT_SIZE, xStyle.sizePt ?? DEFAULT_SIZE];
  const top = yShown ? Math.max(area.top, outer.top + TOP_ROOM * ySize) : area.top;
  const bottom = xShown ? outer.bottom - CATEGORY_ROOM * xSize : area.bottom;
  const values = series.flatMap(item => item.values.filter((value): value is number => value !== null));
  const [min, max, step] = scale(values.length ? values : [0], ySpec, maxSteps(bottom - top, ySize));
  const format = series[0]?.format ?? "General";
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, index) => min + index * step);
  const labelWidth = yShown ? Math.max(...ticks.map(value => textWidth(formatNumber(value, format), yStyle))) : 0;
  const plot: Box = {
    left: Math.max(yShown ? Math.max(area.left, outer.left + labelWidth + VALUE_GAP) : area.left, xShown && kind === "area" && categories.length ? area.left + textWidth(categories[0]!, xStyle) / 2 : 0),
    top,
    right: xShown && kind === "area" && categories.length ? area.right - textWidth(categories.at(-1)!, xStyle) / 2 : area.right,
    bottom,
  };
  const y = (value: number) => plot.bottom - ((value - min) / (max - min)) * (plot.bottom - plot.top);
  const between = kind !== "area";
  const slots = Math.max(categories.length, 1);
  const slot = (plot.right - plot.left) / (between ? slots : Math.max(slots - 1, 1));
  const x = (index: number) => plot.left + slot * (between ? index + 0.5 : index);
  const baseline = y(Math.max(min, Math.min(0, max)));
  const yColor = axisColor(ySpec);
  if (yShown) {
    if (yColor !== null) {
      lineSvg(plot.left, plot.top, plot.left, plot.bottom, yColor, draw);
      for (const value of ticks) lineSvg(plot.left - TICK, y(value), plot.left, y(value), yColor, draw);
    }
    for (const value of ticks) textSvg({ x: plot.left - VALUE_GAP, y: y(value), text: formatNumber(value, format), style: yStyle, anchor: "end" }, draw);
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
    categories.forEach((name, index) => textSvg({ x: x(index), y: baseline + (CATEGORY_ROOM - CATEGORY_DROP) * xSize, text: name, style: xStyle, anchor: "middle" }, draw));
  }
  return [plot, y, x, slot];
}

function seriesColor(item: Series, index: number, draw: Draw, box: readonly [number, number, number, number]): string {
  return fillOf(paintOf(item.spec.fill), ACCENTS[index % ACCENTS.length]!, draw, box);
}

function pointColor(item: Series, index: number, draw: Draw, box: readonly [number, number, number, number]): string {
  const points = Array.isArray(item.spec.points) ? (item.spec.points as readonly Json[]) : [];
  const own = points.find(point => isObject(point) && point.index === index);
  return fillOf(isObject(own) ? paintOf(own.fill) : null, ACCENTS[index % ACCENTS.length]!, draw, box);
}

function drawCartesian(kind: string, series: readonly Series[], categories: readonly string[], spec: JsonObject, style: Style, area: Box, outer: Box, draw: Draw): void {
  const axes: string[] = [];
  const [plot, y, x, slot] = drawAxes(kind, series, categories, isObject(spec.axes) ? spec.axes : {}, style, area, outer, { ...draw, out: axes });
  drawSeries(kind, series, spec, style, plot, y, x, slot, draw);
  draw.out.push(...axes);
}

function drawSeries(kind: string, series: readonly Series[], spec: JsonObject, style: Style, plot: Box, y: (value: number) => number, x: (index: number) => number, slot: number, draw: Draw): void {
  const box = [plot.left, plot.top, plot.right - plot.left, plot.bottom - plot.top] as const;
  const clamp = (at: number) => Math.max(plot.top, Math.min(plot.bottom, at));
  const zero = clamp(y(0));
  if (kind === "column" || kind === "bar") {
    const gap = typeof spec.bar_gap === "number" ? spec.bar_gap : DEFAULT_GAP;
    const width = slot / (series.length + gap / 100);
    const labels: Text[] = [];
    series.forEach((item, seriesIndex) => {
      const label = dataLabel(item.spec, style);
      item.values.forEach((value, index) => {
        if (value === null) return;
        const left = plot.left + slot * index + (slot - width * series.length) / 2 + width * seriesIndex;
        const end = clamp(y(value));
        const top = Math.min(end, zero);
        const own = Array.isArray(item.spec.points) && (item.spec.points as readonly Json[]).some(point => isObject(point) && point.index === index);
        const color = own ? pointColor(item, index, draw, box) : seriesColor(item, seriesIndex, draw, box);
        draw.out.push(`<rect x="${num(left)}" y="${num(top)}" width="${num(width)}" height="${num(Math.abs(zero - end))}" fill="${escapeHtml(color)}"/>`);
        if (label === null) return;
        const [options, labelStyle] = label;
        const position = str(options.position ?? "outside");
        const text = formatNumber(value, truthy(options.format) ? str(options.format!) : item.format);
        const half = lineHeight(labelStyle) / 2;
        const away = end > zero ? -1 : 1;
        const at = position === "inside" ? end + away * (half + LABEL_OFFSET) : position === "center" ? (end + zero) / 2 : end - away * (half + LABEL_OFFSET);
        labels.push({ x: left + width / 2, y: at, text, style: labelStyle, anchor: "middle" });
      });
    });
    labels.forEach(label => textSvg(label, draw));
    return;
  }
  series.forEach((item, seriesIndex) => {
    const points = item.values.flatMap((value, index) => (value === null ? [] : [[x(index), y(value)] as const]));
    if (!points.length) return;
    const color = seriesColor(item, seriesIndex, draw, box);
    const path = points.map(([px, py], index) => `${index ? "L" : "M"}${num(px)},${num(py)}`).join(" ");
    if (kind === "area") draw.out.push(`<path d="${path} L${num(points.at(-1)![0])},${num(zero)} L${num(points[0]![0])},${num(zero)} Z" fill="${escapeHtml(color)}"/>`);
    else draw.out.push(`<path d="${path}" fill="none" stroke="${escapeHtml(color)}" stroke-width="${LINE_WIDTH}" stroke-linecap="round" stroke-linejoin="round"/>`);
    const label = dataLabel(item.spec, style);
    if (label === null) return;
    const [options, labelStyle] = label;
    item.values.forEach((value, index) => {
      if (value === null) return;
      const text = formatNumber(value, truthy(options.format) ? str(options.format!) : item.format);
      if (kind === "line") textSvg({ x: x(index) + LINE_LABEL_GAP, y: y(value), text, style: labelStyle, anchor: "start" }, draw);
      else textSvg({ x: x(index), y: y(value) - lineHeight(labelStyle) / 2 - LABEL_OFFSET, text, style: labelStyle, anchor: "middle" }, draw);
    });
  });
}

function wedge(cx: number, cy: number, outer: number, inner: number, from: number, to: number): string {
  const point = (radius: number, angle: number) => `${num(cx + radius * Math.sin(angle))},${num(cy - radius * Math.cos(angle))}`;
  const large = to - from > Math.PI ? 1 : 0;
  if (to - from >= 2 * Math.PI - 1e-9) {
    const ring = (radius: number, sweep: number) => `M${point(radius, 0)} A${num(radius)},${num(radius)} 0 1 ${sweep} ${point(radius, Math.PI)} A${num(radius)},${num(radius)} 0 1 ${sweep} ${point(radius, 0)} Z`;
    return inner > 0 ? `${ring(outer, 1)} ${ring(inner, 0)}` : ring(outer, 1);
  }
  const outerArc = `M${point(outer, from)} A${num(outer)},${num(outer)} 0 ${large} 1 ${point(outer, to)}`;
  if (inner <= 0) return `${outerArc} L${num(cx)},${num(cy)} Z`;
  return `${outerArc} L${point(inner, to)} A${num(inner)},${num(inner)} 0 ${large} 0 ${point(inner, from)} Z`;
}

function drawRound(kind: string, series: readonly Series[], style: Style, plot: Box, draw: Draw): void {
  const fit = Math.min(plot.right - plot.left, plot.bottom - plot.top);
  const rings = kind === "pie" ? series.slice(0, 1) : series;
  const labelled = rings.some(item => truthy(item.spec.labels));
  const radius = Math.max((fit / 2) * (labelled ? LABELLED_SHARE : 1), 1);
  const [cx, cy] = [(plot.left + plot.right) / 2, (plot.top + plot.bottom) / 2];
  const box = [cx - radius, cy - radius, radius * 2, radius * 2] as const;
  const hole = kind === "doughnut" ? radius * HOLE : 0;
  const thickness = (radius - hole) / Math.max(rings.length, 1);
  rings.forEach((item, ring) => {
    const values = item.values.map(value => (value !== null && value > 0 ? value : 0));
    const total = values.reduce((sum, value) => sum + value, 0) || 1;
    const outer = radius - ring * thickness;
    const inner = kind === "pie" ? 0 : outer - thickness;
    const label = dataLabel(item.spec, style);
    let angle = 0;
    values.forEach((value, index) => {
      const sweep = (value / total) * 2 * Math.PI;
      if (sweep > 0) draw.out.push(`<path d="${wedge(cx, cy, outer, inner, angle, angle + sweep)}" fill="${escapeHtml(pointColor(item, index, draw, box))}" fill-rule="evenodd"/>`);
      if (label !== null && sweep > 0) {
        const [options, labelStyle] = label;
        const middle = angle + sweep / 2;
        const distance = kind === "pie" ? outer * (str(options.position ?? "") === "outside" ? 1.15 : 0.65) : (outer + inner) / 2;
        const text = formatNumber(item.values[index]!, truthy(options.format) ? str(options.format!) : item.format);
        textSvg({ x: cx + distance * Math.sin(middle), y: cy - distance * Math.cos(middle), text, style: labelStyle, anchor: "middle" }, draw);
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
  const series: Series[] = resolveSeries(spec.series, header).map(({ name, column, spec: own }) => ({
    name,
    values: rows.map(row => (column < row.length ? cellNumber(row[column]!) : null)),
    format: str(formats.get(column) ?? "General"),
    spec: own,
  }));
  const [, , width, height] = bbox;
  const draw: Draw = { web, ctx, defs: [], out: [] };
  const style = ctx.style;
  const round = kind === "pie" || kind === "doughnut";
  const legend = isObject(spec.legend) ? spec.legend : {};
  const outer: Box = { left: PAD, top: PAD, right: width - PAD, bottom: height - PAD };
  let area: Box = { left: INSET, top: INSET, right: width - INSET, bottom: height - INSET };
  if (truthy(Object.hasOwn(legend, "show") ? legend.show! : round || series.length > 1)) {
    const legendStyle = mergeStyle(style, parseSt(legend.st));
    const box = [0, 0, width, height] as const;
    const colorOf = (index: number) => (round ? pointColor(series[0]!, index, draw, box) : seriesColor(series[index]!, index, draw, box));
    area = drawLegend(legendEntries(kind, series, categories), colorOf, str(legend.position ?? "right"), legendStyle, area, draw, kind === "line");
  }
  const labels: Box = {
    left: area.left === INSET ? outer.left : area.left,
    top: outer.top + area.top - INSET,
    right: area.right === width - INSET ? outer.right : area.right,
    bottom: outer.bottom - (height - INSET - area.bottom),
  };
  if (round) drawRound(kind, series, style, area, draw);
  else drawCartesian(kind, series, categories, spec, style, area, labels, draw);
  const defs = draw.defs.length ? `<defs>${draw.defs.join("")}</defs>` : "";
  return { rect: bbox, inner: `<svg class="g" style="width:${px(width)};height:${px(height)}" viewBox="0 0 ${num(width)} ${num(height)}">${defs}${draw.out.join("")}</svg>` };
}
