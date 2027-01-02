import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keepIn } from "../deck/assets.ts";
import { BadRequest, BrokenFile, Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import { sha1 } from "../deck/stamps.ts";
import { write } from "../deck/store.ts";
import { DECK_FILE, type Json, parseRaw, type Raw } from "./deck.ts";
import { likeIn, patchForge } from "./format.ts";
import {
  type Change,
  type History,
  isSource,
  ON_PAGE,
  type Recorded,
  refile,
  touchesIn,
  wholeId,
} from "./history.ts";
import { pagesNow, writePages, type Placed, type Written } from "./pages.ts";
import {
  type Cut,
  type Cuts,
  neighbours,
  PAGE,
  spliced,
  type Step,
  type Touch,
  turned as turnedCut,
  type Varied,
} from "./patch.ts";
import { PLACES, recorded } from "./recorded.ts";
import { isLines, shiftOf, strayed, type Trail } from "./rows.ts";
import { isRaw, rawIn, same } from "./shape.ts";
import {
  align,
  isShared,
  keyAt,
  keyOf,
  pageOf,
  placeAt,
  placeOfKey,
  type Uses,
  usesNow,
  variantFile,
  variantFiles,
  variantIn,
} from "./variants.ts";

export type Where = { file: string; layout?: string };
export type Part =
  | { kind: "page"; file: string }
  | { kind: "master" }
  | { kind: "layout"; name: string };

export type Doc = {
  file: string;
  key: string;
  part: Part;
  rev: string;
  text: string;
  raw: Raw;
  langs: string[];
};
type Spot = { list: Raw[]; k: number; in?: string };

export const CLASH = Symbol("clash");
const KEPT = 16;

export function partOf(at: Where): Part {
  if (at.file !== DECK_FILE) return { kind: "page", file: at.file };
  return at.layout === undefined ? { kind: "master" } : { kind: "layout", name: at.layout };
}

export function partName(part: Part): string {
  const aside = part.kind === "page" ? variantIn(part.file) : null;
  return aside
    ? recorded(PLACES.variant, { name: aside.page, n: aside.n })
    : part.kind === "page"
      ? pageName(part.file)
      : part.kind === "master"
        ? recorded(PLACES.master)
        : recorded(PLACES.layout, { name: part.name });
}

export function placeOf(part: Part): string {
  return part.kind === "page"
    ? part.file
    : part.kind === "master"
      ? `${DECK_FILE} 的母版`
      : `${DECK_FILE} 的版式「${part.name}」`;
}

export const label = (part: Part, lang: string, id: string) =>
  `${placeOf(part)} 的 ${lang} 里的块 ${id}`;
export const whereOf = (part: Part): Where =>
  part.kind === "page"
    ? { file: part.file }
    : part.kind === "master"
      ? { file: DECK_FILE }
      : { file: DECK_FILE, layout: part.name };

export function revOf(file: string, text: string, uses: Uses): string {
  const n = file === DECK_FILE ? 1 : placeAt(file, uses).n;
  return n === 1 ? sha1(text) : `${sha1(text)}~${n}`;
}

export class Shown {
  private readonly texts = new Map<string, Map<string, string>>();

  constructor(private readonly root: string) {}

  keep(file: string, text: string): string {
    const uses = usesNow(this.root),
      rev = revOf(file, text, uses),
      key = pageKey(file, uses);
    const kept = this.texts.get(key) ?? new Map<string, string>();
    kept.delete(rev);
    kept.set(rev, text);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    this.texts.set(key, kept);
    return rev;
  }

  text(file: string, rev: string): string | undefined {
    return this.texts.get(pageKey(file, usesNow(this.root)))?.get(rev);
  }

  held(): () => void {
    const kept = [...this.texts].map(([name, texts]) => [name, new Map(texts)] as const);
    return () => {
      this.texts.clear();
      for (const [name, texts] of kept) this.texts.set(name, texts);
    };
  }
}

export function deckRaw(root: string): Raw {
  return parseRaw(textAt(join(root, DECK_FILE)), DECK_FILE);
}

export function langsOf(root: string): string[] {
  const langs = deckRaw(root).langs;
  return Array.isArray(langs) ? langs.filter((l): l is string => typeof l === "string") : [];
}

export function layoutsIn(raw: Raw): string[] {
  return isRaw(raw.layouts) ? Object.keys(raw.layouts) : [];
}

export function forgeFiles(root: string): string[] {
  return [DECK_FILE, ...pagesNow(root)];
}

type Seats = {
  of: (c: Pick<Change, "file" | "op">) => string;
  held: (file: string, op: Recorded) => string;
};

export function seatsNow(root: string): Seats {
  const uses = usesNow(root),
    home = new Map(pagesNow(root).map(f => [pageName(f), f]));
  return {
    of: ({ file, op }) => {
      if (file === DECK_FILE || ON_PAGE.includes(op)) return file;
      const { page, n } = placeAt(file, () => 1);
      return uses(page) === n ? (home.get(page) ?? file) : variantFile(page, n);
    },
    held: (file, op) => {
      if (file === DECK_FILE || ON_PAGE.includes(op)) return file;
      const { page, n } = placeAt(file, uses);
      return n === 1 ? (home.get(page) ?? file) : variantFile(page, n);
    },
  };
}

export function checkFile(root: string, file: string): void {
  if (!isSource(file)) throw new BadRequest(`file 要写 ${DECK_FILE} 或 pages/某页.forge`);
  if (!existsSync(join(root, file))) throw new Conflict(`${file} 不在了，等页面换上新内容再改`);
}

export function load(root: string, at: Where, shown: Shown): Doc {
  checkFile(root, at.file);
  const text = textAt(join(root, at.file));
  return {
    file: at.file,
    key: pageKey(at.file, usesNow(root)),
    part: partOf(at),
    rev: shown.keep(at.file, text),
    text,
    raw: parseRaw(text, at.file),
    langs: langsOf(root),
  };
}

export function recut(
  doc: Doc,
  cut: Cut,
  forward: boolean,
  alike: (a: Json, b: Json) => boolean = same,
): string {
  const turn = forward ? cut : turnedCut(cut),
    text = spliced(doc.text, turn);
  try {
    if (text !== null && alike(JSON.parse(text), doc.raw)) return text;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  return patchForge(doc.text, doc.raw, likeIn(turn.laid?.new ?? []));
}

export const pageKey = (file: string, uses: Uses) => (file === DECK_FILE ? "" : keyAt(file, uses));

export function putBack(cuts: Cuts, forward: boolean): (doc: Doc) => string {
  const byPage = new Map(cuts.map(c => [c.page ?? "", c.cut]));
  return doc => {
    const cut = byPage.get(doc.key);
    return cut ? recut(doc, cut, forward, isDeepStrictEqual) : patchForge(doc.text, doc.raw);
  };
}

export function readable(root: string, file: string, shown: Shown): Doc[] {
  try {
    return [load(root, { file }, shown)];
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return [];
  }
}

export function pagesOf(root: string, shown: Shown): Doc[] {
  return [
    ...pagesNow(root).map(file => load(root, { file }, shown)),
    ...variantFiles(root).flatMap(file => readable(root, file, shown)),
  ];
}

export function aligned(root: string, docs: readonly Doc[], shown: Shown): Doc[] {
  return docs
    .filter(d => d.part.kind === "page" && !variantIn(d.file))
    .flatMap(page =>
      variantFiles(root, pageName(page.file)).flatMap(file => {
        const known = docs.find(d => d.file === file),
          doc = known ?? readable(root, file, shown)[0];
        return doc && align(page.raw, doc.raw) && !known ? [doc] : [];
      }),
    );
}

export function store(
  root: string,
  doc: Doc,
  shown: Shown,
  text = patchForge(doc.text, doc.raw),
): string {
  keepIn(root, [doc.file]);
  write(join(root, doc.file), text);
  return shown.keep(doc.file, text);
}

export function blocksOf(raw: Raw, part: Part, lang: string): Raw[] | null {
  const holder =
    part.kind === "page"
      ? raw[lang]
      : part.kind === "master"
        ? raw.master
        : isRaw(raw.layouts)
          ? raw.layouts[part.name]
          : undefined;
  const list = isRaw(holder) ? (part.kind === "page" ? holder.blocks : holder[lang]) : undefined;
  return Array.isArray(list) ? (list as Raw[]) : null;
}

export function find(list: Raw[] | null, id: string, parent?: string): Spot | null {
  for (const [k, b] of (list ?? []).entries()) {
    if (!isRaw(b)) continue;
    if (b.id === id) return { list: list!, k, in: parent };
    const got = Array.isArray(b.group) ? find(b.group as Raw[], id, b.id as string) : null;
    if (got) return got;
  }
  return null;
}

export function blockIn(doc: Doc, lang: string, id: string): Raw | undefined {
  const spot = find(blocksOf(doc.raw, doc.part, lang), id);
  return spot?.list[spot.k];
}

type Stray = (now: Json[], from: Json[], to: Json[]) => boolean;
const anywhere: Stray = () => false;

function merge(
  now: Json | undefined,
  from: Json | undefined,
  to: Json | undefined,
  stray: Stray = strayed,
): Json | undefined | typeof CLASH {
  if (isLines(now) && isLines(from) && isLines(to) && stray(now, from, to)) return CLASH;
  if (same(now, from)) return to;
  if (
    Array.isArray(now) &&
    Array.isArray(from) &&
    Array.isArray(to) &&
    now.length === from.length &&
    from.length === to.length
  ) {
    const out: Json[] = [];
    for (const [k, x] of now.entries()) {
      const got = same(from[k], to[k]) ? x : merge(x, from[k], to[k], anywhere);
      if (got === CLASH || got === undefined) return CLASH;
      out.push(got);
    }
    return out;
  }
  if (isRaw(now) && isRaw(from) && isRaw(to)) {
    const out: Raw = { ...now };
    for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (same(from[k], to[k])) continue;
      const got = mergeKey(k, now[k], from[k], to[k], stray);
      if (got === CLASH) return CLASH;
      if (got === undefined) delete out[k];
      else out[k] = got;
    }
    return out;
  }
  return CLASH;
}

function noteAt(notes: readonly Json[], note: Json, k: number): number {
  for (const alike of [same, (a: Json, b: Json) => isRaw(a) && isRaw(b) && a.text === b.text]) {
    const hits = notes.flatMap((x, at) => (alike(x, note) ? [at] : []));
    if (hits.includes(k)) return k;
    if (hits.length) return hits.length === 1 ? hits[0]! : -1;
  }
  return -1;
}

function mergeNotes(
  now: Json | undefined,
  from: Json | undefined,
  to: Json | undefined,
): Json | undefined | typeof CLASH {
  if (same(now, from)) return to;
  if (
    !Array.isArray(now) ||
    !Array.isArray(from) ||
    !Array.isArray(to) ||
    from.length !== to.length
  )
    return CLASH;
  const out = [...now],
    taken = new Set<number>();
  for (const [k, note] of from.entries()) {
    if (same(note, to[k])) continue;
    const at = noteAt(now, note, k),
      got = at < 0 || taken.has(at) ? CLASH : merge(now[at], note, to[k]);
    if (got === CLASH || got === undefined) return CLASH;
    taken.add(at);
    out[at] = got;
  }
  return out;
}

export const mergeKey = (key: string, ...sides: Parameters<typeof merge>) =>
  (key === "notes" ? mergeNotes : merge)(...sides);

export function putAfter(o: Raw, prev: string | null, key: string, value: Json): void {
  const rest = Object.entries(o).filter(([k]) => k !== key),
    at = rest.findIndex(([k]) => k === prev) + 1;
  for (const k of Object.keys(o)) delete o[k];
  Object.assign(o, Object.fromEntries(rest.toSpliced(at, 0, [key, value])));
}

function slotFor(list: Raw[], step: Step): number {
  const at = (id: string | null | undefined) =>
    typeof id === "string" ? list.findIndex(b => isRaw(b) && b.id === id) : -1;
  if (at(step.next) >= 0) return at(step.next);
  if (at(step.prev) >= 0) return at(step.prev) + 1;
  if (step.prev === null) return 0;
  if (step.next === null) return list.length;
  return Math.min(step.at ?? list.length, list.length);
}

export const placeOn = (
  page: string | undefined,
  layout: string | undefined,
  block: string,
  lang: string,
  key: string,
) => JSON.stringify([page ?? null, layout ?? null, block, lang, key]);

export type Trails = (place: string) => Trail | undefined;

export function trailsIn(changes: readonly Change[]): (after: string) => Trails {
  const lists = new Map<
    string,
    { id: string; list: Json[]; shift: ReturnType<typeof shiftOf> | null }[]
  >();
  const keep = (id: string, place: string, list: Json | undefined): void => {
    if (!isLines(list)) return;
    const past = lists.get(place) ?? [],
      last = past.at(-1);
    past.push({ id, list, shift: last ? shiftOf(last.list, list) : null });
    lists.set(place, past);
  };
  for (const c of changes.toSorted((a, b) => (a.id < b.id ? -1 : 1)))
    for (const { page, layout, block, step } of touchesIn(c))
      for (const side of ["old", "new"] as const) {
        for (const [key, value] of step.key === undefined
          ? Object.entries((step[side] ?? {}) as Raw)
          : [[step.key, step[side]] as const])
          keep(c.id, placeOn(page, layout, block, step.lang, key), value);
      }
  return after => place => {
    const later = lists.get(place)?.filter(x => x.id > after) ?? [];
    return later.length
      ? {
          first: later[0]!.list,
          last: later.at(-1)!.list,
          shifts: later.slice(1).map(x => x.shift!),
        }
      : undefined;
  };
}

const NO_TRAILS: Trails = () => undefined;

export function apply(
  doc: Doc,
  id: string,
  steps: readonly Step[],
  forward: boolean,
  moved: (lang: string) => string,
  trails = NO_TRAILS,
  redoing = forward,
): Step[] {
  const page = doc.part.kind === "page" ? doc.key : undefined,
    layout = doc.part.kind === "layout" ? doc.part.name : undefined;
  const [from, to] = forward ? (["old", "new"] as const) : (["new", "old"] as const);
  const placed = [...steps];
  for (const step of forward ? steps : [...steps].reverse()) {
    const blocks = blocksOf(doc.raw, doc.part, step.lang);
    const spot = find(blocks, wholeId(step) ?? id);
    const block = id === PAGE ? doc.raw : spot?.list[spot.k];
    if (step.key !== undefined) {
      const node = id === PAGE && step.lang ? doc.raw[step.lang] : block;
      const trail = trails(placeOn(page, layout, id, step.lang, step.key));
      const got = isRaw(node)
        ? mergeKey(
            step.key,
            node[step.key],
            step[from],
            step[to],
            redoing ? anywhere : (now, was, want) => strayed(now, was, want, trail),
          )
        : CLASH;
      if (
        got === CLASH ||
        (redoing &&
          step.key !== "notes" &&
          isLines(got) &&
          isLines(step[from]) &&
          isLines(step[to]) &&
          strayed(got, step[to], step[from], trail))
      )
        throw new Conflict(moved(step.lang));
      const o = node as Raw,
        { key, prev } = step;
      if (got === undefined) delete o[key];
      else if (prev === null || (prev !== undefined && prev in o)) putAfter(o, prev, key, got);
      else if (key in o || o !== doc.raw) o[key] = got;
      else putAfter(o, null, key, got);
      continue;
    }
    if (!same(block, step[from])) throw new Conflict(moved(step.lang));
    if (spot && step[to] === undefined)
      placed[steps.indexOf(step)] = { ...step, at: spot.k, ...neighbours(spot.list, spot.k) };
    if (spot) spot.list.splice(spot.k, 1);
    if (step[to] === undefined) continue;
    const parent =
      step.in === undefined
        ? blocks
        : (blockIn(doc, step.lang, step.in)?.group as Raw[] | undefined);
    if (!parent) throw new Conflict(moved(step.lang));
    parent.splice(slotFor(parent, step), 0, step[to] as Raw);
  }
  return placed;
}

export function layoutThere(deck: Raw, name: Json | undefined): void {
  const names = layoutsIn(deck);
  if (typeof name === "string" && !names.includes(name))
    throw new Conflict(
      `${DECK_FILE} 里没有叫「${name}」的版式。有的是：${names.join("、") || "（空）"}`,
    );
}

export const pageRaw = (root: string, file: string) => parseRaw(textAt(join(root, file)), file);

export function rawAt(root: string, file: string): Raw | null {
  try {
    return pageRaw(root, file);
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return null;
  }
}

export function putPages(
  root: string,
  shown: Shown,
  history: History,
  list: readonly Placed[],
  files?: readonly string[],
): Written {
  const wrote = writePages(root, list, files);
  refile(history, wrote.moves);
  return wrote;
}

export type Book = Map<string, Doc>;

export function bookOf(texts: ReadonlyMap<string, string>, uses: Uses): Book {
  const deck = parseRaw(texts.get(DECK_FILE)!, DECK_FILE),
    langs = Array.isArray(deck.langs)
      ? deck.langs.filter((l): l is string => typeof l === "string")
      : [];
  const pages = new Set(
      [...texts.keys()].filter(file => file !== DECK_FILE && !variantIn(file)).map(pageName),
    ),
    shadowed = (file: string) =>
      pages.has(pageOf(file)) && variantIn(file)?.n === uses(pageOf(file));
  return new Map(
    [...texts].flatMap(([file, text]) => {
      if (shadowed(file)) return [];
      const key = pageKey(file, uses),
        raw = file === DECK_FILE ? deck : variantIn(file) ? rawIn(text) : parseRaw(text, file);
      return raw ? [[key, { file, key, part: partOf({ file }), rev: "", text, raw, langs }]] : [];
    }),
  );
}

export const bookNow = (root: string): Book => bookOf(sourceTexts(root), usesNow(root));
export const pageIn = (book: Book, name: string): Doc | undefined =>
  [...book.values()].find(d => d.key && !variantIn(d.file) && pageName(d.file) === name);

export const variantOf = (doc: Doc): number =>
  variantIn(doc.file)?.n ?? (doc.key === keyOf(pageOf(doc.file), 1) ? 1 : placeOfKey(doc.key)!.n);

export function reseat(book: Book, page: string, to: number): void {
  const old = pageIn(book, page)!,
    next = book.get(keyOf(page, to))!,
    moved = (doc: Doc, file: string): Doc => ({ ...doc, file, part: partOf({ file }) });
  align(old.raw, next.raw);
  const docs = [...book.values()].map(doc =>
    doc === old
      ? moved(next, old.file)
      : doc === next
        ? moved(old, variantFile(page, variantOf(old)))
        : doc,
  );
  book.clear();
  for (const doc of docs) book.set(doc.key, doc);
}

export function put(book: Book, file: string, key: string, text: string): void {
  book.set(key, {
    ...book.get("")!,
    file,
    key,
    part: partOf({ file }),
    text,
    raw: parseRaw(text, file),
  });
}

export function vary(book: Book, { page, from, to, old, new: made }: Varied, stays: boolean): void {
  const leaving = stays ? undefined : pageIn(book, page);
  if (leaving) book.delete(leaving.key);
  for (const [n, text] of Object.entries(made)) {
    const key = keyOf(page, Number(n));
    put(book, book.get(key)?.file ?? variantFile(page, Number(n)), key, text);
  }
  const seat = pageIn(book, page);
  if (seat && from !== to && variantOf(seat) !== to && book.has(keyOf(page, to)))
    reseat(book, page, to);
  for (const n of Object.keys(old))
    if (book.get(keyOf(page, Number(n))) !== pageIn(book, page))
      book.delete(keyOf(page, Number(n)));
}

export function docFor(book: Book, { page = "", block, step }: Touch): Doc | undefined {
  const doc = book.get(page);
  return block === PAGE && !step.lang && isShared(step.key)
    ? (pageIn(book, placeOfKey(page).page) ?? doc)
    : doc;
}

export const sourceFiles = (root: string): string[] => [...forgeFiles(root), ...variantFiles(root)];

export function sourceTexts(root: string): Map<string, string> {
  return new Map(sourceFiles(root).map(file => [file, textAt(join(root, file))]));
}
