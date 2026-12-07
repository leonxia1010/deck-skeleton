import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ArchiveError, comparing, KEPT_AT_BUILD, keepIfAvailable } from "./archive.ts";
import { byCodePoint, codePoints, DIGIT, ENDS, S, SPACE, STARTS, strip, WORD_CHARS, words } from "./chars.ts";
import { escape, render } from "./charts.ts";
import { DeckError, UsageError } from "./error.ts";
import { fontFaces } from "./fonts.ts";
import { BLOCKS, INLINE, isElement, isNotes, marks as findMarks, OPAQUE, Section, stamp, textOf, VOID, walk, type Element, type Mark } from "./html.ts";
import { dump, isObj, parse, str, truthy, type Json, type Obj } from "./json.ts";
import mimeTypes from "./mime.json";
import { norm } from "./text.ts";

export type View = { audience: string; notes: string | false };
export type Version = View & { name: Obj };
export type Page = {
  name: string; file: string; for: string[] | null; hidden: boolean; broken: string;
  secs: Map<string, string>; notes: Map<string, string>; used: Set<string>;
};
export type Listing = { id: string; name: Obj; audience: string; notes: string | false; count: bigint; body: string; same: string };
export type Info = {
  shown: string[]; hidden: string[]; notes: Map<string, Map<string, string>>; withNotes: boolean; fonts: string;
  byLang: Map<string, string[]>; ref: string | null; oldNames: string[]; warns: string[];
  vid: string | null; view: View | null; versions: Listing[]; used: Set<string>; leftOut: string[];
};
type Parsed = { name: string; hidden: boolean; pageFor: string[] | null; secs: Map<string, string>; notes: Map<string, string> };

export const GRID_KEYS = ["bleed-x", "title-top", "title-bottom", "title2-bottom", "body-top", "body-bottom", "foot-top", "foot-bottom"];
export const PAGE_FOR = new RegExp(`<!--${S}*for:${S}*([${WORD_CHARS}\\- ]+?)${S}*-->`, "u");
export const FOR_ATTR = new RegExp(`${S}+data-for${S}*=${S}*("[^"]*"|'[^']*'|[^${SPACE}>]+)`, "g");
const DEV_BLOCK = /\/\*<dev>\*\/[\s\S]*?\/\*<\/dev>\*\/|<!--<dev>-->[\s\S]*?<!--<\/dev>-->/g;
const CJK = /[　-〿一-鿿＀-￯]+/g;
const EMBEDDED_DATA = /(?<=;base64,)[A-Za-z0-9+/=]{64,}/g;
const NOTES = new RegExp(`<aside${ENDS}[^>]*${STARTS}class=["'][^"']*${STARTS}notes${ENDS}[^"']*["'][^>]*>([\\s\\S]*?)</aside>${S}*`, "gu");
const SECTION = new RegExp(`<section${ENDS}[\\s\\S]*?</section>`, "gu");
const NAME = new RegExp(`^[${WORD_CHARS}-]+$`, "u");
const COMMENT = /<!--[\s\S]*?-->/g;
const has = (pattern: string, text: string) => new RegExp(pattern, "u").test(text);
const DEFAULT_VERSIONS: Obj = {
  internal: { name: { zh: "对内", en: "Internal" }, audience: "internal", notes: "internal" },
  external: { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
  presenter: { name: { zh: "讲者", en: "Presenter" }, audience: "external", notes: "internal" },
};
const SUFFIXES: Record<string, string> = { ".svgz": ".svg.gz", ".tgz": ".tar.gz", ".taz": ".tar.gz", ".tz": ".tar.gz", ".tbz2": ".tar.bz2", ".txz": ".tar.xz" };
const ENCODINGS = new Set([".gz", ".Z", ".bz2", ".xz", ".br"]);
const MIME: Record<string, string> = mimeTypes;
const DUP_SCRIPT = "<script>\n(function(){var m={};document.querySelectorAll('[data-k]').forEach(function(e){m[e.dataset.k]=e.src});"
  + "document.querySelectorAll('[data-dup]').forEach(function(e){e.src=m[e.dataset.dup]})})();\n";

export function readText(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function skeletonFile(root: string, name: string, final: boolean): string {
  const text = readText(join(root, "skeleton", name)).replace(/\n+$/, "");
  return final ? text.replace(DEV_BLOCK, "") : text;
}

export function readConfig(root: string): Obj {
  return parse(readText(join(root, "deck.json"))) as Obj;
}

export function loadVersions(cfg: Obj): Map<string, Version> {
  const raw = (truthy(cfg.versions) ? cfg.versions : DEFAULT_VERSIONS) as Obj;
  const out = new Map<string, Version>();
  for (const [vid, entry] of Object.entries(raw)) {
    if (!NAME.test(vid)) throw new DeckError(`deck.json 的 versions 里版本名不对：${vid}（只用字母、数字、横线，它会进文件名）`);
    const v = entry as Obj;
    const aud = v.audience, notes = "notes" in v ? v.notes! : false;
    if (!(typeof aud === "string" && NAME.test(aud))) throw new DeckError(`deck.json 的 versions.${vid}.audience 要写这一版给谁看，如 "internal"、"external"`);
    if (!(notes === false || (typeof notes === "string" && NAME.test(notes)))) {
      throw new DeckError(`deck.json 的 versions.${vid}.notes 写 false（不带讲稿），或写讲稿按谁筛，如 "internal"`);
    }
    const name = truthy(v.name) ? v.name! : vid;
    out.set(vid, { name: isObj(name) ? name : { zh: name, en: name }, audience: aud, notes });
  }
  return out;
}

export function outputName(root: string, cfg: Obj, vid: string): string {
  const base = truthy(cfg.output) ? (cfg.output as string) : basename(root) + ".html";
  const stem = base.endsWith(".html") ? base.slice(0, -5) : base;
  return stem + (vid === "external" ? "" : "-" + vid) + ".html";
}

function marks(text: string, where: string): Mark[] {
  const { found, unclosed } = findMarks(text);
  if (unclosed.length) throw new DeckError(`${where}：标了 data-for 的 <${unclosed[0]}> 没写结束标签，不知道哪一段只给这个版本`);
  const empty = found.find(m => !words(m.value).length);
  if (empty) throw new DeckError(`${where}：<${empty.tag}> 的 data-for 是空的，写上给谁看，如 data-for="internal"`);
  return found;
}

function onlyFor(text: string, audience: string, where: string): string {
  const out: string[] = [];
  let pos = 0;
  for (const m of marks(text, where)) {
    if (m.start < pos) continue;
    out.push(text.slice(pos, m.start));
    if (words(m.value).includes(audience)) {
      out.push(text.slice(m.start, m.tagEnd).replace(FOR_ATTR, ""));
      pos = m.tagEnd;
    } else pos = m.end;
  }
  return out.join("") + text.slice(pos);
}

export function audiencesIn(text: string, where: string): Set<string> {
  return new Set(marks(text, where).flatMap(m => words(m.value)));
}

function gridCss(cfg: Obj): string {
  const grid = (truthy(cfg.grid) ? cfg.grid : {}) as Obj;
  const bad = Object.keys(grid).filter(k => !GRID_KEYS.includes(k));
  if (bad.length) throw new DeckError(`deck.json 的 grid 里有不认识的键：${bad.join("、")}（能用的：${GRID_KEYS.join("、")}）`);
  const keys = Object.keys(grid);
  return keys.length ? "\n:root{" + keys.map(k => `--${k}:${str(grid[k])}px;`).join("") + "}" : "";
}

function git(root: string, args: string[]): Buffer {
  const r = Bun.spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new DeckError(`git ${args.join(" ")} 失败：${strip(r.stderr.toString())}`);
  return r.stdout;
}

export function pageFiles(root: string, ref: string | null = null): [string, string][] {
  if (ref === null) {
    const dir = join(root, "pages");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter(n => n.endsWith(".html")).sort(byCodePoint).map(n => [n, readText(join(dir, n))]);
  }
  const names = git(root, ["ls-tree", "-z", "--name-only", ref, "pages/"]).toString().split("\0").filter(n => n.endsWith(".html"));
  return names.sort(byCodePoint).map(n => [basename(n), git(root, ["show", `${ref}:${n}`]).toString()]);
}

function stem(fileName: string): string {
  const k = fileName.lastIndexOf(".");
  return k > 0 && k < fileName.length - 1 ? fileName.slice(0, k) : fileName;
}

export function pageName(fileName: string): string {
  return stem(basename(fileName)).replace(new RegExp(`^${DIGIT}+[-_]`, "u"), "");
}

export function langName(lang: string): string {
  const l = lang.toLowerCase();
  return l.startsWith("zh") ? "中文" : l.startsWith("en") ? "英文" : lang;
}

const headOf = (text: string) => text.split("<section", 1)[0]!;
const openTag = (section: string) => section.split(">", 1)[0]!;

export function parsePage(fileName: string, text: string, langs: string[]): Parsed {
  const name = pageName(fileName);
  const head = headOf(text);
  const pageFor = PAGE_FOR.exec(head);
  if (!pageFor && has(`<!--${S}*for${ENDS}`, head)) throw new DeckError(`${fileName}：整页的版本标记写成 <!-- for: internal -->（冒号后面是给谁看，几类人用空格隔开）`);
  const secs = new Map<string, string>(), notes = new Map<string, string>();
  for (const [s] of text.matchAll(SECTION)) {
    const m = new RegExp(`${STARTS}lang="([^"]+)"`, "u").exec(s.slice(0, s.indexOf(">")));
    const l = m ? m[1]! : langs[0]!;
    const found = [...s.matchAll(NOTES)].map(n => strip(n[1]!));
    secs.set(l, s.replace(NOTES, ""));
    if (found.some(Boolean)) notes.set(l, found.filter(Boolean).join("\n"));
  }
  return { name, hidden: head.includes("<!-- hidden -->"), pageFor: pageFor ? words(pageFor[1]!) : null, secs, notes };
}

function dress(section: string, name: string, lang: string, langs: string[], where: string, how: { old?: boolean; master?: string; extra?: string } = {}): string {
  const gt = section.indexOf(">");
  let head = section.slice(0, gt), rest = section.slice(gt + 1);
  if (!has(`${STARTS}lang=`, head)) head += ` lang="${lang}"`;
  if (how.old) {
    head = head.replace(new RegExp(`${S}id="[^"]*"`, "g"), "");
    head = head.replace(new RegExp(`${STARTS}class="`, "u"), 'class="old ');
  } else if (!has(`${STARTS}id=`, head)) head += ` id="${lang === langs[0] ? name : name + "-" + lang}"`;
  if (how.master && !has(`${STARTS}data-master="none"`, head)) rest = `\n<div class="master" data-ppt="master">${how.master}</div>` + rest;
  return render(head + (how.extra ?? "") + ` data-page="${name}">` + rest, where);
}

export function loadMaster(root: string, langs: string[]): Map<string, string> {
  const path = join(root, "master.html");
  const out = new Map<string, string>();
  if (!existsSync(path)) return out;
  const { secs } = parsePage("master.html", readText(path), langs);
  for (const l of langs) {
    const sec = secs.get(l);
    if (sec === undefined) throw new DeckError(`master.html 缺 lang="${l}" 的 <section>`);
    const inner = sec.slice(sec.indexOf(">") + 1);
    const end = inner.lastIndexOf("</section>");
    out.set(l, strip((end < 0 ? inner : inner.slice(0, end)).replace(COMMENT, "")));
  }
  return out;
}

function masterCss(cfg: Obj): string {
  const out: string[] = [];
  for (const [name, entry] of Object.entries((truthy(cfg.master) ? cfg.master : {}) as Obj)) {
    if (!NAME.test(name)) throw new DeckError(`deck.json 的 master 里名字不对：${name}`);
    const b = entry as Obj;
    const height = "h" in b ? `${str(b.h)}px` : "auto";
    out.push(`.slide [data-m="${name}"]{left:${str(b.x)}px;top:${str(b.y)}px;right:auto;bottom:auto;width:${str(b.w)}px;height:${height}}`);
  }
  return out.length ? "\n" + out.join("\n") : "";
}

function masterViews(master: Map<string, string>): string[] {
  return [...master].map(([l, inner]) => `<section class="slide master-view" data-lang="${l}">\n<div class="master" data-ppt="master">${inner}</div>\n`
    + `<h2 class="ttl">标题在这里</h2><p class="foot">页脚在这里</p>\n</section>`);
}

function isHidden(text: string): boolean {
  return headOf(text).includes("<!-- hidden -->");
}

function blankSection(lang: string): string {
  return `<section class="slide" lang="${lang}"></section>`;
}

function blankSecs(langs: string[]): Map<string, string> {
  return new Map(langs.map(l => [l, blankSection(l)]));
}

export function readPage(fileName: string, text: string, langs: string[]): Page {
  const { name, hidden, pageFor, secs, notes } = parsePage(fileName, text, langs);
  const used = new Set(pageFor ?? []);
  let broken = "";
  for (const l of langs) {
    const sec = secs.get(l);
    if (sec === undefined) {
      if (!hidden) throw new DeckError(`${fileName} 缺 lang="${l}" 的 <section>`);
      broken ||= `这一页没有${langName(l)}`;
      secs.set(l, blankSection(l));
      continue;
    }
    if (has(`${STARTS}data-for${S}*=`, openTag(sec))) throw new DeckError(`${fileName}：整页只给某个版本时，不在 <section> 上写 data-for，在文件开头写一行 <!-- for: internal -->`);
    audiencesIn(sec, fileName).forEach(a => used.add(a));
  }
  const kept = new Map([...notes].filter(([l]) => langs.includes(l)));
  for (const n of kept.values()) audiencesIn(n, fileName + " 的讲者备注").forEach(a => used.add(a));
  return { name, file: fileName, for: pageFor, hidden, broken, secs: new Map(langs.map(l => [l, secs.get(l)!])), notes: kept, used };
}

function readPages(root: string, langs: string[]): { pages: Page[]; warns: string[]; used: Set<string> } {
  const pages: Page[] = [], warns: string[] = [], used = new Set<string>();
  for (const [fileName, text] of pageFiles(root)) {
    let p: Page;
    try {
      p = readPage(fileName, text, langs);
    } catch (e) {
      if (!(e instanceof DeckError) || !isHidden(text)) throw e;
      const head = PAGE_FOR.exec(headOf(text));
      p = { name: pageName(fileName), file: fileName, for: head ? words(head[1]!) : null, hidden: true, broken: e.message, secs: blankSecs(langs), notes: new Map(), used: new Set() };
    }
    const twin = pages.findIndex(q => q.name === p.name);
    if (twin >= 0) {
      if (!(p.hidden || pages[twin]!.hidden)) throw new DeckError(`页面名字重复：${p.name}（文件名去掉开头的数字后要各不相同）`);
      warns.push(`第 ${twin + 1} 页和第 ${pages.length + 1} 页都叫 ${p.name}（${pages[twin]!.file}、${fileName}）。`
        + "批注、改动记录、存档都靠名字认页，先改掉一个名字，页面上才能做页面操作");
    }
    if (!p.hidden) p.used.forEach(a => used.add(a));
    pages.push(p);
  }
  if (!pages.length) throw new DeckError("pages/ 里没有页面");
  return { pages, warns, used };
}

function select(pages: Page[], view: View | null): Page[] {
  if (view === null) return pages;
  const out: Page[] = [];
  for (const p of pages) {
    if (p.hidden || (p.for?.length && !p.for.includes(view.audience))) continue;
    const secs = new Map([...p.secs].map(([l, sec]) => [l, onlyFor(sec, view.audience, p.file).replace(COMMENT, "")]));
    let notes = new Map<string, string>();
    if (view.notes !== false) {
      const audience = view.notes;
      notes = new Map([...p.notes].map(([l, n]) => [l, strip(onlyFor(n, audience, p.file + " 的讲者备注"))] as const)
        .filter(([, n]) => n.replace(new RegExp(`<[^>]+>|${S}`, "g"), "")));
    }
    out.push({ ...p, secs, notes });
  }
  return out;
}

function workMarks(p: Page): string {
  return (p.for?.length ? ` data-page-for="${p.for.join(" ")}"` : "") + (p.hidden ? " data-hidden" : "") + (p.broken ? ` data-broken="${escape(p.broken)}"` : "");
}

function dressPages(pages: Page[], langs: string[], pageNumber: boolean, master: Map<string, string>, work: boolean): Map<string, string[]> {
  const byLang = new Map(langs.map(l => [l, [] as string[]]));
  pages.forEach((p, k) => {
    for (const l of langs) {
      let sec: string;
      try {
        sec = dress(work ? stamp(p.secs.get(l)!) : p.secs.get(l)!, p.name, l, langs, p.file, { master: master.get(l) ?? "", extra: work ? workMarks(p) : "" });
      } catch (e) {
        if (!(e instanceof DeckError) || !(work && p.hidden)) throw e;
        p.broken ||= e.message;
        p.secs = blankSecs(langs);
        sec = dress(p.secs.get(l)!, p.name, l, langs, p.file, { master: master.get(l) ?? "", extra: workMarks(p) });
      }
      if (pageNumber && !has(`${STARTS}data-master="none"`, openTag(p.secs.get(l)!))) {
        sec = sec.slice(0, sec.lastIndexOf("</section>")) + `<p class="pgno">${k + 1}</p>\n</section>`;
      }
      byLang.get(l)!.push(sec);
    }
  });
  return byLang;
}

function compareVersions(versions: Map<string, Version>, pages: Page[], master: Map<string, string>, langs: string[]): Listing[] {
  const canonical = (x: Parameters<typeof dump>[0]) => dump(x, { sortKeys: true });
  const out: Listing[] = [], seenBody = new Map<string, string>(), seenAll = new Map<string, string>();
  const first = (seen: Map<string, string>, key: string, vid: string) => {
    if (!seen.has(key)) seen.set(key, vid);
    return seen.get(key)!;
  };
  for (const [vid, v] of versions) {
    const sel = select(pages, v);
    if (!sel.length) throw new DeckError(`版本 ${vid} 里一页都没有：所有页面都隐藏了，或标成了只给别的版本看`);
    const body = canonical([...sel.map(p => [p.name, p.secs]), ...langs.map(l => onlyFor(master.get(l) ?? "", v.audience, "master.html"))]);
    const whole = canonical([body, sel.filter(p => p.notes.size).map(p => [p.name, p.notes])]);
    out.push({ id: vid, name: v.name, audience: v.audience, notes: v.notes, count: BigInt(sel.length), body: first(seenBody, body, vid), same: first(seenAll, whole, vid) });
  }
  return out;
}

function oldPages(root: string, ref: string, langs: string[], raw: Map<string, string>, master: Map<string, string>): [string[], string[]] {
  const out: string[] = [], names: string[] = [];
  for (const [fileName, text] of pageFiles(root, ref)) {
    const { name, secs } = parsePage(fileName, text, langs);
    for (const l of langs) {
      const now = raw.get(`${name}\0${l}`), then = secs.get(l);
      if (then === undefined || now === undefined || strip(then) === strip(now)) continue;
      out.push(dress(then, name, l, langs, `${ref} 版的 ${fileName}`, { old: true, master: master.get(l) ?? "" }));
      if (!names.includes(name)) names.push(name);
    }
  }
  return [out, names];
}

export function themeColors(root: string): Map<string, string> {
  const text = readText(join(root, "theme.css")).replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<string, string>();
  for (const [, block] of text.matchAll(new RegExp(`:root${S}*\\{([\\s\\S]*?)\\}`, "g"))) {
    for (const [, name, value] of block!.matchAll(new RegExp(`--([${WORD_CHARS}-]+)${S}*:${S}*([^;}]+)`, "gu"))) {
      if (/^(?:#[0-9a-fA-F]{3,8}|(?:rgb|hsl)a?\([^()]*\))$/.test(strip(value!))) out.set(name!, strip(value!));
    }
  }
  return out;
}

export function workPage(root: string, cfg: Obj, name: string): { secs: Map<string, string>; notes: Map<string, string> } | null {
  const langs = cfg.langs as string[];
  const { pages } = readPages(root, langs);
  const k = pages.findIndex(p => p.name === name);
  if (k < 0) return null;
  const byLang = dressPages(pages, langs, truthy(cfg.pageNumber), loadMaster(root, langs), true);
  return { secs: new Map(langs.map(l => [l, inlineAssets(root, byLang.get(l)![k]!)])), notes: pages[k]!.notes };
}

const UNIT_KIDS = new Set(["li", "img", "td", "th", "tr", "dt", "dd"]);
const ROW_KIDS = new Set(["li", "td", "th", "tr", "dt", "dd"]);

export function lintPage(fileName: string, text: string): [number, string][] {
  const out: [number, string][] = [];
  for (const m of text.matchAll(SECTION)) {
    const sec = new Section(m[0]);
    if (!sec.top) continue;
    const say = (node: Element, msg: string) => out.push([text.slice(0, m.index + node.start).split("\n").length, msg]);
    const short = (node: Element) => {
      const s = norm(textOf(node));
      const cut = codePoints(s, 0, 16);
      return `<${node.tag}>「${cut}${cut.length < s.length ? "…" : ""}」`;
    };
    const go = (node: Element, insideUnit: boolean) => {
      for (const c of node.children) {
        if (!isElement(c) || isNotes(c) || OPAQUE.has(c.tag)) continue;
        const unit = insideUnit || sec.units.has(sec.index.get(c) ?? -1);
        const loose = c.children.filter((x): x is string => !isElement(x) && norm(x) !== "");
        for (const x of loose) {
          const bad = new RegExp(`${STARTS}(undefined|NaN)${ENDS}`, "u").exec(x);
          if (bad) say(c, `${short(c)} 里有 ${bad[1]}，多半是生成页面时漏了数`);
        }
        if (loose.length && !unit) {
          const kids = [...walk(c)];
          const odd = kids.find(x => !INLINE.has(x.tag) && !BLOCKS.has(x.tag) && !UNIT_KIDS.has(x.tag) && !OPAQUE.has(x.tag))?.tag;
          if (!VOID.has(c.tag) && c.closeStart === c.end) say(c, `${short(c)} 没写结束标签，这一段在页面上改不了`);
          else if (kids.some(x => BLOCKS.has(x.tag) || ROW_KIDS.has(x.tag))) say(c, `${short(c)} 里字和别的块混在一起。散着的字各包进一个 p，不然在页面上改不了，转 PPT 也容易散`);
          else if (odd !== undefined) say(c, `${short(c)} 里的 <${odd}> 不是约定里的行内标签，这一段在页面上改不了`);
        }
        const a = new Map(c.attrs);
        if ((c.tag === "td" || c.tag === "th") && ["colspan", "rowspan"].some(k => !["", "1"].includes(strip(a.get(k) || "1")))) {
          say(c, `${short(c)} 合并了格子，转成 PPT 以后不合并`);
        }
        if (has(`line-height${S}*:${S}*normal`, a.get("style") || "")) say(c, `${short(c)} 的行高写成了 normal，要写数值（如 1.5），不然转 PPT 的行距算不准`);
        go(c, unit);
      }
    };
    go(sec.top, false);
  }
  return out;
}

export function splitext(path: string): [string, string] {
  const dot = path.lastIndexOf("."), sep = path.lastIndexOf("/");
  if (dot > sep && path.slice(sep + 1, dot).replace(/^\.+/, "") !== "") return [path.slice(0, dot), path.slice(dot)];
  return [path, ""];
}

function guessType(name: string): string | null {
  let [base, ext] = splitext(name);
  while (SUFFIXES[ext.toLowerCase()]) [base, ext] = splitext(base + SUFFIXES[ext.toLowerCase()]);
  if (ENCODINGS.has(ext)) [base, ext] = splitext(base);
  return MIME[ext.toLowerCase()] ?? null;
}

export function inlineAssets(root: string, text: string, ref: string | null = null): string {
  const seen = new Set<string>();
  const out = text.replace(new RegExp(`((?:src="|href="|url\\(['"]?))(assets/[^"')${SPACE}]+)`, "g"), (_, prefix: string, rel: string) => {
    const path = join(root, rel);
    if (prefix === 'src="' && seen.has(rel)) return `data-dup="${rel}" src="`;
    let data: Buffer;
    if (isFile(path)) data = readFileSync(path);
    else if (ref) data = git(root, ["show", `${ref}:${rel}`]);
    else throw new DeckError(`找不到文件 ${rel}`);
    const uri = `data:${guessType(basename(path)) ?? "application/octet-stream"};base64,${data.toString("base64")}`;
    if (prefix === 'src="') {
      seen.add(rel);
      return `data-k="${rel}" src="${uri}`;
    }
    return prefix + uri;
  });
  return out.includes('data-dup="') ? out.replace("<script>\n", () => DUP_SCRIPT) : out;
}

function audienceCss(versions: Map<string, Version>): string {
  const audiences = [...new Set([...versions.values()].map(v => v.audience))];
  return "\n" + audiences.map(a => `body[data-aud="${a}"] [data-for]:not([data-for~="${a}"]){display:none !important}`).join("\n");
}

export async function assemble(root: string, cfg: Obj, how: { vid?: string | null; inline?: boolean; view?: View | null; notesUi?: boolean } = {}): Promise<[string, Info]> {
  const vid = how.vid ?? null, inline = how.inline ?? true, notesUi = how.notesUi ?? true;
  const versions = loadVersions(cfg);
  let view = how.view ?? null;
  if (vid !== null) {
    const chosen = versions.get(vid);
    if (!chosen) throw new DeckError(`这份稿子没有叫 ${vid} 的版本。有的是：${[...versions.keys()].join("、")}`);
    view = chosen;
  }
  const work = view === null, final = !work;
  const langs = cfg.langs as string[];
  const title = cfg.title!;
  const titles = isObj(title) ? title : new Map(langs.map(l => [l, title]));
  const { pages: allPages, warns, used } = readPages(root, langs);
  const hidden = allPages.filter(p => p.hidden).map(p => p.name);
  let master = loadMaster(root, langs);
  for (const inner of master.values()) audiencesIn(inner, "master.html").forEach(a => used.add(a));
  const listing = compareVersions(versions, allPages, master, langs);
  if (view !== null) {
    const audience = view.audience;
    master = new Map([...master].map(([l, inner]) => [l, onlyFor(inner, audience, "master.html")]));
  }
  const pages = select(allPages, view);
  if (!pages.length) throw new DeckError("这一版里一页都没有：所有页面都标成了只给别的版本看");
  const byLang = dressPages(pages, langs, truthy(cfg.pageNumber), master, work);
  warns.push(...pages.filter(p => p.broken).map(p => `隐藏页 ${p.file}：${p.broken}。拼装照常，取消隐藏前先改好`));
  const shown = pages.map(p => p.name);
  const notes = new Map(pages.filter(p => p.notes.size).map(p => [p.name, p.notes]));
  const archived = final ? null : comparing(root);
  const ref = final ? null : archived ? archived.id : truthy(cfg.compare) ? (cfg.compare as string) : null;
  const raw = new Map(allPages.filter(p => !p.broken).flatMap(p => [...p.secs].map(([l, sec]) => [`${p.name}\0${l}`, sec] as const)));
  const [old, oldNames] = ref ? oldPages(root, ref, langs, raw, master) : [[], []];
  const views = final ? [] : masterViews(master);
  const withNotes = notesUi && (work || view!.notes !== false);

  const favicon = truthy(cfg.favicon) ? `<link rel="icon" href="${str(cfg.favicon)}">\n` : "";
  const config: Record<string, Parameters<typeof dump>[0]> = { id: basename(root), langs, titles, pages: shown, compare: ref, old: oldNames };
  if (archived) config.compareArchive = BigInt(archived.ts);
  if (withNotes) config.notes = notes;
  if (work) {
    config.files = pages.map(p => p.file);
    config.versions = listing.map(v => ({ ...v }));
    config.colors = themeColors(root);
  }
  const configJson = dump(config).replaceAll("</", "<\\/");
  const pagesHtml = [...langs.flatMap(l => byLang.get(l)!), ...old, ...views].join("\n");
  if (final && has(`${STARTS}data-for${S}*=`, pagesHtml + configJson)) {
    throw new DeckError("这一版拼出来的网页里还留着版本标记（data-for），没出文件。常见原因：标记写在了注释掉的内容里，或写在骨架认不出的地方");
  }
  const devStyle = ["review.css", "edit.css", "grid.css", "master.css", "versions.css", "shell.css"];
  const devScript = ["shell.js", "edit.js", "review.js", "grid.js", "master.js", "versions.js"];
  const file = (name: string) => skeletonFile(root, name, final);
  let out = file("shell.html");
  const parts: [string, string][] = [
    ["{{LANG}}", langs[0]!],
    ["{{FAVICON}}", favicon],
    ["{{TITLE}}", escape(str(isObj(title) ? title[langs[0]!] : title))],
    ["{{STYLE}}", file("deck.css")],
    ["{{REVIEW_STYLE}}", final ? "" : devStyle.map(file).join("\n") + audienceCss(versions)],
    ["{{NOTES_STYLE}}", withNotes ? file("notes.css") : ""],
    ["{{THEME}}", readText(join(root, "theme.css")).replace(/\n+$/, "") + gridCss(cfg) + masterCss(cfg)],
    ["{{CONFIG}}", configJson],
    ["{{SCRIPT}}", file("deck.js")],
    ["{{REVIEW_SCRIPT}}", final ? "" : devScript.map(file).join("\n")],
    ["{{NOTES_SCRIPT}}", withNotes ? file("notes.js") : ""],
    ["{{PAGES}}", pagesHtml],
  ];
  for (const [key, value] of parts) out = out.replaceAll(key, () => value);
  const fonts = truthy(cfg.fonts) ? await fontFaces(root, out, cfg.fonts as Json[]) : "";
  out = out.replaceAll("{{FONTS}}", () => fonts);
  if (inline) out = inlineAssets(root, out, ref);
  return [out, {
    shown, hidden, notes, withNotes, fonts, byLang, ref, oldNames, warns, vid, view, versions: listing, used,
    leftOut: allPages.filter(p => !shown.includes(p.name) && !p.hidden).map(p => p.name),
  }];
}

function zhName(v: Listing): string {
  return truthy(v.name.zh) ? str(v.name.zh) : v.id;
}

function report(root: string, name: string, out: string, cfg: Obj, info: Info, say: (line: string) => void): void {
  const langs = cfg.langs as string[];
  const { shown, hidden, notes, withNotes, byLang, ref, oldNames } = info;
  say(`已拼好 ${name}：${shown.length} 页 × ${langs.length} 种语言，${Math.floor(Buffer.byteLength(out) / 1024)} KB，骨架 ${strip(readFileSync(join(root, "skeleton", "VERSION"), "utf8"))}`);
  const listing = info.versions;
  if (info.view === null) {
    const groups = new Map<string, Listing[]>();
    for (const v of listing) groups.set(v.same, [...(groups.get(v.same) ?? []), v]);
    say("版本：" + [...groups.values()].map(g => g.map(zhName).join("、") + ` ${g[0]!.count} 页` + (g[0]!.notes ? "" : "，不带讲稿")).join("；")
      + (groups.size < listing.length ? "。名字写在一起的几种现在拼出来一模一样" : ""));
  } else {
    const self = listing.find(v => v.id === info.vid);
    say(`版本：${self ? zhName(self) : "（转 pptx 用）"}` + (info.view.notes ? "，带讲稿" : "，不带讲稿")
      + (info.leftOut.length ? "。别的版本才有的页没进来：" + info.leftOut.join("  ") : ""));
  }
  const known = new Set([...listing.map(v => v.audience), ...listing.flatMap(v => (v.notes ? [v.notes] : []))]);
  for (const a of [...info.used].filter(a => !known.has(a)).sort(byCodePoint)) {
    say(`注意，稿子里标了 data-for="${a}"（或 <!-- for: ${a} -->），但没有哪个版本是给 ${a} 看的，这些内容哪个版本都不出现`);
  }
  if (withNotes) {
    say(`讲者备注：${notes.size} 页有` + (notes.size < shown.length ? "，没写的：" + shown.filter(n => !notes.has(n)).join("  ") : ""));
    if (notes.size) say(`注意，${name} 里带着讲稿，按 N 就能看到，只给自己人。发给客户的用 --final 拼的对外版`);
  }
  say("页号：" + shown.map((n, k) => `${k + 1}=${n}` + (info.view === null && hidden.includes(n) ? "（隐藏）" : "")).join("  "));
  for (const w of info.warns) say("注意，" + w);
  for (const [fileName, text] of pageFiles(root)) {
    for (const [line, msg] of lintPage(fileName, text)) say(`注意，${fileName} 第 ${line} 行：${msg}`);
  }
  if (has(`line-height${S}*:${S}*normal`, readText(join(root, "theme.css")).replace(/\/\*[\s\S]*?\*\//g, ""))) {
    say("注意，theme.css 里有行高写成了 normal，要写数值（如 1.5），不然转 PPT 的行距算不准");
  }
  if (hidden.length) say("隐藏：" + hidden.join("  "));
  if (ref) say(`对比 ${ref}：` + (oldNames.length ? oldNames.join("  ") : "没有哪一页和它不一样"));
  const remote = new RegExp(`<(?!a${ENDS})[^>]*?${STARTS}(?:src|href)="(https?://[^"]+)"|url\\(['"]?(https?://[^'")]+)|@import${S}+['"](https?://[^'"]+)`, "gu");
  const urls = new Set([...out.replace(EMBEDDED_DATA, "").matchAll(remote)].flatMap(m => m.slice(1).filter((u): u is string => !!u)));
  for (const url of [...urls].sort(byCodePoint)) say(`注意，断网时加载不了：${url}`);
  const keepCjk = ("keepCJK" in cfg ? cfg.keepCJK : []) as string[];
  for (const l of langs) {
    if (!l.toLowerCase().startsWith("en")) continue;
    byLang.get(l)!.forEach((sec, k) => {
      let body = sec.replace(/<[^>]+>/g, " ");
      for (const keep of keepCjk) body = body.replaceAll(keep, "");
      const left = body.match(CJK);
      if (left) say(`注意，英文第 ${k + 1} 页（${shown[k]}）还有中文：${left.join(" ")}`);
    });
    if (withNotes) {
      shown.forEach((n, k) => {
        const left = (notes.get(n)?.get(l) ?? "").replace(/<[^>]+>/g, " ").match(CJK);
        if (left) say(`注意，英文第 ${k + 1} 页（${n}）的讲者备注里有中文：${left.join(" ")}`);
      });
    }
  }
}

const HELP = `usage: build [-h] [--version VERSION] [--final] [--presenter]

把 pages/ 拼成一个断网可放的单文件。不加参数拼工作版 index.html

options:
  -h, --help         show this help message and exit
  --version VERSION  拼发出去的某一种版本，如 external、presenter、internal，或 deck.json 的 versions 里自己加的
  --final            同 --version external：对外版
  --presenter        同 --version presenter：讲者版`;

function parseArgs(argv: string[]): { version: string | null; final: boolean; presenter: boolean } | null {
  const usage = (msg: string) => new UsageError(`${HELP.split("\n")[0]}\nbuild: error: ${msg}`);
  const out = { version: null as string | null, final: false, presenter: false };
  const options = ["--help", "--version", "--final", "--presenter"];
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k]!;
    if (arg === "-h") return null;
    if (!arg.startsWith("--") || arg === "--") throw usage(`unrecognized arguments: ${argv.slice(k).join(" ")}`);
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, null];
    const matches = options.includes(flag) ? [flag] : options.filter(o => o.startsWith(flag));
    if (matches.length > 1) throw usage(`ambiguous option: ${flag} could match ${matches.join(", ")}`);
    const option = matches[0];
    if (option === undefined) throw usage(`unrecognized arguments: ${arg}`);
    if (option === "--help") return null;
    if (option === "--version") {
      const value = inline ?? argv[k + 1];
      if (value === undefined || (inline === null && value.startsWith("-"))) throw usage("argument --version: expected one argument");
      out.version = value;
      if (inline === null) k++;
    } else if (inline !== null) throw usage(`argument ${option}: ignored explicit argument '${inline}'`);
    else if (option === "--final") out.final = true;
    else out.presenter = true;
  }
  return out;
}

export async function main(root: string, argv: string[], keptAt = KEPT_AT_BUILD, say = (line: string) => console.log(line)): Promise<Info | null> {
  const a = parseArgs(argv);
  if (a === null) {
    console.log(HELP);
    return null;
  }
  const vid = a.version || (a.presenter ? "presenter" : a.final ? "external" : null);
  const cfg = readConfig(root);
  const name = vid ? outputName(root, cfg, vid) : "index.html";
  const [out, info] = await assemble(root, cfg, { vid });
  if (!info.withNotes && new RegExp(`<aside${ENDS}[^>]*${STARTS}notes${ENDS}|deck-notes|id="nt"`, "u").test(out)) {
    throw new DeckError(`这一版不带讲稿，但拼出来的网页里还留着讲者备注的东西，没写 ${name}。备注块要写成 <aside class="notes">…</aside>，放在 <section> 里面`);
  }
  writeFileSync(join(root, name), out);
  report(root, name, out, cfg, info, say);
  if (vid === null) {
    try {
      if (keepIfAvailable(root, keptAt)) say("存档：源文件和上一份不一样，留了一份");
    } catch (e) {
      if (!(e instanceof ArchiveError || (e instanceof Error && "code" in e))) throw e;
      say(`注意，存档没留上：${e.message}`);
    }
  }
  return info;
}
