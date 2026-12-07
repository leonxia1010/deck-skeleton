import { existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { round } from "../pptx/python.ts";
import { parseArgs } from "./args.ts";
import { assemble, loadVersions, readConfig, readText } from "./build.ts";
import { S, strip } from "./chars.ts";
import { Chrome } from "./chrome.ts";
import { DeckError } from "./error.ts";
import { unescape } from "./html.ts";
import { dump, isObj, str, truthy, type Json, type Obj } from "./json.ts";

type Color = { hex: string; a: number };
type Box = { x: number; y: number; w: number; h: number };
type Run = {
  br?: boolean; text: string; font?: string | null; size: number; color?: Color | null; bold?: boolean; italic?: boolean;
  underline?: boolean; strike?: boolean; spacing?: number; href?: string | null; baseline?: string | null;
};
type Bullet = { ordered?: boolean; char: string; indent: number; marL: number; font?: string | null; color?: Color | null; size?: number };
type Para = { runs: Run[]; single?: boolean; lh: number; ratio: number; size: number; align: Json; after?: number; bullet?: Bullet | null; level?: number };
type Border = { w: number; color: Color; dash?: string | null } | null;
type Cell = { para: Para; pad: number[]; valign: Json; fill?: Color | null; borders: Border[] };
type Series = { name: Json; values: Json[] };
type Spec = { type: string; categories: Json[]; series: Series[]; prefix?: Json; suffix?: Json; highlight?: Json[] | null; labels?: Json };
type Geom = { preset: string; depth: number; rot: number; flip: boolean };
type Item =
  | { type: "group"; items: Item[] }
  | { type: "rect"; box: Box; text?: { paras: Para[]; inset: { l: number; r: number; t: number; b: number }; anchor: Json; wrap: boolean } | null;
      geom?: Geom | null; fill?: Color | null; stroke?: { w: number; color: Color; dash?: string | null } | null; radius?: number[] | null;
      shadow?: { blur: number; x: number; y: number; color: Color } | null }
  | { type: "text"; box: Box; paras: Para[]; wrap: boolean }
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; w: number; color: Color; dash?: string | null; ends?: (string | null)[] | null }
  | { type: "image"; src: string; box: Box; win?: Box | null; radius?: number[] | null; alt?: string; opacity?: number }
  | { type: "raster"; id: number; box: Box; alt?: string }
  | { type: "table"; box: Box; rows: Cell[][]; colW: number[]; rowH: number[] }
  | { type: "chart"; box: Box; spec: Spec; font?: string | null; valueSize: number; labelSize: number; color: string; colors: (string | null)[];
      mute?: string | null; gap?: number | null; axis?: string | null };
type Page = { name: string; title: Json; bg?: Color | null; items: Item[] };
type Raster = { id: number; page: number; box: Box; mode: string };
type Measured = { pages: Page[]; warnings: string[]; rasters: Raster[]; grid: Record<string, number>; shots: Map<number, string>; notes: Map<string, string> };
type Warn = (msg: string) => void;
type Origin = readonly [number, number];

const PT = 0.5;
const FONT = "lt+ea+cs:";
const LANG: Record<string, string> = {
  "zh-Hans": "zh-CN", zh: "zh-CN", "zh-Hant": "zh-TW", en: "en-US", ja: "ja-JP", ko: "ko-KR", fr: "fr-FR", de: "de-DE", es: "es-ES",
};
const FORGE_DIR = "~/Documents/DevSpace/Projects/pptx-forge";
const IMAGE_EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/svg+xml": ".svg", "image/webp": ".webp" };

const HELP = `usage: pptx [-h] [--lang LANG] [-o OUT] [--forge FORGE] [--keep] [--presenter]
            [--version VERSION]

把稿子转成可编辑的 pptx，一种语言一个文件

options:
  -h, --help         show this help message and exit
  --lang LANG        只出这一种语言
  -o OUT, --out OUT  输出文件（只出一种语言时）
  --forge FORGE      pptx-forge 的目录或程序
  --keep             留下中间文件（.forge 和截的图）
  --presenter        讲者版：每页的讲稿放进 PPT 的备注，文件名加 -presenter。只给自己人
  --version VERSION  转哪一种版本，不加就是 external。--presenter 同 --version presenter`;

export const expandUser = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

export function purePath(path: string): string {
  const parts = path.split("/").filter(p => p && p !== ".");
  return path.startsWith("/") ? "/" + parts.join("/") : parts.join("/") || ".";
}

function quote(text: string): string {
  return [...Buffer.from(text, "utf8")].map(b => (/[A-Za-z0-9_.~\/-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : "%" + b.toString(16).toUpperCase().padStart(2, "0"))).join("");
}

export function asUri(path: string): string {
  return "file://" + quote(path);
}

function unquote(text: string): string {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, run => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function isDir(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

function asPython(value: unknown): Json {
  if (typeof value === "number") return Number.isInteger(value) ? BigInt(value) : value;
  if (Array.isArray(value)) return value.map(asPython);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, asPython(v)]));
  return value as Json;
}

function roundKeep(value: number, digits: number): Json {
  return Number.isInteger(value) ? BigInt(value) : round(value, digits);
}

function pyMod(x: number, m: number): number {
  const r = x % m;
  return r && r < 0 !== m < 0 ? r + m : r || 0;
}

function formatG(x: number): string {
  const exp = Number(x.toExponential(5).split("e")[1]);
  if (exp < -4 || exp >= 6) return x.toExponential(5).replace(/\.?0+e/, "e").replace(/e([+-])(\d)$/, "e$10$2");
  const fixed = round(x, 5 - exp).toFixed(5 - exp);
  return fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
}

const pt = (v: number) => round(v * PT, 3);

function paint(c: Color | null | undefined): string | null {
  if (!c) return null;
  if (c.a < 0.9999) return "#" + round(c.a * 255, 0).toString(16).toUpperCase().padStart(2, "0") + c.hex;
  return "#" + c.hex;
}

function st(run: Run): string {
  const parts: string[] = [];
  if (run.font) parts.push(FONT + run.font);
  parts.push(`${formatG(pt(run.size))}pt`);
  if (run.color) parts.push(paint(run.color)!);
  parts.push(run.bold ? "bold" : "-bold");
  if (run.italic) parts.push("italic");
  if (run.underline) parts.push("underline");
  if (run.strike) parts.push("strike");
  return parts.join(", ");
}

export async function evaluate(chrome: Chrome, session: string, expression: string): Promise<any> {
  const r = await chrome.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new DeckError(`量页面的脚本出错：${d.exception?.description || d.text}`);
  }
  return r.result?.value;
}

export async function openPage(chrome: Chrome): Promise<string> {
  const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await chrome.call("Target.attachToTarget", { targetId, flatten: true });
  await chrome.call("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  await chrome.call("Page.enable", {}, sessionId);
  return sessionId;
}

export async function load(chrome: Chrome, session: string, page: string, lang: string, script: string): Promise<void> {
  await chrome.call("Page.navigate", { url: `${asUri(page)}?${quote(lang)}` }, session);
  await chrome.wait("Page.loadEventFired", session);
  await evaluate(chrome, session, script);
}

async function measure(root: string, cfg: Obj, langs: string[], work: string, template: boolean, audience: string, notes: string): Promise<Map<string, Measured>> {
  const [html, info] = await assemble(root, cfg, { view: { audience, notes }, inline: false, notesUi: false });
  const page = join(work, "measure.html");
  writeFileSync(page, html.replace("<head>", () => `<head><base href="${asUri(root)}/">`));
  const script = readText(join(root, "skeleton", "measure.js"));
  const chrome = Chrome.open(join(work, "chrome"));
  const out = new Map<string, Measured>();
  try {
    const s = await openPage(chrome);
    for (const lang of langs) {
      await load(chrome, s, page, lang, script);
      const data = await evaluate(chrome, s, `window.__deckMeasure(${JSON.stringify({ lang, template })})`);
      data.grid = await evaluate(chrome, s, "(function(){var c=getComputedStyle(document.documentElement),o={};"
        + "['bleed-x','title-top','body-top','body-bottom','foot-top'].forEach(function(k){o[k]=parseFloat(c.getPropertyValue('--'+k))});return o})()");
      const shots = new Map<number, string>();
      if (data.rasters.length) {
        await chrome.call("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } }, s);
        for (const r of data.rasters as Raster[]) {
          await evaluate(chrome, s, `window.__deckIsolate(${r.page}, ${r.id}, ${JSON.stringify(r.mode)})`);
          const b = r.box;
          const shot = await chrome.call("Page.captureScreenshot", { format: "png", clip: { x: b.x, y: b.y, width: b.w, height: b.h, scale: 2 } }, s);
          const f = join(work, `${lang}-raster-${r.id}.png`);
          writeFileSync(f, Buffer.from(shot.data, "base64"));
          shots.set(r.id, f);
        }
        await chrome.call("Emulation.setDefaultBackgroundColorOverride", {}, s);
      }
      data.shots = shots;
      data.notes = new Map([...info.notes].flatMap(([name, n]) => (n.get(lang) ? [[name, n.get(lang)!] as const] : [])));
      out.set(lang, data);
    }
  } finally {
    await chrome.close();
  }
  return out;
}

class Writer {
  private n = 0;

  constructor(private readonly work: string, private readonly lang: string, private readonly warn: Warn) {}

  imagePath(src: string): string | null {
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(src)?.[1]?.toLowerCase();
    if (scheme === "file") {
      const rest = src.slice(5).split(/[?#]/)[0]!;
      return unquote(rest.startsWith("//") ? rest.slice(rest.indexOf("/", 2) < 0 ? rest.length : rest.indexOf("/", 2)) : rest);
    }
    if (scheme === "data") {
      const comma = src.indexOf(",");
      const [head, data] = comma < 0 ? [src, ""] : [src.slice(0, comma), src.slice(comma + 1)];
      const mime = head.slice(5).split(";")[0]!;
      const ext = Object.hasOwn(IMAGE_EXT, mime) ? IMAGE_EXT[mime]! : ".png";
      this.n += 1;
      const f = join(this.work, `${this.lang}-inline-${this.n}${ext}`);
      writeFileSync(f, head.includes(";base64") ? Buffer.from(data, "base64") : Buffer.from(unquote(data), "utf8"));
      return f;
    }
    this.warn(`图片不在本机：${src}，没放进 pptx`);
    return null;
  }

  para(p: Para): Obj {
    const runs: Obj[] = [];
    for (const r of p.runs) {
      const run: Obj = { text: r.br ? "\v" : r.text, st: st(r) };
      if (r.spacing) run.char_spacing = pt(r.spacing);
      if (r.href) run.href = r.href;
      if (r.baseline && !r.br) this.warn(`「${r.text}」是上标或下标，pptx 里先按普通字放`);
      runs.push(run);
    }
    const spacing = p.single ? 1 : round(p.lh / (p.ratio * p.size), 3);
    const out: Obj = { runs, alignment: asPython(p.align), line_spacing: spacing, space_after: pt(p.after ?? 0) };
    const b = p.bullet;
    if (b && b.ordered) out.list = { type: "number", level: asPython(p.level ?? 0), list_indent: pt(-b.indent) };
    else if (b) {
      const first: Partial<Run> = p.runs.find(r => !r.br) ?? {};
      const marker: string[] = [];
      if (b.font && b.font !== first.font) marker.push(FONT + b.font);
      if (b.color) marker.push(paint(b.color)!);
      if (b.size && Math.abs(b.size - (first.size ?? b.size)) > 0.01) marker.push(`${formatG(pt(b.size))}pt`);
      out.list = { type: "bullet", level: asPython(p.level ?? 0), list_indent: pt(-b.indent), marker: { text: b.char, st: marker.join(", ") } };
      if (p.level && Math.abs(b.marL - -b.indent * (p.level + 1)) > 1) this.warn("多层列表的缩进和网页不完全一样");
    }
    return out;
  }

  bbox(b: Box, o: Origin): Json[] {
    return [pt(b.x - o[0]), pt(b.y - o[1]), pt(b.w), pt(b.h)];
  }

  extent(it: Item): [number, number, number, number] {
    if (it.type === "line") {
      const x = Math.min(it.x1, it.x2), y = Math.min(it.y1, it.y2);
      return [x, y, Math.max(it.x1, it.x2) - x, Math.max(it.y1, it.y2) - y];
    }
    if (it.type === "group") {
      const boxes = it.items.map(c => this.extent(c));
      const x = Math.min(...boxes.map(b => b[0])), y = Math.min(...boxes.map(b => b[1]));
      return [x, y, Math.max(...boxes.map(b => b[0] + b[2])) - x, Math.max(...boxes.map(b => b[1] + b[3])) - y];
    }
    const b = (it.type === "image" && it.win) || it.box;
    return [b.x, b.y, b.w, b.h];
  }

  blocks(items: Item[], o: Origin, shots: Map<number, string>, inGroup: boolean, hoisted: Item[] | null): Obj[] {
    const out: Obj[] = [];
    for (const it of items) {
      if ((it.type === "table" || it.type === "chart") && inGroup) {
        this.warn((it.type === "table" ? "表格" : "图表") + "在 data-ppt=\"group\" 里面，pptx 里放不进组合，放在组合外面");
        hoisted!.push(it);
        continue;
      }
      const b = this.block(it, o, shots, hoisted);
      if (b) out.push(b);
    }
    return out;
  }

  block(it: Item, o: Origin, shots: Map<number, string>, hoisted: Item[] | null): Obj | null {
    switch (it.type) {
      case "group": {
        const [x, y, w, h] = this.extent(it);
        const lifted: Item[] = [];
        const kids = this.blocks(it.items, [x, y], shots, true, lifted);
        hoisted!.push(...lifted);
        return { group: kids, local_coord: true, bbox: [pt(x - o[0]), pt(y - o[1]), pt(w), pt(h)] };
      }
      case "rect":
        return this.rect(it, o);
      case "text":
        return { tbox: it.paras.map(p => this.para(p)), bbox: this.bbox(it.box, o), margin: [0n, 0n, 0n, 0n], v_alignment: "top", word_wrap: it.wrap, autofit: "shape" };
      case "line": {
        const out: Obj = { line: `0,0->${str(pt(it.x2 - it.x1))},${str(pt(it.y2 - it.y1))}`, bbox: [pt(it.x1 - o[0]), pt(it.y1 - o[1]), 0n, 0n], line_width: pt(it.w) };
        out.stroke = "#" + it.color.hex;
        if (it.color.a < 0.9999) out.opacity = asPython(it.color.a);
        if (it.dash) out.dash = it.dash;
        if (it.ends?.length) out.line_ends = it.ends!.map(e => e || "none");
        return out;
      }
      case "image": {
        const path = this.imagePath(it.src);
        if (!path) return null;
        const out: Obj = { image: path, bbox: this.bbox(it.box, o) };
        const win = it.win;
        const clip: Obj = {};
        if (win && (["x", "y", "w", "h"] as const).some(k => Math.abs(win[k] - it.box[k]) > 0.01)) clip.bbox = this.bbox(win, o);
        if (it.radius?.length) Object.assign(clip, { rect: true, corner_radius: pt(Math.max(...it.radius!)), bbox: this.bbox(win || it.box, o) });
        if (Object.keys(clip).length) out.clip = clip;
        if (it.alt) out.desc = it.alt;
        if ((it.opacity ?? 1) < 0.9999) out.opacity = roundKeep(it.opacity!, 4);
        return out;
      }
      case "raster": {
        const f = shots.get(it.id);
        if (!f) return null;
        const out: Obj = { image: f, bbox: this.bbox(it.box, o) };
        if (it.alt) out.desc = it.alt;
        return out;
      }
      case "table":
        return this.table(it, o);
      case "chart":
        return this.chart(it, o);
    }
  }

  rect(it: Extract<Item, { type: "rect" }>, o: Origin): Obj {
    const text: Json = it.text ? it.text.paras.map(p => this.para(p)) : "";
    const g = it.geom;
    let out: Obj;
    if (!g) out = { rect: text };
    else if (g.preset === "chevron" || g.preset === "home_plate") out = { [g.preset]: text, tip_depth: roundKeep(g.depth, 5) };
    else out = { preset: g.preset, text };
    if (g && g.rot) out.rot = asPython(g.rot);
    if (g && g.flip) out.flip = "h";
    out.bbox = this.bbox(it.box, o);
    let f = it.fill, s = it.stroke;
    if (f && f.a < 0.9999 && (!s || s.color.a === f.a)) {
      out.opacity = asPython(f.a);
      f = { ...f, a: 1 };
      s = s && { ...s, color: { ...s.color, a: 1 } };
    }
    out.fill = paint(f) || "none";
    if (s) {
      out.stroke = paint(s.color);
      out.line_width = pt(s.w);
      if (s.dash) out.dash = s.dash;
    }
    const rad = it.radius;
    if (rad?.length) {
      out.corner_radius = pt(Math.max(...rad));
      const corners = (["lt", "rt", "rb", "lb"] as const).filter((_, k) => k < rad.length && rad[k]! > 0);
      if (corners.length < 4) out.rcorners = corners;
      if (new Set(rad.filter(v => v > 0).map(v => round(v, 1))).size > 1) this.warn("四个角的圆角不一样大，pptx 里取最大的那个");
    }
    const sh = it.shadow;
    if (sh) {
      out.shadow = {
        blur: pt(sh.blur), dist: pt(Math.hypot(sh.x, sh.y)),
        angle: round(pyMod(Math.atan2(sh.y, sh.x) * (180 / Math.PI), 360), 1), color: paint(sh.color),
      };
    }
    const tx = it.text;
    if (tx) {
      const ins = tx.inset;
      Object.assign(out, { margin: [pt(ins.l), pt(ins.r), pt(ins.t), pt(ins.b)], v_alignment: asPython(tx.anchor), word_wrap: tx.wrap });
    }
    return out;
  }

  table(it: Extract<Item, { type: "table" }>, o: Origin): Obj {
    const rows: Obj[] = [];
    for (const cells of it.rows) {
      const tr: Obj[] = [];
      for (const c of cells) {
        const cell: Obj = { text: [this.para(c.para)], margin: c.pad.map(pt), v_alignment: asPython(c.valign) };
        if (c.fill) cell.fill = paint(c.fill);
        const sides = (["top", "right", "bottom", "left"] as const).slice(0, c.borders.length).map((side, k) => [side, c.borders[k]!] as const);
        let widest: Border = null;
        for (const [, b] of sides) if (b && (!widest || b.w > widest.w)) widest = b;
        for (const [side, b] of sides) cell["bw_" + side] = b ? pt(b.w) : 0n;
        if (widest) cell.stroke = paint(widest.color);
        tr.push(cell);
      }
      rows.push({ tr });
    }
    return { table: rows, bbox: this.bbox(it.box, o), col_widths: it.colW.map(pt), row_heights: it.rowH.map(pt) };
  }

  chart(it: Extract<Item, { type: "chart" }>, o: Origin): Obj {
    const spec = it.spec;
    const kind = spec.type;
    const cats = spec.categories, series = spec.series;
    const round_ = kind === "pie" || kind === "doughnut";
    const pre = "prefix" in spec ? spec.prefix : "", suf = "suffix" in spec ? spec.suffix : "";
    const fmt = (truthy(asPython(pre)) ? `"${str(asPython(pre))}"` : "") + "General" + (truthy(asPython(suf)) ? `"${str(asPython(suf))}"` : "");
    const high = (truthy(asPython(spec.highlight)) ? spec.highlight! : []) as Json[];
    const font = it.font ? `${FONT}${it.font}, ` : "";
    const valueSt = `${font}${formatG(pt(it.valueSize))}pt, bold, #${it.color}`;
    const labelSt = `${font}${formatG(pt(it.labelSize))}pt, #${it.color}`;
    const colors = it.colors.map(c => "#" + (c || "888888"));
    const mute = "#" + (it.mute || "C9CED6");
    const outSeries: Obj[] = series.map((s, k) => {
      const one: Obj = { value: asPython(s.name), fill: colors[k % 6]! };
      if ("labels" in spec ? truthy(asPython(spec.labels)) : true) {
        const labels: Obj = { format: fmt, st: valueSt };
        if (kind === "column") labels.position = "outside";
        one.labels = labels;
      }
      if (round_) one.points = cats.map((c, i) => ({ index: BigInt(i), fill: high.length && !high.includes(c) ? mute : colors[i % 6]! }));
      else if (high.length && kind !== "line") one.points = cats.flatMap((c, i) => (high.includes(c) ? [] : [{ index: BigInt(i), fill: mute }]));
      return one;
    });
    const chart: Obj = {
      type: kind, series: outSeries,
      legend: { show: round_ || series.length > 1, position: round_ ? "right" : "bottom", st: labelSt },
      data: {
        table: [{ tr: ["", ...series.map(s => asPython(s.name))] }, ...cats.map((c, i) => ({ tr: [asPython(c), ...series.map(s => asPython(s.values[i]))] }))],
        col_types: ["text", ...series.map(() => "number")], col_formats: ["", ...series.map(() => fmt)],
      },
    };
    if (it.gap !== undefined && it.gap !== null) chart.bar_gap = asPython(it.gap);
    if (!round_) chart.axes = { x: { show: true, stroke: "#" + (it.axis || "1A1A1A"), labels: { st: labelSt } }, y: { show: false } };
    return { chart, chart_engine: "mso", bbox: this.bbox(it.box, o) };
  }

  panel(page: Page, shots: Map<number, string>, layout: Json, template: boolean, memo: string | null): Obj {
    const hoisted: Item[] = [];
    const blocks = this.blocks(page.items, [0, 0], shots, false, hoisted);
    blocks.push(...this.blocks(hoisted, [0, 0], shots, false, null));
    const out: Obj = { title: asPython(page.title), blocks };
    if (memo) out.memo = memo;
    if (truthy(layout)) out.layout = layout;
    if (!template && page.bg && page.bg.hex !== "FFFFFF") out.bg_color = paint(page.bg);
    return out;
  }
}

export function noteText(html: string): string {
  let s = html.replace(new RegExp(`<br${S}*/?>`, "giu"), "\x01");
  s = s.replace(new RegExp(`</(p|li|h[1-6]|div|blockquote)${S}*>`, "giu"), "\x00");
  s = unescape(s.replace(/<[^>]+>/g, ""));
  s = s.replace(new RegExp(`${S}+`, "gu"), " ");
  const paras = s.split("\x00").map(p => strip(p.split("\x01").map(x => strip(x)).join(" \x01 ")));
  return paras.filter(p => p.replace(/^[\x01 ]+|[\x01 ]+$/g, "")).map(p => p.replace(/ ?\x01 ?/g, "\v")).join("\n");
}

function forgeDoc(root: string, cfg: Obj, lang: string, data: Measured, work: string, warn: Warn, presenter: boolean): Obj {
  const px = (truthy(cfg.pptx) ? cfg.pptx : {}) as Obj;
  const template = px.template;
  const title = isObj(cfg.title) ? cfg.title[lang] : cfg.title;
  const doc: Obj = {
    schema_version: "forge.v1", unit: "pt", width: 960n, height: 540n, margin: [0n, 0n, 0n, 0n],
    title: truthy(title) ? title! : "", lang: Object.hasOwn(LANG, lang) ? LANG[lang]! : lang,
  };
  if (truthy(template)) {
    const path = resolve(root, template as string);
    if (!isFile(path)) throw new DeckError(`deck.json 的 pptx.template 指的文件不存在：${template}`);
    doc.template = realpathSync(path);
  }
  let g = px.guides as Obj | null | undefined;
  if (g === undefined || g === null) {
    const grid = data.grid;
    g = { x: [grid["bleed-x"]!, 1920 - grid["bleed-x"]!], y: [grid["title-top"]!, grid["body-top"]!, grid["body-bottom"]!, grid["foot-top"]!] };
  }
  const axis = (orient: string, values: Json | undefined) => ((values ?? []) as Json[]).map(v => ({ orient, pos: pt(Number(v)) }));
  doc.guides = [...axis("v", g.x), ...axis("h", g.y)];
  const w = new Writer(work, lang, warn);
  const layouts = (truthy(px.layouts) ? px.layouts : {}) as Obj;
  const names = data.pages.map(p => p.name);
  for (const name of Object.keys(layouts)) if (!names.includes(name)) warn(`deck.json 的 pptx.layouts 里的页面「${name}」不在稿子里`);
  const notes = presenter ? data.notes : new Map<string, string>();
  doc.panels = data.pages.map(p => {
    const own = Object.hasOwn(layouts, p.name) ? layouts[p.name] : undefined;
    const layout = truthy(template) ? (truthy(own) ? own! : px.layout ?? null) : null;
    return w.panel(p, data.shots, layout, truthy(template), notes.has(p.name) ? noteText(notes.get(p.name)!) : null);
  });
  return doc;
}

function forgeCmd(arg: string | undefined): string[] {
  for (const c of [arg, process.env.PPTX_FORGE, Bun.which("pptx-forge"), FORGE_DIR]) {
    if (!c) continue;
    const p = purePath(expandUser(c));
    if (isDir(p) && isFile(join(p, "pyproject.toml"))) {
      if (!Bun.which("uv")) throw new DeckError("跑 pptx-forge 要 uv，本机没有");
      return ["uv", "run", "--quiet", "--project", p, "pptx-forge"];
    }
    if (isFile(p)) return [p];
  }
  throw new DeckError("找不到 pptx-forge。用 --forge 指它的目录，或设环境变量 PPTX_FORGE");
}

function render(cmd: string[], forgeFile: string, out: string): { warnings?: Json[] } {
  const r = Bun.spawnSync([...cmd, forgeFile, "-o", out, "--json"], { stdout: "pipe", stderr: "pipe" });
  const stdout = r.stdout.toString(), stderr = r.stderr.toString();
  if (r.exitCode) throw new DeckError(`pptx-forge 出错：\n${stderr || stdout}`);
  try {
    return JSON.parse(stdout);
  } catch {
    return { warnings: [] };
  }
}

function validate(out: string): string {
  if (!Bun.which("officecli")) return "没装 officecli，没校验";
  const r = Bun.spawnSync(["officecli", "validate", out], { stdout: "pipe", stderr: "pipe" });
  return strip(r.stdout.toString() + r.stderr.toString());
}

export async function main(root: string, argv: string[]): Promise<void> {
  const a = parseArgs(HELP, [
    { long: "--lang", takes: true }, { long: "--out", short: "-o", takes: true }, { long: "--forge", takes: true },
    { long: "--keep", takes: false }, { long: "--presenter", takes: false }, { long: "--version", takes: true },
  ], argv);
  if (a === null) {
    console.log(HELP);
    return;
  }
  const lang = a.get("--lang") as string | undefined, outArg = a.get("--out") as string | undefined;
  const keep = a.has("--keep");
  const cfg = readConfig(root);
  const versions = loadVersions(cfg);
  const vid = (a.get("--version") as string | undefined) || (a.has("--presenter") ? "presenter" : "external");
  const view = versions.get(vid);
  if (!view) throw new DeckError(`这份稿子没有叫 ${vid} 的版本。有的是：${[...versions.keys()].join("、")}`);
  const withNotes = view.notes !== false;
  const all = cfg.langs as string[];
  const langs = lang ? [lang] : all;
  if (lang && !all.includes(lang)) throw new DeckError(`deck.json 的 langs 里没有 ${lang}`);
  if (outArg !== undefined && langs.length > 1) throw new DeckError("-o 只能和 --lang 一起用：一种语言一个文件");
  const cmd = forgeCmd(a.get("--forge") as string | undefined);
  const template = truthy(isObj(cfg.pptx) ? cfg.pptx.template : undefined);
  const work = mkdtempSync(join(tmpdir(), "deck-pptx-"));
  try {
    const measured = await measure(root, cfg, langs, work, template, view.audience, view.notes || "internal");
    let base = truthy(cfg.output) ? (cfg.output as string) : basename(root);
    base = base.endsWith(".html") ? base.slice(0, -5) : base;
    for (const l of langs) {
      const data = measured.get(l)!;
      const notes: string[] = [];
      const doc = forgeDoc(root, cfg, l, data, work, m => notes.push(m), withNotes);
      const forgeFile = join(work, `${l}.forge`);
      writeFileSync(forgeFile, dump(doc, { indent: 1 }));
      const out = outArg !== undefined ? purePath(outArg) : join(root, base + (l === all[0] ? "" : "-" + l) + (vid === "external" ? "" : "-" + vid) + ".pptx");
      const res = render(cmd, forgeFile, out);
      const panels = doc.panels as Obj[];
      console.log(`已转好 ${out}：${panels.length} 页（${l}）`);
      console.log(`版本：${truthy(view.name.zh) ? str(view.name.zh) : vid}`);
      if (withNotes) {
        console.log(`讲稿：${panels.filter(p => p.memo).length} 页放进了备注。注意，这个文件带着讲稿，只给自己人；发客户用不加 --presenter 转的那份`);
      } else if (data.notes.size) console.log("讲稿没放进这份（发客户用的）。要带讲稿的加 --presenter，出 …-presenter.pptx，只给自己人");
      for (const m of [...data.warnings, ...notes]) console.log("注意，" + m);
      for (const m of res.warnings ?? []) console.log("pptx-forge：" + str(m));
      console.log("校验：" + validate(out));
    }
    if (keep) console.log(`中间文件在 ${work}`);
  } finally {
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
}

