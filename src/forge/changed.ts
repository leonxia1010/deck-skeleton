import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError } from "../deck/archive.ts";
import { byCodePoint } from "../deck/chars.ts";
import { pageName } from "../deck/names.ts";
import { blobs } from "./archive.ts";
import { CONFIG_FILE, DECK_FILE, type Json, type Raw } from "./deck.ts";
import type { Item } from "./fitted.ts";
import { isPage, isText } from "./paths.ts";
import { folded, onDisk } from "./shelf.ts";
import { idsIn, onlyIn, PARTS, partsIn, type Place, placesOf, unplaced } from "./standing.ts";
import { filesUsed } from "./uses.ts";
import { pageOf, recordOf } from "./variants.ts";

export type Listing = ReadonlyMap<string, string>;
export type Changed = {
  pages: { name: string; number: number }[];
  added: string[];
  dropped: string[];
  whole: string[];
  idle: string[];
};
type Read = ReadonlyMap<string, Raw | null>;
type Parts = ReadonlyMap<Item, { node: Json; files: string[] }>;

const typed = (item: Item): string => item.replace(/^[^/]+/, kind => PARTS[kind]!);

function readAs(files: Listing, bytes: ReadonlyMap<string, Buffer>): Read {
  return new Map(
    [...files]
      .filter(([path]) => isText(path))
      .map(([path, id]) => {
        const words = bytes.get(id);
        return [path, words ? (JSON.parse(words.toString()) as Raw) : null];
      }),
  );
}

function stored(root: string, ids: Iterable<string>): Map<string, Buffer> {
  try {
    return blobs(root, ids);
  } catch (e) {
    if (!(e instanceof ArchiveError)) throw e;
    return new Map();
  }
}

function bothRead(root: string, then: Listing, now: Listing): [then: Read, now: Read] {
  const textIds = (files: Listing) =>
      [...files].flatMap(([path, id]) => (isText(path) ? [id] : [])),
    here = blobs(root, textIds(now)),
    gone = stored(
      root,
      textIds(then).filter(id => !here.has(id)),
    );
  return [readAs(then, new Map([...here, ...gone])), readAs(now, here)];
}

const placesIn = (read: Read): Place[] =>
  placesOf(
    [...read.keys()]
      .filter(isPage)
      .sort(byCodePoint)
      .map(file => ({ name: pageName(file), raw: read.get(file)! })),
  );

function bodiesOf(read: Read, page: string): Json {
  const record = recordOf(page);
  const own = [...read]
    .filter(([path, raw]) =>
      path === record ? raw?.use !== 1 : path.startsWith("pages/") && pageOf(path) === page,
    )
    .sort(([a], [b]) => byCodePoint(a, b));
  return own.map(([path, raw]) =>
    raw ? [isPage(path) ? "" : basename(path), unplaced(raw)] : null,
  );
}

function partsOf(read: Read): Parts | null {
  const deck = read.get(DECK_FILE);
  if (!deck) return null;
  const parts = partsIn(deck, read.get(CONFIG_FILE) ?? null);
  return new Map(parts.map(([item, node, files = []]) => [item, { node, files }]));
}

export function changedBetween(root: string, then: Listing, now: Listing): Changed {
  const [was, is] = bothRead(root, then, now),
    before = placesIn(was),
    after = placesIn(is),
    had = new Set(before.map(([page]) => page)),
    has = new Set(after.map(([page]) => page));
  const old = idsIn({ files: then }),
    fresh = idsIn({ files: now }),
    swapped = (path: string) => old(path) !== fresh(path);
  const shelf = onDisk(root),
    used = new Set<string>();
  const differ = (a: Json | undefined, b: Json | undefined, more: string[] = []) => {
    const files = [...filesUsed(shelf, b), ...more];
    for (const path of files) used.add(folded(path));
    return !isDeepStrictEqual(a, b) || files.some(swapped);
  };

  const names = [...has],
    changed = names.filter(name => differ(bodiesOf(was, name), bodiesOf(is, name)));
  const deckThen = partsOf(was),
    deckNow = partsOf(is)!,
    parts = [...new Set([...deckNow.keys(), ...(deckThen?.keys() ?? [])])]
      .sort((a, b) => Number(a === "settings") - Number(b === "settings"))
      .filter(item => {
        const part = deckNow.get(item);
        return differ(deckThen?.get(item)?.node, part?.node, part?.files);
      });
  const known = ![...was.values()].includes(null),
    shared = (places: Place[], others: Place[]) =>
      onlyIn(places, others).map(([page, section]) => (known ? [page, section] : page));
  return {
    pages: changed
      .filter(name => had.has(name))
      .map(name => ({ name, number: after.findIndex(([page]) => page === name) + 1 })),
    added: names.filter(name => !had.has(name)),
    dropped: [...had].filter(name => !has.has(name)),
    whole: [
      ...(isDeepStrictEqual(shared(before, after), shared(after, before)) ? [] : [typed("order")]),
      ...(deckThen ? parts.map(typed) : [typed("settings")]),
    ],
    idle: [...now.keys()].filter(path => !isText(path) && swapped(path) && !used.has(folded(path))),
  };
}
