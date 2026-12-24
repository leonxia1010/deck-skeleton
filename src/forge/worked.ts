import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict } from "../deck/pages.ts";
import { DECK_FILE, type Raw } from "./deck.ts";
import { apply, type Book, bookOf, type Change, type Doc, type History, historyIn, HISTORY, JOINABLE, parseRaw, partOf, patchIn, renameIn, rewindSheet, sourceTexts, touch } from "./edit.ts";
import { cutOf, inverse, type Patch, type Touch, touchesOf, wholeKeys } from "./patch.ts";

export type Texts = Record<string, string>;
export type Finished = { ts: string; patch: Patch };
type Effect = { ts: number; lists: boolean; config: boolean; run: (book: Book, forward: boolean) => void };

const quiet = () => "";

export function snapshot(root: string): Texts {
  const history = join(root, HISTORY), config = join(root, "deck.json");
  return {
    ...Object.fromEntries(sourceTexts(root)),
    ...(existsSync(history) ? { [HISTORY]: readFileSync(history, "utf8") } : {}),
    ...(existsSync(config) ? { "deck.json": readFileSync(config, "utf8") } : {}),
  };
}

const bookFrom = (texts: Texts) => bookOf(new Map(Object.entries(texts).filter(([file]) => file.endsWith(".forge"))));
const copied = (book: Book): Book => new Map([...book].map(([name, doc]) => [name, { ...doc, raw: structuredClone(doc.raw) }]));

function patched(book: Book, patch: Patch): void {
  touch(book, patch.touches, quiet);
  if (!patch.pages) return;
  const { before, after, bodies } = patch.pages, [was, now] = [before.map(pageName), after.map(pageName)];
  for (const name of was) if (!now.includes(name)) book.delete(name);
  for (const file of after) if (!was.includes(pageName(file))) addPage(book, file, bodies[pageName(file)]!);
}

function addPage(book: Book, file: string, text: string): void {
  book.set(pageName(file), { ...book.get("")!, file, part: partOf({ file }), text, raw: parseRaw(text, file) });
}

function replay(book: Book, c: Change, forward: boolean): void {
  const deck = book.get("")!, pages = [...book.values()].filter(d => d !== deck);
  const patch = patchIn(c);
  if (patch) return patched(book, forward ? patch : inverse(patch));
  if (c.rename) {
    const [was, now] = forward ? [c.rename.was, c.layout!] : [c.layout!, c.rename.was];
    renameIn([deck, ...pages], was, now, c.rename.from, forward, null);
    return;
  }
  if (c.sheet) return rewindSheet(deck, pages, c, forward, "");
  if (c.pages) {
    if (c.pages.body === undefined) return;
    if ((c.op !== "page-del") === forward) addPage(book, c.file, c.pages.body);
    else book.delete(pageName(c.file));
    return;
  }
  const doc = book.get(c.file === DECK_FILE ? "" : pageName(c.file));
  if (!doc) throw new Conflict("");
  apply({ ...doc, part: partOf(c) }, c.block, structuredClone(c.steps), forward, quiet);
}

function reach(c: Change): Pick<Effect, "lists" | "config"> {
  const patch = patchIn(c);
  return { lists: (c.pages ?? patch?.pages) !== undefined, config: patch?.files?.some(f => f.path === "deck.json") === true };
}

function byUser(was: History, now: History, since: number): Effect[] {
  const key = (c: Change) => (JOINABLE.includes(c.op) ? c.id + JSON.stringify(c.steps) : c.id);
  const before = new Set(was.applied.map(key)), after = new Set(now.applied.map(key));
  return [
    ...was.applied.filter(c => !after.has(key(c))).reverse().map((c): Effect => ({ ts: since, ...reach(c), run: (book, forward) => replay(book, c, !forward) })),
    ...now.applied.filter(c => !before.has(key(c))).map((c): Effect => ({ ts: Date.parse(c.ts), ...reach(c), run: (book, forward) => replay(book, c, forward) })),
  ];
}

function tried(book: Book, run: (book: Book) => void): Book | null {
  const next = copied(book);
  try {
    run(next);
    return next;
  } catch (e) {
    if (!(e instanceof Conflict || e instanceof BrokenFile)) throw e;
    return null;
  }
}

function without(effects: readonly Effect[], before: Book, after: Book): [Book, Book] {
  const late: Effect[] = [];
  for (const effect of effects) {
    const next = tried(before, book => effect.run(book, true));
    if (next) before = next;
    else late.unshift(effect);
  }
  for (const effect of late) after = tried(after, book => effect.run(book, false)) ?? after;
  return [before, after];
}

function changedIn(was: Doc, now: Doc): Touch[] {
  if (isDeepStrictEqual(was.raw, now.raw)) return [];
  const page = was.part.kind === "page" ? pageName(was.file) : undefined, langs = [...new Set([...was.langs, ...now.langs])];
  const touches = touchesOf(page, was.raw, now.raw, langs), key = page ?? "";
  const made = tried(new Map([[key, { ...was, langs }]]), book => touch(book, touches, quiet));
  return made && isDeepStrictEqual(made.get(key)!.raw, now.raw) ? touches : wholeKeys(page, was.raw, now.raw);
}

function turnedPages(was: Book, now: Book, original: Book, moved: boolean): Patch["pages"] {
  const files = (book: Book) => [...book.values()].filter(d => d.part.kind === "page").map(d => d.file);
  const after = files(now), names = after.map(pageName);
  const gone = [...was.keys()].filter(name => name && !now.has(name)), made = names.filter(name => !was.has(name));
  let before = files(original);
  if (moved) {
    before = after.filter(f => !made.includes(pageName(f)));
    const order = [...was.keys()];
    for (const name of gone) {
      const prev = order.slice(0, order.indexOf(name)).reverse().find(n => before.some(f => pageName(f) === n));
      before.splice(prev ? before.findIndex(f => pageName(f) === prev) + 1 : 0, 0, was.get(name)!.file);
    }
  }
  if (isDeepStrictEqual(before, after)) return undefined;
  return { before, after, bodies: Object.fromEntries([...gone.map(name => [name, was.get(name)!.text]), ...made.map(name => [name, now.get(name)!.text])]) };
}

export function worked(root: string, before: Texts, since: string, finished: readonly Finished[], busy: ReadonlySet<string>): { patch: Patch; left: string[] } {
  const now = snapshot(root), first = bookFrom(before), last = bookFrom(now);
  const user = byUser(historyIn(before[HISTORY]), historyIn(now[HISTORY]), Date.parse(since));
  const others = finished.map((f): Effect => ({ ts: Date.parse(f.ts), lists: f.patch.pages !== undefined, config: false, run: (book, forward) => patched(book, forward ? f.patch : inverse(f.patch)) }));
  const effects = [...user, ...others].sort((a, b) => a.ts - b.ts);
  const [was, is] = without(effects, first, last);
  const shared = [...was.keys()].filter(name => is.has(name) && !busy.has(name));
  const touches = shared.flatMap(name => changedIn(was.get(name)!, is.get(name)!));
  const names = new Set(touches.map(t => t.page));
  const cuts = [...names].flatMap(page => {
    const [a, b] = [first.get(page ?? ""), last.get(page ?? "")];
    return a && b ? [{ ...(page === undefined ? {} : { page }), cut: cutOf(a.text, b.text) }] : [];
  });
  const pages = turnedPages(was, is, first, effects.some(e => e.lists));
  return { patch: { touches, cuts, ...(pages ? { pages } : {}) }, left: before["deck.json"] === now["deck.json"] || user.some(e => e.config) ? [] : ["deck.json"] };
}
