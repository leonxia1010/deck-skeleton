import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { getSystemErrorMessage } from "node:util";
import { splitWhitespace, truthy } from "../python.ts";
import * as archive from "./archive.ts";
import { keepIn } from "./assets.ts";
import { audiencesIn, langName, PAGE_FOR, parsePage, readPage } from "./build.ts";
import { versionName, type Config } from "./config.ts";
import { byCodePoint, DIGIT } from "./chars.ts";
import { BadRequest, Conflict, DeckError } from "./error.ts";
import { isObj, parse, type Json, type Obj } from "./json.ts";
import { pageName } from "./names.ts";
import { textAt } from "./read.ts";

export { Conflict };

export type From = { copy: string } | { blank: true };
export type Want = { name: string; hidden: boolean; for: string[] | null; from: From | null };
export type PageOps = { base: string[]; was: Want[]; want: Want[] };
export type PageEvent = {
  kind: string;
  page: string;
  file?: string;
  old: Json;
  new: Json;
  label: string;
  prev?: string | null;
  moved?: string[];
};
type Kept = { kind: "kept"; name: string; file: string };
type Rewritten = {
  kind: "rewritten";
  name: string;
  file: string;
  text: string;
  wasHidden: boolean;
};
type Added = { kind: "added"; name: string; text: string; like: string | null };
type Item = Kept | Rewritten | Added;

export const HIDDEN = "<!-- hidden -->";
const STEPS = ["建新页", "改隐藏和整页标记", "删页", "改文件名的数字"] as const;
export const WHAT: Record<string, string> = {
  hide: "隐藏",
  unhide: "取消隐藏",
  delete: "删页",
  reorder: "调顺序",
  copy: "复制页",
  new: "新建页",
  "page-for": "整页标版本",
};
const GONE = "后来又改过，和这条对不上了，没撤。要退回去就到存档里找";
const AUDIENCE_NAMES = new Map([
  ["internal", "自己人"],
  ["external", "客户"],
]);
const NUMBERED = new RegExp(`^${DIGIT}+([-_])`, "u");
const HIDDEN_LINE = /<!-- hidden -->[ \t]*\n?/;
const LEADING_BLANK = /^[ \t]*\n?/;
const LEFT_OVER = /^\.[\s\S]*\.(?:moving|tmp)$/;

export const isPageKind = (kind: Json | undefined) =>
  typeof kind === "string" && Object.hasOwn(WHAT, kind);

function listed(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir) : [];
}

export function filesNow(root: string): string[] {
  return listed(join(root, "pages"))
    .filter(n => n.endsWith(".html"))
    .sort(byCodePoint);
}

function read(root: string, fileName: string): string {
  return textAt(join(root, "pages", fileName));
}

export function head(text: string): string {
  return text.split("<section", 1)[0]!;
}

export function hiddenOf(text: string): boolean {
  return head(text).includes(HIDDEN);
}

export function forLine(text: string): string {
  return PAGE_FOR.exec(head(text))?.[0] ?? "";
}

export function forOf(text: string): string[] | null {
  const m = PAGE_FOR.exec(head(text));
  return m ? splitWhitespace(m[1]!) : null;
}

function forComment(who: readonly string[] | null): string {
  return who?.length ? `<!-- for: ${who.join(" ")} -->` : "";
}

function sameList(a: readonly string[] | null, b: readonly string[] | null): boolean {
  return a === null || b === null
    ? a === b
    : a.length === b.length && a.every((x, k) => x === b[k]);
}

function withHidden(text: string, on: boolean): string {
  if (on === hiddenOf(text)) return text;
  if (on) return HIDDEN + "\n" + text;
  const top = head(text);
  return top.replace(HIDDEN_LINE, "") + text.slice(top.length);
}

function withFor(text: string, who: readonly string[] | null): string {
  let top = head(text);
  const line = forComment(who);
  const m = PAGE_FOR.exec(top);
  if (m) {
    const end = m.index + m[0].length;
    top = line
      ? top.slice(0, m.index) + line + top.slice(end)
      : top.slice(0, m.index) + top.slice(end).replace(LEADING_BLANK, "");
  } else if (line) {
    const at = top.startsWith(HIDDEN) ? top.indexOf(HIDDEN) + HIDDEN.length : 0;
    top = top.slice(0, at) + (at ? "\n" : "") + line + (at ? "" : "\n") + top.slice(at);
  }
  return top + text.slice(head(text).length);
}

export function whoName(cfg: Config, who: readonly string[] | null): string {
  if (!who?.length) return "都给";
  const names = who.map(a => {
    const found = [...cfg.versions].find(([, v]) => v.audience === a);
    return AUDIENCE_NAMES.get(a) ?? (found ? versionName(found[0], found[1].name) : a);
  });
  return "只给" + names.join("、");
}

function blankPage(langs: string[]): string {
  return langs.map(l => `<section class="slide" lang="${l}">\n</section>\n`).join("\n");
}

export function renumber(
  order: string[],
  files: Map<string, string | null | undefined>,
  ext: string,
): Map<string, string> {
  const width = order.length < 100 ? 2 : 3;
  return new Map(
    order.map((name, k) => {
      const sep = NUMBERED.exec(files.get(name) || "")?.[1] ?? "-";
      return [name, `${String(k + 1).padStart(width, "0")}${sep}${name}${ext}`];
    }),
  );
}

function writePage(dir: string, fileName: string, text: string): void {
  const tmp = join(dir, `.${fileName}.tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, join(dir, fileName));
}

function renameFiles(dir: string, moves: [string, string][]): void {
  const parked: [string, string][] = [];
  for (const [old, now] of moves) {
    const tmp = join(dir, `.${old}.moving`);
    renameSync(join(dir, old), tmp);
    parked.push([tmp, now]);
  }
  for (const [tmp, now] of parked) renameSync(tmp, join(dir, now));
}

function putBack(dir: string, snap: Map<string, Buffer>, mine: (name: string) => boolean): void {
  for (const name of listed(dir)) {
    if ((mine(name) || LEFT_OVER.test(name)) && !snap.has(name)) unlinkSync(join(dir, name));
  }
  for (const [name, data] of snap) {
    const path = join(dir, name);
    if (!existsSync(path) || !readFileSync(path).equals(data)) writeFileSync(path, data);
  }
}

function isSystemError(e: unknown): e is NodeJS.ErrnoException {
  return e instanceof Error && typeof (e as NodeJS.ErrnoException).errno === "number";
}

function strerror(e: NodeJS.ErrnoException): string {
  const said = getSystemErrorMessage(e.errno!);
  return said ? said[0]!.toUpperCase() + said.slice(1) : String(e);
}

function numbered(items: Item[], ext: string): Map<string, string> {
  return renumber(
    items.map(i => i.name),
    new Map(items.map(i => [i.name, i.kind === "added" ? i.like : i.file])),
    ext,
  );
}

export function writeList(
  root: string,
  items: Item[],
  ext = ".html",
  target = numbered(items, ext),
  mine = (name: string) => name.endsWith(ext),
): Map<string, string> {
  keepIn(root, ["pages"]);
  const dir = join(root, "pages");
  const snap = new Map(
    listed(dir)
      .filter(mine)
      .map(n => [n, readFileSync(join(dir, n))]),
  );
  const onDisk = items.filter(i => i.kind !== "added");
  const keep = new Set(onDisk.map(i => i.file));
  let step: string = STEPS[0];
  try {
    for (const i of items) if (i.kind === "added") writePage(dir, target.get(i.name)!, i.text);
    step = STEPS[1];
    for (const i of items) if (i.kind === "rewritten") writePage(dir, i.file, i.text);
    step = STEPS[2];
    for (const f of snap.keys()) if (!keep.has(f)) unlinkSync(join(dir, f));
    step = STEPS[3];
    renameFiles(
      dir,
      onDisk.flatMap((i): [string, string][] =>
        i.file !== target.get(i.name) ? [[i.file, target.get(i.name)!]] : [],
      ),
    );
  } catch (e) {
    if (!isSystemError(e)) throw e;
    putBack(dir, snap, mine);
    throw new Conflict(
      `页面操作没存：「${step}」这一步没做成（${strerror(e)}），已经全部退回保存之前的样子`,
    );
  }
  return target;
}

export function duplicates(files: string[]): string {
  const seen = new Map<string, number>();
  for (const [k, f] of files.entries()) {
    const n = pageName(f);
    if (seen.has(n)) return `第 ${seen.get(n)} 页和第 ${k + 1} 页都叫 ${n}，先改掉一个名字`;
    seen.set(n, k + 1);
  }
  return "";
}

function current(root: string): Kept[] {
  const files = filesNow(root);
  const clash = duplicates(files);
  if (clash) throw new Conflict(clash);
  return files.map(f => ({ kind: "kept", name: pageName(f), file: f }));
}

function textOf(root: string, item: Item): string {
  return item.kind === "kept" ? read(root, item.file) : item.text;
}

function stateOf(root: string, item: Item): [boolean, string[] | null] {
  const text = textOf(root, item);
  return [hiddenOf(text), forOf(text)];
}

export function checkLeft(
  cfg: Config,
  shown: [hidden: boolean, who: readonly string[] | null][],
): void {
  if (!shown.length) throw new Conflict("至少要留一页，最后一页不能删");
  const empty = [...cfg.versions].filter(
    ([, v]) =>
      !shown.some(([hidden, who]) => !hidden && (!who?.length || who.includes(v.audience))),
  );
  if (empty.length)
    throw new Conflict(
      "这样" +
        empty.map(([id, v]) => `「${versionName(id, v.name)}」`).join("") +
        "就一页都不剩了，没做",
    );
}

function checkVersions(root: string, cfg: Config, items: Item[]): void {
  checkLeft(
    cfg,
    items.map(i => stateOf(root, i)),
  );
}

function checkInside(cfg: Config, fileName: string, text: string, who: string[] | null): void {
  if (!who?.length) return;
  const { secs } = parsePage(fileName, text, cfg.langs);
  if ([...secs.values()].some(sec => [...audiencesIn(sec, fileName)].some(a => !who.includes(a)))) {
    throw new Conflict(
      `${pageName(fileName)} 这一页里面已经有只给别的类人看的内容，整页不能再${whoName(cfg, who)}，标了那段内容哪个版本都看不到`,
    );
  }
}

function checkShowable(root: string, cfg: Config, item: Rewritten | Added): void {
  const langs = cfg.langs;
  const text = item.text;
  const fileName = item.kind === "added" ? item.name + ".html" : item.file;
  let missing: string[];
  try {
    const { secs } = parsePage(fileName, text, langs);
    missing = langs.filter(l => !secs.has(l));
    if (!missing.length) readPage(fileName, text, langs);
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    throw new Conflict(`这一页取消隐藏以后整份稿子拼不出来（${e.message}），先让 AI 改好`);
  }
  if (missing.length)
    throw new Conflict(
      `这一页没有${langName(missing[0]!)}，取消隐藏以后整份稿子拼不出来，先让 AI 补上`,
    );
}

function checkShown(root: string, cfg: Config, items: Item[]): void {
  for (const i of items)
    if ((i.kind === "added" || (i.kind === "rewritten" && i.wasHidden)) && !hiddenOf(i.text))
      checkShowable(root, cfg, i);
}

export function commentNames(root: string): string[] {
  const f = join(root, "review", "comments.json");
  let state: Json = {};
  try {
    if (existsSync(f)) state = parse(textAt(f));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return [];
  }
  const pages = isObj(state) && truthy(state.pages) ? state.pages! : {};
  if (isObj(pages)) return Object.keys(pages);
  if (Array.isArray(pages)) return pages.filter(p => typeof p === "string");
  return typeof pages === "string" ? Array.from(pages) : [];
}

export function namesTaken(root: string, changes: Obj[]): Set<string> {
  return new Set([
    ...filesNow(root).map(pageName),
    ...archive.namesEver(root),
    ...commentNames(root),
    ...changes.flatMap(c => (truthy(c.page) ? [c.page as string] : [])),
  ]);
}

function survivorsMoved(before: string[], after: string[]): [string[], string[], string[]] {
  const both = before.filter(n => after.includes(n));
  const now = after.filter(n => before.includes(n));
  if (sameList(both, now)) return [[], both, now];
  const keep = lcs(both, now);
  return [now.filter(n => !keep.has(n)), both, now];
}

function lcs(a: string[], b: string[]): Set<string> {
  const best = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i]![j] =
        a[i] === b[j] ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  const out = new Set<string>();
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.add(a[i]!);
      i++;
      j++;
    } else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

export function listChanged(base: string[], now: string[]): string {
  if (sameList(now, base)) return "";
  const had = base.map(pageName),
    have = now.map(pageName);
  const more = have.filter(n => !had.includes(n)),
    less = had.filter(n => !have.includes(n));
  return (
    [more.length ? "多了 " + more.join("、") : "", less.length ? "少了 " + less.join("、") : ""]
      .filter(Boolean)
      .join("，") || "顺序变了"
  );
}

function movedOn(root: string, base: string[], was: Want[]): string {
  const list = listChanged(base, filesNow(root));
  if (list) return list;
  const onDisk = new Map(current(root).map(i => [i.name, i.file]));
  const said: string[] = [];
  for (const w of was) {
    const file = onDisk.get(w.name);
    if (file === undefined) continue;
    const text = read(root, file);
    if (hiddenOf(text) !== w.hidden)
      said.push(w.name + (hiddenOf(text) ? " 隐藏了" : " 取消隐藏了"));
    if (!sameList(forOf(text), w.for)) said.push(w.name + " 改了给谁看");
  }
  return said.join("、");
}

function plan(root: string, cfg: Config, ops: PageOps, taken: Set<string>): [Item[], PageEvent[]] {
  const said = movedOn(root, ops.base, ops.was);
  if (said)
    throw new Conflict(
      `稿子的页在这期间变了（${said}），页面操作没存。新页上的字先复制出来或写成意见，再重新载入`,
    );
  const onDisk = new Map(current(root).map(i => [i.name, i.file]));
  const names = ops.want.map(w => w.name);
  if (new Set(names).size !== names.length) throw new BadRequest("页面清单里有重名的页");
  const items: Item[] = [],
    events: PageEvent[] = [];
  for (const w of ops.want) {
    if (w.from === null) {
      const f = onDisk.get(w.name);
      if (f === undefined) throw new Conflict(`稿子里没有叫 ${w.name} 的页面了，重新载入再做`);
      const text = read(root, f);
      const now = withFor(withHidden(text, w.hidden), w.for);
      const hidden = hiddenOf(text);
      if (hidden !== w.hidden) {
        events.push({
          kind: hidden ? "unhide" : "hide",
          page: w.name,
          old: hidden ? HIDDEN : "",
          new: hidden ? "" : HIDDEN,
          label: hidden ? "取消隐藏" : "隐藏这一页",
        });
      }
      if (!sameList(forOf(text), w.for)) {
        checkInside(cfg, f, text, w.for);
        events.push({
          kind: "page-for",
          page: w.name,
          old: forLine(text),
          new: forComment(w.for),
          label: "整页" + whoName(cfg, w.for),
        });
      }
      items.push(
        now !== text
          ? { kind: "rewritten", name: w.name, file: f, text: now, wasHidden: hidden }
          : { kind: "kept", name: w.name, file: f },
      );
      continue;
    }
    if (onDisk.has(w.name) || taken.has(w.name))
      throw new Conflict(`新页的名字 ${w.name} 已经用过了，重新载入再做`);
    let text: string,
      kind: string,
      label: string,
      like: string | null = null;
    if ("copy" in w.from) {
      const f = onDisk.get(w.from.copy);
      if (f === undefined) throw new Conflict(`要复制的那一页 ${w.from.copy} 不在了，重新载入再做`);
      [text, kind, label, like] = [read(root, f), "copy", `照 ${w.from.copy} 复制`, f];
    } else [text, kind, label] = [blankPage(cfg.langs), "new", "新建空白页"];
    text = withFor(withHidden(text, w.hidden), w.for);
    items.push({ kind: "added", name: w.name, text, like });
    events.push({ kind, page: w.name, old: "", new: text, label });
  }
  const order = [...onDisk.keys()];
  const gone = order.filter(n => !names.includes(n));
  if (gone.length && archive.whyUnavailable(root))
    throw new Conflict(
      "这份稿子留不了存档，删了就找不回来。先用隐藏；要能删，在稿子目录里跑一次 git init",
    );
  for (const n of gone) {
    const prev =
      order
        .slice(0, order.indexOf(n))
        .reverse()
        .find(p => names.includes(p)) ?? null;
    events.push({
      kind: "delete",
      page: n,
      file: onDisk.get(n)!,
      old: read(root, onDisk.get(n)!),
      new: "",
      prev,
      label: "删掉这一页",
    });
  }
  const [moved, both, nowOrder] = survivorsMoved(order, names);
  if (moved.length)
    events.push({
      kind: "reorder",
      page: moved[0]!,
      old: both,
      new: nowOrder,
      moved,
      label: "调了顺序：挪了 " + moved.join("、"),
    });
  checkVersions(root, cfg, items);
  checkShown(root, cfg, items);
  return [items, events];
}

export function save(
  root: string,
  cfg: Config,
  ops: PageOps,
  changes: Obj[],
): [PageEvent[], string[], Set<string>] {
  const [items, events] = plan(root, cfg, ops, namesTaken(root, changes));
  if (!events.length) return [[], filesNow(root), new Set()];
  const target = writeList(root, items);
  for (const ev of events) ev.file = target.get(ev.page) ?? ev.file;
  return [
    events,
    items.map(i => target.get(i.name)!),
    new Set(items.filter(i => i.kind === "added").map(i => i.name)),
  ];
}

export function still(root: string, c: Obj): boolean {
  const onDisk = new Map(filesNow(root).map(f => [pageName(f), f]));
  const kind = c.kind,
    page = c.page as string;
  const file = onDisk.get(page);
  if (kind === "hide" || kind === "unhide")
    return file !== undefined && hiddenOf(read(root, file)) === (kind === "hide");
  if (kind === "page-for") return file !== undefined && forLine(read(root, file)) === c.new;
  if (kind === "delete") return file === undefined;
  if (kind === "copy" || kind === "new") return file !== undefined && read(root, file) === c.new;
  const want = c.new as string[];
  const left = [...onDisk.keys()].filter(n => want.includes(n));
  return left.length === want.length && left.every((n, k) => n === want[k]);
}

function undone(root: string, c: Obj, items: Item[]): Item[] {
  const kind = c.kind,
    page = c.page as string;
  const k = items.findIndex(i => i.name === page);
  if (kind === "hide" || kind === "unhide" || kind === "page-for") {
    const i = items[k] as Kept;
    const text = read(root, i.file);
    const now =
      kind !== "page-for"
        ? withHidden(text, kind === "unhide")
        : withFor(
            text,
            truthy(c.old) ? splitWhitespace(PAGE_FOR.exec(c.old as string)![1]!) : null,
          );
    items[k] = {
      kind: "rewritten",
      name: i.name,
      file: i.file,
      text: now,
      wasHidden: hiddenOf(text),
    };
  } else if (kind === "delete") {
    if (k >= 0) throw new Conflict(`现在有一页也叫 ${page}，先改掉那一页的名字或删掉它`);
    const at = items.findIndex(i => i.name === c.prev) + 1;
    items.splice(at, 0, {
      kind: "added",
      name: page,
      text: c.old as string,
      like: (c.file ?? null) as string | null,
    });
  } else if (kind === "copy" || kind === "new") items.splice(k, 1);
  else {
    const old = c.old as string[];
    const slots = items.flatMap((i, n) => (old.includes(i.name) ? [n] : []));
    const byName = new Map(items.map(i => [i.name, i]));
    for (let n = 0; n < Math.min(slots.length, old.length); n++)
      items[slots[n]!] = byName.get(old[n]!)!;
  }
  return items;
}

export function undo(root: string, cfg: Config, c: Obj): void {
  let items: Item[] = current(root);
  if (!still(root, c)) throw new Conflict(GONE);
  items = undone(root, c, items);
  checkVersions(root, cfg, items);
  checkShown(root, cfg, items);
  writeList(root, items);
}

export function deletedIn(root: string, sha: string, changes: Obj[]): string[] {
  const then = new Map(archive.pageFilesIn(root, sha).map(p => [pageName(p), p]));
  const now = new Map(filesNow(root).map(f => [pageName(f), f]));
  const dropped = new Set(changes.filter(c => c.kind === "delete").map(c => c.page));
  return [...then]
    .filter(
      ([n, p]) =>
        !now.has(n) ||
        (dropped.has(n) &&
          !readFileSync(join(root, "pages", now.get(n)!)).equals(
            archive.gitBytes(root, ["show", `${sha}:${p}`])!,
          )),
    )
    .map(([n]) => n);
}

export function bringBack(root: string, sha: string, page: string): string[] {
  const then = archive.pageFilesIn(root, sha);
  const items: Item[] = current(root);
  if (items.some(i => i.name === page))
    throw new Conflict(`现在有一页也叫 ${page}，先改掉那一页的名字或删掉它`);
  const names = then.map(pageName);
  if (!names.includes(page)) throw new Conflict("那一份存档里没有这一页");
  const k = names.indexOf(page);
  const text = archive.gitBytes(root, ["show", `${sha}:${then[k]}`])!.toString("utf8");
  const here = items.map(i => i.name);
  const prev =
    names
      .slice(0, k)
      .reverse()
      .find(n => here.includes(n)) ?? null;
  archive.keep(root, archive.KEPT_BEFORE_RESTORE);
  items.splice(prev ? here.indexOf(prev) + 1 : 0, 0, {
    kind: "added",
    name: page,
    text,
    like: basename(then[k]!),
  });
  const target = writeList(root, items);
  return ["pages/" + target.get(page)];
}
