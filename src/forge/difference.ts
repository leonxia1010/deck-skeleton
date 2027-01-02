import { isDeepStrictEqual } from "node:util";
import { pageName } from "../deck/names.ts";
import { copied, pagesOn, quiet, tried } from "./worked-book.ts";
import { patchForge } from "./format.ts";
import { numberedPages } from "./pages.ts";
import { PAGE, type Patch, type Touch, touchesOf, wholeKeys } from "./patch.ts";
import { isShared, pageOf, variantIn } from "./variants.ts";
import { type Book, type Doc, pageIn } from "./book.ts";
import { touch } from "./turn.ts";

export function changedIn(was: Doc, now: Doc): Touch[] {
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

export function differenceOf(
  was: Book,
  now: Book,
  original = was,
  moved = false,
): Pick<Patch, "pages" | "touches"> {
  const pages = turnedPages(was, now, original, moved),
    stays = (page: string) =>
      (pageIn(was, page) !== undefined) === (pageIn(now, page) !== undefined);
  const shared = [...was].flatMap(([key, old]): [Doc, Doc][] => {
    const doc = now.get(key);
    return doc && (stays(pageOf(doc.file)) || (variantIn(old.file) && variantIn(doc.file)))
      ? [[old, doc]]
      : [];
  });
  return {
    ...(pages ? { pages } : {}),
    touches: shared.flatMap(([old, doc]) => changedIn(old, doc)),
  };
}
