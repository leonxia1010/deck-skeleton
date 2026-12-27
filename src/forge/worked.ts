import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError } from "../deck/archive.ts";
import { byCodePoint } from "../deck/chars.ts";
import { BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict } from "../deck/pages.ts";
import { isPage, isText, swappedIn, textsIn } from "./archive.ts";
import { DECK_FILE, type Raw } from "./deck.ts";
import { apply, type Book, bookOf, type Change, type Doc, docFor, type History, historyIn, HISTORY, JOINABLE, onTop, pageIn, parseRaw, partOf, patchIn, renameIn, reseat, rewindSheet, sourceTexts, takeOut, touch, type Trails, trailsIn, variantOf, vary } from "./edit.ts";
import { patchForge } from "./format.ts";
import { numberedPages } from "./pages.ts";
import { cutOf, type Files, inverse, PAGE, type Patch, staysOn, type Touch, touchesOf, type Varied, wholeKeys } from "./patch.ts";
import { asideOf, type Bodies, inUse, isShared, keyInHistory, keyOf, pageOf, recordFiles, type Uses, usesIn, variantFile, variantIn } from "./variants.ts";

export type Texts = Record<string, string>;
export type Finished = { ts: string; patch: Patch; own?: readonly string[] };
type Deck = { book: Book; texts: Texts };
type Effect = { ts: number; lists: boolean; run: (deck: Deck, forward: boolean) => void; force?: (deck: Deck) => void };
type Restored = NonNullable<Change["restore"]>;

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

function patched(book: Book, patch: Patch, trails?: Trails, uses: Uses = () => 1): void {
  touch(book, patch.touches, quiet, trails);
  const { before, after, bodies } = patch.pages ?? { before: [], after: [], bodies: {} }, [was, now] = [before.map(pageName), after.map(pageName)];
  for (const name of was) if (!now.includes(name)) book.delete(pageIn(book, name)?.key ?? name);
  for (const v of patch.variants ?? []) vary(book, v, staysOn(patch.pages, v.page));
  if (!patch.pages) return;
  for (const file of after) if (!was.includes(pageName(file))) addPage(book, file, bodies[pageName(file)]!, { use: patch.variants?.find(v => v.page === pageName(file))?.to ?? uses(pageName(file)), bodies: {} });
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
  reseat(book, page, now);
}

const swapsOf = ({ patch }: Restored, forward: boolean): Files => ((forward ? patch : inverse(patch)).files ?? []).filter(f => isText(f.path));
const listed = ({ path, old, new: now }: Files[number]) => isPage(path) && (old === null || now === null);

function laidOver(root: string, texts: Texts, files: Files): Texts {
  const given = new Set(files.map(f => f.path));
  return { ...Object.fromEntries(Object.entries(texts).filter(([file]) => !given.has(file))), ...Object.fromEntries([...swappedIn(root, files)].map(([path, { bytes }]) => [path, Buffer.from(bytes).toString()])) };
}

const pageAt = (path: string) => (isPage(path) ? pageName(path) : asideOf(path));

function refiled(book: Book, page: string, was: Texts, then: Texts, given: readonly Doc[], paths: readonly string[]): void {
  const seat = pageIn(book, page), held = [...book.values()].filter(doc => doc.key && pageOf(doc.file) === page);
  const used = seat && [...inUse(was, page), variantOf(seat)].find(n => book.has(keyOf(page, n)));
  const slots = new Map(held.map(doc => [variantOf(doc) === used ? page : variantFile(page, variantOf(doc)), doc])), slotOf = (path: string) => (isPage(path) ? page : path);
  for (const path of paths) slots.delete(slotOf(path));
  for (const doc of given) slots.set(slotOf(doc.file), doc);
  for (const doc of held) book.delete(doc.key);
  const seated = (doc: Doc, file: string, n: number) => book.set(keyOf(page, n), { ...doc, file, key: keyOf(page, n), part: partOf({ file }) });
  for (const [slot, doc] of slots) if (slot !== page) seated(doc, slot, variantIn(slot)!.n);
  const own = slots.get(page), home = given.find(doc => isPage(doc.file)) ?? seat;
  if (own && home) seated(own, home.file, usesIn(then)(page));
}

function turnFiles(root: string, deck: Deck, restore: Restored, forward: boolean): void {
  const { book } = deck, files = swapsOf(restore, forward), paths = files.map(f => f.path), order = pagesOn(book).map(doc => doc.file), kept = textsIn(root, restore.id);
  const was = laidOver(root, kept, swapsOf(restore, !forward)), then = laidOver(root, kept, files), given = [...bookFrom(then).values()].filter(doc => paths.includes(doc.file));
  for (const doc of given) if (!doc.key) book.set("", doc);
  for (const page of new Set(paths.flatMap(path => pageAt(path) ?? []))) refiled(book, page, was, then, given.filter(doc => pageAt(doc.file) === page), paths.filter(path => pageAt(path) === page));
  arranged(book, files.some(listed) ? Object.keys(then).filter(isPage).sort(byCodePoint) : order);
  deck.texts = laidOver(root, deck.texts, files);
}

function replay(book: Book, c: Change, forward: boolean, trails?: Trails, uses?: Uses): void {
  const deck = book.get("")!, pages = [...book.values()].filter(d => d !== deck);
  const patch = patchIn(c);
  if (patch) return patched(book, forward ? patch : inverse(patch), trails, uses);
  if (c.rename) {
    const [was, now] = forward ? [c.rename.was, c.layout!] : [c.layout!, c.rename.was];
    renameIn([deck, ...pages], was, now, c.rename.from, forward, null);
    return;
  }
  if (c.sheet) return rewindSheet(deck, pages, c, forward, "");
  if (c.pages) {
    const marks: Patch = { touches: c.pages.marks ?? [], cuts: [] };
    touch(book, (forward ? marks : inverse(marks)).touches, quiet, trails);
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

function effectsOf(root: string, c: Change, ts: number, run: (book: Book, forward: boolean, uses?: Uses) => void, force: (book: Book) => void): Effect[] {
  const { restore } = c, files = restore ? swapsOf(restore, true) : [], uses = restore && ((page: string) => usesIn(textsIn(root, restore.id))(page));
  return [
    ...(restore && files.length ? [{ ts, lists: files.some(listed), run: (deck: Deck, forward: boolean) => turnFiles(root, deck, restore, forward) }] : []),
    { ts, lists: (c.pages ?? patchIn(c)?.pages) !== undefined, run: ({ book }, forward) => run(book, forward, uses), force: ({ book }) => force(book) },
  ];
}

const reversed = (effect: Effect): Effect => ({ ...effect, run: (deck, forward) => effect.run(deck, !forward) });

function byUser(root: string, was: History, now: History, since: number, theirs: ReadonlySet<string>): Effect[] {
  const key = (c: Change) => (JOINABLE.includes(c.op) ? c.id + JSON.stringify(c.steps) : c.id);
  const before = new Set(was.applied.map(key)), after = new Set(now.applied.map(key)), trails = trailsIn(now.applied);
  const undone: Effect[] = [];
  let left = was.applied;
  for (const c of was.applied.toReversed()) {
    if (after.has(key(c))) continue;
    const { change, rest } = takeOut(left, left.findIndex(x => x.id === c.id));
    left = rest;
    undone.push(...effectsOf(root, change, since, (book, forward, uses) => replay(book, change, forward, undefined, uses), book => forced(book, change, false)).map(reversed).reverse());
  }
  return [...undone, ...now.applied.flatMap((c, at): Effect[] => {
    if (before.has(key(c)) || theirs.has(c.id)) return [];
    const { change } = takeOut(now.applied, at);
    return effectsOf(root, c, Date.parse(c.ts), (book, forward, uses) => replay(book, forward ? c : change, forward, trails(c.id), uses), book => forced(book, c, true));
  })];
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

const again = ({ book, texts }: Deck): Deck => ({ book: copied(book), texts });

function without(effects: readonly Effect[], before: Deck, after: Deck): [Deck, Deck] {
  const late: Effect[] = [];
  for (const effect of effects) {
    const next = tried(again(before), deck => effect.run(deck, true));
    if (next) before = next;
    else late.unshift(effect);
  }
  const stuck: Effect[] = [];
  for (const effect of late) {
    const next = tried(again(after), deck => effect.run(deck, false));
    if (next) after = next;
    else stuck.unshift(effect);
  }
  for (const { force } of stuck) if (force) before = tried(again(before), force) ?? before;
  return [before, after];
}

function changedIn(was: Doc, now: Doc): Touch[] {
  if (isDeepStrictEqual(was.raw, now.raw)) return [];
  const page = was.key || undefined, langs = [...new Set([...was.langs, ...now.langs])];
  const own = (list: Touch[]) => (variantIn(was.file) || variantIn(now.file) ? list.filter(t => t.block !== PAGE || t.step.lang || !isShared(t.step.key)) : list);
  const touches = touchesOf(page, was.raw, now.raw, langs), key = page ?? "";
  const made = tried(copied(new Map([[key, { ...was, langs }]])), book => touch(book, touches, quiet));
  return made && isDeepStrictEqual(made.get(key)!.raw, now.raw) ? own(touches) : own(wholeKeys(page, was.raw, now.raw));
}

function turnedPages(was: Book, now: Book, original: Book, moved: boolean): Patch["pages"] {
  const files = (book: Book) => pagesOn(book).map(d => d.file);
  const after = files(now), names = after.map(pageName), before = moved ? numberedPages(files(was)) : files(original);
  if (isDeepStrictEqual(moved ? before.map(pageName) : before, moved ? names : after)) return undefined;
  const bodies = (book: Book, other: Book) => pagesOn(book).flatMap(doc => (pageIn(other, pageName(doc.file)) ? [] : [[pageName(doc.file), patchForge(doc.text, doc.raw)]]));
  return { before, after, bodies: Object.fromEntries([...bodies(was, now), ...bodies(now, was)]) };
}

function resettled(was: Doc, now: Doc): Touch[] {
  if (variantOf(was) === variantOf(now)) return [];
  const settings = ({ raw }: Doc) => Object.fromEntries(Object.entries(raw).filter(([key]) => isShared(key)));
  return wholeKeys(keyOf(pageName(now.file), 1), settings(was), settings(now));
}

type Side = Deck & { disk: Book };

function variedIn(was: Side, now: Side, busy: ReadonlySet<string>): { variants: Varied[]; strays: string[] } {
  const pages = new Set([was, now].flatMap(side => pagesOn(side.book).map(doc => pageName(doc.file))));
  const files = new Set([was, now].flatMap(side => Object.keys(side.texts))), hidden = ({ disk, texts }: Side, file: string) => file in texts && ![...disk.values()].some(doc => doc.file === file);
  const unread = new Set([...files].filter(file => variantIn(file) && was.texts[file] !== now.texts[file] && (hidden(was, file) || hidden(now, file))));
  const loose = [was, now].flatMap((side, k) => [...side.book.values()].filter(doc => variantIn(doc.file) && !pages.has(pageOf(doc.file)) && ![was, now][1 - k]!.book.has(doc.key)).map(doc => doc.file));
  const variants = [...pages].flatMap((page): Varied[] => {
    if (busy.has(page)) return [];
    const [a, b] = [pageIn(was.book, page), pageIn(now.book, page)];
    const held = ({ book }: Side) => new Map([...book.values()].filter(doc => doc.key && pageOf(doc.file) === page && ((a && b) || variantIn(doc.file)) && !unread.has(doc.file)).map(doc => [variantOf(doc), doc]));
    const [had, has] = [held(was), held(now)], bodies = (one: Map<number, Doc>, other: Map<number, Doc>) => Object.fromEntries([...one].flatMap(([n, doc]) => (other.has(n) ? [] : [[String(n), patchForge(doc.text, doc.raw)]])));
    const use = (seat: Doc | undefined, { disk, texts }: Side) => (seat ? variantOf(seat) : pageIn(disk, page) ? 1 : usesIn(texts)(page));
    const [from, to, old, made] = [use(a, was), use(b, now), bodies(had, has), bodies(has, had)];
    return from !== to || (!(a && b) && to !== 1) || Object.keys(old).length || Object.keys(made).length ? [{ page, from, to, old, new: made }] : [];
  });
  return { variants, strays: [...unread, ...loose] };
}

export function worked(root: string, before: Texts, now: Texts, since: string, finished: readonly Finished[], busy: ReadonlySet<string>, by?: string): { patch: Patch; variants: Varied[]; own: string[]; left: string[] } {
  const first = bookFrom(before), last = bookFrom(now), [then, history] = [historyIn(before[HISTORY]), historyIn(now[HISTORY])];
  const earlier = new Set(then.applied.map(c => c.id)), others = finished.flatMap(f => f.own ?? []);
  const own = history.applied.filter(c => c.variants && c.by === by && !earlier.has(c.id) && !others.includes(c.id) && !busy.has(pageName(c.file))).map(c => c.id);
  const user = byUser(root, then, history, Date.parse(since), new Set([...own, ...others]));
  const done = finished.map((f): Effect => ({ ts: Date.parse(f.ts), lists: f.patch.pages !== undefined, run: ({ book }, forward) => patched(book, forward ? f.patch : inverse(f.patch)) }));
  const effects = [...user, ...done].sort((a, b) => a.ts - b.ts);
  const [{ book: was, texts: old }, { book: is, texts: made }] = without(effects, { book: first, texts: before }, { book: last, texts: now });
  const stays = (page: string) => (pageIn(was, page) !== undefined) === (pageIn(is, page) !== undefined);
  const shared = [...was.keys()].filter(name => is.has(name) && !busy.has(pageOf(is.get(name)!.file)) && (stays(pageOf(is.get(name)!.file)) || (variantIn(was.get(name)!.file) && variantIn(is.get(name)!.file))));
  const { variants, strays } = variedIn({ book: was, disk: bookFrom(old), texts: old }, { book: is, disk: bookFrom(made), texts: made }, busy);
  const reseated = variants.flatMap(({ page }) => [[pageIn(was, page), pageIn(is, page)]]).flatMap(([a, b]) => (a && b ? resettled(a, b) : []));
  const touches = [...shared.flatMap(name => changedIn(was.get(name)!, is.get(name)!)), ...reseated];
  const names = new Set(touches.map(t => t.page));
  const cuts = [...names].flatMap(page => {
    const [a, b] = [first.get(page ?? ""), last.get(page ?? "")];
    return a && b ? [{ ...(page === undefined ? {} : { page }), cut: cutOf(a.text, b.text) }] : [];
  });
  const pages = turnedPages(was, is, first, effects.some(e => e.lists));
  return { patch: { touches, cuts, ...(pages ? { pages } : {}) }, variants, own, left: [...(old["deck.json"] === made["deck.json"] ? [] : ["deck.json"]), ...strays] };
}
