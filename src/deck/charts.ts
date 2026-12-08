import { ENDS, S, STARTS, WORD } from "./chars.ts";
import { DeckError } from "./error.ts";
import { unescape } from "./html.ts";
import { isObj, parse, str, truthy, type Json, type Obj } from "./json.ts";

type Num = bigint | number;
type Spec = Obj & { series: (Obj & { values: Num[] })[]; categories: Json[] };
type Segment = { k: number; from: number; to: number; v: Num };

const TYPES = ["column", "bar", "line", "pie", "doughnut"];
const ROUND = new Set(["pie", "doughnut"]);
const CHART_TAG = new RegExp(`(<(${WORD}+)${ENDS}[^>]*?${STARTS}data-chart='([^']*)'[^>]*>)${S}*(</\\2>)`, "gu");

const isNum = (v: Json | undefined): v is Num => typeof v === "bigint" || typeof v === "number";
const add = (a: Num, b: Num): Num => (typeof a === "bigint" && typeof b === "bigint" ? a + b : Number(a) + Number(b));
const sum = (xs: Num[]): Num => xs.reduce(add, 0n);
const pick = (xs: Num[], better: (a: Num, b: Num) => boolean): Num => xs.reduce((m, x) => (better(x, m) ? x : m));
const max = (xs: Num[]) => pick(xs, (a, b) => a > b);
const min = (xs: Num[]) => pick(xs, (a, b) => a < b);
const has = (box: Json | undefined, item: Json): boolean => (typeof box === "string" ? typeof item === "string" && box.includes(item) : Array.isArray(box) && box.includes(item));
const get = (spec: Obj, key: string, otherwise: Json): Json => (key in spec ? spec[key]! : otherwise);

export function escape(text: string): string {
  return text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c]!);
}

function decimal(x: number): { digits: string; point: number } {
  const abs = Math.abs(x);
  const [whole, frac = ""] = (abs < 1e21 ? abs.toFixed(100) : BigInt(abs).toString()).split(".") as [string, string?];
  let digits = whole + frac, point = whole.length;
  const lead = digits.length - digits.replace(/^0+/, "").length;
  digits = digits.slice(lead).replace(/0+$/, "");
  point -= lead;
  return { digits, point };
}

function rounded(d: { digits: string; point: number }, keep: number): { digits: string; point: number } {
  if (keep < 0) return { digits: "", point: d.point };
  const head = d.digits.slice(0, keep), rest = d.digits.slice(keep);
  const up = rest > "5" || (rest === "5" && Number(head.at(-1) ?? "0") % 2 === 1);
  if (!up) return { digits: head.replace(/0+$/, ""), point: d.point };
  const bumped = (BigInt(head || "0") + 1n).toString().padStart(keep, "0");
  const grew = bumped.length > keep;
  return { digits: bumped.replace(/0+$/, ""), point: d.point + (grew ? 1 : 0) };
}

function negative(x: number): boolean {
  return x < 0 || Object.is(x, -0);
}

export function fixed(x: number, places: number): string {
  const d = decimal(x);
  const r = d.digits ? rounded(d, d.point + places) : d;
  const all = r.digits.padEnd(r.point + places, "0");
  const cut = all.length - places;
  const whole = cut > 0 ? all.slice(0, cut) : "0";
  const frac = cut >= 0 ? all.slice(cut) : "0".repeat(-cut) + all;
  return `${negative(x) ? "-" : ""}${whole}${places ? "." + frac.slice(0, places).padEnd(places, "0") : ""}`;
}

function grouped(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+$)/g, ",");
}

function general(x: number, precision: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  const sign = negative(x) ? "-" : "";
  if (x === 0) return `${sign}0`;
  const r = rounded(decimal(x), precision);
  const exp = r.point - 1;
  if (exp < -4 || exp >= precision) {
    const head = r.digits.length > 1 ? `${r.digits[0]}.${r.digits.slice(1)}` : r.digits;
    return `${sign}${head}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${r.digits}`;
  const whole = r.digits.slice(0, exp + 1).padEnd(exp + 1, "0"), frac = r.digits.slice(exp + 1);
  return `${sign}${grouped(whole)}${frac ? "." + frac : ""}`;
}

function fmt(v: Num, spec: Obj): string {
  const text = typeof v === "bigint" ? (v < 0n ? "-" + grouped((-v).toString()) : grouped(v.toString())) : general(v, 10);
  return escape(`${str(get(spec, "prefix", ""))}${text}${str(get(spec, "suffix", ""))}`);
}

function check(raw: Json, where: string): Spec {
  const bad = (msg: string): never => {
    throw new DeckError(`${where} 的图表：${msg}`);
  };
  if (!isObj(raw)) bad(`data-chart 要写成 {"type": …, "categories": […], "series": […]}`);
  const spec = raw as Obj;
  const kind = spec.type;
  if (typeof kind !== "string" || !TYPES.includes(kind)) bad(`type 要是 ${TYPES.join("、")} 之一`);
  const cats = spec.categories, series = spec.series;
  if (!truthy(cats) || !truthy(series)) bad("要有 categories 和 series");
  if (!Array.isArray(cats)) bad("categories 要写成类别名的列表，如 [\"甲\", \"乙\"]");
  if (!Array.isArray(series) || !series.every(s => isObj(s) && Array.isArray(get(s, "values", [])))) {
    bad("series 要写成每组数一项的列表，如 [{\"name\": \"销量\", \"values\": [10, 20]}]");
  }
  if ("highlight" in spec && !Array.isArray(spec.highlight)) bad("highlight 要写成类别名的列表");
  const list = series as Obj[], categories = cats as Json[];
  for (const s of list) {
    const vals = get(s, "values", []) as Json[];
    if (vals.length !== categories.length) bad(`「${str(get(s, "name", ""))}」有 ${vals.length} 个数，类别有 ${categories.length} 个，要一样多`);
    if (vals.some(v => !isNum(v))) bad("values 里只能是数字");
  }
  const many = ROUND.has(kind as string) ? categories.length : list.length;
  if (many > 6) bad(`有 ${many} ${ROUND.has(kind as string) ? "块" : "组数"}，系列色只有 6 种，颜色会重复。合并成「其他」，或者拆成两张图`);
  const values = list.flatMap(s => s.values as Num[]);
  if (ROUND.has(kind as string)) {
    if (list.length !== 1) bad("饼和环只能有一组数");
    if (min(values) < 0) bad("饼和环不能有负数");
  }
  if (truthy(spec.stacked)) {
    if (kind !== "column" && kind !== "bar") bad("stacked 只用于竖柱和横条");
    if (min(values) < 0) bad("堆叠的图不能有负数");
  }
  if (!values.some(v => truthy(v))) bad("数字不能全是 0");
  for (const name of get(spec, "highlight", []) as Iterable<Json>) {
    if (!categories.includes(name)) bad(`highlight 里的「${str(name)}」不在 categories 里`);
  }
  return spec as Spec;
}

function scale(spec: Spec): [pos: (v: Num) => number, neg: boolean] {
  const series = spec.series;
  let lo: Num, hi: Num;
  if (truthy(spec.stacked)) {
    lo = 0n;
    hi = max(spec.categories.map((_, i) => sum(series.map(s => s.values[i]!))));
  } else {
    const values = series.flatMap(s => s.values);
    lo = min([0n, min(values)]);
    hi = max([0n, max(values)]);
  }
  const minus = (a: Num, b: Num) => (typeof a === "bigint" && typeof b === "bigint" ? Number(a - b) : Number(a) - Number(b));
  return [v => (minus(v, lo) / minus(hi, lo)) * 100, lo < 0];
}

function dim(spec: Spec, cat: Json): string {
  return truthy(spec.highlight) && !has(spec.highlight, cat) ? " ch-dim" : "";
}

function legend(spec: Spec): string {
  if (spec.series.length < 2) return "";
  const items = spec.series.map((s, k) => `<p><i class="ch-s${(k % 6) + 1}"></i>${escape(str(s.name))}</p>`).join("");
  return `<div class="ch-legend">${items}</div>`;
}

function catNames(spec: Spec): string {
  return '<div class="ch-cats">' + spec.categories.map(c => `<p>${escape(str(c))}</p>`).join("") + "</div>";
}

function segments(spec: Spec, i: number, pos: (v: Num) => number): Segment[] {
  const out: Segment[] = [];
  let base: Num = 0n;
  spec.series.forEach((s, k) => {
    const v = s.values[i]!;
    if (truthy(spec.stacked)) {
      out.push({ k, from: pos(base), to: pos(add(base, v)), v });
      base = add(base, v);
    } else out.push({ k, from: pos(0n), to: pos(v), v });
  });
  return out;
}

function bars(spec: Spec, vertical: boolean): string {
  const [pos, neg] = scale(spec);
  const [start, size, far] = vertical ? ["bottom", "height", "top"] : ["left", "width", "right"];
  const labels = truthy(get(spec, "labels", true)), stacked = truthy(spec.stacked);
  const groups = spec.categories.map((cat, i) => {
    const parts = segments(spec, i, pos).map(({ k, from, to, v }) => {
      const a = to < from ? to : from, b = to > from ? to : from;
      const bar = `<div class="ch-bar ch-s${(k % 6) + 1}" style="${start}:${fixed(a, 2)}%;${size}:${fixed(b - a, 2)}%"></div>`;
      let text = "";
      if (labels && stacked) {
        if (b - a >= 7) text = `<p class="ch-val ch-in" style="${start}:${fixed((a + b) / 2, 2)}%">${fmt(v, spec)}</p>`;
      } else if (labels && v < 0) text = `<p class="ch-val ch-under" style="${far}:calc(${fixed(100 - a, 2)}% + var(--chart-val-gap))">${fmt(v, spec)}</p>`;
      else if (labels) text = `<p class="ch-val" style="${start}:calc(${fixed(b, 2)}% + var(--chart-val-gap))">${fmt(v, spec)}</p>`;
      return stacked ? bar + text : `<div class="ch-col">${bar}${text}</div>`;
    });
    const inner = stacked ? `<div class="ch-col">${parts.join("")}</div>` : parts.join("");
    const name = vertical ? "" : `<p class="ch-name">${escape(str(cat))}</p>`;
    return `<div class="ch-cat${dim(spec, cat)}">${name}<div class="ch-cols">${inner}</div></div>`;
  });
  const zero = `<i class="ch-zero" style="${start}:${fixed(pos(0n), 2)}%"></i>`;
  const cls = (vertical ? "ch-column" : "ch-hbar") + (neg ? " ch-neg" : "");
  if (vertical) return `<div class="ch ${cls}"><div class="ch-plot"><div class="ch-area">${zero}${groups.join("")}</div></div>${catNames(spec)}${legend(spec)}</div>`;
  return `<div class="ch ${cls}"><div class="ch-plot">${groups.join("")}<div class="ch-area">${zero}</div></div>${legend(spec)}</div>`;
}

function line(spec: Spec): string {
  const [pos, neg] = scale(spec);
  const n = spec.categories.length;
  const lines: string[] = [], marks: string[] = [];
  spec.series.forEach((s, k) => {
    const pts = s.values.map((v, i) => [((i + 0.5) / n) * 100, pos(v)] as const);
    lines.push(`<polyline class="ch-l${(k % 6) + 1}" points="${pts.map(([x, y]) => `${fixed(x, 2)},${fixed(100 - y, 2)}`).join(" ")}"/>`);
    pts.forEach(([x, y], i) => {
      const v = s.values[i]!;
      const below = v < 0 || (y > 15 && v < max(spec.series.map(t => t.values[i]!))) ? " ch-below" : "";
      const text = truthy(get(spec, "labels", true)) ? `<p class="ch-val">${fmt(v, spec)}</p>` : "";
      marks.push(`<div class="ch-pt${below}" style="left:${fixed(x, 2)}%;bottom:${fixed(y, 2)}%"><i class="ch-s${(k % 6) + 1}"></i>${text}</div>`);
    });
  });
  const zero = `<i class="ch-zero" style="bottom:${fixed(pos(0n), 2)}%"></i>`;
  return `<div class="ch ch-line${neg ? " ch-neg" : ""}"><div class="ch-plot"><div class="ch-area">${zero}`
    + `<svg viewBox="0 0 100 100" preserveAspectRatio="none">${lines.join("")}</svg>${marks.join("")}</div></div>${catNames(spec)}${legend(spec)}</div>`;
}

function pie(spec: Spec, hole: string): string {
  const vals = spec.series[0]!.values;
  const total = Number(sum(vals));
  const solo = vals.filter(v => truthy(v)).length === 1 ? " ch-solo" : "";
  const r = Number(hole || 1);
  const at = (frac: number, radius: number) => {
    const a = 2 * Math.PI * frac - Math.PI / 2;
    return `${fixed(radius * Math.cos(a), 4)} ${fixed(radius * Math.sin(a), 4)}`;
  };
  const paths: string[] = [], rows: string[] = [];
  let start = 0;
  spec.categories.forEach((cat, k) => {
    const v = vals[k]!;
    const cls = `ch-f${(k % 6) + 1}${dim(spec, cat)}`;
    const end = start + Number(v) / total;
    if (truthy(v)) {
      const e = start + 0.9999 < end ? start + 0.9999 : end;
      const big = e - start > 0.5 ? 1 : 0;
      const d = hole
        ? `M ${at(start, 1)} A 1 1 0 ${big} 1 ${at(e, 1)} L ${at(e, r)} A ${hole} ${hole} 0 ${big} 0 ${at(start, r)} Z`
        : `M 0 0 L ${at(start, 1)} A 1 1 0 ${big} 1 ${at(e, 1)} Z`;
      paths.push(`<path class="${cls}${solo}" d="${d}"/>`);
    }
    const num = truthy(get(spec, "labels", true)) ? `<b>${fmt(v, spec)}</b>` : "";
    rows.push(`<p class="${dim(spec, cat).trim()}"><i class="ch-s${(k % 6) + 1}"></i><span>${escape(str(cat))}</span>${num}</p>`);
    start = end;
  });
  return `<div class="ch ch-pie"><svg viewBox="-1 -1 2 2">${paths.join("")}</svg><div class="ch-key">${rows.join("")}</div></div>`;
}

function draw(raw: Json, where: string): string {
  const spec = check(raw, where);
  const kind = spec.type;
  if (kind === "column" || kind === "bar") return bars(spec, kind === "column");
  if (kind === "line") return line(spec);
  return pie(spec, kind === "doughnut" ? "0.58" : "");
}

export function render(section: string, where: string): string {
  let drawn = 0;
  const out = section.replace(CHART_TAG, (_, open: string, _tag: string, data: string, close: string) => {
    let spec: Json;
    try {
      spec = parse(unescape(data));
    } catch (e) {
      throw new DeckError(`${where} 的图表：data-chart 里不是合法的 JSON（${(e as Error).message}）`);
    }
    drawn += 1;
    return open + draw(spec, where) + close;
  });
  if (drawn !== section.split("data-chart=").length - 1) {
    throw new DeckError(`${where}：有图表容器没画出来。data-chart 要用单引号包住 JSON，容器里不要写内容（图由骨架画）`);
  }
  return out;
}
