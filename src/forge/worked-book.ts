import { ArchiveError } from "../deck/archive.ts";
import { BrokenFile, Conflict } from "../deck/error.ts";
import { type Book, bookOf, type Doc } from "./edit.ts";
import type { Texts } from "./paths.ts";
import { usesIn, variantIn } from "./variants.ts";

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
