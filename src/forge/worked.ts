import { fileless } from "./lineup.ts";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError } from "../deck/archive.ts";
import { byCodePoint } from "../deck/chars.ts";
import { BrokenFile, Conflict, reasonOf } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import { swappedIn, textsIn } from "./archive.ts";
import {
  copiedOver,
  copiesOf,
  recopied,
  renamed,
  rootsIn,
  woven,
  wroteAt,
  wroteIn,
} from "./copies.ts";
import { CONFIG_FILE, DECK_FILE, type Json, parseRaw, type Raw } from "./deck.ts";
import {
  apply,
  blockIn,
  blocksOf,
  type Book,
  bookOf,
  type Doc,
  docFor,
  pageIn,
  partOf,
  put,
  reseat,
  sourceFiles,
  type Trails,
  trailsIn,
  variantOf,
  vary,
} from "./book.ts";
import { rewindSheet, takeOut, touch } from "./turn.ts";
import { idsIn, layoutMap, renameIn, renewed } from "./layouts.ts";
import { patchForge } from "./format.ts";
import {
  addedSince,
  bornAt,
  type Change,
  type History,
  HISTORY,
  historyIn,
  JOINABLE,
  lastIn,
  patchIn,
  type Seen,
  type Sheet,
  touchesIn,
  wholeId,
} from "./history.ts";
import { numberedPages, placed } from "./pages.ts";
import {
  cutIn,
  type Files,
  inverse,
  PAGE,
  type Patch,
  staysOn,
  type Step,
  type Touch,
  touchesOf,
  type Varied,
  wholeKeys,
  wholeTouch,
} from "./patch.ts";
import { isPage, isText, type Texts } from "./paths.ts";
import { unmarked } from "./sections.ts";
import { isRaw } from "./shape.ts";
import { loosened } from "./undo.ts";
import {
  asideOf,
  type Bodies,
  isRecord,
  isShared,
  keyAt,
  keyInHistory,
  keyOf,
  pageOf,
  placeOfKey,
  recordFiles,
  recordOf,
  type Uses,
  usesIn,
  variantFile,
  variantIn,
} from "./variants.ts";
import { walk } from "./walk.ts";

export type Unread = { file: string; why: string };
export type Finished = { ts: string; patch: Patch; own?: readonly string[]; seen?: Seen };
export type Kept = { ts: string; applied: Change[] };
export type Records = {
  of: (snapshot: string) => Kept | undefined;
  beside: (moment: number) => (Kept | undefined)[];
};
type Lent = Touch | Doc;
type Carried = { lent: readonly Lent[]; taken: readonly Lent[] };
type Deck = Carried & { book: Book; texts: Texts };
type Snapshot = Carried & {
  real: Texts;
  texts: Texts;
  theirs: Touch[];
  covered?: { places: Touch[]; under: Book; made: Book };
};
type Effect = {
  ts: number;
  lists: boolean;
  run: (deck: Deck, forward: boolean, alone: Book) => boolean | void;
  force?: (deck: Deck) => void;
  firm?: true;
  over?: (lent: Lent) => boolean;
  lend?: (was: Deck, now: Deck) => Carried;
};
type Restored = NonNullable<Change["restore"]>;

const JUST_AFTER = 0.5;
const NOTHING: Carried = { lent: [], taken: [] };

const quiet = () => "";

const textNow = (root: string, file: string) => textAt(join(root, file));
const besidePages = (root: string): string[] =>
  [HISTORY, CONFIG_FILE].filter(file => existsSync(join(root, file)));
const filesNow = (root: string): string[] => [
  ...sourceFiles(root),
  ...recordFiles(root),
  ...besidePages(root),
];

export const snapshot = (root: string): Texts =>
  Object.fromEntries(filesNow(root).map(file => [file, textNow(root, file)]));

function unreadAt(file: string, e: unknown, reason = reasonOf(e)): Unread {
  if (reason === null) throw e;
  return { file, why: `${file} 现在读不出来：${reason}` };
}

export function unreadFolder(root: string, folder: string): Unread | null {
  try {
    readdirSync(join(root, folder));
    return null;
  } catch (e) {
    const isFile = e instanceof Error && "code" in e && e.code === "ENOTDIR";
    return unreadAt(folder, e, isFile ? "是文件，不是目录" : reasonOf(e));
  }
}

export function readable(root: string): { texts: Texts; unread: Unread[] } {
  const texts: Texts = {},
    pages = unreadFolder(root, "pages"),
    unread = pages ? [pages] : [];
  for (const file of pages ? [DECK_FILE, ...besidePages(root)] : filesNow(root))
    try {
      texts[file] = textNow(root, file);
    } catch (e) {
      unread.push(unreadAt(file, e));
    }
  return { texts, unread };
}

export function unreadIn(texts: Texts): Unread[] {
  return Object.entries(texts).flatMap(([file, text]) => {
    try {
      if (isRecord(file)) usesIn(texts)(asideOf(file)!);
      else if (file === HISTORY) historyIn(text);
      else parseRaw(text, file);
      return [];
    } catch (e) {
      if (!(e instanceof BrokenFile)) throw e;
      return [{ file, why: e.message }];
    }
  });
}

export const turnedFiles = (before: Texts, now: Texts): string[] =>
  Object.keys({ ...before, ...now }).filter(file => file !== HISTORY && before[file] !== now[file]);

const bookFrom = (texts: Texts) =>
  bookOf(new Map(Object.entries(texts).filter(([file]) => file.endsWith(".forge"))), usesIn(texts));
const onPage = (doc: Doc) => doc.part.kind === "page" && !variantIn(doc.file);
const pagesOn = (book: Book) => [...book.values()].filter(onPage);
const copied = (book: Book): Book =>
  new Map([...book].map(([name, doc]) => [name, { ...doc, raw: structuredClone(doc.raw) }]));

function arranged(book: Book, files: readonly string[]): void {
  const pages = new Map(pagesOn(book).map(doc => [pageName(doc.file), doc])),
    want = files.map(pageName).filter(name => pages.has(name)),
    here = [...pages.keys()],
    order = [...want];
  for (const [k, name] of here.entries()) {
    if (order.includes(name)) continue;
    order.splice(
      order.indexOf(here.slice(0, k).findLast(n => order.includes(n)) ?? "") + 1,
      0,
      name,
    );
  }
  const docs = [
    book.get("")!,
    ...order.map(name => pages.get(name)!),
    ...[...book.values()].filter(doc => variantIn(doc.file)),
  ];
  book.clear();
  for (const doc of docs) book.set(doc.key, doc);
}

function patched(book: Book, patch: Patch, trails?: Trails, uses: Uses = () => 1): void {
  touch(book, patch.touches, quiet, trails);
  const { before, after, bodies } = patch.pages ?? { before: [], after: [], bodies: {} },
    [was, now] = [before.map(pageName), after.map(pageName)];
  for (const name of was) if (!now.includes(name)) book.delete(pageIn(book, name)?.key ?? name);
  for (const v of patch.variants ?? []) vary(book, v, staysOn(patch.pages, v.page));
  if (!patch.pages) return;
  for (const file of after)
    if (!was.includes(pageName(file)))
      addPage(book, file, bodies[pageName(file)]!, {
        use: patch.variants?.find(v => v.page === pageName(file))?.to ?? uses(pageName(file)),
        bodies: {},
      });
  arranged(book, after);
}

function addPage(book: Book, file: string, text: string, variants?: Bodies): void {
  const name = pageName(file);
  put(book, file, keyOf(name, variants?.use ?? 1), text);
  for (const [n, body] of Object.entries(variants?.bodies ?? {}))
    put(book, variantFile(name, Number(n)), keyOf(name, Number(n)), body);
}

const wordsIn = (doc: Doc) => patchForge(doc.text, doc.raw);

function turnVariant(
  book: Book,
  { op, file, variants }: Change,
  forward: boolean,
  alone?: Book,
): void {
  if (fileless(op)) return;
  const page = pageName(file),
    { n, from, body } = variants!;
  if (op !== "variant-use") {
    const making = (op === "variant-add") === forward;
    if (making && book.has(keyOf(page, n))) throw new Conflict("");
    const source = forward && from !== undefined ? alone?.get(keyOf(page, from)) : undefined;
    if (making) put(book, variantFile(page, n), keyOf(page, n), source ? wordsIn(source) : body!);
    else if (!book.delete(keyOf(page, n))) throw new Conflict("");
    return;
  }
  const [was, now] = forward ? [from!, n] : [n, from!],
    [old, next] = [book.get(keyOf(page, was)), book.get(keyOf(page, now))];
  if (!old || !next || !onPage(old)) throw new Conflict("");
  reseat(book, page, now);
}

const swapsOf = (patch: Patch, back: boolean): Files =>
  ((back ? inverse(patch) : patch).files ?? []).filter(f => isText(f.path));
const listed = ({ path, old, new: now }: Files[number]) =>
  isPage(path) && (old === null || now === null);

function laidOver(root: string, texts: Texts, files: Files): Texts {
  const given = new Set(files.map(f => f.path));
  return {
    ...Object.fromEntries(Object.entries(texts).filter(([file]) => !given.has(file))),
    ...Object.fromEntries(
      [...swappedIn(root, files)].map(([path, { bytes }]) => [path, Buffer.from(bytes).toString()]),
    ),
  };
}

const pageAt = (path: string) => (isPage(path) ? pageName(path) : asideOf(path));
const orderIn = (texts: Texts) => Object.keys(texts).filter(isPage).sort(byCodePoint);

function keysOf(texts: Texts, paths: readonly string[]): string[] {
  return paths.flatMap(path =>
    path === DECK_FILE ? [""] : isPage(path) || variantIn(path) ? [keyAt(path, usesIn(texts))] : [],
  );
}

function laid(book: Book, then: Texts, keys: ReadonlySet<string>, order: readonly string[]): void {
  const given = bookFrom(then),
    homes = new Map(pagesOn(book).map(doc => [pageName(doc.file), doc.file]));
  const pages = new Set(
    [...keys]
      .flatMap(key => [given.get(key), book.get(key)])
      .flatMap(doc => (doc?.key ? [pageOf(doc.file)] : [])),
  );
  for (const key of keys) {
    const doc = given.get(key);
    if (doc) book.set(key, { ...doc, raw: structuredClone(doc.raw) });
    else book.delete(key);
  }
  for (const page of pages) {
    const use = usesIn(then)(page),
      home = homes.get(page) ?? pageIn(given, page)?.file;
    if (!home || !book.has(keyOf(page, use))) continue;
    for (const doc of [...book.values()].filter(d => d.key && pageOf(d.file) === page)) {
      const file = variantOf(doc) === use ? home : variantFile(page, variantOf(doc));
      book.set(doc.key, { ...doc, file, part: partOf({ file }) });
    }
  }
  arranged(book, order);
}

function textsOf({ book, texts }: Deck): Texts {
  const pages = pagesOn(book),
    names = pages.map(doc => pageName(doc.file)),
    homes = new Map(numberedPages(pages.map(doc => doc.file)).map(file => [pageName(file), file]));
  const read = new Set([...bookFrom(texts).values()].map(doc => doc.file));
  return Object.fromEntries([
    ...Object.entries(texts).filter(
      ([file]) => !read.has(file) && !(isRecord(file) && names.includes(asideOf(file)!)),
    ),
    ...[...book.values()].map(doc => [
      (onPage(doc) && homes.get(pageName(doc.file))) || doc.file,
      wordsIn(doc),
    ]),
    ...pages
      .filter(doc => variantOf(doc) !== 1)
      .map(doc => [recordOf(pageName(doc.file)), JSON.stringify({ use: variantOf(doc) })]),
  ]);
}

function meets(a: Touch, b: Touch): boolean {
  return (
    a.page === b.page &&
    a.layout === b.layout &&
    a.block === b.block &&
    a.step.lang === b.step.lang &&
    (a.step.key === b.step.key || a.step.key === undefined || b.step.key === undefined)
  );
}

const takesOut = ({ step }: Touch) => step.key === undefined && step.new === undefined;

function idsOn({ block, step }: Touch): Set<Json | undefined> {
  const held = [step.old, step.new].flatMap(v =>
    step.key === undefined || step.key === "group" ? (v ?? []) : [],
  ) as Raw[];
  return new Set([block, ...walk(held).map(b => b.id)]);
}

function asideFrom(doc: Doc): Doc {
  const file = variantFile(pageOf(doc.file), variantOf(doc));
  return { ...doc, file, part: partOf({ file }) };
}

const isDoc = (lent: Lent): lent is Doc => "raw" in lent;
const keyLent = (lent: Lent) => (isDoc(lent) ? lent.key : (lent.page ?? ""));

function near(lent: Lent, t: Touch): boolean {
  if (isDoc(lent)) return lent.key === t.page;
  if (t.block === PAGE)
    return (
      lent.block === PAGE && placeOfKey(lent.page ?? "").page === placeOfKey(t.page ?? "").page
    );
  return (
    lent.page === t.page &&
    lent.layout === t.layout &&
    lent.step.lang === t.step.lang &&
    !idsOn(lent).isDisjointFrom(idsOn(t))
  );
}

function asShown(book: Book, lent: readonly Lent[]): void {
  for (const one of lent) {
    if (isDoc(one)) book.set(one.key, { ...one, raw: structuredClone(one.raw) });
    else tried(book, next => touch(next, [one], quiet));
  }
}

function claimed<T>(
  lent: readonly Lent[],
  over: Effect["over"],
  run: (taken: readonly Lent[]) => T | null,
): T | null {
  let taken = over ? lent.filter(over) : [],
    made = taken.length ? run(taken) : null;
  for (const t of made ? taken : []) {
    const fewer = taken.filter(other => other !== t),
      next = run(fewer);
    if (next) [taken, made] = [fewer, next];
  }
  return made;
}

function reordered(was: Doc, now: Doc): Touch[] {
  const blocks = changedIn(was, now).filter(t => t.step.key === undefined);
  return blocks.filter(
    t => takesOut(t) && blocks.some(other => !takesOut(other) && meets(other, t)),
  );
}

function restoring(
  ts: number,
  restore: Restored,
  today: Patch,
  trails: Trails,
  snapshotOf: (id: string) => Snapshot,
): Effect[] {
  const { page, patch } = restore,
    lists = page === undefined || patch.pages !== undefined,
    touched = new Set(patch.touches.map(t => t.page ?? ""));
  const then = () => snapshotOf(restore.id).texts,
    brought = (path: string) => (page === undefined ? isText(path) : pageAt(path) === page);
  const orderOn = (book: Book) => {
    const here = pagesOn(book).map(doc => doc.file),
      list = orderIn(then());
    return page === undefined
      ? list
      : pageIn(book, page)
        ? here
        : placed(
            here,
            list,
            list.find(file => pageName(file) === page)!,
            "",
          ).map(p => p.file);
  };
  const put = (
    deck: Deck,
    keys: ReadonlySet<string>,
    alone?: Book,
    over: readonly Touch[] = [],
  ) => {
    const { book } = deck,
      here = new Map(book),
      held = (one: Lent) => keys.has(keyLent(one));
    laid(book, then(), keys, orderOn(book));
    for (const side of ["lent", "taken"] as const)
      deck[side] = [
        ...deck[side].filter(one => !held(one)),
        ...snapshotOf(restore.id)[side].filter(held),
      ];
    for (const key of keys) {
      const [was, now, own] = [here, book, alone].map(side => side?.get(key)),
        late = was && own ? changedIn(own, was) : [];
      if (!was || !now || !(late.length || over.length)) continue;
      const turned = own ? changedIn(own, now) : [],
        met = (list: readonly Touch[], t: Touch) => list.some(other => meets(other, t));
      touch(
        book,
        changedIn(now, was).filter(t => met(over, t) || (met(late, t) && !met(turned, t))),
        quiet,
      );
    }
  };
  const uncover = (
    book: Book,
    side: "under" | "made",
    key: string,
    held: (t: Touch) => boolean = () => true,
  ) => {
    const { covered } = snapshotOf(restore.id),
      [here, there] = [book.get(key), covered?.[side].get(key)];
    const places = covered?.places.filter(t => (t.page ?? "") === key && held(t)) ?? [];
    if (here && there && places.length)
      touch(
        book,
        changedIn(here, there).filter(t => places.some(other => meets(other, t))),
        quiet,
      );
    return places.length > 0;
  };
  const changed = (t: Touch) => patch.touches.some(other => meets(other, t));
  const whole: Effect = {
    ts,
    lists: false,
    firm: true,
    run: ({ book }, forward) => {
      const keys = keysOf(then(), Object.keys(then()).filter(brought)).filter(
        key => !touched.has(key),
      );
      return keys.map(key => uncover(book, forward ? "under" : "made", key)).includes(true);
    },
  };
  const beside: Effect = {
    ts,
    lists,
    run: (deck, forward, alone) => {
      if (!forward) throw new Conflict("");
      const { book, texts } = deck,
        files = Object.keys(then()).filter(brought),
        keys = new Set(keysOf(then(), files));
      const swept = (path: string) =>
        brought(path) &&
        (page === undefined || isPage(path) || isRecord(path) || keys.has(keyInHistory(path)));
      put(
        deck,
        (page === undefined ? keys.union(new Set(book.keys())) : keys).difference(touched),
        alone,
      );
      deck.texts = Object.fromEntries([
        ...Object.entries(texts).filter(([path]) => !swept(path)),
        ...files.map(path => [path, then()[path]!] as const),
      ]);
    },
  };
  return [
    beside,
    whole,
    ...[...touched].map((key): Effect => {
      let over: Touch[] = [];
      return {
        ts,
        lists,
        firm: true,
        force: deck => put(deck, new Set([key])),
        run: (deck, forward, alone) => {
          const { book, lent } = deck;
          if (!forward) {
            const back = inverse({
                touches: today.touches.filter((_, k) => over.includes(patch.touches[k]!)),
                cuts: [],
              }).touches,
              out = back.filter(takesOut);
            const [given, here] = [
              out.length ? bookFrom(snapshotOf(restore.id).real).get(key) : undefined,
              book.get(key),
            ];
            if (
              given &&
              here &&
              reordered(given, here).some(t =>
                out.some(other => other.layout === t.layout && other.step.lang === t.step.lang),
              )
            )
              throw new Conflict("");
            touch(book, back, quiet, trails);
            return void uncover(book, "made", key, changed);
          }
          const here = book.get(key),
            { theirs } = snapshotOf(restore.id);
          let tries = copied(new Map(here ? [[key, here]] : []));
          over = patch.touches.filter(t => {
            if (!here || (t.page ?? "") !== key || theirs.some(other => meets(other, t)))
              return false;
            const turned = (taken: readonly Lent[]) =>
              tried(copied(tries), made => {
                asShown(made, taken);
                touch(made, [t], quiet, trails);
              });
            const next = turned([]) ?? claimed(lent, other => near(other, t), turned);
            if (next) tries = next;
            return !next;
          });
          put(deck, new Set([key]), alone, over);
          return uncover(book, "under", key, changed) || over.length > 0;
        },
      };
    }),
  ];
}

function unrestored(root: string, deck: Deck, { id, patch }: Restored, forward: boolean): void {
  const { book } = deck,
    files = swapsOf(patch, forward),
    paths = files.map(f => f.path),
    now = textsIn(root, id);
  const moved = new Set(paths.filter(isPage).map(pageName)),
    was = laidOver(
      root,
      Object.fromEntries(
        Object.entries(now).filter(([path]) => !isPage(path) || !moved.has(pageName(path))),
      ),
      swapsOf(patch, true),
    );
  const then = forward ? was : now;
  patched(book, forward ? inverse(patch) : patch, undefined, usesIn(then));
  laid(
    book,
    then,
    new Set([was, now].flatMap(texts => keysOf(texts, paths))),
    files.some(listed) ? orderIn(then) : pagesOn(book).map(doc => doc.file),
  );
  deck.texts = laidOver(root, deck.texts, files);
}

function filesTaken(root: string, deck: Deck, { take }: Change, forward: boolean): void {
  const files = take ? swapsOf(take.patch, !forward) : [];
  if (!files.length) return;
  const { book, texts } = deck,
    paths = files.map(f => f.path),
    then = laidOver(root, texts, files);
  laid(
    book,
    then,
    new Set([texts, then].flatMap(side => keysOf(side, paths))),
    files.some(listed) ? orderIn(then) : pagesOn(book).map(doc => doc.file),
  );
  deck.texts = then;
}

function copiedPage(
  { body, of, variants }: NonNullable<Change["pages"]>,
  alone?: Book,
): { body: string; variants?: Bodies } {
  const source = alone && of !== undefined ? pageIn(alone, of) : undefined;
  if (!alone || !source) return { body: body!, ...(variants ? { variants } : {}) };
  const words = (doc: Doc) => wordsIn({ ...doc, raw: unmarked(doc.raw) }),
    asides = [...alone.values()].filter(doc => variantIn(doc.file)?.page === of);
  return {
    body: words(source),
    ...(asides.length
      ? {
          variants: {
            use: variantOf(source),
            bodies: Object.fromEntries(asides.map(doc => [String(variantOf(doc)), words(doc)])),
          },
        }
      : {}),
  };
}

function replay(book: Book, c: Change, forward: boolean, trails?: Trails, alone?: Book): void {
  const deck = book.get("")!,
    pages = [...book.values()].filter(d => d !== deck);
  const patch = patchIn(c);
  if (patch) return patched(book, forward ? patch : inverse(patch), trails);
  if (c.rename) {
    const [was, now] = forward ? [c.rename.was, c.layout!] : [c.layout!, c.rename.was];
    renameIn([deck, ...pages], was, now, c.rename.from, forward, null);
    return;
  }
  if (c.sheet)
    return rewindSheet(
      deck,
      pages,
      forward && alone
        ? { ...c, sheet: { ...c.sheet, body: copiedSheet(book, c.sheet, alone) } }
        : c,
      forward,
      "",
    );
  if (c.pages) {
    const marks: Patch = { touches: c.pages.marks ?? [], cuts: [] };
    touch(book, (forward ? marks : inverse(marks)).touches, quiet, trails);
    if (c.pages.body !== undefined) {
      const name = pageName(c.file);
      if ((c.op !== "page-del") === forward) {
        const { body, variants } = copiedPage(c.pages, forward ? alone : undefined);
        addPage(book, c.file, body, variants);
      } else
        for (const doc of book.values())
          if (doc.key && pageOf(doc.file) === name) book.delete(doc.key);
    }
    const want = forward ? c.pages.after : c.pages.before,
      moved = c.pages.moved ?? [pageName(c.file)],
      here = pagesOn(book)
        .map(doc => doc.file)
        .filter(file => !moved.includes(pageName(file)));
    return arranged(
      book,
      want
        .filter(file => moved.includes(pageName(file)))
        .reduce((list, file) => placed(list, want, file, "").map(p => p.file), here),
    );
  }
  if (c.variants) return turnVariant(book, c, forward, alone);
  apply(docOf(book, c), c.block, structuredClone(c.steps), forward, quiet, trails);
}

function docOf(book: Book, c: Change): Doc {
  const doc = docFor(book, {
    ...(c.file === DECK_FILE ? {} : { page: keyInHistory(c.file) }),
    block: c.block,
    step: c.steps[0] ?? { lang: c.lang },
  });
  if (!doc) throw new Conflict("");
  return { ...doc, part: partOf({ ...c, file: doc.file }) };
}

function forced(book: Book, c: Change, forward: boolean): void {
  if (!c.steps.length) return;
  const doc = docOf(book, c),
    steps = forward
      ? c.steps
      : inverse({ touches: c.steps.map(step => ({ block: c.block, step })), cuts: [] }).touches.map(
          t => t.step,
        );
  for (const step of steps) {
    const next = onTop(doc, c.block, step);
    if (next.old !== undefined || next.new !== undefined) apply(doc, c.block, [next], true, quiet);
  }
}

const listsPages = (c: Change) =>
  (c.pages ?? patchIn(c)?.pages) !== undefined || c.take?.patch.files?.some(listed) === true;

function relaid(one: Lent, was: string, now: string): Lent {
  if (!isDoc(one)) return renamed(one, was, now);
  return one.raw.layout === was ? { ...one, raw: { ...one.raw, layout: now } } : one;
}

const asTouch = (one: Lent): Touch => (isDoc(one) ? wholeTouch({ page: one.key }, one.raw) : one);

function lending(
  c: Change,
  shown: Step[],
  typed: readonly Touch[],
  trails: Trails,
): Effect["lend"] {
  const { rename, sheet, pages, variants } = c;
  if (rename) {
    const all = (list: readonly Lent[]) => list.map(one => relaid(one, rename.was, c.layout!));
    return ({ lent }, { taken }) => ({ lent: all(lent), taken: all(taken) });
  }
  if ((pages?.of ?? sheet?.of ?? variants?.from ?? c.copied) === undefined) return undefined;
  return ({ book, lent }, now) => {
    const real = tried(copied(book), made => replay(made, { ...c, steps: shown }, true, trails));
    const older = lent.filter(
      one => isDoc(one) || (book.has(keyLent(one)) && !(sheet && one.layout === c.layout)),
    );
    return {
      lent: [
        ...older,
        ...[...(real ?? [])].flatMap(([key, doc]): Lent[] =>
          now.book.has(key) ? changedIn(now.book.get(key)!, doc) : [asideFrom(doc)],
        ),
      ],
      taken: [
        ...now.taken.filter(one => isDoc(one) || !(sheet && one.layout === c.layout)),
        ...typed,
        ...copiedOver(now.taken.map(asTouch), { ...c, steps: shown }),
      ],
    };
  };
}

function reaches(c: Change): Effect["over"] {
  const touched = touchesIn(c),
    seats =
      c.variants && !fileless(c.op)
        ? [c.variants.n, c.variants.from ?? c.variants.n].map(n => keyOf(pageOf(c.file), n))
        : [];
  return lent =>
    touched.some(t => near(lent, t)) ||
    (isDoc(lent) ? seats.includes(lent.key) : c.op === "layout-del" && lent.layout === c.layout);
}

function byUser(
  root: string,
  was: History,
  now: Pick<History, "applied">,
  since: number,
  at: (c: Change) => number,
  theirs: ReadonlySet<string>,
  snapshotOf: (id: string) => Snapshot,
  then: (moment: number) => Book | undefined,
): Effect[] {
  const key = (c: Change) => (JOINABLE.includes(c.op) ? c.id + JSON.stringify(c.steps) : c.id);
  const before = new Set(was.applied.map(key)),
    after = new Set(now.applied.map(key)),
    trails = trailsIn(now.applied);
  const undone: Effect[] = [];
  let left = was.applied;
  for (const c of was.applied.toReversed()) {
    if (after.has(key(c))) continue;
    const { change, rest } = takeOut(
      left,
      left.findIndex(x => x.id === c.id),
    );
    left = rest;
    const { restore } = change,
      lists = listsPages(change) || restore?.patch.files?.some(listed) === true;
    undone.push({
      ts: since,
      lists,
      run: (deck, forward) => {
        if (restore) return unrestored(root, deck, restore, forward);
        replay(deck.book, change, !forward);
        filesTaken(root, deck, change, !forward);
      },
      force: ({ book }) => forced(book, change, false),
    });
  }
  return [
    ...undone,
    ...now.applied.flatMap((c, k): Effect[] => {
      if (before.has(key(c)) || theirs.has(c.id)) return [];
      const { change } = takeOut(now.applied, k),
        ts = Math.max(since, at(c));
      if (c.restore)
        return restoring(ts, c.restore, change.restore!.patch, trails(c.id), snapshotOf);
      const { own: steps, shown, typed } = recopied(c, then),
        own = { ...c, steps };
      return [
        {
          ts,
          lists: listsPages(c),
          run: (deck, forward, alone) => {
            replay(deck.book, forward ? own : change, forward, trails(c.id), alone);
            filesTaken(root, deck, change, forward);
          },
          force: ({ book }) => forced(book, own, true),
          over: reaches(c),
          lend: lending(own, shown, typed, trails(c.id)),
        },
      ];
    }),
  ];
}

function tried<T>(next: T, run: (next: T) => void): T | null {
  try {
    run(next);
    return next;
  } catch (e) {
    if (!(e instanceof Conflict || e instanceof BrokenFile || e instanceof ArchiveError)) throw e;
    return null;
  }
}

const again = ({ book, ...deck }: Deck): Deck => ({ ...deck, book: copied(book) });

function byItself(alone: Deck, { run, force, firm }: Effect): Deck {
  return (
    (firm ? null : tried(again(alone), deck => run(deck, true, alone.book))) ??
    tried(again(alone), deck => force?.(deck)) ??
    alone
  );
}

function without(
  effects: readonly Effect[],
  first: Deck,
  last: Deck,
): { before: Deck; after: Deck; alone: Deck } {
  let [before, after, alone] = [first, last, first];
  const late: Effect[] = [];
  for (const effect of effects) {
    let rest: boolean | void = true;
    const run = (taken: readonly Lent[]) =>
      tried<Deck>(
        {
          ...again(before),
          lent: before.lent.filter(t => !taken.includes(t)),
          taken: [...before.taken, ...taken],
        },
        deck => {
          asShown(deck.book, taken);
          rest = effect.run(deck, true, alone.book);
        },
      );
    const clean = run([]),
      next = clean ?? claimed(before.lent, effect.over, run);
    if (next && effect.lend) Object.assign(next, effect.lend(before, next));
    alone = before === alone && clean && !rest ? clean : byItself(alone, effect);
    before = next ?? before;
    if (rest) late.unshift(effect);
  }
  const stuck: Effect[] = [];
  for (const effect of late) {
    const next = tried(again(after), deck => effect.run(deck, false, alone.book));
    if (next) after = next;
    else if (effect.force) stuck.push(effect);
  }
  return stuck.length
    ? without(
        effects.map(effect => (stuck.includes(effect) ? pressed(effect) : effect)),
        first,
        last,
      )
    : { before, after, alone };
}

function pressed({ force, firm: _, ...effect }: Effect): Effect {
  return {
    ...effect,
    run: (deck, forward) => {
      if (!forward) throw new Conflict("");
      force!(deck);
    },
  };
}

function changedIn(was: Doc, now: Doc): Touch[] {
  if (isDeepStrictEqual(was.raw, now.raw)) return [];
  const page = was.key || undefined,
    langs = [...new Set([...was.langs, ...now.langs])];
  const own = (list: Touch[]) =>
    variantIn(was.file) || variantIn(now.file)
      ? list.filter(t => t.block !== PAGE || t.step.lang || !isShared(t.step.key))
      : list;
  const touches = touchesOf(page, was.raw, now.raw, langs),
    key = page ?? "";
  const made = tried(copied(new Map([[key, { ...was, langs }]])), book =>
    touch(book, touches, quiet),
  );
  return made && isDeepStrictEqual(made.get(key)!.raw, now.raw)
    ? own(touches)
    : own(wholeKeys(page, was.raw, now.raw));
}

function turnedPages(was: Book, now: Book, original: Book, moved: boolean): Patch["pages"] {
  const files = (book: Book) => pagesOn(book).map(d => d.file);
  const after = files(now),
    names = after.map(pageName),
    before = moved ? numberedPages(files(was)) : files(original);
  if (isDeepStrictEqual(moved ? before.map(pageName) : before, moved ? names : after))
    return undefined;
  const bodies = (book: Book, other: Book) =>
    pagesOn(book).flatMap(doc =>
      pageIn(other, pageName(doc.file))
        ? []
        : [[pageName(doc.file), patchForge(doc.text, doc.raw)]],
    );
  return { before, after, bodies: Object.fromEntries([...bodies(was, now), ...bodies(now, was)]) };
}

function resettled(was: Doc, now: Doc): Touch[] {
  if (variantOf(was) === variantOf(now)) return [];
  const settings = ({ raw }: Doc) =>
    Object.fromEntries(Object.entries(raw).filter(([key]) => isShared(key)));
  return wholeKeys(keyOf(pageName(now.file), 1), settings(was), settings(now));
}

type Side = Omit<Deck, keyof Carried> & { disk: Book };

function variedIn(
  was: Side,
  now: Side,
  busy: ReadonlySet<string>,
): { variants: Varied[]; strays: string[] } {
  const pages = new Set(
    [was, now].flatMap(side => pagesOn(side.book).map(doc => pageName(doc.file))),
  );
  const files = new Set([was, now].flatMap(side => Object.keys(side.texts))),
    hidden = ({ disk, texts }: Side, file: string) =>
      file in texts && ![...disk.values()].some(doc => doc.file === file);
  const unread = new Set(
    [...files].filter(
      file =>
        variantIn(file) &&
        was.texts[file] !== now.texts[file] &&
        (hidden(was, file) || hidden(now, file)),
    ),
  );
  const loose = [was, now].flatMap((side, k) =>
    [...side.book.values()]
      .filter(
        doc =>
          variantIn(doc.file) &&
          !pages.has(pageOf(doc.file)) &&
          ![was, now][1 - k]!.book.has(doc.key),
      )
      .map(doc => doc.file),
  );
  const variants = [...pages].flatMap((page): Varied[] => {
    if (busy.has(page)) return [];
    const [a, b] = [pageIn(was.book, page), pageIn(now.book, page)];
    const held = ({ book }: Side) =>
      new Map(
        [...book.values()]
          .filter(
            doc =>
              doc.key &&
              pageOf(doc.file) === page &&
              ((a && b) || variantIn(doc.file)) &&
              !unread.has(doc.file),
          )
          .map(doc => [variantOf(doc), doc]),
      );
    const [had, has] = [held(was), held(now)],
      bodies = (one: Map<number, Doc>, other: Map<number, Doc>) =>
        Object.fromEntries(
          [...one].flatMap(([n, doc]) =>
            other.has(n) ? [] : [[String(n), patchForge(doc.text, doc.raw)]],
          ),
        );
    const use = (seat: Doc | undefined, { disk, texts }: Side) =>
      seat ? variantOf(seat) : pageIn(disk, page) ? 1 : usesIn(texts)(page);
    const [from, to, old, made] = [use(a, was), use(b, now), bodies(had, has), bodies(has, had)];
    return from !== to ||
      (!(a && b) && to !== 1) ||
      Object.keys(old).length ||
      Object.keys(made).length
      ? [{ page, from, to, old, new: made }]
      : [];
  });
  return { variants, strays: [...new Set([...unread, ...loose])] };
}

export function worked(
  root: string,
  before: Texts,
  now: Texts,
  since: string,
  finished: readonly Finished[],
  busy: ReadonlySet<string>,
  by?: string,
  kept: Records = { of: () => undefined, beside: () => [] },
): {
  patch: Patch;
  variants: Varied[];
  own: string[];
  seen: Seen;
  taken: Touch[];
  left: string[];
} {
  const first = bookFrom(before),
    last = bookFrom(now),
    [then, history] = [historyIn(before[HISTORY]), historyIn(now[HISTORY])];
  const earlier = new Set(then.applied.map(c => c.id)),
    others = finished.flatMap(f => f.own ?? []);
  const ownIn = (applied: readonly Change[]) =>
      applied
        .filter(
          c =>
            c.variants &&
            c.by === by &&
            !earlier.has(c.id) &&
            !others.includes(c.id) &&
            !busy.has(pageName(c.file)),
        )
        .map(c => c.id),
    own = ownIn(history.applied);
  const done = finished.map((f): Effect => ({
    ts: Date.parse(f.ts),
    lists: f.patch.pages !== undefined,
    run: ({ book }, forward) => patched(book, forward ? f.patch : inverse(f.patch)),
    force: ({ book }) => {
      const touches = f.patch.touches.map(t => ({ ...t, copy: true as const }));
      patched(book, loosened(copied(book), { ...f.patch, touches }));
    },
  }));
  const snapshots = new Map<string, Snapshot>();
  const moments = new Map<string, Book>();
  const aloneAt = (moment: number, applied: readonly Change[]): Book | undefined => {
    if (moment < Date.parse(since)) return undefined;
    const [last = { ts: since, applied: then.applied }, next] = kept.beside(moment),
      known = new Set(last.applied.map(c => c.id));
    const fresh = new Map(
      [...applied, ...(next?.applied ?? [])]
        .filter(c => !known.has(c.id) && bornAt(c) >= Date.parse(last.ts))
        .map(c => [c.id, c]),
    );
    const made = [
        ...last.applied,
        ...[...fresh.values()].sort((a, b) => bornAt(a) - bornAt(b)),
      ].filter(c => bornAt(c) < moment),
      key = JSON.stringify([made.map(c => [c.id, c.ts]), done.filter(e => e.ts <= moment).length]);
    if (!moments.has(key))
      moments.set(
        key,
        upTo(made, moment).reduce(byItself, { book: first, texts: before, ...NOTHING }).book,
      );
    return moments.get(key)!;
  };
  const upTo = (applied: Change[], end = Infinity): Effect[] => {
    const later = finished.flatMap(f =>
      f.seen
        ? [{ ts: Date.parse(f.ts), ids: new Set(addedSince(applied, f.seen).map(c => c.id)) }]
        : [],
    );
    const at = (c: Change) =>
      Math.max(
        Date.parse(c.ts),
        ...later.flatMap(({ ts, ids }) => (ids.has(c.id) ? [ts + JUST_AFTER] : [])),
      );
    return [
      ...byUser(
        root,
        then,
        { applied },
        Date.parse(since),
        at,
        new Set([...ownIn(applied), ...others]),
        snapshotOf,
        moment => aloneAt(moment, applied),
      ),
      ...done.filter(e => e.ts <= end),
    ].sort((a, b) => a.ts - b.ts);
  };
  const snapshotOf = (id: string): Snapshot => {
    const known = snapshots.get(id);
    if (known) return known;
    const real = textsIn(root, id),
      record = kept.of(id),
      made = {
        real,
        ...(record ? unworked(real, record) : { texts: real, theirs: [], ...NOTHING }),
      };
    snapshots.set(id, made);
    return made;
  };
  const unworked = (texts: Texts, { ts, applied }: Kept): Omit<Snapshot, "real"> => {
    const real = bookFrom(texts),
      {
        before: under,
        after: made,
        alone,
      } = without(
        upTo(applied, Date.parse(ts)),
        { book: first, texts: before, ...NOTHING },
        { book: real, texts, ...NOTHING },
      );
    const places = [...under.book].flatMap(([key, doc]) => {
      const [after, own] = [made.book.get(key), alone.book.get(key)],
        wrote = after && own ? changedIn(doc, own) : [];
      return wrote.length
        ? changedIn(doc, after!).filter(t => wrote.some(other => meets(other, t)))
        : [];
    });
    return {
      covered: { places, under: under.book, made: made.book },
      texts: textsOf(alone),
      lent: under.lent,
      taken: under.taken,
      theirs: [...alone.book].flatMap(([key, doc]) =>
        real.has(key) ? changedIn(doc, real.get(key)!) : [],
      ),
    };
  };
  const effects = upTo(history.applied);
  const {
    before: { book: was, texts: old, lent, taken },
    after: { book: is, texts: made },
  } = without(
    effects,
    { book: first, texts: before, ...NOTHING },
    { book: last, texts: now, ...NOTHING },
  );
  const stays = (page: string) =>
    (pageIn(was, page) !== undefined) === (pageIn(is, page) !== undefined);
  const shared = [...was.keys()].filter(
    name =>
      is.has(name) &&
      (stays(pageOf(is.get(name)!.file)) ||
        (variantIn(was.get(name)!.file) && variantIn(is.get(name)!.file))),
  );
  const { variants, strays } = variedIn(
    { book: was, disk: bookFrom(old), texts: old },
    { book: is, disk: bookFrom(made), texts: made },
    busy,
  );
  const reseated = variants
    .flatMap(({ page }) => [[pageIn(was, page), pageIn(is, page)]])
    .flatMap(([a, b]) => (a && b ? resettled(a, b) : []));
  const users = history.applied.filter(
    c => !earlier.has(c.id) && !own.includes(c.id) && !others.includes(c.id),
  );
  const pages = turnedPages(
    was,
    is,
    first,
    effects.some(e => e.lists),
  );
  const echoed = echoesIn(was, is, lent),
    pagesOf = (list: readonly Change[], op?: Change["op"]) =>
      new Set(list.flatMap(c => (op && c.op !== op ? [] : [pageOf(c.file)]))),
    twins = pagesOf(users, "page-copy").difference(
      pagesOf(history.applied.filter(c => own.includes(c.id))),
    );
  const making = woven(users, history.unmade),
    rootOf = rootsIn(making),
    written = finished.flatMap(f => wroteIn(f.patch)),
    inWork = (spot: { page?: string }) => busy.has(placeOfKey(spot.page ?? "").page);
  const varied = variants.flatMap(v =>
      !twins.has(v.page)
        ? [v]
        : inWork(rootOf({ page: v.page, block: PAGE }))
          ? []
          : [{ ...v, copy: true as const }],
    ),
    found = shared.flatMap(name => {
      const elsewhere = busy.has(pageOf(is.get(name)!.file));
      return changedIn(was.get(name)!, is.get(name)!).flatMap(t =>
        echoed(t) ? [{ ...t, copy: true as const }] : elsewhere ? [] : [t],
      );
    }),
    beside = { cuts: [], ...(pages ? { pages } : {}) },
    wrote = wroteIn({
      ...beside,
      touches: [...found, ...reseated],
      variants: varied,
    }).filter(t => !t.copy);
  const mine = ({ page, layout, block, step }: Touch): boolean => {
    const root = rootOf({ page, layout, block, lang: step.lang }),
      own = wroteAt(wrote, root, step);
    if (own === "same") return true;
    const theirs = wroteAt(written, root, step);
    return !inWork(root) && theirs !== "same" && (own === "other" || theirs === "none");
  };
  const touches: Touch[] = [...found.filter(t => !t.copy || mine(t)), ...reseated],
    names = new Set(touches.flatMap(t => (inWork(t) ? [] : [t.page])));
  const cuts = [...names].flatMap((page = "") => {
    const [a, b] = [first.get(page), last.get(page)];
    return a && b ? [cutIn(page, a.text, b.text)] : [];
  });
  const patch: Patch = { ...beside, touches, cuts };
  return {
    patch,
    variants: varied,
    own,
    seen: lastIn(history),
    taken: [
      ...taken.map(asTouch).filter(mine),
      ...copiesOf(wrote, making).filter(t => !touches.some(other => other.copy && meets(other, t))),
    ],
    left: [...(old[CONFIG_FILE] === made[CONFIG_FILE] ? [] : [CONFIG_FILE]), ...strays],
  };
}

function echoesIn(was: Book, is: Book, lent: readonly Lent[]): (t: Touch) => boolean {
  if (!lent.length) return () => false;
  const shown = copied(was),
    rest = new Map<string, Touch[]>();
  asShown(shown, lent);
  const restOn = (key: string) => {
    const [a, b] = [shown.get(key), is.get(key)];
    if (!rest.has(key)) rest.set(key, a && b ? changedIn(a, b) : []);
    return rest.get(key)!;
  };
  return t =>
    lent.some(one => near(one, t)) && !restOn(t.page ?? "").some(other => meets(other, t));
}

function onTop(doc: Doc, id: string, step: Step): Step {
  const block = id === PAGE ? doc.raw : blockIn(doc, step.lang, wholeId(step) ?? id);
  const node =
    step.key === undefined ? undefined : id === PAGE && step.lang ? doc.raw[step.lang] : block;
  const { old: _, ...rest } = step,
    old = step.key === undefined ? block : isRaw(node) ? node[step.key] : undefined;
  return { ...rest, ...(old === undefined ? {} : { old }) };
}

function copiedSheet(book: Book, { of, body }: Sheet, alone: Book): Raw {
  const source = of === undefined ? undefined : layoutMap(alone.get("")!)[of];
  if (!isRaw(source)) return body;
  const ids = idsIn(body),
    taken = new Set([
      ...ids,
      ...[...book.values()]
        .flatMap(doc =>
          doc.key
            ? doc.langs.map(l => ({ [l]: blocksOf(doc.raw, doc.part, l) }))
            : [doc.raw.master, ...Object.values(layoutMap(doc))],
        )
        .flatMap(idsIn),
    ]);
  const { from: _, ...copy } = renewed(
    source,
    taken,
    new Map(ids.map(id => [id.replace(/_\d+$/, ""), id])),
  );
  return body.from === undefined ? copy : { from: body.from, ...copy };
}
