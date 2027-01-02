import { isDeepStrictEqual } from "node:util";
import { pageName } from "../deck/names.ts";
import { type Carried, copied, type Deck, pagesOn, quiet, tried } from "./worked-book.ts";
import { patchForge } from "./format.ts";
import { numberedPages } from "./pages.ts";
import { PAGE, type Patch, type Touch, touchesOf, type Varied, wholeKeys } from "./patch.ts";
import { isShared, keyOf, pageOf, usesIn, variantIn } from "./variants.ts";
import { type Book, type Doc, pageIn, variantOf } from "./book.ts";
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

export function resettled(was: Doc, now: Doc): Touch[] {
  if (variantOf(was) === variantOf(now)) return [];
  const settings = ({ raw }: Doc) =>
    Object.fromEntries(Object.entries(raw).filter(([key]) => isShared(key)));
  return wholeKeys(keyOf(pageName(now.file), 1), settings(was), settings(now));
}

type Side = Omit<Deck, keyof Carried> & { disk: Book };

export function variedIn(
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
