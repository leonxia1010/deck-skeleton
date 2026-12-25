import type { Element } from "@xmldom/xmldom";
import { type Draft, FILL_NAMES, isBlank, label, number, paragraphsIn, placed, type Reader, readFill, runSt, type Scope, strokeOf, Unreadable, warnOnce } from "./layer.ts";
import { elements, find, findAll, make, sub, type Tag, walk } from "./oxml.ts";
import { NS, type PartName } from "./package.ts";
import type { Block, Json, JsonObject } from "./schema.ts";
import { tidyText } from "./tidy.ts";

type Kind = "bar" | "line" | "area" | "pie" | "doughnut";
type Cached = Readonly<{ count: number; format: string; values: ReadonlyMap<number, string> }>;
type Look = Readonly<{ base: Element | undefined; reader: Reader }>;

const KINDS: Readonly<Record<string, Kind>> = { barChart: "bar", lineChart: "line", areaChart: "area", pieChart: "pie", doughnutChart: "doughnut" };
const FOREIGN: Readonly<Record<string, string>> = {
  scatterChart: "散点图", bubbleChart: "气泡图", radarChart: "雷达图", stockChart: "股价图", surfaceChart: "曲面图", surface3DChart: "曲面图", ofPieChart: "复合饼图",
  bar3DChart: "立体柱状图", line3DChart: "立体折线图", area3DChart: "立体面积图", pie3DChart: "立体饼图",
};
const ROUND = new Set<Kind>(["pie", "doughnut"]);
const LEGEND: Readonly<Record<string, string>> = { l: "left", t: "top", b: "bottom" };
const LABELS: Readonly<Record<string, string>> = { outEnd: "outside", inEnd: "inside", ctr: "center" };
const CACHES = new Set(["strCache", "numCache", "strLit", "numLit", "multiLvlStrCache"]);
const DEFAULT_GAP = 150;
const DEFAULT_SZ = 1000;
const TITLE_SCALE = 1.2;
const TITLE_ROOM = 1.8;
const CLEAR = "#00FFFFFF";
const DAY_MS = 86400000;
const EPOCH_1904 = 1462;
const DROPPED: readonly (readonly [said: string, found: (node: Element) => boolean])[] = [
  ["网格线", node => node.localName === "majorGridlines"],
  ["轴标题", node => node.localName === "title" && ["catAx", "valAx", "dateAx"].includes((node.parentNode as Element).localName ?? "")],
  ["趋势线", node => node.localName === "trendline"],
  ["误差线", node => node.localName === "errBars"],
  ["数据表", node => node.localName === "dTable"],
  ["线上的标记点", node => node.localName === "marker" && node.parentNode!.localName === "ser" && value(node, "c:symbol", "auto") !== "none"],
  ["平滑的曲线", node => node.localName === "smooth" && node.parentNode!.localName === "ser" && !["0", "false"].includes(node.getAttribute("val") ?? "1")],
  ["对数刻度", node => node.localName === "logBase"],
  ["反着的轴", node => node.localName === "orientation" && node.getAttribute("val") === "maxMin"],
  ["轴上数字的格式", node => node.localName === "numFmt" && node.parentNode!.localName === "valAx" && ["0", "false"].includes(node.getAttribute("sourceLinked") ?? "") && node.getAttribute("formatCode") !== "General"],
  ["单独改过的标签", node => node.localName === "dLbl"],
  ["图例里删掉的项", node => node.localName === "legendEntry"],
];

const value = (parent: Element | undefined, tag: Tag, fallback: string) => (parent && find(parent, tag))?.getAttribute("val") ?? fallback;
const flag = (parent: Element | undefined, tag: Tag) => {
  const node = parent && find(parent, tag);
  return !!node && !["0", "false"].includes(node.getAttribute("val") ?? "1");
};

export function readChart(frame: Element, scope: Scope, reader: Reader): Block[] {
  const at = placed(find(frame, "p:xfrm"), scope.frame);
  const reference = [...walk(frame)].find(node => node.localName === "chart" && node.namespaceURI === NS.c);
  const rel = reference && reader.presentation.pkg.rels(scope.part).find(({ id }) => id === reference.getAttributeNS(NS.r, "id"));
  if (!at || !rel || rel.external) throw new Unreadable("图表");
  const space = reader.presentation.pkg.xml(rel.target as PartName).documentElement!;
  const chart = find(space, "c:chart")!, area = find(chart, "c:plotArea")!;
  const where = label(frame, scope);
  const plot = plotOf(area);
  const kind = KINDS[plot.localName!]!;
  const series = findAll(plot, "c:ser");
  const look: Look = { base: fontOf(space) ?? make(space.ownerDocument!, "a:defRPr"), reader };
  const { data, names } = dataOf(series, flag(space, "c:date1904"), what => warnOnce(reader, `${where}${what}`));
  const specs = series.map((one, k) => seriesOf(one, names[k]!, plot, kind, look, what => warnOnce(reader, `${where}${what}`)));
  const spec: Draft = { type: kind, data };
  if (specs.some(one => Object.keys(one).length > 1)) spec.series = specs.map(one => (Object.keys(one).length > 1 ? one : one.value!));
  const gap = Number(value(plot, "c:gapWidth", String(DEFAULT_GAP)));
  if (kind === "bar" && gap !== DEFAULT_GAP) spec.bar_gap = gap;
  const legend = legendOf(find(chart, "c:legend"), ROUND.has(kind) || series.length > 1, look);
  if (legend) spec.legend = legend;
  const axes = Object.entries({ x: axisOf(find(area, "c:catAx") ?? find(area, "c:dateAx"), look), y: axisOf(find(area, "c:valAx"), look) }).filter(([, axis]) => Object.keys(axis).length);
  if (!ROUND.has(kind) && axes.length) spec.axes = Object.fromEntries(axes);
  const lost = DROPPED.filter(([, found]) => [...walk(chart)].some(found)).map(([said]) => said);
  if (lost.length) warnOnce(reader, `${where}这张图表里的${lost.join("、")}没搬`);
  const [x, y, w, h] = at.box;
  const title = titleOf(chart, names, scope, look, where);
  const room = title ? title.size * TITLE_ROOM : 0;
  return [
    ...ground(space, at.box, reader),
    { chart: spec, bbox: [x, y + room, w, h - room], st: styleOf(undefined, look) },
    ...(title ? [{ tbox: title.content, bbox: [x, y, w, room], alignment: "center", v_alignment: "center", ...title.props }] : []),
  ];
}

function plotOf(area: Element): Element {
  const plots = elements(area).filter(node => node.localName?.endsWith("Chart"));
  const [plot] = plots;
  if (!plot) throw new Unreadable("图表");
  if (plots.length > 1) throw new Unreadable("几种图叠在一起的图表");
  if (!KINDS[plot.localName!]) throw new Unreadable(FOREIGN[plot.localName!] ?? "图表");
  if (value(plot, "c:barDir", "col") === "bar") throw new Unreadable("横条图");
  const series = findAll(plot, "c:ser").length;
  if (!series) throw new Unreadable("没有数据的图表");
  if (series > 1 && ["stacked", "percentStacked"].includes(value(plot, "c:grouping", ""))) throw new Unreadable("堆叠的图表");
  return plot;
}

function cached(holder: Element | undefined): Cached {
  const cache = holder && [...walk(holder)].find(node => CACHES.has(node.localName ?? ""));
  const level = cache && (find(cache, "c:lvl") ?? cache);
  const values = new Map((level ? findAll(level, "c:pt") : []).map(point => [number(point, "idx"), find(point, "c:v")?.textContent ?? ""] as const));
  return { count: Number(value(cache, "c:ptCount", String(Math.max(0, ...[...values.keys()].map(index => index + 1))))), format: (cache && find(cache, "c:formatCode")?.textContent) || "General", values };
}

function dataOf(series: readonly Element[], since1904: boolean, warn: (what: string) => void): Readonly<{ data: JsonObject; names: readonly string[] }> {
  const columns = series.map(one => cached(find(one, "c:val")));
  const categories = series.map(one => find(one, "c:cat")).map(cached).find(({ count }) => count) ?? { count: 0, format: "General", values: new Map<number, string>() };
  if (series.some(one => { const cat = find(one, "c:cat"); return !!cat && [...walk(cat)].filter(node => node.localName === "lvl").length > 1; })) warn("的类别有几层，只搬了最里面一层");
  const names: string[] = [];
  series.forEach((one, k) => {
    const holder = find(one, "c:tx");
    const given = ((holder && (cached(holder).values.get(0) ?? find(holder, "c:v")?.textContent)) || `系列 ${k + 1}`).trim();
    const name = names.includes(given) ? `${given} ${k + 1}` : given;
    if (name !== given) warn(`有两组数据都叫「${given}」，后一组改叫「${name}」`);
    names.push(name);
  });
  const rows = Array.from({ length: Math.max(categories.count, ...columns.map(({ count }) => count)) }, (_, index): Json[] => [categoryText(categories, index, since1904), ...columns.map(({ values }) => numeric(values.get(index)))]);
  if (!rows.length) throw new Unreadable("没有数据的图表");
  const formats = columns.map(({ format }) => (format === "General" ? "" : format));
  return { data: { table: [["", ...names], ...rows], ...(formats.some(Boolean) ? { col_formats: ["", ...formats] } : {}) }, names };
}

function numeric(text: string | undefined): number | null {
  const read = text?.trim() ? Number(text) : NaN;
  return Number.isFinite(read) ? read : null;
}

function categoryText({ count, format, values }: Cached, index: number, since1904: boolean): string {
  if (!count) return String(index + 1);
  const text = values.get(index) ?? "";
  const code = format.replace(/\[[^\]]*\]|"[^"]*"|\\.|;.*$/g, "");
  const serial = numeric(text);
  if (serial === null || code === "General" || !/[yd]|m/i.test(code)) return text;
  const date = new Date(Date.UTC(1899, 11, 30) + (serial + (since1904 ? EPOCH_1904 : 0)) * DAY_MS);
  const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  return [...(/y/i.test(code) ? [year] : []), ...(/m/i.test(code) ? [month] : []), ...(/d/i.test(code) ? [day] : [])].map(part => String(part).padStart(2, "0")).join("-");
}

function seriesOf(series: Element, name: string, plot: Element, kind: Kind, look: Look, warn: (what: string) => void): JsonObject {
  const out: Draft = { value: name };
  const paint = (holder: Element) => paintOf(holder, kind, look.reader, () => warn("有一组数据用图案或图片填充，填充没搬"));
  const fill = paint(series);
  if (fill) out.fill = fill;
  const points = findAll(series, "c:dPt").flatMap(point => {
    const own = paint(point);
    return own ? [{ index: Number(value(point, "c:idx", "0")), fill: own }] : [];
  });
  if (points.length) out.points = points;
  const labels = find(series, "c:dLbls") ?? find(plot, "c:dLbls");
  if (!labels || flag(labels, "c:delete")) return out;
  const [percent, sum] = [flag(labels, "c:showPercent"), flag(labels, "c:showVal")];
  if (flag(labels, "c:showCatName") || flag(labels, "c:showSerName")) warn("的标签里带着名字，名字没搬");
  if (percent) warn(sum ? "的标签里带着百分比，百分比没搬" : "的标签写的是百分比，搬成了数字本身");
  if (!sum && !percent) return out;
  const format = find(labels, "c:numFmt");
  const position = LABELS[value(labels, "c:dLblPos", "")];
  const spec: Draft = {};
  if (position) spec.position = position;
  if (sum && format && ["0", "false"].includes(format.getAttribute("sourceLinked") ?? "")) spec.format = format.getAttribute("formatCode")!;
  Object.assign(spec, wordsOf(labels, look));
  out.labels = Object.keys(spec).length ? spec : true;
  return out;
}

function paintOf(holder: Element, kind: Kind, reader: Reader, strange: () => void): string | null {
  const properties = find(holder, "c:spPr");
  const from = properties && (kind === "line" ? find(properties, "a:ln") : properties);
  const node = from && elements(from).find(child => FILL_NAMES.has(child.localName ?? ""));
  if (!node) return null;
  const fill = readFill(node, reader, undefined);
  if (fill.kind === "paint") return fill.paint;
  if (fill.kind === "none") return CLEAR;
  strange();
  return null;
}

function legendOf(legend: Element | undefined, usual: boolean, look: Look): JsonObject | null {
  if (!legend) return usual ? { show: false } : null;
  const position = LEGEND[value(legend, "c:legendPos", "r")];
  const spec: JsonObject = { ...(usual ? {} : { show: true }), ...(position ? { position } : {}), ...wordsOf(legend, look) };
  return Object.keys(spec).length ? spec : null;
}

function axisOf(axis: Element | undefined, look: Look): JsonObject {
  if (!axis) return { show: false };
  const hidden = flag(axis, "c:delete") || value(axis, "c:tickLblPos", "nextTo") === "none";
  const properties = find(axis, "c:spPr"), line = properties && find(properties, "a:ln");
  const { stroke } = strokeOf(line, undefined, look.reader);
  const scaling = find(axis, "c:scaling");
  const limits = axis.localName === "valAx" ? (["min", "max"] as const).flatMap(name => { const edge = numeric(value(scaling, `c:${name}`, "")); return edge === null ? [] : [[name, edge] as const]; }) : [];
  const words = wordsOf(axis, look);
  return { ...(hidden ? { show: false } : {}), ...(stroke !== undefined ? { stroke } : line && find(line, "a:noFill") ? { stroke: "none" } : {}), ...(words.st ? { labels: words } : {}), ...Object.fromEntries(limits) };
}

function fontOf(holder: Element): Element | undefined {
  const words = find(holder, "c:txPr"), paragraph = words && find(words, "a:p"), properties = paragraph && find(paragraph, "a:pPr");
  return properties && find(properties, "a:defRPr");
}

function styleOf(own: Element | undefined, { base, reader }: Look, sz = DEFAULT_SZ): string {
  return runSt(own, [base, undefined, make(base!.ownerDocument!, "a:defRPr", { sz })], null, 1, reader).text;
}

function wordsOf(holder: Element, look: Look): JsonObject {
  const own = fontOf(holder);
  const st = own && styleOf(own, look);
  return st && st !== styleOf(undefined, look) ? { st } : {};
}

function titleOf(chart: Element, names: readonly string[], scope: Scope, look: Look, where: string): Readonly<{ content: Json; props: JsonObject; size: number }> | null {
  const title = find(chart, "c:title");
  if (!title && (names.length > 1 || flag(chart, "c:autoTitleDeleted"))) return null;
  const holder = title && find(title, "c:tx"), rich = holder && find(holder, "c:rich");
  const { base, reader } = look;
  const sz = number(base, "sz", DEFAULT_SZ) * TITLE_SCALE;
  if (!rich) {
    const text = (holder && cached(holder).values.get(0)) ?? (names.length === 1 ? names[0]! : "");
    const own = title && fontOf(title);
    return text ? { content: text, props: { st: styleOf(own ?? make(chart.ownerDocument!, "a:defRPr", { sz }), look) }, size: number(own, "sz", sz) / 100 } : null;
  }
  const list = make(chart.ownerDocument!, "a:lstStyle");
  const defaults = base!.cloneNode(true) as Element;
  defaults.setAttribute("sz", String(sz));
  sub(list, "a:lvl1pPr").appendChild(defaults);
  const paragraphs = paragraphsIn(rich, null, scope, { ...reader, textStyles: [list] }, where).map(({ indent: _, ...paragraph }) => paragraph);
  if (isBlank(paragraphs)) return null;
  const { content, props } = tidyText(paragraphs, false);
  return { content, props, size: Math.max(...paragraphs.flatMap(({ st, runs }) => [st, ...(runs as JsonObject[]).map(run => run.st)]).map(st => parseFloat(String(st)))) * paragraphs.length };
}

function ground(space: Element, box: readonly number[], reader: Reader): Block[] {
  const properties = find(space, "c:spPr");
  const node = properties && elements(properties).find(child => FILL_NAMES.has(child.localName ?? ""));
  const fill = node && readFill(node, reader, undefined);
  const look = { ...(fill?.kind === "paint" ? { fill: fill.paint } : {}), ...strokeOf(properties && find(properties, "a:ln"), undefined, reader) };
  return Object.keys(look).length ? [{ rect: "", bbox: [...box], ...look }] : [];
}
