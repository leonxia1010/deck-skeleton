import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import { lstrip, rstrip, SPACE, splitWhitespace, strip, truthy } from "../python.ts";
import { inAssets, keepIn, linkedOut, strays } from "./assets.ts";
import { FOR_ATTR, lintPage, pageFiles, readText, splitext, themeColors } from "./build.ts";
import type { Config } from "./config.ts";
import { byCodePoint, DIGIT, ENDS, S, STARTS, WORD_CHARS } from "./chars.ts";
import { BrokenFile } from "./error.ts";
import {
  CELLS,
  classes,
  isElement,
  isNotes,
  OPAQUE,
  Section,
  sig,
  textOf,
  tree,
  unescape,
  VOID,
  walk,
  type Element,
  type Node,
} from "./html.ts";
import { asText, dump, isObj, parse, type Json, type Obj } from "./json.ts";
import { pageName } from "./names.ts";
import {
  Conflict,
  filesNow,
  forOf,
  isPageKind,
  save as savePageList,
  still,
  undo as undoPageOp,
  WHAT,
  whoName,
  type PageOps,
} from "./pages.ts";
import { textAt } from "./read.ts";
import { at as atOf, norm } from "./text.ts";

type Colors = ReadonlyMap<string, string>;
type Span = [number, number];
type Piece = string | Span;
type Base = {
  lang: string;
  a: number;
  b: number;
  pos: number;
  end: number;
  i?: number;
  synced?: Json[];
};
type TextPlan = Base & { kind: "text"; old: string; new: string };
type KidsPlan = Base & {
  kind: "kids";
  openEnd: number;
  closeStart: number;
  order: [Element, Piece[] | null][];
  gaps: Map<Element, string>;
  tail: string;
  what: string;
  label: string;
};
type Plan = TextPlan | KidsPlan;
type Moved = [page: string, lang: string, before: Section, after: Section, k: number, size: number];
type Ctx = {
  root: string;
  cfg: Config;
  page: string;
  file: string;
  by: string;
  changes: Obj[];
  done: ReadonlySet<Json>;
};

const LOST = Symbol("lost");
const COMMENT = /<!--[\s\S]*?-->/g;
const TAGS = /<[^>]+>/g;
const OLD_MARKS = "这里有只给某类人的字，在页面上改会丢，写成意见给 AI";
const GONE = "这一段后来又改过，和这条对不上了，没撤。要退回去就到存档里找";
const TIED = "另一种语言的那一块后来又改过，两种语言要一起撤，没撤。要退回去就到存档里找";
const KID_NOUN = new Map([
  ["li", "条"],
  ["p", "段"],
  ["tr", "行"],
]);
const KID_HOME = new Map([
  ["条", "列表"],
  ["段", "段落"],
  ["行", "表格"],
  ["样", "框里的东西"],
]);
const NOTE_BLOCKS = new Set(["p", "ul", "ol", "li"]);
const LI = new Set(["li"]);
const NO_BLOCKS = new Set<string>();

const COLOR_STYLE = new RegExp(`^color:var\\(--([${WORD_CHARS}-]+)\\);?$`, "u");
const ANY_SPACE = new RegExp(S, "gu");
const HEAD_TAG = new RegExp(`^<([${WORD_CHARS}-]+)`, "u");
const DATA_URL = new RegExp(`=${S}*["']?data:`, "u");
const BR_END = new RegExp(`<br${S}*/?>${S}*$`, "u");
const BR_TAIL = new RegExp(`<br>${S}*$`, "u");
const SECTION = new RegExp(`<section${ENDS}[\\s\\S]*?</section>`, "gu");
const LANG_ATTR = new RegExp(`${STARTS}lang="([^"]+)"`, "u");
const ATTRIBUTE = new RegExp(
  `${S}+([^${SPACE}=>/]+)(?:${S}*=${S}*("[^"]*"|'[^']*'|[^${SPACE}>]+))?`,
  "dgu",
);
const STEM_BAD = new RegExp(`[^${WORD_CHARS}\\u4e00-\\u9fff.\\-]+`, "gu");

const SIZE: [RegExp, string] = [
  new RegExp(`^-?${DIGIT}+(?:\\.${DIGIT}+)?(?:px|%)$`, "u"),
  "位置和大小要写成像素或百分比",
];
const THEMED = `var\\(--(?<theme>[${WORD_CHARS}-]+)\\)`;
const RGB = `rgba?\\(${S}*(${DIGIT}{1,3})${S}*,${S}*(${DIGIT}{1,3})${S}*,${S}*(${DIGIT}{1,3})${S}*(?:,${S}*(0|1|0?\\.${DIGIT}+)${S}*)?\\)`;
const THEMED_WHOLE = new RegExp(`^${THEMED}$`, "u");
const THEMED_ANY = new RegExp(THEMED, "gu");
const RGB_WHOLE = new RegExp(`^${RGB}$`, "u");
const BOX_RULES = new Map<string, [RegExp, string]>([
  ["left", SIZE],
  ["top", SIZE],
  ["width", SIZE],
  ["height", SIZE],
  ["position", [/^absolute$/, "定位只能写 absolute"]],
  [
    "background",
    [
      new RegExp(
        `^(?:${THEMED}|#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent|${RGB})$`,
        "u",
      ),
      "填充只能是一个颜色：主题色、# 开头的色值、rgb()、rgba() 或 transparent",
    ],
  ],
]);
const BOX_NAMES = new Map([
  ["left", "横"],
  ["top", "竖"],
  ["width", "宽"],
  ["height", "高"],
  ["background", "填充"],
]);
const IMAGE_TYPES = new Map([
  ["image/png", [".png"]],
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/gif", [".gif"]],
  ["image/webp", [".webp"]],
  ["image/svg+xml", [".svg"]],
]);

let seq = 0;

const esc = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const textIn = (v: Json | undefined) => (typeof v === "string" ? v : "");
const attr = (n: Element, name: string) => n.attrs.findLast(([k]) => k === name)?.[1] ?? null;
const hasAttr = (n: Element, name: string) => n.attrs.some(([k]) => k === name);
const kidNodes = (n: Element) => n.children.filter(isElement);
const langsOf = (cfg: Config) => cfg.langs;
const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

function rfindNewline(text: string, before: number): number {
  return before > 0 ? text.lastIndexOf("\n", before - 1) : -1;
}

function posixParts(path: string): string[] {
  return path.split("/").filter(p => p && p !== ".");
}

function posixName(path: string): string {
  return posixParts(path).at(-1) ?? "";
}

function isoSeconds(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function strictBase64(text: string): Buffer | null {
  let quad = 0,
    pads = 0,
    padding = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "=") {
      padding = true;
      if (quad === 0 && i === 0) return null;
      if (quad >= 2 && quad + ++pads >= 4) {
        if (i + 1 < text.length) return null;
        quad = 0;
        break;
      }
      continue;
    }
    if (!/[A-Za-z0-9+/]/.test(ch) || padding) return null;
    pads = 0;
    quad = (quad + 1) % 4;
  }
  return quad === 0 ? Buffer.from(text.replace(/=+$/, ""), "base64") : null;
}

export function plain(source: string): string {
  return norm(unescape(source.replace(TAGS, "")));
}

function short(source: string, n = 60): string {
  const text = plain(source.replace(TAGS, " "));
  const points = Array.from(text);
  return points.length <= n ? text : points.slice(0, n).join("") + "…";
}

function atJson(sec: Section, k: number): Obj {
  const a = atOf(sec, k);
  return { e: BigInt(a.e), tag: a.tag, text: a.text, before: a.before, after: a.after };
}

function known(oldInner: string): Map<string, string> {
  return new Map([...walk(tree(oldInner))].map(n => [sig(n), n.raw]));
}

function opening(
  node: Element,
  kn: Map<string, string>,
  blocks: ReadonlySet<string>,
  colors: Colors,
): string | null {
  const s = sig(node);
  if (kn.has(s)) return kn.get(s)!;
  const tag = node.tag === "strong" ? "b" : node.tag;
  if (tag === "b" || tag === "sup" || tag === "br" || blocks.has(tag)) return `<${tag}>`;
  const href = attr(node, "href");
  if (tag === "a" && /^(https?:\/\/|mailto:|#)/.test(href ?? ""))
    return `<a href="${escAttr(href!)}">`;
  if (tag === "span") {
    const m = COLOR_STYLE.exec((attr(node, "style") ?? "").replace(ANY_SPACE, ""));
    if (m && colors.has(m[1]!)) return `<span style="color:var(--${m[1]})">`;
  }
  return null;
}

function render(
  children: readonly Node[],
  kn: Map<string, string>,
  blocks: ReadonlySet<string>,
  colors: Colors,
  plainSpaces: boolean,
): string {
  const out: string[] = [];
  for (const c of children) {
    if (!isElement(c)) {
      out.push(esc(plainSpaces ? c.replaceAll("\xa0", " ") : c).replaceAll("\xa0", "&nbsp;"));
      continue;
    }
    if (c.tag === "script" || c.tag === "style") continue;
    const inner = render(c.children, kn, blocks, colors, plainSpaces);
    const head = opening(c, kn, blocks, colors);
    if (head === null) out.push(inner);
    else if (VOID.has(c.tag)) out.push(head);
    else if (inner || kn.has(sig(c))) out.push(head + inner + "</" + HEAD_TAG.exec(head)![1] + ">");
  }
  return out.join("");
}

function check(newHtml: string): void {
  if (DATA_URL.test(newHtml))
    throw new Conflict(
      "这一段里有内嵌的文件（指向 assets/ 的链接或图片），在页面上改不了，写成一条意见让 AI 改",
    );
}

function blank(inner: string): boolean {
  return !plain(inner) && !/<(?!br\b)/i.test(inner);
}

function canon(source: string, loose = false): string {
  const go = (node: Element): Json[] => {
    const out: Json[] = node.children.map(c => (isElement(c) ? [sig(c), go(c)] : c));
    return loose
      ? out
          .filter(c => typeof c !== "string" || norm(c))
          .map(c => (typeof c === "string" ? norm(c) : c))
      : out;
  };
  return JSON.stringify(go(tree(source)));
}

function cleanInline(newHtml: string, oldInner: string, colors: Colors): string {
  check(newHtml);
  const spaces = !unescape(oldInner).includes("\xa0");
  const out = render(tree(newHtml).children, known(oldInner), NO_BLOCKS, colors, spaces);
  return BR_END.test(oldInner) ? out : out.replace(BR_TAIL, "");
}

function cleanNotes(newHtml: string, oldInner: string, indent: string, colors: Colors): string {
  check(newHtml);
  const kn = known(oldInner);
  const spaces = !unescape(oldInner).includes("\xa0");
  const blocks: string[] = [],
    loose: string[] = [];
  const flush = () => {
    const text = strip(loose.join(""));
    if (plain(text)) blocks.push("<p>" + text.replace(/(<br>)+$/, "") + "</p>");
    loose.length = 0;
  };
  for (const c of tree(newHtml).children) {
    if (isElement(c) && ["p", "div", "ul", "ol"].includes(c.tag)) {
      flush();
      if (!norm(textOf(c))) continue;
      blocks.push(
        strip(render([c.tag === "div" ? { ...c, tag: "p" } : c], kn, NOTE_BLOCKS, colors, spaces)),
      );
    } else loose.push(render([c], kn, LI, colors, spaces));
  }
  flush();
  return blocks.map(b => indent + b).join("\n");
}

export function pageFile(root: string, page: string): string {
  const files = filesNow(root);
  const found = files.flatMap((name, k) => (pageName(name) === page ? [k + 1] : []));
  if (found.length > 1)
    throw new Conflict(`第 ${found[0]} 页和第 ${found[1]} 页都叫 ${page}，先改掉一个名字`);
  if (found.length) return join(root, "pages", files[found[0]! - 1]!);
  throw new Conflict(`稿子里没有叫 ${page} 的页面了，刷新页面再看`);
}

function sectionSpan(text: string, lang: Json | undefined, langs: string[], where: string): Span {
  for (const m of text.matchAll(SECTION)) {
    const got = LANG_ATTR.exec(m[0].slice(0, m[0].indexOf(">")));
    if ((got ? got[1] : langs[0]) === lang) return [m.index, m.index + m[0].length];
  }
  throw new Conflict(`${where} 里没有 lang="${asText(lang ?? null)}" 的页面了，刷新页面再看`);
}

function fits(sec: Section, k: number, at: Obj): number {
  const [before, after] = sec.around(sec.els[k]!);
  const wantBefore = norm(textIn(at.before)),
    wantAfter = norm(textIn(at.after));
  return (
    Number(wantBefore ? before.endsWith(wantBefore) : !before) +
    Number(wantAfter ? after.startsWith(wantAfter) : !after)
  );
}

function current(sec: Section, k: number): Obj {
  return { at: atJson(sec, k), html: sec.inner(sec.els[k]!) };
}

function locate(sec: Section, at: Obj): number {
  const tag = at.tag,
    want = norm(textIn(at.text)),
    e = at.e;
  const all = sec.els.map((_, k) => k);
  const inRange = typeof e === "bigint" && e >= 0n && e < BigInt(sec.els.length);
  const k0 = inRange ? Number(e) : -1;
  const same = (k: number) => sec.els[k]!.tag === tag && norm(textOf(sec.els[k]!)) === want;
  if (inRange && same(k0) && fits(sec, k0, at) === 2) return k0;
  let twins = all.filter(same);
  if (twins.length > 1) {
    const score = new Map(twins.map(k => [k, fits(sec, k, at)]));
    const best = Math.max(...score.values());
    twins = best ? twins.filter(k => score.get(k) === best) : [];
  }
  if (twins.length === 1) return twins[0]!;
  const near = all.filter(k => sec.els[k]!.tag === tag && fits(sec, k, at) === 2);
  const guess =
    near.length === 1
      ? near[0]!
      : inRange && sec.els[k0]!.tag === tag && fits(sec, k0, at)
        ? k0
        : null;
  throw new Conflict(
    "这一段在文件里已经变了（可能 AI 刚改过），没写",
    guess !== null ? current(sec, guess) : null,
  );
}

export function write(path: string, text: string): void {
  const tmp = path + ".tmp";
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

const REVIEW_FILES = {
  "changes.json": {
    empty: () => [],
    fits: (v: Json) => Array.isArray(v) && v.every(isObj),
    shape: "改动记录的列表 […]",
  },
  "done.json": {
    empty: () => [],
    fits: (v: Json) => Array.isArray(v) && v.every(x => typeof x === "string"),
    shape: '编号的列表，如 ["e1a2b3"]',
  },
  "comments.json": { empty: () => ({}), fits: isObj, shape: " {…}" },
  "replies.json": { empty: () => ({}), fits: isObj, shape: " {…}" },
} satisfies Record<string, { empty: () => Json; fits: (v: Json) => boolean; shape: string }>;

export function reviewFile(root: string, name: keyof typeof REVIEW_FILES): Json {
  const f = join(root, "review", name);
  const { empty, fits, shape } = REVIEW_FILES[name];
  if (!existsSync(f)) return empty();
  let data: Json;
  try {
    data = parse(readText(f));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new BrokenFile(`review/${name} 写坏了，不是合法的 JSON（${e.message}）。改好以后再试`);
  }
  if (!fits(data)) throw new BrokenFile(`review/${name} 写坏了，要写成${shape}。改好以后再试`);
  return data;
}

function load(root: string): Obj[] {
  return reviewFile(root, "changes.json") as Obj[];
}

export const records = load;

export function isPageRecord(root: string, id: Json): boolean {
  return load(root).some(c => c.id === id && isPageKind(c.kind));
}

function done(root: string): Json[] {
  return reviewFile(root, "done.json") as Json[];
}

function gone(root: string, changes: Obj[], cfg: Config): Set<string> {
  const files = new Map(
    pageFiles(root).map(([name, src]) => [pageName(name), [name, src] as const]),
  );
  const out = new Set<string>();
  for (const c of changes) {
    const id = c.id as string;
    if (isPageKind(c.kind)) {
      if (!still(root, c)) out.add(id);
      continue;
    }
    const found = files.get(c.page as string);
    if (!found) {
      out.add(id);
      continue;
    }
    try {
      const [a, b] = sectionSpan(found[1], c.lang, langsOf(cfg), found[0]);
      if (where(found[1], a, b, c) === null) out.add(id);
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      out.add(id);
    }
  }
  return out;
}

function changesMd(root: string, changes: Obj[], cfg: Config): string {
  const doneIds = new Set(done(root)),
    langs = langsOf(cfg),
    lost = gone(root, changes, cfg);
  const title = cfg.title.get(langs[0]!)!;
  const order = pageFiles(root).map(([name]) => pageName(name));
  const todo = changes.filter(c => !doneIds.has(c.id!));
  const sync = todo.filter(c => truthy(c.sync) && (!lost.has(c.id as string) || c.kind === "kids"));
  const rest = todo.filter(c => !sync.includes(c)).slice(-20);
  const place = (p: string) => (order.includes(p) ? order.indexOf(p) : order.length);

  const lines = (items: Obj[]) => {
    const out: string[] = [];
    const pages = [...new Set(items.map(c => c.page as string))].sort(
      (x, y) => place(x) - place(y),
    );
    for (const page of pages) {
      out.push(
        order.includes(page)
          ? `### 第 ${order.indexOf(page) + 1} 页 ${page}`
          : `### 现在稿子里没有的页面 ${page}`,
        "",
      );
      for (const c of items) {
        if (c.page !== page) continue;
        const who = truthy(c.by) ? `，${asText(c.by)} 改` : "";
        const wait =
          lost.has(c.id as string) && !sync.includes(c)
            ? (isPageKind(c.kind) ? "" : "这一段") + "后来又改过，以文件里现在的为准，"
            : truthy(c.sync)
              ? `待同步：${(c.sync as string[]).join("、")}，`
              : "";
        const at = c.at as Obj | null;
        const did = !truthy(c.label)
          ? `「${short(c.old as string) || "（空）"}」→「${short(c.new as string) || "（空）"}」`
          : !truthy(at)
            ? ` ${asText(c.label)}`
            : ` ${asText(c.label)}，在「${short(at!.text as string, 20) || asText(at!.tag)}」${"place" in c ? asText(c.place) : "上"}`;
        out.push(
          `- [${asText(c.what)}] ${asText(c.lang)}${truthy(c.lang) ? did : lstrip(did)}（${wait}编号 ${asText(c.id)}${who}，${(c.ts as string).slice(0, 16).replaceAll("T", " ")}）`,
        );
      }
      out.push("");
    }
    return out;
  };

  const out = [
    `# 页面上的改动：${asText(title)}`,
    "",
    "在页面上直接改的地方，已经写进 pages/ 了，不用再改一遍。",
    "",
  ];
  if (sync.length)
    out.push(
      "## 待同步",
      "",
      '这些地方只改了一种语言。把别的语言跟着改好，再把编号写进 review/done.json（如 ["e1a2b3"]）。',
      "",
      ...lines(sync),
    );
  if (rest.length)
    out.push(
      "## 别的改动",
      "",
      "只是告诉你改过什么，不用处理。最多列最近 20 条。",
      "",
      ...lines(rest),
    );
  if (!todo.length) out.push("（没有要看的改动）");
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

function save(root: string, changes: Obj[], cfg: Config): void {
  const review = join(root, "review");
  mkdirSync(review, { recursive: true });
  write(join(review, "changes.json"), dump(changes, { indent: 2 }) + "\n");
  write(join(review, "changes.md"), changesMd(root, changes, cfg));
}

function opened(root: string): Obj[] {
  keepIn(root, ["review/changes.json", "review/changes.md"]);
  return load(root);
}

export function listing(
  root: string,
  cfg: Config,
): { changes: Obj[]; done: Json[]; gone: string[] } {
  const changes = load(root);
  if (changes.length && !linkedOut(root, "review/changes.md")) save(root, changes, cfg);
  return { changes, done: done(root), gone: [...gone(root, changes, cfg)].sort(byCodePoint) };
}

function occurrences(text: string, needle: string): number[] {
  const out: number[] = [];
  for (
    let k = text.indexOf(needle);
    k >= 0;
    k = text.indexOf(needle, k + Math.max(needle.length, 1))
  ) {
    out.push(k);
    if (k >= text.length) break;
  }
  return out;
}

function where(src: string, a: number, b: number, c: Obj): number | null {
  if (truthy(c.spot)) return spotAt(src, a, b, c);
  let hits = occurrences(src.slice(a, b), c.new as string);
  if (hits.length > 1 && truthy(c.at)) {
    const sec = new Section(src.slice(a, b));
    let start: number;
    try {
      start = sec.els[locate(sec, c.at as Obj)]!.start;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      return null;
    }
    hits = hits.filter(h => h === start);
  }
  return hits.length === 1 ? a + hits[0]! : null;
}

function entry(
  ctx: Ctx,
  kind: string,
  what: string,
  lang: string,
  old: Json,
  now: Json,
  at: Json,
  batch: string | null,
): Obj {
  const d = new Date();
  return {
    id: "e" + d.getTime().toString(16) + (seq++ % 1296).toString(16),
    ts: isoSeconds(d),
    by: ctx.by || "",
    kind,
    what,
    page: ctx.page,
    file: ctx.file,
    lang,
    at,
    old,
    new: now,
    batch,
    sync: langsOf(ctx.cfg).filter(l => l !== lang),
  };
}

function record(ctx: Ctx, e: Obj, src: string, a: number, b: number, pos: number): Obj | null {
  const { changes } = ctx;
  if (!truthy(e.batch)) {
    for (const c of [...changes].reverse()) {
      if (
        ctx.done.has(c.id!) ||
        truthy(c.batch) ||
        c.page !== e.page ||
        c.lang !== e.lang ||
        c.kind !== e.kind ||
        c.new !== e.old ||
        where(src, a, b, c) !== pos
      )
        continue;
      if (!("steps" in c)) c.steps = [];
      (c.steps as Json[]).push({ new: c.new!, at: c.at! });
      const had = (c.sync ?? []) as Json[];
      c.new = e.new!;
      c.at = e.at!;
      c.ts = e.ts!;
      c.by = e.by!;
      c.sync = [...had, ...(e.sync as Json[]).filter(l => !had.includes(l))];
      if (c.new === c.old) {
        changes.splice(changes.indexOf(c), 1);
        return null;
      }
      return c;
    }
  }
  changes.push(e);
  return e;
}

function marksIn(text: string): number {
  return text.replace(COMMENT, "").match(FOR_ATTR)?.length ?? 0;
}

function dropsMarks(old: string, now: string): boolean {
  return marksIn(old) > marksIn(now);
}

function textPlan(ctx: Ctx, src: string, lang: string, at: Obj, newHtml: string): TextPlan | null {
  const [a, b] = sectionSpan(src, lang, langsOf(ctx.cfg), ctx.file);
  const sec = new Section(src.slice(a, b));
  const k = locate(sec, at);
  const node = sec.els[k]!;
  if (!sec.units.has(k))
    throw new Conflict(
      "这里不是单独的一段字（里面还有别的块，或没写结束标签），在页面上改不了，写成一条意见让 AI 改",
    );
  const oldInner = sec.inner(node);
  const newInner = cleanInline(newHtml, oldInner, themeColors(ctx.root));
  if (dropsMarks(oldInner, newInner)) throw new Conflict(OLD_MARKS);
  if (!plain(newInner) && !CELLS.has(node.tag)) throw new Conflict("这一段不能留空");
  if (canon(newInner) === canon(oldInner) || (blank(newInner) && blank(oldInner))) return null;
  const pos = a + node.start;
  return {
    kind: "text",
    lang,
    a,
    b,
    pos,
    end: a + node.end,
    old: src.slice(pos, a + node.end),
    new: src.slice(pos, a + node.openEnd) + newInner + src.slice(a + node.closeStart, a + node.end),
  };
}

function withoutId(openTag: string): string {
  const m = attribute(openTag, "id");
  return m ? openTag.slice(0, m.index) + openTag.slice(m.index + m[0].length) : openTag;
}

function named(node: Element): string {
  const inside = [node, ...walk(node)];
  const pictured = inside.some(x => x.tag === "img");
  const charted = inside.some(x => hasAttr(x, "data-chart"));
  return (
    short(norm(textOf(node)), 20) ||
    (charted ? "一张图表" : pictured ? "一张图" : "空的一" + (KID_NOUN.get(node.tag) ?? "样"))
  );
}

function newKid(
  src: string,
  a: number,
  like: Element,
  spec: Obj,
  colors: Colors,
): [Piece[], string, string] {
  const noun = KID_NOUN.get(like.tag);
  if (noun === undefined)
    throw new Conflict("页面上只能加列表里的一条、一段字或表格的一行，别的写成一条意见让 AI 改");
  const head = withoutId(like.raw);
  if (like.tag === "tr") {
    const given = Array.isArray(spec.cells) ? spec.cells : [];
    const pieces: Piece[] = [head],
      said: string[] = [];
    let pos = like.openEnd;
    kidNodes(like)
      .filter(c => CELLS.has(c.tag))
      .forEach((cell, k) => {
        const html = k < given.length ? given[k]! : "";
        pieces.push(src.slice(a + pos, a + cell.start));
        if (html === null) {
          pieces.push([a + cell.start, a + cell.end]);
          said.push(norm(textOf(cell)));
        } else {
          const inner = cleanInline(
            asText(html),
            src.slice(a + cell.openEnd, a + cell.closeStart),
            colors,
          );
          pieces.push(withoutId(cell.raw), inner, src.slice(a + cell.closeStart, a + cell.end));
          said.push(plain(inner));
        }
        pos = cell.end;
      });
    pieces.push(src.slice(a + pos, a + like.end));
    return [pieces, noun, said.filter(Boolean).join(" ")];
  }
  if (spec.html === null || spec.html === undefined)
    return [[head, [a + like.openEnd, a + like.end]], noun, norm(textOf(like))];
  const inner = cleanInline(
    asText(spec.html),
    src.slice(a + like.openEnd, a + like.closeStart),
    colors,
  );
  if (!plain(inner)) throw new Conflict(`新加的这一${noun}是空的，没写`);
  return [[head, inner, `</${like.tag}>`], noun, plain(inner)];
}

function kidsPlan(
  ctx: Ctx,
  src: string,
  lang: string,
  at: Obj,
  kids: Json | undefined,
): KidsPlan | null {
  const [a, b] = sectionSpan(src, lang, langsOf(ctx.cfg), ctx.file);
  const sec = new Section(src.slice(a, b));
  const parent = sec.els[locate(sec, at)]!;
  const children = kidNodes(parent);
  const gaps = new Map<Element, string>();
  let prev = parent.openEnd;
  for (const c of children) {
    gaps.set(c, src.slice(a + prev, a + c.start));
    prev = c.end;
  }
  if (
    [...gaps.values(), src.slice(a + prev, a + parent.closeStart)].some(g =>
      norm(g.replace(COMMENT, "")),
    )
  ) {
    throw new Conflict(
      "这个框里有散着的字（没包在标签里），在页面上加删不了，写成一条意见让 AI 改",
    );
  }
  const child = (spot: Json | undefined) => {
    const n = isObj(spot) ? sec.els[locate(sec, spot)]! : null;
    if (n === null || n.parent !== parent)
      throw new Conflict("这一块在文件里已经不在原来的框里了（可能 AI 刚改过），没写");
    return n;
  };
  const colors = themeColors(ctx.root),
    order: [Element, Piece[] | null][] = [],
    kept: Element[] = [],
    added: [string, string][] = [];
  for (const kid of (Array.isArray(kids) ? kids : []) as Obj[]) {
    if ("like" in kid) {
      const like = child(kid.like);
      const [pieces, noun, said] = newKid(src, a, like, kid, colors);
      order.push([like, pieces]);
      added.push([noun, said]);
    } else {
      const n = child(kid.at);
      if (kept.includes(n)) throw new Conflict("同一块交了两次，没写");
      order.push([n, null]);
      kept.push(n);
    }
  }
  const removed = children.filter(c => !kept.includes(c));
  if (!order.length && !(parent.parent === sec.top && classes(parent).includes("body")))
    throw new Conflict("不能把这个框里的东西删光。要删整个框，选中整个框再删");
  const stayed = children.filter(c => kept.includes(c));
  const moved = kept.some((x, k) => x !== stayed[k]);
  if (!(added.length || removed.length || moved)) return null;
  if (moved && !kept.some(c => KID_NOUN.has(c.tag)))
    throw new Conflict("页面上只能调列表里的条、段落和表格行的顺序，别的写成一条意见让 AI 改");
  const counted = [...added.map(([n]) => n), ...removed.map(c => KID_NOUN.get(c.tag) ?? "样")];
  const noun = counted.length
    ? new Set(counted).size === 1
      ? counted[0]!
      : "样"
    : KID_NOUN.get(kept.find(c => KID_NOUN.has(c.tag))!.tag)!;
  const did = [
    ...added.map(([n, t]) => `加「${short(t, 20) || "空的一" + n}」`),
    ...removed.map(c => `删「${named(c)}」`),
    ...(moved ? ["调了顺序"] : []),
  ];
  const kinds = Number(added.length > 0) + Number(removed.length > 0) + Number(moved);
  const count = added.length + removed.length;
  const what =
    kinds > 1
      ? `改${KID_HOME.get(noun)}`
      : moved
        ? "调顺序"
        : (added.length ? "加" : "删") + (count === 1 ? `一${noun}` : ` ${count} ${noun}`);
  return {
    kind: "kids",
    lang,
    a,
    b,
    pos: a + parent.start,
    end: a + parent.end,
    openEnd: a + parent.openEnd,
    closeStart: a + parent.closeStart,
    order,
    gaps,
    tail: src.slice(a + prev, a + parent.closeStart),
    what,
    label: did.join("；"),
  };
}

function kidsText(src: string, plan: KidsPlan, plans: Plan[]): [string, [Plan, number][]] {
  const out = [src.slice(plan.pos, plan.openEnd)],
    marks: [Plan, number][] = [];
  let size = plan.openEnd - plan.pos;
  for (const [node, pieces] of plan.order) {
    const lead = plan.gaps.get(node)!;
    let text: string;
    if (pieces === null) {
      const [whole, inner] = rendered(src, plan.a + node.start, plan.a + node.end, plans);
      text = whole;
      marks.push(...inner.map(([p, off]): [Plan, number] => [p, size + lead.length + off]));
    } else
      text = pieces
        .map(x => (typeof x === "string" ? x : rendered(src, x[0], x[1], plans)[0]))
        .join("");
    out.push(lead, text);
    size += lead.length + text.length;
  }
  return [out.join("") + plan.tail + src.slice(plan.closeStart, plan.end), marks];
}

function rendered(src: string, lo: number, hi: number, plans: Plan[]): [string, [Plan, number][]] {
  const out: string[] = [],
    marks: [Plan, number][] = [];
  let pos = lo,
    size = 0;
  for (const p of plans
    .filter(p => lo <= p.pos && p.end <= hi)
    .sort((p, q) => p.pos - q.pos || q.end - p.end)) {
    if (p.pos < pos) continue;
    const [text, inner] = p.kind === "kids" ? kidsText(src, p, plans) : [p.new, []];
    size += p.pos - pos;
    marks.push([p, size], ...inner.map(([q, off]): [Plan, number] => [q, size + off]));
    out.push(src.slice(pos, p.pos), text);
    size += text.length;
    pos = p.end;
  }
  return [out.join("") + src.slice(pos, hi), marks];
}

function between(text: string, parent: Element, kids: Element[], lo: number, hi: number): string {
  return text.slice(
    lo ? kids[lo - 1]!.end : parent.openEnd,
    hi < kids.length ? kids[hi]!.start : parent.closeStart,
  );
}

function spotOf(old: string, after: Section, node: Element): [string, string, Obj] {
  const was = tree(old).children.find(isElement)!;
  const then = kidNodes(was),
    now = kidNodes(node);
  const olds = then.map(c => old.slice(c.start, c.end)),
    news = now.map(c => after.text.slice(c.start, c.end));
  const n = Math.min(olds.length, news.length);
  let lo = 0;
  while (lo < n && olds[lo] === news[lo]) lo++;
  let same = 0;
  while (same < n - lo && olds[olds.length - 1 - same] === news[news.length - 1 - same]) same++;
  const path: bigint[] = [];
  for (let x = node; x !== after.top; x = x.parent!)
    path.unshift(BigInt(kidNodes(x.parent!).indexOf(x)));
  const spot = {
    path,
    tags: now.map(c => c.tag),
    from: BigInt(lo),
    to: BigInt(news.length - same),
  };
  return [
    between(old, was, then, lo, olds.length - same),
    between(after.text, node, now, lo, news.length - same),
    spot,
  ];
}

function spotAt(src: string, a: number, b: number, c: Obj): number | null {
  const sec = new Section(src.slice(a, b)),
    spot = c.spot as Obj;
  let node: Element | null = sec.top;
  for (const k of spot.path as bigint[]) {
    const kids = node ? kidNodes(node) : [];
    node = Number(k) < kids.length ? kids[Number(k)]! : null;
  }
  const kids = node ? kidNodes(node) : [];
  const tags = spot.tags as string[];
  if (
    node === null ||
    node.tag !== (c.at as Obj).tag ||
    kids.length !== tags.length ||
    kids.some((n, k) => n.tag !== tags[k])
  )
    return null;
  const from = Number(spot.from),
    to = Number(spot.to);
  const x = from ? kids[from - 1]!.end : node.openEnd;
  return between(sec.text, node, kids, from, to) === c.new ? a + x : null;
}

function writePlans(ctx: Ctx, src: string, plans: Plan[]): [string, (Obj | null | typeof LOST)[]] {
  const [out, marks] = rendered(src, 0, src.length, plans);
  const landed = new Map(marks),
    secs = new Map<string, [number, Section]>(),
    entries = new Map<Plan, Obj | null | typeof LOST>();
  const key = (p: Plan): [number, number] => (p.kind === "kids" ? [1, -p.pos] : [0, p.pos]);
  const ordered = [...plans].sort((p, q) => key(p)[0] - key(q)[0] || key(p)[1] - key(q)[1]);
  for (const p of ordered) {
    const off = landed.get(p);
    if (off === undefined) {
      entries.set(p, LOST);
      continue;
    }
    if (!secs.has(p.lang)) {
      const [a2, b2] = sectionSpan(out, p.lang, langsOf(ctx.cfg), ctx.file);
      secs.set(p.lang, [a2, new Section(out.slice(a2, b2))]);
    }
    const [a2, after] = secs.get(p.lang)!;
    const k = after.els.findIndex(x => x.start === off - a2);
    if (p.kind === "kids") {
      const old =
        src.slice(p.pos, p.openEnd) +
        rendered(src, p.openEnd, p.closeStart, plans)[0] +
        src.slice(p.closeStart, p.end);
      const [was, now, spot] = spotOf(old, after, after.els[k]!);
      const e = entry(ctx, "kids", p.what, p.lang, was, now, atJson(after, k), null);
      e.label = p.label;
      e.place = "里";
      e.spot = spot;
      e.sync = (e.sync as string[]).filter(l => !(p.synced ?? []).includes(l));
      ctx.changes.push(e);
      entries.set(p, e);
    } else
      entries.set(
        p,
        record(
          ctx,
          entry(ctx, "text", "改字", p.lang, p.old, p.new, atJson(after, k), null),
          src,
          p.a,
          p.b,
          p.pos,
        ),
      );
  }
  return [out, plans.map(p => entries.get(p)!)];
}

function attribute(openTag: string, name: string): RegExpExecArray | null {
  ATTRIBUTE.lastIndex = openTag.indexOf("<") + 1;
  for (let m = ATTRIBUTE.exec(openTag); m; m = ATTRIBUTE.exec(openTag))
    if (m[1]!.toLowerCase() === name) return m;
  return null;
}

function attributeValue(openTag: string, name: string): string {
  const m = attribute(openTag, name);
  return m?.[2] ? unescape(m[2].replace(/^["']+|["']+$/g, "")) : "";
}

function withAttribute(openTag: string, name: string, value: string): string {
  const m = attribute(openTag, name),
    written = `${name}="${escAttr(value)}"`;
  if (m)
    return openTag.slice(0, m.indices![1]![0]) + written + openTag.slice(m.index + m[0].length);
  const cut = openTag.length - (openTag.endsWith("/>") ? 2 : 1);
  return rstrip(openTag.slice(0, cut)) + " " + written + openTag.slice(cut);
}

function declared(style: string, prop: string): RegExpExecArray | null {
  return new RegExp(`(?:^|;)${S}*${prop}${S}*:${S}*([^;]*)`, "du").exec(style);
}

function withBox(openTag: string, box: [string, string | null][]): string {
  let style = attributeValue(openTag, "style");
  for (const [prop, value] of box) {
    const m = declared(style, prop);
    if (value === null)
      style = m
        ? strip(style.slice(0, m.index) + style.slice(m.index + m[0].length)).replace(
            /^;+|;+$/g,
            "",
          )
        : style;
    else if (m) style = style.slice(0, m.indices![1]![0]) + value + style.slice(m.indices![1]![1]);
    else style = rstrip(style).replace(/;+$/, "") + (strip(style) ? ";" : "") + `${prop}:${value}`;
  }
  const written = attribute(openTag, "style");
  if (!strip(style) && written)
    return openTag.slice(0, written.index) + openTag.slice(written.index + written[0].length);
  return withAttribute(openTag, "style", style);
}

function boxLabel(oldTag: string, newTag: string): string {
  const px = (tag: string, prop: string) => {
    const m = declared(attributeValue(tag, "style"), prop);
    if (!m) return "";
    const v = strip(m[1]!);
    return (v.endsWith("px") ? v.slice(0, -2) : v)
      .replaceAll("transparent", "无")
      .replace(THEMED_ANY, "$<theme>");
  };
  return [...BOX_NAMES]
    .filter(([p]) => px(oldTag, p) !== px(newTag, p))
    .map(
      ([p, name]) =>
        `${name} ${px(oldTag, p) ? px(oldTag, p) + "→" : ""}${px(newTag, p) || "不写"}`,
    )
    .join("，");
}

function boxValue(root: string, prop: string, value: Json): string | null {
  const rule = BOX_RULES.get(prop);
  if (!rule || (value !== null && !rule[0].test(asText(value))))
    throw new Conflict((rule ?? SIZE)[1]);
  const v = value as string | null;
  const named = v ? THEMED_WHOLE.exec(v) : null;
  if (named && !themeColors(root).has(named.groups!.theme!)) throw new Conflict(rule[1]);
  const m = v ? RGB_WHOLE.exec(v) : null;
  if (!m) return v;
  const channels = m.slice(1, 4).map(Number);
  if (channels.some(c => c > 255)) throw new Conflict(rule[1]);
  return m[4] !== undefined && m[4] !== "1"
    ? v
    : "#" + channels.map(c => c.toString(16).padStart(2, "0")).join("");
}

function retag(
  ctx: Ctx,
  src: string,
  lang: string,
  at: Obj,
  kind: string,
  what: (old: string, now: string) => string,
  rewrite: (node: Element, old: string) => [string, string],
  synced: Json[] = [],
  batch: string | null = null,
): string {
  const langs = langsOf(ctx.cfg);
  const [a, b] = sectionSpan(src, lang, langs, ctx.file);
  const sec = new Section(src.slice(a, b));
  const k = locate(sec, at);
  const node = sec.els[k]!;
  const pos = a + node.start,
    end = a + node.openEnd;
  const old = src.slice(pos, end);
  const [now, label] = rewrite(node, old);
  if (now === old) return src;
  const out = src.slice(0, pos) + now + src.slice(end);
  const [a2, b2] = sectionSpan(out, lang, langs, ctx.file);
  const e = entry(
    ctx,
    kind,
    what(old, now),
    lang,
    old,
    now,
    atJson(new Section(out.slice(a2, b2)), k),
    batch,
  );
  e.label = label;
  e.sync = (e.sync as string[]).filter(l => !synced.includes(l));
  const kept = record(ctx, e, src, a, b, pos);
  if (kept && kept !== e)
    kept.label = kind === "box" ? boxLabel(kept.old as string, kept.new as string) : label;
  return out;
}

function moveBox(ctx: Ctx, src: string, lang: string, at: Obj, raw: Obj, synced: Json[]): string {
  if (!truthy(raw)) throw new Conflict(SIZE[1]);
  const box = Object.entries(raw).map(([p, v]): [string, string | null] => [
    p,
    boxValue(ctx.root, p, v),
  ]);
  const has = (p: string) => box.some(([q]) => q === p);
  const fillOnly = box.length === 1 && has("background");
  const what = () =>
    box.find(([p]) => p === "position")?.[1]
      ? "定住位置"
      : has("width") || has("height")
        ? "改大小"
        : fillOnly
          ? "改填充"
          : "挪位置";
  const rewrite = (_: Element, old: string): [string, string] => {
    const now = withBox(old, box);
    return [now, boxLabel(old, now)];
  };
  return retag(ctx, src, lang, at, "box", what, rewrite, fillOnly ? synced : []);
}

export function storedImage(
  root: string,
  oldSrc: string,
  name: string,
  kind: string,
  data: Buffer,
): string {
  let [stem, ext] = splitext(posixName(name));
  stem = stem.replace(STEM_BAD, "-").replace(/^[-.]+|[-.]+$/g, "") || "image";
  const exts = IMAGE_TYPES.get(kind);
  if (!exts) throw new Conflict("图片只能是 png、jpg、gif、webp、svg");
  ext = exts.includes(ext.toLowerCase()) ? ext : exts[0]!;
  const folder = inAssets(oldSrc) ? posix.dirname(oldSrc) : "assets";
  if (strays(root, folder))
    throw new Conflict(
      `图没存：${folder} 是个链接，或者在链接里，指到稿子目录外面。把链接换成真的文件夹，再选一次图`,
    );
  for (let n = 1; ; n++) {
    const rel = `${folder}/${stem}${n === 1 ? "" : `-${n}`}${ext.toLowerCase()}`;
    if (strays(root, rel)) continue;
    const full = join(root, rel);
    if (!existsSync(full)) {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, data);
      return rel;
    }
    if (readFileSync(full).equals(data)) return rel;
  }
}

function swapImage(ctx: Ctx, src: string, lang: string, at: Obj, image: Obj): [string, string[]] {
  const raw = image.data;
  const comma = typeof raw === "string" ? raw.indexOf(",") : -1;
  const data = comma >= 0 ? strictBase64((raw as string).slice(comma + 1)) : null;
  if (data === null) throw new Conflict("这张图没传上来，再选一次");
  const head = (raw as string).slice(0, comma);
  if (!head.startsWith("data:image/") || !data.length) throw new Conflict("选的不是图片");
  const stored: string[] = [];
  const rewrite = (node: Element, old: string): [string, string] => {
    if (node.tag !== "img") throw new Conflict("这里不是一张图，换不了");
    const oldSrc = attributeValue(old, "src");
    const rel = storedImage(
      ctx.root,
      oldSrc,
      truthy(image.name) ? (image.name as string) : "image.png",
      head.slice(5).split(";")[0]!,
      data,
    );
    stored.push(join(ctx.root, rel));
    return [
      withAttribute(old, "src", rel),
      `${posixName(oldSrc) || "（没有图）"} → ${posixName(rel)}`,
    ];
  };
  return [retag(ctx, src, lang, at, "image", () => "换图", rewrite), stored];
}

function audiences(cfg: Config): string[] {
  return [...new Set([...cfg.versions.values()].map(v => v.audience))];
}

function forOfNode(node: Element): string[] | null {
  const value = attr(node, "data-for");
  return value !== null ? splitWhitespace(value) : null;
}

function outerFor(node: Element, src: string): string[] | null {
  for (let n = node.parent; n !== null && n.tag !== "section"; n = n.parent) {
    const found = forOfNode(n);
    if (found !== null) return found;
  }
  return forOf(src);
}

function innerFors(node: Element): string[][] {
  const out: string[][] = [],
    stack = kidNodes(node);
  while (stack.length) {
    const n = stack.pop()!;
    if (isNotes(n)) continue;
    const found = forOfNode(n);
    if (found !== null) out.push(found);
    stack.push(...kidNodes(n));
  }
  return out;
}

function markable(node: Element, what: string): void {
  for (let n = node.parent; n !== null; n = n.parent) {
    if (hasAttr(n, "data-chart"))
      throw new Conflict(`图表里面的东西不能单独${what}，整张图表能${what}`);
  }
}

function markBlock(
  ctx: Ctx,
  src: string,
  lang: string,
  at: Obj,
  raw: Json,
  synced: Json[],
  batch: string | null,
): string {
  const who = truthy(raw) ? raw : null;
  if (who !== null) {
    const kinds = Array.isArray(who) ? audiences(ctx.cfg) : [];
    if (!Array.isArray(who) || !who.every(a => typeof a === "string" && kinds.includes(a)))
      throw new Conflict("不认识这一类人，按钮按 deck.json 里的版本生成");
  }
  const list = who as string[] | null;
  const rewrite = (node: Element, old: string): [string, string] => {
    markable(node, "标");
    const outer = outerFor(node, src);
    if (list && outer?.length && list.some(a => !outer.includes(a))) {
      throw new Conflict(
        `外面一层已经${whoName(ctx.cfg, outer)}看，里面不能再标给另一类人，标了哪个版本都看不到`,
      );
    }
    if (list && innerFors(node).some(inner => inner.some(a => !list.includes(a)))) {
      throw new Conflict(
        `里面已经有只给别的类人看的内容，外面不能再${whoName(ctx.cfg, list)}，标了那段内容哪个版本都看不到`,
      );
    }
    const m = attribute(old, "data-for");
    const now = list
      ? withAttribute(old, "data-for", list.join(" "))
      : m
        ? old.slice(0, m.index) + old.slice(m.index + m[0].length)
        : old;
    return [now, whoName(ctx.cfg, list)];
  };
  return retag(ctx, src, lang, at, "mark", () => "标版本", rewrite, synced, batch);
}

function styledById(root: string, src: string, ident: string): boolean {
  const pattern = new RegExp("#" + escapeRegExp(ident) + `(?![${WORD_CHARS}-])`, "u");
  return pattern.test(readText(join(root, "theme.css"))) || pattern.test(src.replace(COMMENT, ""));
}

function splitBlock(
  ctx: Ctx,
  src: string,
  lang: string,
  at: Obj,
  keep: Json,
  synced: Json[],
  moved: Moved[],
  batch: string | null,
): string {
  const kinds = audiences(ctx.cfg);
  if (kinds.length !== 2) throw new Conflict("两版分开写只在 deck.json 里正好两类人时能用");
  if (typeof keep !== "string" || !kinds.includes(keep))
    throw new Conflict("不认识这一类人，按钮按 deck.json 里的版本生成");
  const other = kinds.find(a => a !== keep)!;
  const langs = langsOf(ctx.cfg);
  const [a, b] = sectionSpan(src, lang, langs, ctx.file);
  const sec = new Section(src.slice(a, b));
  const k = locate(sec, at);
  const node = sec.els[k]!;
  markable(node, "分");
  if (forOfNode(node) !== null || outerFor(node, src) !== null)
    throw new Conflict("这一块或外面一层已经标过版本了，不能再分");
  if (innerFors(node).length) throw new Conflict("这一块里面有标过版本的内容，不能再分");
  const ident = attr(node, "id");
  if (ident && styledById(ctx.root, src, ident))
    throw new Conflict(`这一块的样子写在 #${ident} 上，分开会丢样子，写一条批注让 AI 分`);
  const pos = a + node.start,
    end = a + node.end;
  const line = rfindNewline(src, pos) + 1;
  const indent = !strip(src.slice(line, pos)) ? src.slice(line, pos) : "";
  const oldOpen = src.slice(pos, a + node.openEnd);
  const rest = src.slice(a + node.openEnd, end);
  const now =
    withAttribute(oldOpen, "data-for", keep) +
    rest +
    "\n" +
    indent +
    withAttribute(withoutId(oldOpen), "data-for", other) +
    rest;
  const out = src.slice(0, pos) + now + src.slice(end);
  const [a2, b2] = sectionSpan(out, lang, langs, ctx.file);
  const after = new Section(out.slice(a2, b2));
  const e = entry(
    ctx,
    "split",
    "两版分开写",
    lang,
    src.slice(pos, end),
    now,
    atJson(after, k),
    batch,
  );
  e.label = `分成${whoName(ctx.cfg, [keep])}和${whoName(ctx.cfg, [other])}两份`;
  e.sync = (e.sync as string[]).filter(l => !synced.includes(l));
  ctx.changes.push(e);
  moved.push([ctx.page, lang, sec, after, k, 1 + new Section(src.slice(pos, end)).els.length]);
  return out;
}

function marksAfterSplits(root: string, moved: Moved[]): void {
  const f = join(root, "review", "comments.json");
  if (!moved.length || !existsSync(f)) return;
  const state = parse(readText(f)) as Obj;
  let touched = false;
  for (const [page, lang, before, after, k, size] of moved) {
    const pages = truthy(state.pages) ? (state.pages as Obj) : {};
    const p = Object.hasOwn(pages, page) && truthy(pages[page]) ? (pages[page] as Obj) : {};
    for (const m of (truthy(p.marks) ? p.marks : []) as Obj[]) {
      if (m.lang !== lang || !isObj(m.at)) continue;
      let j: number;
      try {
        j = locate(before, m.at);
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        continue;
      }
      m.at = atJson(after, j < k + size ? j : j + size);
      touched = true;
    }
  }
  if (touched) write(f, dump(state, { indent: 2 }) + "\n");
}

export function newWarnings(fileName: string, before: string, after: string): string[] {
  const had = new Set(lintPage(fileName, before).map(([, msg]) => msg));
  return lintPage(fileName, after)
    .map(([, msg]) => msg)
    .filter(msg => !had.has(msg));
}

function notesSpan(
  src: string,
  a: number,
  b: number,
): [number, number, number, number, number] | null {
  const asides = new Section(src.slice(a, b)).notes();
  if (asides.length > 1)
    throw new Conflict("这一页写了不止一个讲稿块，在页面上改不了，写成一条意见让 AI 并成一个");
  if (!asides.length) return null;
  const n = asides[0]!;
  const line = rfindNewline(src, a + n.start) + 1;
  return [
    !strip(src.slice(line, a + n.start)) ? line : a + n.start,
    a + n.start,
    a + n.openEnd,
    a + n.closeStart,
    a + n.end,
  ];
}

function notesChange(
  ctx: Ctx,
  src: string,
  lang: string,
  text: Json | undefined,
  newHtml: string,
): [string, Obj | null] {
  const [a, b] = sectionSpan(src, lang, langsOf(ctx.cfg), ctx.file);
  const span = notesSpan(src, a, b);
  const oldInner = span ? src.slice(span[2], span[3]) : "";
  if (plain(oldInner) !== norm(textIn(text)))
    throw new Conflict("这一页的讲稿在文件里已经变了（可能 AI 刚改过），没写", {
      html: strip(oldInner),
    });
  const indent = span && !strip(src.slice(span[0], span[1])) ? src.slice(span[0], span[1]) : "  ";
  const body = cleanNotes(newHtml, oldInner, indent + "  ", themeColors(ctx.root));
  if (dropsMarks(oldInner, body)) throw new Conflict(OLD_MARKS);
  if (canon(body, true) === canon(oldInner, true)) return [src, null];
  const newInner = "\n" + body + "\n" + indent;
  const close = src.lastIndexOf("</section>", b - "</section>".length);
  let pos: number, end: number, now: string;
  if (span && body) {
    [pos, end] = [span[1], span[4]];
    now = src.slice(span[1], span[2]) + newInner + src.slice(span[3], span[4]);
  } else if (span) {
    [pos, end] = [span[0], b];
    now = src.slice(span[4] + Number(src.slice(span[4], span[4] + 1) === "\n"), b);
  } else {
    [pos, end] = [close, b];
    now =
      (src.slice(0, close).endsWith("\n") ? "" : "\n") +
      '  <aside class="notes">' +
      newInner +
      "</aside>\n" +
      src.slice(close, b);
  }
  const e = record(
    ctx,
    entry(ctx, "notes", "改讲稿", lang, src.slice(pos, end), now, null, null),
    src,
    a,
    b,
    pos,
  );
  return [src.slice(0, pos) + now + src.slice(end), e];
}

function tie(stamp: string, e: Obj): string | null {
  return typeof e.tie === "string" && truthy(e.synced) ? `t${stamp}|${e.tie}` : null;
}

export function saveMany(
  root: string,
  cfg: Config,
  edits: Obj[],
  by: string,
): { files: string[]; saved: number[]; failed: Obj[] } {
  const byPage = new Map<string, [number, Obj][]>();
  const files: string[] = [],
    saved: number[] = [],
    failed: Obj[] = [],
    moved: Moved[] = [];
  const stamp = Date.now().toString(16);
  edits.forEach((e, i) =>
    byPage.set(e.page as string, [...(byPage.get(e.page as string) ?? []), [i, e]]),
  );
  const changes = opened(root),
    finished = new Set(done(root));
  const miss = (i: number, x: Conflict) =>
    failed.push({ i: BigInt(i), error: x.message, current: x.current });
  const syncedOf = (e: Obj) => (Array.isArray(e.synced) ? e.synced : []);
  const html = (e: Obj) => textIn(e.html);

  for (const [page, items] of byPage) {
    let path: string;
    try {
      path = pageFile(root, page);
      keepIn(root, [path]);
    } catch (x) {
      if (!(x instanceof Conflict)) throw x;
      items.forEach(([i]) => miss(i, x));
      continue;
    }
    const ctx: Ctx = { root, cfg, page, file: basename(path), by, changes, done: finished };
    const before = readText(path);
    let src = before;
    for (const [i, e] of items) {
      const lang = e.lang as string,
        at = e.at as Obj;
      try {
        if (truthy(e.box)) src = moveBox(ctx, src, lang, at, e.box as Obj, syncedOf(e));
        else if (truthy(e.image)) {
          const [out, stored] = swapImage(ctx, src, lang, at, e.image as Obj);
          src = out;
          files.push(...stored);
        } else if ("for" in e)
          src = markBlock(ctx, src, lang, at, e.for!, syncedOf(e), tie(stamp, e));
        else if (truthy(e.split))
          src = splitBlock(ctx, src, lang, at, e.split!, syncedOf(e), moved, tie(stamp, e));
        else continue;
      } catch (x) {
        if (!(x instanceof Conflict)) throw x;
        miss(i, x);
        continue;
      }
      saved.push(i);
    }
    const kidsEdits = items.filter(([, e]) => "kids" in e);
    const textEdits = items.filter(
      ([, e]) =>
        !(
          truthy(e.notes) ||
          truthy(e.box) ||
          truthy(e.image) ||
          "kids" in e ||
          "for" in e ||
          truthy(e.split)
        ),
    );
    const notesEdits = items.filter(([, e]) => truthy(e.notes));
    const plans: Plan[] = [];
    for (const [i, e] of [...kidsEdits, ...textEdits]) {
      let plan: Plan | null;
      try {
        plan =
          "kids" in e
            ? kidsPlan(ctx, src, e.lang as string, e.at as Obj, e.kids)
            : textPlan(ctx, src, e.lang as string, e.at as Obj, html(e));
        if (plan && plans.some(p => p.pos === plan!.pos))
          throw new Conflict("同一段字交了两次，只写了前一次");
      } catch (x) {
        if (!(x instanceof Conflict)) throw x;
        miss(i, x);
        continue;
      }
      saved.push(i);
      if (plan) {
        plan.i = i;
        plan.synced = syncedOf(e);
        plans.push(plan);
      }
    }
    const [written, entries] = writePlans(ctx, src, plans);
    let out = written;
    plans.forEach((plan, k) => {
      if (entries[k] !== LOST) return;
      saved.splice(saved.indexOf(plan.i!), 1);
      miss(plan.i!, new Conflict("这一段所在的那一块在这次保存里删掉了，字没写"));
    });
    for (const [i, e] of notesEdits) {
      try {
        [out] = notesChange(ctx, out, e.lang as string, e.text, html(e));
      } catch (x) {
        if (!(x instanceof Conflict)) throw x;
        miss(i, x);
        continue;
      }
      saved.push(i);
    }
    if (out !== before) {
      write(path, out);
      files.push(path);
    }
  }
  if (files.length) save(root, changes, cfg);
  marksAfterSplits(root, moved);
  return { files, saved: saved.sort((x, y) => x - y), failed };
}

function undoOne(root: string, cfg: Config, c: Obj, back: string | null = null): void {
  const path = pageFile(root, c.page as string);
  keepIn(root, [path]);
  const src = readText(path);
  const [a, b] = sectionSpan(src, c.lang, langsOf(cfg), basename(path));
  const pos = where(src, a, b, c);
  if (pos === null) throw new Conflict(GONE);
  write(
    path,
    src.slice(0, pos) + (back ?? (c.old as string)) + src.slice(pos + (c.new as string).length),
  );
}

function stillThere(root: string, cfg: Config, c: Obj): boolean {
  const path = pageFile(root, c.page as string);
  const src = readText(path);
  const [a, b] = sectionSpan(src, c.lang, langsOf(cfg), basename(path));
  return where(src, a, b, c) !== null;
}

function undoTied(root: string, cfg: Config, changes: Obj[], c: Obj): Obj[] {
  const group = changes.filter(x => x.batch === c.batch);
  if (!stillThere(root, cfg, c)) throw new Conflict(GONE);
  if (!group.every(x => stillThere(root, cfg, x))) throw new Conflict(TIED);
  for (const x of [...group].reverse()) {
    undoOne(root, cfg, x);
    changes.splice(changes.indexOf(x), 1);
  }
  return group;
}

export function undo(root: string, cfg: Config, id: Json, step: boolean): [string, Obj | null] {
  const changes = opened(root);
  const c = changes.find(x => x.id === id);
  if (!c) throw new Conflict("这条改动已经不在记录里了，刷新页面再看");
  if (isPageKind(c.kind)) {
    undoPageOp(root, cfg, c);
    changes.splice(changes.indexOf(c), 1);
  } else if ((c.kind === "mark" || c.kind === "split") && truthy(c.batch))
    undoTied(root, cfg, changes, c);
  else if (step && truthy(c.steps)) {
    const steps = c.steps as Obj[];
    undoOne(root, cfg, c, steps.at(-1)!.new as string);
    Object.assign(c, steps.pop());
  } else {
    undoOne(root, cfg, c);
    changes.splice(changes.indexOf(c), 1);
  }
  save(root, changes, cfg);
  return [c.page as string, changes.includes(c) ? c : null];
}

export function savePages(
  root: string,
  cfg: Config,
  ops: PageOps,
  by: string,
): { files: string[]; made: Set<string>; changed: boolean } {
  const changes = opened(root),
    doneIds = new Set(done(root));
  const [events, files, made] = savePageList(root, cfg, ops, changes);
  const same = (a: Json | undefined, b: Json | undefined) => dump(a ?? null) === dump(b ?? null);
  for (const ev of events) {
    const e = entry(
      { root, cfg, page: ev.page, file: basename(ev.file!), by, changes, done: doneIds },
      ev.kind,
      WHAT[ev.kind]!,
      "",
      ev.old,
      ev.new,
      null,
      null,
    );
    e.sync = [];
    e.label = ev.label;
    if ("prev" in ev) e.prev = ev.prev ?? null;
    if ("moved" in ev) e.moved = ev.moved ?? null;
    const last = changes.at(-1);
    if (
      ev.kind === "reorder" &&
      last &&
      last.kind === "reorder" &&
      !doneIds.has(last.id!) &&
      same(last.new, ev.old) &&
      same(last.moved, ev.moved)
    ) {
      last.new = ev.new;
      last.ts = e.ts!;
      last.by = e.by!;
      if (same(last.new, last.old)) changes.splice(changes.indexOf(last), 1);
      continue;
    }
    changes.push(e);
  }
  if (events.length) save(root, changes, cfg);
  return { files, made, changed: events.length > 0 };
}

export function settleNewPages(root: string, cfg: Config, made: ReadonlySet<string>): void {
  if (!made.size) return;
  const changes = opened(root);
  for (const c of [...changes]) {
    if (!made.has(c.page as string)) continue;
    if (c.kind === "copy" || c.kind === "new") c.new = textAt(pageFile(root, c.page as string));
    else changes.splice(changes.indexOf(c), 1);
  }
  save(root, changes, cfg);
}

export function undoBatch(root: string, cfg: Config, batch: Json): [Obj[], Obj[]] {
  const changes = opened(root);
  const tied = changes.find(x => x.batch === batch && (x.kind === "mark" || x.kind === "split"));
  if (tied) {
    const undone = undoTied(root, cfg, changes, tied);
    save(root, changes, cfg);
    return [undone, []];
  }
  const undone: Obj[] = [],
    left: Obj[] = [];
  for (const c of changes.filter(x => x.batch === batch).reverse()) {
    try {
      undoOne(root, cfg, c);
    } catch (x) {
      if (!(x instanceof Conflict)) throw x;
      left.push(c);
      continue;
    }
    changes.splice(changes.indexOf(c), 1);
    undone.push(c);
  }
  if (!undone.length && !left.length)
    throw new Conflict("这一批改动已经不在记录里了，刷新页面再看");
  save(root, changes, cfg);
  return [undone, left];
}

function swapText(text: string, ranges: Span[], find: string, to: string): string {
  const out: string[] = [];
  let pos = 0;
  for (const [x, y] of ranges) {
    const piece = text.slice(x, y);
    const notes = piece.match(COMMENT) ?? [];
    out.push(
      text.slice(pos, x),
      piece
        .split(COMMENT)
        .map((p, k) => p.split(find).join(to) + (notes[k] ?? ""))
        .join(""),
    );
    pos = y;
  }
  return out.join("") + text.slice(pos);
}

function* chain(node: Element | null): Generator<Element> {
  for (; node !== null; node = node.parent) yield node;
}

export function replaceAll(
  root: string,
  cfg: Config,
  find: string,
  to: string,
  wanted: Json[] | null,
  by: string,
  dry: boolean,
): { hits: Obj[]; skipped: Obj[]; batch: string | null; changes: Obj[] } {
  if (!find) throw new Conflict("要查找的字是空的");
  const findSrc = esc(find),
    toSrc = esc(to);
  if (to && !norm(to)) throw new Conflict("替换成的字里只有空白");
  const all = langsOf(cfg);
  const langs = all.filter(l => (wanted?.length ? wanted : all).includes(l));
  const batch = "b" + Date.now().toString(16);
  const hits: Obj[] = [],
    skipped: Obj[] = [],
    entries: Obj[] = [];
  const changes = dry ? load(root) : opened(root),
    finished = new Set(done(root));
  if (!dry)
    keepIn(
      root,
      filesNow(root).map(name => `pages/${name}`),
    );
  for (const [fileName, src] of pageFiles(root)) {
    const page = pageName(fileName),
      path = join(root, "pages", fileName);
    const ctx: Ctx = { root, cfg, page, file: fileName, by, changes, done: finished };
    let out = src;
    for (const lang of langs) {
      let a: number, b: number;
      try {
        [a, b] = sectionSpan(out, lang, all, fileName);
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        continue;
      }
      const sec = new Section(out.slice(a, b));
      if (!sec.top) continue;
      for (const n of [sec.top, ...sec.els]) {
        if ([...chain(n)].some(p => sec.units.has(sec.index.get(p) ?? -1) || OPAQUE.has(p.tag)))
          continue;
        for (const [x, y] of sec.textRanges(n, false)) {
          if (sec.text.slice(x, y).replace(COMMENT, "").includes(findSrc))
            skipped.push({ page, lang, text: short(sec.text.slice(x, y)) });
        }
      }
      const jobs: { start: number; end: number; now: string; kind: string; k: number | null }[] =
        [];
      for (const k of [...sec.units].sort((x, y) => x - y)) {
        const n = sec.els[k]!;
        const was = sec.text.slice(n.start, n.end);
        const now = swapText(
          was,
          sec.textRanges(n).map(([x, y]): Span => [x - n.start, y - n.start]),
          findSrc,
          toSrc,
        );
        if (now === was) continue;
        if (!plain(now)) {
          skipped.push({ page, lang, text: short(was) });
          continue;
        }
        jobs.push({ start: n.start, end: n.end, now, kind: "text", k });
      }
      for (const n of sec.notes().slice(0, 1)) {
        const was = sec.text.slice(n.start, n.end);
        const now = swapText(
          was,
          sec.textRanges(n).map(([x, y]): Span => [x - n.start, y - n.start]),
          findSrc,
          toSrc,
        );
        if (now !== was) jobs.push({ start: n.start, end: n.end, now, kind: "notes", k: null });
      }
      if (!jobs.length) continue;
      let text = sec.text;
      for (const j of [...jobs].sort((p, q) => q.start - p.start || q.end - p.end))
        text = text.slice(0, j.start) + j.now + text.slice(j.end);
      const after = new Section(text);
      for (const j of jobs) {
        const old = sec.text.slice(j.start, j.end);
        hits.push({ page, lang, kind: j.kind, old: short(old, 120), new: short(j.now, 120) });
        entries.push(
          entry(
            ctx,
            j.kind,
            `全部替换：${find} → ${to}`,
            lang,
            old,
            j.now,
            j.kind === "text" ? atJson(after, j.k!) : null,
            batch,
          ),
        );
      }
      out = out.slice(0, a) + text + out.slice(b);
    }
    if (out !== src && !dry) write(path, out);
  }
  if (dry || !entries.length) return { hits, skipped, batch: null, changes: [] };
  changes.push(...entries);
  save(root, changes, cfg);
  return { hits, skipped, batch, changes: entries };
}

export function resolveMarks(root: string, cfg: Config, state: Obj): Map<string, bigint | null> {
  const out = new Map<string, bigint | null>(),
    cache = new Map<string, Section | null>();
  for (const [page, p] of Object.entries(truthy(state.pages) ? (state.pages as Obj) : {})) {
    for (const m of (truthy((p as Obj).marks) ? (p as Obj).marks : []) as Obj[]) {
      const at = m.at;
      if (!isObj(at)) continue;
      const key = `${page}\u0000${asText(m.lang ?? null)}`;
      if (!cache.has(key)) {
        try {
          const path = pageFile(root, page);
          const src = readText(path);
          const [a, b] = sectionSpan(src, m.lang, langsOf(cfg), basename(path));
          cache.set(key, new Section(src.slice(a, b)));
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
          cache.set(key, null);
        }
      }
      const sec = cache.get(key)!,
        id = asText(m.id);
      out.set(id, null);
      if (sec === null) continue;
      try {
        out.set(id, BigInt(locate(sec, at)));
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        const quote = norm(textIn(m.quote).replace(/…+$/, ""));
        if (m.kind === "text" && quote) {
          const has = sec.els.flatMap((n, k) =>
            n.tag === at.tag && norm(textOf(n)).includes(quote) ? [k] : [],
          );
          if (has.length === 1) out.set(id, BigInt(has[0]!));
        }
      }
    }
  }
  return out;
}
