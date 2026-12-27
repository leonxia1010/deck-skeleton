import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict } from "../deck/pages.ts";
import { DECK_FILE, type Raw } from "./deck.ts";
import { apply, type Book, bookOf, type Change, type Doc, docFor, type History, historyIn, HISTORY, JOINABLE, onTop, pageIn, parseRaw, partOf, patchIn, renameIn, rewindSheet, sourceTexts, takeOut, touch, type Trails, trailsIn } from "./edit.ts";
import { patchForge } from "./format.ts";
import { numberedPages } from "./pages.ts";
import { cutOf, inverse, PAGE, type Patch, type Touch, touchesOf, wholeKeys } from "./patch.ts";
import { type Bodies, isShared, keyInHistory, keyOf, pageOf, recordFiles, usesIn, variantFile, variantIn } from "./variants.ts";

export type Texts = Record<string, string>;
export type Finished = { ts: string; patch: Patch };
type Effect = { ts: number; lists: boolean; config: boolean; run: (book: Book, forward: boolean) => void; force?: (book: Book) => void };

const quiet = () => "";

export function snapshot(root: string): Texts {
  const history = join(root, HISTORY), config = join(root, "deck.json");
  return {
    ...Object.fromEntries(sourceTexts(root)),
    ...Object.fromEntries(recordFiles(root).map(file => [file, readFileSync(join(root, file), "utf8")])),
    ...(existsSync(history) ? { [HISTORY]: readFileSync(history, "utf8") } : {}),
    ...(existsSync(config) ? { "deck.json": readFileSync(config, "utf8") } : {}),
  };
}

const bookFrom = (texts: Texts) => bookOf(new Map(Object.entries(texts).filter(([file]) => file.endsWith(".forge"))), usesIn(texts));
const onPage = (doc: Doc) => doc.part.kind === "page" && !variantIn(doc.file);
const pagesOn = (book: Book) => [...book.values()].filter(onPage);
const copied = (book: Book): Book => new Map([...book].map(([name, doc]) => [name, { ...doc, raw: structuredClone(doc.raw) }]));

function arranged(book: Book, files: readonly string[]): void {
  const pages = new Map(pagesOn(book).map(doc => [pageName(doc.file), doc])), want = files.map(pageName).filter(name => pages.has(name)), here = [...pages.keys()], order = [...want];
  for (const [k, name] of here.entries()) {
    if (order.includes(name)) continue;
    order.splice(order.indexOf(here.slice(0, k).findLast(n => order.includes(n)) ?? "") + 1, 0, name);
  }
  const docs = [book.get("")!, ...order.map(name => pages.get(name)!), ...[...book.values()].filter(doc => variantIn(doc.file))];
  book.clear();
  for (const doc of docs) book.set(doc.key, doc);
}

function patched(book: Book, patch: Patch, trails?: Trails): void {
  touch(book, patch.touches, quiet, trails);
  if (!patch.pages) return;
  const { before, after, bodies } = patch.pages, [was, now] = [before.map(pageName), after.map(pageName)];
  for (const name of was) if (!now.includes(name)) book.delete(pageIn(book, name)?.key ?? name);
  for (const file of after) if (!was.includes(pageName(file))) addPage(book, file, bodies[pageName(file)]!);
  arranged(book, after);
}

function put(book: Book, file: string, key: string, text: string): void {
  book.set(key, { ...book.get("")!, file, key, part: partOf({ file }), text, raw: parseRaw(text, file) });
}

function addPage(book: Book, file: string, text: string, variants?: Bodies): void {
  const name = pageName(file);
  put(book, file, keyOf(name, variants?.use ?? 1), text);
  for (const [n, body] of Object.entries(variants?.bodies ?? {})) put(book, variantFile(name, Number(n)), keyOf(name, Number(n)), body);
}

function turnVariant(book: Book, { op, file, variants }: Change, forward: boolean): void {
  const page = pageName(file), { n, from, body } = variants!;
  if (op !== "variant-use") {
    const making = (op === "variant-add") === forward;
    if (making && book.has(keyOf(page, n))) throw new Conflict("");
    if (making) put(book, variantFile(page, n), keyOf(page, n), body!);
    else if (!book.delete(keyOf(page, n))) throw new Conflict("");
    return;
  }
  const [was, now] = forward ? [from!, n] : [n, from!], [old, next] = [book.get(keyOf(page, was)), book.get(keyOf(page, now))];
  if (!old || !next || !onPage(old)) throw new Conflict("");
  const seat = old.file, moved = (doc: Doc, to: string) => book.set(doc.key, { ...doc, file: to, part: partOf({ file: to }) });
  moved(old, variantFile(page, was));
  moved(next, seat);
}

function replay(book: Book, c: Change, forward: boolean, trails?: Trails): void {
  const deck = book.get("")!, pages = [...book.values()].filter(d => d !== deck);
  const patch = patchIn(c);
  if (patch) return patched(book, forward ? patch : inverse(patch), trails);
  if (c.rename) {
    const [was, now] = forward ? [c.rename.was, c.layout!] : [c.layout!, c.rename.was];
    renameIn([deck, ...pages], was, now, c.rename.from, forward, null);
    return;
  }
  if (c.sheet) return rewindSheet(deck, pages, c, forward, "");
  if (c.pages) {
    if (c.pages.body !== undefined) {
      const name = pageName(c.file);
      if ((c.op !== "page-del") === forward) addPage(book, c.file, c.pages.body, c.pages.variants);
      else for (const doc of [...book.values()]) if (doc.key && pageOf(doc.file) === name) book.delete(doc.key);
    }
    return arranged(book, forward ? c.pages.after : c.pages.before);
  }
  if (c.variants) return turnVariant(book, c, forward);
  apply(docOf(book, c), c.block, structuredClone(c.steps), forward, quiet, trails);
}

function docOf(book: Book, c: Change): Doc {
  const doc = docFor(book, { ...(c.file === DECK_FILE ? {} : { page: keyInHistory(c.file) }), block: c.block, step: c.steps[0] ?? { lang: c.lang } });
  if (!doc) throw new Conflict("");
  return { ...doc, part: partOf({ ...c, file: doc.file }) };
}

function forced(book: Book, c: Change, forward: boolean): void {
  if (!c.steps.length) return;
  const doc = docOf(book, c), steps = forward ? c.steps : inverse({ touches: c.steps.map(step => ({ block: c.block, step })), cuts: [] }).touches.map(t => t.step);
  for (const step of steps) apply(doc, c.block, [onTop(doc, c.block, step)], true, quiet);
}

function reach(c: Change): Pick<Effect, "lists" | "config"> {
  const patch = patchIn(c);
  return { lists: (c.pages ?? patch?.pages) !== undefined, config: patch?.files?.some(f => f.path === "deck.json") === true };
}

function byUser(was: History, now: History, since: number): Effect[] {
  const key = (c: Change) => (JOINABLE.includes(c.op) ? c.id + JSON.stringify(c.steps) : c.id);
  const before = new Set(was.applied.map(key)), after = new Set(now.applied.map(key)), trails = trailsIn(now.applied);
  const undone: Effect[] = [];
  let left = was.applied;
  for (const c of was.applied.toReversed()) {
    if (after.has(key(c))) continue;
    const { change, rest } = takeOut(left, left.findIndex(x => x.id === c.id));
    left = rest;
    undone.push({ ts: since, ...reach(c), run: (book, forward) => replay(book, change, !forward), force: book => forced(book, change, false) });
  }
  return [...undone, ...now.applied.flatMap((c, at): Effect[] => {
    if (before.has(key(c))) return [];
    const { change } = takeOut(now.applied, at);
    return [{ ts: Date.parse(c.ts), ...reach(c), run: (book, forward) => replay(book, forward ? c : change, forward, trails(c.id)), force: book => forced(book, c, true) }];
  })];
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
  const stuck: Effect[] = [];
  for (const effect of late) {
    const next = tried(after, book => effect.run(book, false));
    if (next) after = next;
    else stuck.unshift(effect);
  }
  for (const { force } of stuck) if (force) before = tried(before, force) ?? before;
  return [before, after];
}

function changedIn(was: Doc, now: Doc): Touch[] {
  if (isDeepStrictEqual(was.raw, now.raw)) return [];
  const page = was.key || undefined, langs = [...new Set([...was.langs, ...now.langs])];
  const own = (list: Touch[]) => (variantIn(now.file) ? list.filter(t => t.block !== PAGE || t.step.lang || !isShared(t.step.key)) : list);
  const touches = touchesOf(page, was.raw, now.raw, langs), key = page ?? "";
  const made = tried(new Map([[key, { ...was, langs }]]), book => touch(book, touches, quiet));
  return made && isDeepStrictEqual(made.get(key)!.raw, now.raw) ? own(touches) : own(wholeKeys(page, was.raw, now.raw));
}

function turnedPages(was: Book, now: Book, original: Book, moved: boolean): Patch["pages"] {
  const files = (book: Book) => pagesOn(book).map(d => d.file);
  const after = files(now), names = after.map(pageName), before = moved ? numberedPages(files(was)) : files(original);
  if (isDeepStrictEqual(moved ? before.map(pageName) : before, moved ? names : after)) return undefined;
  const bodies = (book: Book, other: Book) => pagesOn(book).flatMap(doc => (pageIn(other, pageName(doc.file)) ? [] : [[pageName(doc.file), patchForge(doc.text, doc.raw)]]));
  return { before, after, bodies: Object.fromEntries([...bodies(was, now), ...bodies(now, was)]) };
}

export function worked(before: Texts, now: Texts, since: string, finished: readonly Finished[], busy: ReadonlySet<string>): { patch: Patch; left: string[] } {
  const first = bookFrom(before), last = bookFrom(now);
  const user = byUser(historyIn(before[HISTORY]), historyIn(now[HISTORY]), Date.parse(since));
  const others = finished.map((f): Effect => ({ ts: Date.parse(f.ts), lists: f.patch.pages !== undefined, config: false, run: (book, forward) => patched(book, forward ? f.patch : inverse(f.patch)) }));
  const effects = [...user, ...others].sort((a, b) => a.ts - b.ts);
  const [was, is] = without(effects, first, last);
  const shared = [...was.keys()].filter(name => is.has(name) && !busy.has(pageOf(is.get(name)!.file)));
  const strays = [...is.values()].filter(doc => variantIn(doc.file) && !was.has(doc.key)).map(doc => doc.file);
  const touches = shared.flatMap(name => changedIn(was.get(name)!, is.get(name)!));
  const names = new Set(touches.map(t => t.page));
  const cuts = [...names].flatMap(page => {
    const [a, b] = [first.get(page ?? ""), last.get(page ?? "")];
    return a && b ? [{ ...(page === undefined ? {} : { page }), cut: cutOf(a.text, b.text) }] : [];
  });
  const pages = turnedPages(was, is, first, effects.some(e => e.lists));
  return { patch: { touches, cuts, ...(pages ? { pages } : {}) }, left: [...(before["deck.json"] === now["deck.json"] || user.some(e => e.config) ? [] : ["deck.json"]), ...strays] };
}
