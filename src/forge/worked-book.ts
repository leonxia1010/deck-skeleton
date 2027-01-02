import { ArchiveError } from "../deck/archive.ts";
import { BrokenFile, Conflict } from "../deck/error.ts";
import type { Texts } from "./paths.ts";
import {
  asideOf,
  type Bodies,
  isRecord,
  keyOf,
  pageOf,
  recordOf,
  type Uses,
  usesIn,
  variantFile,
  variantIn,
} from "./variants.ts";
import {
  type Book,
  bookOf,
  type Doc,
  pageIn,
  partOf,
  put,
  reseat,
  type Trails,
  variantOf,
  vary,
} from "./book.ts";
import { fileless } from "./lineup.ts";
import { pageName } from "../deck/names.ts";
import { touch } from "./turn.ts";
import { patchForge } from "./format.ts";
import type { Change } from "./history.ts";
import { numberedPages } from "./pages.ts";
import { type Patch, staysOn, type Touch } from "./patch.ts";

export type Lent = Touch | Doc;
export type Carried = { lent: readonly Lent[]; taken: readonly Lent[] };
export type Deck = Carried & { book: Book; texts: Texts };

export const quiet = () => "";

export const bookFrom = (texts: Texts) =>
  bookOf(new Map(Object.entries(texts).filter(([file]) => file.endsWith(".forge"))), usesIn(texts));
export const onPage = (doc: Doc) => doc.part.kind === "page" && !variantIn(doc.file);
export const pagesOn = (book: Book) => [...book.values()].filter(onPage);
export const copied = (book: Book): Book =>
  new Map([...book].map(([name, doc]) => [name, { ...doc, raw: structuredClone(doc.raw) }]));

export function tried<T>(next: T, run: (next: T) => void): T | null {
  try {
    run(next);
    return next;
  } catch (e) {
    if (!(e instanceof Conflict || e instanceof BrokenFile || e instanceof ArchiveError)) throw e;
    return null;
  }
}

export function arranged(book: Book, files: readonly string[]): void {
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

export function patched(book: Book, patch: Patch, trails?: Trails, uses: Uses = () => 1): void {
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

export function addPage(book: Book, file: string, text: string, variants?: Bodies): void {
  const name = pageName(file);
  put(book, file, keyOf(name, variants?.use ?? 1), text);
  for (const [n, body] of Object.entries(variants?.bodies ?? {}))
    put(book, variantFile(name, Number(n)), keyOf(name, Number(n)), body);
}

export const wordsIn = (doc: Doc) => patchForge(doc.text, doc.raw);

export function turnVariant(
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

export function laid(
  book: Book,
  then: Texts,
  keys: ReadonlySet<string>,
  order: readonly string[],
): void {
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

export function textsOf({ book, texts }: Deck): Texts {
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
