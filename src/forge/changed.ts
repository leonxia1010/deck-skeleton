import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError } from "../deck/archive.ts";
import { inAssets } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import { pageName } from "../deck/names.ts";
import { blobs, isPage, isText } from "./archive.ts";
import { CONFIG_FILE, DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import { sectionName } from "./sections.ts";
import { filesUsed } from "./uses.ts";
import { isRecord, pageOf } from "./variants.ts";
import { folded, onDisk } from "./webfile.ts";

export type Listing = ReadonlyMap<string, string>;
export type Changed = {
  pages: { name: string; number: number }[];
  added: string[];
  dropped: string[];
  whole: string[];
  idle: string[];
};
type Read = ReadonlyMap<string, Raw | null>;
type Seat = { page: string; section: string | null };

const ORDER = "顺序",
  SETTINGS = "设置";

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
  const idsIn = (files: Listing) => [...files].flatMap(([path, id]) => (isText(path) ? [id] : [])),
    here = blobs(root, idsIn(now)),
    gone = stored(
      root,
      idsIn(then).filter(id => !here.has(id)),
    );
  return [readAs(then, new Map([...here, ...gone])), readAs(now, here)];
}

const byFolded = (files: Listing): Listing =>
  new Map([...files].map(([path, id]) => [folded(path), id]));

function seatsIn(read: Read): Seat[] {
  let section: string | null = null;
  return [...read.keys()]
    .filter(isPage)
    .sort(byCodePoint)
    .map(file => {
      section = sectionName(read.get(file)?.section) ?? section;
      return { page: pageName(file), section };
    });
}

const isPlain = (path: string, raw: Raw | null) => isRecord(path) && raw?.use === 1;

function bodiesOf(read: Read, page: string): Json {
  const own = [...read]
    .filter(
      ([path, raw]) => path.startsWith("pages/") && pageOf(path) === page && !isPlain(path, raw),
    )
    .sort(([a], [b]) => byCodePoint(a, b));
  return own.map(([path, raw]) => {
    if (!raw) return null;
    const { section: _, ...body } = raw;
    return [isPage(path) ? "" : basename(path), body];
  });
}

function wholeOf(read: Read): Map<string, Json> | null {
  const raw = read.get(DECK_FILE);
  if (!raw) return null;
  const {
      theme = null,
      st = null,
      styles = null,
      master = null,
      guides = null,
      layouts = null,
      ...rest
    } = raw,
    each = (what: string, all: Json) =>
      Object.entries(isRaw(all) ? all : {}).map(([name, one]): [string, Json] => [
        `${what}/${name}`,
        one,
      ]);
  return new Map<string, Json>([
    ["主题", [theme, st]],
    ["母版", master],
    ["参考线", guides],
    ...each("版式", layouts),
    ...each("样式", styles),
    [SETTINGS, [rest, read.get(CONFIG_FILE) ?? null]],
  ]);
}

function settingFiles({ favicon = null, pptx = null }: Raw): string[] {
  return [favicon, isRaw(pptx) ? (pptx.template ?? null) : null].filter(
    path => typeof path === "string" && inAssets(path),
  ) as string[];
}

export function changedBetween(root: string, then: Listing, now: Listing): Changed {
  const [was, is] = bothRead(root, then, now),
    before = seatsIn(was),
    after = seatsIn(is),
    had = new Set(before.map(({ page }) => page)),
    has = new Set(after.map(({ page }) => page));
  const old = byFolded(then),
    fresh = byFolded(now),
    swapped = (path: string) => old.get(folded(path)) !== fresh.get(folded(path));
  const shelf = onDisk(root),
    used = new Set<string>();
  const differ = (a: Json | undefined, b: Json | undefined, more: string[] = []) => {
    const files = [...filesUsed(shelf, b), ...more];
    for (const path of files) used.add(folded(path));
    return !isDeepStrictEqual(a, b) || files.some(swapped);
  };

  const names = [...has],
    changed = names.filter(name => differ(bodiesOf(was, name), bodiesOf(is, name)));
  const deckThen = wholeOf(was),
    deckNow = wholeOf(is)!,
    parts = [...new Set([...deckNow.keys(), ...(deckThen?.keys() ?? [])])]
      .sort((a, b) => Number(a === SETTINGS) - Number(b === SETTINGS))
      .filter(part =>
        differ(
          deckThen?.get(part),
          deckNow.get(part),
          part === SETTINGS ? settingFiles(is.get(CONFIG_FILE)!) : [],
        ),
      );
  const known = ![...was.values()].includes(null),
    shared = (seats: Seat[]) =>
      seats
        .filter(({ page }) => had.has(page) && has.has(page))
        .map(({ page, section }) => (known ? [page, section] : page));
  return {
    pages: changed
      .filter(name => had.has(name))
      .map(name => ({ name, number: after.findIndex(({ page }) => page === name) + 1 })),
    added: names.filter(name => !had.has(name)),
    dropped: [...had].filter(name => !has.has(name)),
    whole: [
      ...(isDeepStrictEqual(shared(before), shared(after)) ? [] : [ORDER]),
      ...(deckThen ? parts : [SETTINGS]),
    ],
    idle: [...now.keys()].filter(path => !isText(path) && swapped(path) && !used.has(folded(path))),
  };
}
