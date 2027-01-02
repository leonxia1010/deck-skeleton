import { lstatSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keepIn } from "../deck/assets.ts";
import { Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { sha1 } from "../deck/stamps.ts";
import { movedOn, swapFiles } from "./archive.ts";
import { refuse } from "./block-steps.ts";
import {
  aligned,
  apply,
  type Book,
  bookNow,
  type Doc,
  docFor,
  label,
  layoutsIn,
  layoutThere,
  pageIn,
  partOf,
  putBack,
  putPages,
  type Shown,
  store,
  type Trails,
  variantOf,
  vary,
} from "./book.ts";
import { DECK_FILE, type Json, parseRaw, type Raw } from "./deck.ts";
import { patchForge } from "./format.ts";
import { type Change, type History, patchIn, refile, relabelled } from "./history.ts";
import { idsFree, layoutHere, nameFree, shiftSheet, unused } from "./layouts.ts";
import { movedPages, pagesNow, readPages, turnedList, type Placed, type Written } from "./pages.ts";
import {
  cutIn,
  type Cuts,
  type Files,
  PAGE,
  type Patch,
  staysOn,
  type Touch,
  turned as turnedCut,
} from "./patch.ts";
import { isPage } from "./paths.ts";
import { rawIn, same } from "./shape.ts";
import { HTML, onDisk, wrongFile } from "./shelf.ts";
import { mustStand, stateNow, swapped } from "./stands.ts";
import {
  absent,
  align,
  bodiesOf,
  changedSince,
  isShared,
  keyOf,
  placeOfKey,
  recordOf,
  variantIn,
  writeUse,
} from "./variants.ts";
import { htmlAt, lifted, type Web, type WebState } from "./webtext.ts";

export function rewindSheet(
  deck: Doc,
  pages: readonly Doc[],
  c: Change,
  forward: boolean,
  verb: string,
): void {
  const name = c.layout!,
    sheet = c.sheet!,
    present = (c.op !== "layout-del") === forward;
  if (present) {
    nameFree(deck, name, verb);
    idsFree(deck, name, sheet.body, verb);
  } else {
    const now = layoutHere(deck, name, verb);
    unused(pages, name, verb);
    if (!same(now, sheet.body)) throw new Conflict(changedSince(`版式「${name}」`, verb));
  }
  shiftSheet(deck, name, sheet, present);
}

export const turnsLayout = (c: Change) => c.op === "rename" || c.op === "layout-del";

function fate(
  name: string,
  turns: readonly Change[],
): { name: string; turned: boolean; dead: boolean } {
  let turned = false;
  for (const c of turns) {
    if (c.op === "layout-del" && c.layout === name) return { name, turned: true, dead: true };
    if (c.op !== "rename" || c.rename!.was !== name) continue;
    [name, turned] = [c.layout!, true];
  }
  return { name, turned, dead: false };
}

export type Today = { change: Change; lost: string[] };

export function today(c: Change, turns: readonly Change[]): Today {
  if (!turns.length) return { change: c, lost: [] };
  if (c.op === "rename")
    return { change: c, lost: fate(c.layout!, turns).turned ? [c.layout!] : [] };
  const lost: string[] = [],
    change = relabelled(
      c,
      name => {
        const now = fate(name, turns);
        if (now.dead) lost.push(now.name);
        return now.name;
      },
      name => fate(name, turns).name,
    );
  return { change, lost };
}

export function allToday(changes: readonly Change[]): Today[] {
  const turns: Change[] = [];
  return changes
    .toReversed()
    .map(c => {
      const now = today(c, turns);
      if (turnsLayout(c)) turns.unshift(c);
      return now;
    })
    .reverse();
}

export function stolen(deck: Raw, lost: readonly string[]): string | undefined {
  return lost.find(name => layoutsIn(deck).includes(name));
}

export function takeOut(changes: readonly Change[], at: number): Today & { rest: Change[] } {
  const c = changes[at]!,
    later = changes.slice(at + 1);
  const rest =
    c.op === "rename"
      ? later.map(x => relabelled(x, name => (name === c.layout ? c.rename!.was : name)))
      : later;
  return { ...today(c, later.filter(turnsLayout)), rest: [...changes.slice(0, at), ...rest] };
}

export function webFile(root: string, path: Json | undefined): string {
  refuse(
    [wrongFile(onDisk(root), path, "html", "assets/web/demo.html", HTML, " HTML 文件")].filter(
      why => why !== null,
    ),
  );
  if (lstatSync(join(root, path as string)).isSymbolicLink())
    throw new Conflict(`${path} 是指向另一份文件的链接，在这里改不了。去改它指向的那一份`);
  return path as string;
}

export const websOn = (path: string, changes: readonly Change[]): Change[] =>
  changes.filter(c => c.web?.path === path);
export const apart = (c: Change, later: readonly Change[]) =>
  !later.length || [c, ...later].every(({ op }) => op === "web-text");

export function webStands(
  root: string,
  c: Change,
  web: Web,
  since: readonly Change[],
  read: Map<string, string | null>,
): boolean {
  const after = websOn(web.path, since),
    later = after.map(x => x.web!);
  if (!apart(c, after)) return false;
  if (!read.has(web.path)) {
    try {
      read.set(web.path, sha1(htmlAt(root, webFile(root, web.path))));
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      read.set(web.path, null);
    }
  }
  return lifted(web, later) !== null && (later.at(-1) ?? web).now === read.get(web.path);
}

export function sameVariant(now: Raw, then: string): boolean {
  const own = (raw: Raw) =>
    Object.fromEntries(Object.entries(raw).filter(([key]) => !isShared(key)));
  return isDeepStrictEqual(own(now), own(JSON.parse(then) as Raw));
}

export type Rewound = {
  rev: string;
  files: string[];
  made?: string[];
  revs?: Record<string, string>;
  web?: WebState;
} & Partial<Written>;

export function touch(
  book: Book,
  touches: readonly Touch[],
  why: (t: Touch) => string,
  trails?: Trails,
  redoing = false,
): Touch[] {
  return touches.map(t => {
    const doc = docFor(book, t);
    if (!doc) throw new Conflict(why(t));
    const [step] = apply(
      t.page === undefined ? { ...doc, part: partOf({ file: DECK_FILE, layout: t.layout }) } : doc,
      t.block,
      [structuredClone(t.step)],
      true,
      () => why(t),
      trails,
      redoing,
    );
    return { ...t, step: step! };
  });
}

function clashOf(book: Book, verb: string): (t: Touch) => string {
  return t => {
    const doc = docFor(book, t),
      { page, n } = placeOfKey(t.page ?? "");
    if (!doc) return `${absent(page, pageIn(book, page) && n)}，${verb}不了`;
    const at = { file: doc.file, layout: t.layout };
    return changedSince(
      `${t.block === PAGE ? `${at.file} 的${t.step.key === "section" ? "节" : ` ${t.step.key}`}` : label(partOf(at), t.step.lang, t.block)} `,
      verb,
    );
  };
}

type Beside = { made: ReadonlySet<string>; gone: string[]; uses: [page: string, n: number][] };
export type Turn = {
  home: string;
  docs?: Doc[];
  beside?: Beside;
  exact?: (doc: Doc) => string;
  list?: readonly Placed[];
  names?: readonly string[];
  files?: Files;
  touches?: Touch[];
};

export function land(
  root: string,
  shown: Shown,
  history: History,
  {
    home,
    docs = [],
    beside = { made: new Set(), gone: [], uses: [] },
    exact = d => patchForge(d.text, d.raw),
    list,
    names,
    files = [],
  }: Turn,
  known: readonly string[] | undefined,
  verb: string,
  held: Json = [],
): Rewound & { cuts: Cuts } {
  const again = (path: string) => new Conflict(changedSince(`${path} `, verb));
  const late = movedOn(root, files);
  if (late) throw again(late);
  const now = stateNow(root),
    made = (list ?? []).filter(p => p.text !== undefined),
    next = swapped(now, files);
  docs = [
    ...docs,
    ...aligned(root, docs, shown).filter(
      d => !files.some(f => f.path === d.file) && !beside.gone.includes(d.file),
    ),
  ];
  const raws = new Map([
    ...next.raws,
    ...docs.map(d => [d.file, d.raw] as const),
    ...made.map(p => [p.file, parseRaw(p.text!, p.file)] as const),
  ]);
  mustStand(
    now,
    { ...next, raws, pages: list?.map(p => p.file) ?? next.pages },
    known ?? [],
    verb,
    held,
  );
  const later = swapFiles(root, files);
  if (later) throw again(later);
  const texts = docs.map(exact),
    revs = Object.fromEntries(docs.map((d, k) => [d.file, store(root, d, shown, texts[k])]));
  keepIn(root, [...beside.gone, ...beside.uses.map(([page]) => recordOf(page))]);
  for (const file of beside.gone) rmSync(join(root, file));
  const records = beside.uses.map(([page, n]) => writeUse(root, page, n));
  const wrote = list
    ? putPages(root, shown, history, list, names)
    : files.some(f => isPage(f.path))
      ? repaged(root, shown, history, now.pages)
      : undefined;
  const at = (file: string) => wrote?.moves[file] ?? file,
    moved = Object.fromEntries(Object.entries(revs).map(([file, rev]) => [at(file), rev]));
  return {
    rev: moved[at(home)] ?? "",
    files: [
      ...Object.keys(moved),
      ...made.map(p => at(p.file)),
      ...beside.gone,
      ...records,
      ...files.map(f => f.path),
    ],
    revs: moved,
    cuts: docs.flatMap((d, k) => (beside.made.has(d.key) ? [] : [cutIn(d.key, d.text, texts[k]!)])),
    ...wrote,
  };
}

export function settle(
  c: Change,
  forward: boolean,
  before: string[],
  { cuts, pages: after }: { cuts: Cuts; pages?: string[] },
): void {
  const patch = patchIn(c),
    lists = c.pages ?? patch?.pages,
    own = forward ? cuts : cuts.map(({ cut, ...at }) => ({ ...at, cut: turnedCut(cut) }));
  if (lists && after)
    Object.assign(lists, forward ? { before, after } : { before: after, after: before });
  if (!own.length) return;
  if (c.sheet) c.sheet.cut = own[0]!.cut;
  else (patch ?? c).cuts = own;
}

function repaged(root: string, shown: Shown, history: History, before: readonly string[]): Written {
  const pages = pagesNow(root),
    moves = movedPages(before, pages);
  refile(history, moves);
  return { pages, moves };
}

export function turnBack(
  root: string,
  home: string,
  patch: Patch,
  verb: string,
  trails?: Trails,
  redoing = false,
): Turn {
  const files = patch.files ?? [];
  if (!patch.pages && !patch.touches.length && !patch.cuts.length && !patch.variants)
    return { home, files };
  const book = bookNow(root),
    why = clashOf(book, verb),
    turn =
      patch.pages &&
      turnedList(readPages(root), patch.pages, name => pageIn(book, name)!.raw, verb);
  const touches = touch(book, patch.touches, why, trails, redoing);
  const keys = new Set([
    ...patch.touches.map(t => docFor(book, t)!.key),
    ...patch.cuts.map(({ page = "" }) => {
      const name = placeOfKey(page).page;
      if (!book.has(page) && !pageIn(book, name))
        throw new Conflict(`${absent(name)}，${verb}不了`);
      return page;
    }),
  ]);
  const { moved, ...beside } = turnBeside(root, book, patch, verb),
    docs = [...new Set([...keys, ...moved])].flatMap(key => book.get(key) ?? []);
  return {
    home,
    docs,
    beside,
    exact: putBack(patch.cuts, true),
    files,
    touches,
    ...(turn ? { list: turn.list, names: turn.files } : {}),
  };
}

export function turnBeside(
  root: string,
  book: Book,
  { pages, variants = [] }: Patch,
  verb: string,
): Beside & { moved: string[] } {
  const was = new Map([...book].map(([key, doc]) => [key, doc.file]));
  for (const v of variants) {
    const { page, from, to } = v,
      stays = staysOn(pages, page),
      seat = pageIn(book, page),
      use = seat && variantOf(seat);
    if (!seat && stays) throw new Conflict(`${absent(page)}，${verb}不了`);
    if (seat && from !== to && use !== from)
      throw new Conflict(
        `${page} 这一页后来又换过方案，现在用的是方案 ${use}，${verb}不了。先换回方案 ${from}`,
      );
    if (seat && stays && from !== to && !(to in v.new) && !book.has(keyOf(page, to)))
      throw new Conflict(`${absent(page, to)}，${verb}不了`);
    for (const n of Object.keys(v.new))
      if (book.has(keyOf(page, Number(n))) && (stays || book.get(keyOf(page, Number(n))) !== seat))
        throw new Conflict(`${page} 这一页已经有方案 ${n} 了，${verb}不了`);
    for (const [n, text] of Object.entries(v.old)) {
      const doc = book.get(keyOf(page, Number(n)));
      if (!doc) throw new Conflict(`${absent(page, Number(n))}，${verb}不了`);
      if (stays && Number(n) === (from === to ? use : to))
        throw new Conflict(`${page} 现在用的就是方案 ${n}，${verb}不了。先换成别的方案`);
      if (!sameVariant(doc.raw, text))
        throw new Conflict(changedSince(`${page} 的方案 ${n} `, verb));
    }
    vary(book, v, stays);
    const now = pageIn(book, page);
    for (const n of Object.keys(v.new)) {
      const { raw } = book.get(keyOf(page, Number(n)))!;
      layoutThere(book.get("")!.raw, raw.layout);
      if (now) align(now.raw, raw);
    }
  }
  const files = new Set([...book.values()].map(doc => doc.file));
  return {
    moved: [...book].flatMap(([key, doc]) => (was.get(key) === doc.file ? [] : [key])),
    made: new Set([...book.keys()].filter(key => !was.has(key))),
    gone: [...was.values()].filter(file => variantIn(file) && !files.has(file)),
    uses: variants.flatMap(({ page, from, to }): Beside["uses"] =>
      from === to ? [] : [[page, to]],
    ),
  };
}

export function sameBodies(root: string, c: Change, verb: string): void {
  const name = pageName(c.file),
    now = bodiesOf(root, name),
    then = c.pages!.variants ?? null;
  const read = (held: typeof then) =>
    held && {
      use: held.use,
      bodies: Object.fromEntries(
        Object.entries(held.bodies).map(([n, text]) => [n, rawIn(text) ?? text]),
      ),
    };
  if (!isDeepStrictEqual(read(now), read(then)))
    throw new Conflict(changedSince(`${name} 这一页的方案`, verb, "它们"));
}
