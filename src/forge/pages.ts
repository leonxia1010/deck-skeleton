import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keepIn, strays } from "../deck/assets.ts";
import { storedImage } from "../deck/edit.ts";
import { pageName } from "../deck/names.ts";
import {
  checkLeft,
  commentNames,
  Conflict,
  duplicates,
  listChanged,
  renumber,
  writeList,
} from "../deck/pages.ts";
import { namesEver } from "./archive.ts";
import { configOf, isPageFile, isRaw, pageFiles, type Json, type Raw } from "./deck.ts";
import { PHOTO, SAMPLES } from "./kit.ts";
import { pageFrom } from "./kitfit.ts";
import { idsWithin } from "./newblock.ts";
import { TOUCH, type Turned as Turn } from "./patch.ts";
import {
  list,
  maybe,
  number,
  object,
  raw,
  type Shape,
  type Shaped,
  source,
  text,
} from "./shape.ts";
import { LABELS, recorded } from "./recorded.ts";
import { type Bodies, pageOf, variantFiles } from "./variants.ts";

const DIR = "pages/",
  EXT = ".forge";

export const PAGES = object({
  before: list(text),
  after: list(text),
  body: maybe(source),
  of: maybe(text),
  sample: maybe(text),
  photo: maybe(text),
  moved: maybe(list(text)),
  section: maybe(text),
  marks: maybe(list(TOUCH)),
  variants: maybe(object({ use: number, bodies: raw as Shape<Bodies["bodies"]> })),
});
export type Pages = Shaped<typeof PAGES>;
export type Placed = { file: string; text?: string; like?: string | null };
export type Written = { pages: string[]; moves: Record<string, string> };
export type Turned = { file: string; pages: Pages };

const short = (file: string) => file.slice(DIR.length);
const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, k) => x === b[k]);

export function pagesNow(root: string): string[] {
  return pageFiles(root).map(f => DIR + f);
}

export function readPages(root: string): string[] {
  const now = pagesNow(root),
    clash = duplicates(now);
  if (clash) throw new Conflict(clash);
  return now;
}

export function placed(
  here: readonly string[],
  then: readonly string[],
  file: string,
  body: string,
): Placed[] {
  const list = here.map((f): Placed => ({ file: f })),
    names = here.map(pageName);
  const before = then
    .slice(0, then.indexOf(file))
    .map(pageName)
    .reverse()
    .find(name => names.includes(name));
  return list.toSpliced(before === undefined ? 0 : names.indexOf(before) + 1, 0, {
    file,
    text: body,
    like: file,
  });
}

export function numberedPages(files: readonly string[]): string[] {
  return [
    ...renumber(
      files.map(pageName),
      new Map(files.map(f => [pageName(f), short(f)])),
      EXT,
    ).values(),
  ].map(f => DIR + f);
}

export function movedPages(
  before: readonly string[],
  after: readonly string[],
): Record<string, string> {
  const alone = (files: readonly string[], file: string) =>
    files.filter(f => pageName(f) === pageName(file)).length === 1;
  return Object.fromEntries(
    before
      .filter(f => !after.includes(f) && alone(before, f) && alone(after, f))
      .map(f => [f, after.find(x => pageName(x) === pageName(f))!]),
  );
}

export function pagesSeen(root: string, seen: string[]): string[] {
  const now = readPages(root),
    changed = listChanged(seen, now);
  if (changed)
    throw new Conflict(`稿子的页在这期间变了（${changed}），页面操作没存。等页面换上新内容再改`);
  return now;
}

export function namesUsed(root: string, history: readonly { file: string }[]): string[] {
  return [
    ...new Set([
      ...pagesNow(root).map(pageName),
      ...commentNames(root),
      ...namesEver(root),
      ...variantFiles(root).map(pageOf),
      ...history.filter(c => c.file.startsWith(DIR)).map(c => pageOf(c.file)),
    ]),
  ];
}

function apart(node: Json, taken: ReadonlySet<string>): Json {
  if (Array.isArray(node)) return node.map(x => apart(x, taken));
  if (!isRaw(node)) return node;
  const free = (id: string, n: number): string =>
    taken.has(`${id}-${n}`) ? free(id, n + 1) : `${id}-${n}`;
  return Object.fromEntries(
    Object.entries(node).map(([key, v]) => [
      key,
      key === "id" && taken.has(v as string) ? free(v as string, 2) : apart(v, taken),
    ]),
  );
}

export function newPage(deck: Raw, layout: string | null, name?: string, photo?: string): Raw {
  const sample = SAMPLES.find(s => s.name === name);
  if (!sample)
    return {
      ...(layout === null ? {} : { layout }),
      ...Object.fromEntries((deck.langs as string[]).map(l => [l, { blocks: [] }])),
    };
  const under = layout !== null && isRaw(deck.layouts) ? deck.layouts[layout] : null;
  return apart(
    pageFrom(deck, sample, layout, photo),
    new Set(idsWithin([deck.master ?? null, under ?? null])),
  ) as Raw;
}

export function photoFor(
  root: string,
  name: string | undefined,
): { src: string; made: boolean } | undefined {
  if (!SAMPLES.find(s => s.name === name)?.photo) return undefined;
  const folder = join(root, "assets"),
    had = existsSync(folder) ? readdirSync(folder) : [],
    src = storedImage(root, "", basename(PHOTO.src), "image/svg+xml", Buffer.from(PHOTO.svg));
  return { src, made: !had.includes(basename(src)) };
}

export function photoBack(root: string, src: string): void {
  if (!existsSync(join(root, src)))
    storedImage(root, src, basename(src), "image/svg+xml", Buffer.from(PHOTO.svg));
}

export function photoGone(root: string, src: string): boolean {
  const at = join(root, src);
  if (strays(root, src) || !existsSync(at) || readFileSync(at, "utf8") !== PHOTO.svg) return false;
  rmSync(at);
  return true;
}

export function leftOver(root: string, langs: string[], pages: readonly Raw[]): void {
  checkLeft(
    configOf(root, langs),
    pages.map(p => [p.hidden === true, Array.isArray(p.for) ? (p.for as string[]) : null]),
  );
}

function stepAside(
  root: string,
  list: readonly Placed[],
): { at: (file: string) => string; back: () => void } {
  const folded = (file: string) => pageName(file).normalize().toLowerCase();
  const made = list.filter(p => p.text !== undefined),
    aside = new Map(
      pagesNow(root).flatMap(f =>
        made.some(p => folded(p.file) === folded(f))
          ? [[f, `${f.slice(0, -EXT.length)}~${EXT}`]]
          : [],
      ),
    );
  for (const [from, to] of aside) renameSync(join(root, from), join(root, to));
  return {
    at: file => aside.get(file) ?? file,
    back: () => aside.forEach((to, from) => renameSync(join(root, to), join(root, from))),
  };
}

export function writePages(
  root: string,
  list: readonly Placed[],
  files?: readonly string[],
): Written {
  keepIn(root, ["pages"]);
  const named = files && new Map(files.map(f => [pageName(f), short(f)])),
    aside = stepAside(root, list);
  let target: Map<string, string>;
  try {
    target = writeList(
      root,
      list.map(p => {
        const name = pageName(p.file);
        return p.text === undefined
          ? { kind: "kept", name, file: short(aside.at(p.file)) }
          : { kind: "added", name, text: p.text, like: p.like ? short(p.like) : null };
      }),
      EXT,
      named,
      isPageFile,
    );
  } catch (e) {
    aside.back();
    throw e;
  }
  const now = list.map(p => DIR + target.get(pageName(p.file))!);
  return {
    pages: now,
    moves: Object.fromEntries(
      list.flatMap((p, k) => (p.file === now[k] ? [] : [[p.file, now[k]!]])),
    ),
  };
}

function sameJson(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return false;
  }
}

function reordered(
  here: readonly string[],
  now: readonly string[],
  want: readonly string[],
  later: (what: string) => Conflict,
): Placed[] {
  const names = now.map(pageName),
    slots = here.flatMap((f, k) => (names.includes(pageName(f)) ? [k] : []));
  if (
    !sameList(
      slots.map(k => pageName(here[k]!)),
      names,
    )
  )
    throw later("页的顺序");
  const out = here.map((file): Placed => ({ file })),
    byName = new Map(here.map(f => [pageName(f), f]));
  want.forEach((f, k) => (out[slots[k]!] = { file: byName.get(pageName(f))! }));
  return out;
}

export function rewindPages(
  root: string,
  here: readonly string[],
  { file, pages }: Turned,
  op: string,
  forward: boolean,
  verb: string,
): { list: Placed[]; files?: string[]; back: boolean } {
  const [now, want] = forward ? [pages.before, pages.after] : [pages.after, pages.before],
    name = pageName(file);
  const later = (what: string) =>
    new Conflict(`${what}在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`);
  const files = sameList(here, now) ? want : undefined;
  if (op === "page-order") return { list: reordered(here, now, want, later), files, back: false };
  const at = here.findIndex(f => pageName(f) === name),
    list = here.map((f): Placed => ({ file: f }));
  if ((op !== "page-del") === forward) {
    if (at >= 0)
      throw new Conflict(`现在有一页也叫 ${name}，${verb}不了。先改掉那一页的名字或删掉它`);
    const names = here.map(pageName),
      before = want.map(pageName),
      prev = before
        .slice(0, before.indexOf(name))
        .reverse()
        .find(n => names.includes(n));
    list.splice(prev === undefined ? 0 : names.indexOf(prev) + 1, 0, {
      file,
      text: pages.body!,
      like: file,
    });
    return { list, files, back: true };
  }
  if (at < 0) throw new Conflict(`${name} 这一页已经不在了，${verb}不了`);
  if (!sameJson(readFileSync(join(root, here[at]!), "utf8"), pages.body!))
    throw later(`${name} 这一页`);
  list.splice(at, 1);
  return { list, files, back: false };
}

export function turnedList(
  here: readonly string[],
  { before: now, after: want, bodies }: Turn,
  rawOf: (name: string) => Raw,
  verb: string,
): { list: Placed[]; files?: string[] } {
  const later = (what: string) =>
    new Conflict(`${what}在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`);
  const names = here.map(pageName),
    nowNames = now.map(pageName),
    wantNames = want.map(pageName);
  const gone = nowNames.filter(n => !wantNames.includes(n)),
    back = want.filter(f => !nowNames.includes(pageName(f)));
  for (const name of gone)
    if (!names.includes(name) || !isDeepStrictEqual(rawOf(name), JSON.parse(bodies[name]!)))
      throw later(`${name} 这一页`);
  for (const f of back)
    if (names.includes(pageName(f)))
      throw new Conflict(`现在有一页也叫 ${pageName(f)}，${verb}不了。先改掉那一页的名字或删掉它`);
  const stay = (files: readonly string[]) =>
    files.filter(f => nowNames.includes(pageName(f)) && wantNames.includes(pageName(f)));
  const left = here.filter(f => !gone.includes(pageName(f)));
  const list = sameList(stay(now).map(pageName), stay(want).map(pageName))
    ? left.map((file): Placed => ({ file }))
    : reordered(left, stay(now), stay(want), later);
  for (const file of back) {
    const prev = wantNames
      .slice(0, wantNames.indexOf(pageName(file)))
      .reverse()
      .find(n => list.some(p => pageName(p.file) === n));
    list.splice(prev === undefined ? 0 : list.findIndex(p => pageName(p.file) === prev) + 1, 0, {
      file,
      text: bodies[pageName(file)]!,
      like: file,
    });
  }
  return { list, files: sameList(here, now) ? [...want] : undefined };
}

export function pagesLabel(op: string, { of, section, moved, sample }: Pages): string {
  if (op === "page-del") return recorded(LABELS.pageDeleted);
  if (op === "page-copy") return recorded(LABELS.pageCopied, { name: of! });
  if (op === "page-order")
    return section === undefined
      ? recorded(LABELS.pagesMoved, { names: moved!.join("、") })
      : recorded(LABELS.sectionMoved, { name: section });
  return sample === undefined
    ? recorded(LABELS.pageBlank)
    : recorded(LABELS.pageSampled, { title: sample });
}

export function layoutIn(body: string): Json | undefined {
  return (JSON.parse(body) as Raw).layout;
}
