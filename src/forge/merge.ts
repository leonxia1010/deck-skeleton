import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inAssets } from "../deck/assets.ts";
import { pageName } from "../deck/names.ts";
import { blobs, filesIn, putBlobs, textsIn, treeFrom } from "./archive.ts";
import { elsewhere, moved } from "./bring.ts";
import { CONFIG_FILE, DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import type { Change } from "./edit.ts";
import { patchForge } from "./format.ts";
import { idsWithin } from "./newblock.ts";
import { leftOver, namesUsed, numberedPages } from "./pages.ts";
import { remarked } from "./sections.ts";
import {
  alike,
  type Decision,
  iconsIn,
  idsIn,
  isPageItem,
  type Item,
  landsIn,
  lastTaken,
  listsIn,
  mapped,
  markedIn,
  nameIn,
  onlyIn,
  type Place,
  placesOf,
  rawIn,
  type Seat,
  seatsOf,
  type Src,
} from "./standing.ts";
import { filesUsed, named, ORIGINAL } from "./uses.ts";
import { align, recordOf, variantFile, variantIn } from "./variants.ts";
import { folded, onDisk, type Shelf } from "./webfile.ts";

export type Load = { entry: string; files: readonly (readonly [path: string, id: string])[] };
export type Prior = ReadonlyMap<string, { mine: string; blob: string }>;
type Brought = NonNullable<Decision["files"]>;
export type Chain = { ids: readonly string[]; told: readonly Change[] };
export type Planned = {
  tree: string;
  file: string;
  told: string[];
  came: Item[];
  more: Pick<Decision, "files" | "variants" | "placed" | "order">;
};
type Draft = {
  list: string[];
  texts: Map<string, string>;
  files: Map<string, string>;
  gone: Set<string>;
};
type Body = { text: string; raw: Raw; own: boolean };

const FOLDER = "pages/",
  EXT = ".forge",
  SHARED = ["theme", "st", "styles", "master", "guides", "layouts"];

export function srcNow(root: string, tree: string): Src {
  return { texts: textsIn(root, tree), files: filesIn(root, tree), shelf: onDisk(root) };
}

export function srcIn(root: string, tree: string, known = new Map<string, Uint8Array>()): Src {
  const files = filesIn(root, tree),
    idOf = idsIn({ files });
  const shelf: Shelf = {
    root: `/${tree}`,
    has: path => idOf(path) !== null,
    read: path => {
      const id = idOf(path);
      if (id !== null && !known.has(id)) known.set(id, blobs(root, [id]).get(id)!);
      return id === null ? new Uint8Array() : known.get(id)!;
    },
    stamp: path => idOf(path) ?? "",
    strays: () => false,
  };
  return { texts: textsIn(root, tree), files, shelf };
}

export function landingName({
  own,
  inBase,
  here,
  used,
  earlier,
}: {
  own: string;
  inBase: boolean;
  here: readonly string[];
  used: readonly string[];
  earlier: readonly string[];
}): string {
  const among = (names: readonly string[], name: string) => names.some(other => alike(other, name));
  if (inBase && !among(here, own)) return own;
  const last = earlier.findLast(name => !among(here, name));
  if (last !== undefined) return last;
  const taken = [...here, ...used];
  if (!among(taken, own)) return own;
  for (let n = 2; ; n++) if (!among(taken, `${own}-${n}`)) return `${own}-${n}`;
}

export function mixed<T>(
  his: ReadonlyMap<number, T>,
  own: ReadonlyMap<number, T>,
  were: ReadonlySet<number>,
): Map<number, T> {
  const out = new Map(his);
  for (const [number, body] of [...own].sort(([a], [b]) => a - b)) {
    if (were.has(number)) continue;
    let free = number;
    while (out.has(free)) free++;
    out.set(free, body);
  }
  return out;
}

export function brought(
  loads: readonly Load[],
  { files, shelf }: Pick<Src, "files" | "shelf">,
  busy: ReadonlySet<string>,
  last: Prior,
  base: ReadonlyMap<string, string>,
): { files: Map<string, string>; at: Map<string, string>; all: Brought } {
  const now = new Map([...files].map(([path, id]) => [folded(path), { path, id }])),
    others = new Set([...busy].map(folded)),
    started = idsIn({ files: base }),
    fresh = new Map<string, string>(),
    at = new Map<string, string>(),
    all: Brought = [];
  const free = (path: string) => !now.has(folded(path)) && !shelf.has(path);
  const land = (theirs: string, want: string, blob: string) => {
    const had = now.get(folded(want)),
      mine = had?.path ?? want;
    if (had?.id !== blob) {
      fresh.set(mine, blob);
      now.set(folded(mine), { path: mine, id: blob });
    }
    all.push({ theirs, mine, blob });
    return mine;
  };
  for (const { entry, files: set } of [...loads].sort((a, b) => b.files.length - a.files.length)) {
    const alone = set.length === 1,
      landed = last.get(entry)?.mine;
    const spots = (to: (path: string) => string) =>
      set.map(([path, id]) => ({ path, id, want: to(path) }));
    const takes = (to: (path: string) => string, swaps: boolean) =>
      spots(to).every(({ path, id, want }) => {
        const had = now.get(folded(want));
        if (!had) return free(want);
        if (!alone && had.path !== want) return false;
        return (
          had.id === id ||
          (swaps && !others.has(folded(want)) && had.id === (last.get(path)?.blob ?? started(path)))
        );
      });
    const holds = (to: (path: string) => string) =>
      spots(to).every(({ id, want }) => now.get(folded(want))?.id === id);
    const numbered = Array.from({ length: now.size + 1 }, (_, k) => elsewhere(entry, k + 2)),
      home = alone
        ? () => landed ?? entry
        : (numbered.find(to => to(entry) === landed) ?? ((path: string) => path));
    let to = takes(home, true) ? home : numbered.find(holds);
    for (let n = 2; !to; n++) if (takes(elsewhere(entry, n), false)) to = elsewhere(entry, n);
    for (const { path, id, want } of spots(to)) {
      const mine = land(path, want, id);
      if (path === entry) at.set(entry, mine);
    }
  }
  return { files: fresh, at, all };
}

function loadsIn(src: Src, raws: readonly Raw[]): Load[] {
  const idOf = idsIn(src),
    seen = new Set<string>();
  return raws.flatMap(named).flatMap(([key, entry]) => {
    if (seen.has(entry) || !inAssets(entry) || idOf(entry) === null) return [];
    seen.add(entry);
    const paths = key === ORIGINAL ? [entry] : filesUsed(src.shelf, { [key]: entry });
    return [
      {
        entry,
        files: paths.flatMap(path => {
          const id = idOf(path);
          return id === null ? [] : [[path, id] as const];
        }),
      },
    ];
  });
}

function usedBy({ texts, shelf }: Src, apart: ReadonlySet<string>, more: readonly Raw[]): string[] {
  return [
    ...[
      ...Object.keys(texts)
        .filter(file => !apart.has(file))
        .map(file => rawIn(texts[file]) ?? {}),
      ...more,
    ].flatMap(raw => filesUsed(shelf, raw)),
    ...(apart.has(CONFIG_FILE) ? [] : iconsIn(rawIn(texts[CONFIG_FILE]))),
  ];
}

const deckOf = ({ texts }: Pick<Src, "texts">): Raw => rawIn(texts[DECK_FILE]) ?? {};
const groupOf = (item: Item) =>
  item.startsWith("layout/") ? "layouts" : item.startsWith("style/") ? "styles" : null;
const within = (deck: Raw, group: string): Raw => {
  const all = deck[group];
  return isRaw(all) ? all : {};
};
const holds = (deck: Raw, item: Item): boolean =>
  Object.hasOwn(within(deck, groupOf(item)!), nameIn(item));

function given(to: Raw, from: Raw, owns: (key: string) => boolean): Raw {
  return Object.fromEntries([
    ...Object.entries(to).flatMap(([key, v]) =>
      !owns(key)
        ? [[key, v] as const]
        : Object.hasOwn(from, key)
          ? [[key, from[key]!] as const]
          : [],
    ),
    ...Object.entries(from).filter(([key]) => owns(key) && !Object.hasOwn(to, key)),
  ]);
}

export function withPart(to: Raw, from: Raw, item: Item): Raw {
  const group = groupOf(item);
  if (group) {
    const next = given(within(to, group), within(from, group), key => key === nameIn(item));
    return isRaw(to[group]) || Object.keys(next).length ? { ...to, [group]: next } : to;
  }
  return given(to, from, key =>
    item === "settings"
      ? !SHARED.includes(key)
      : item === "theme"
        ? key === "theme" || key === "st"
        : key === item,
  );
}
const withParts = (to: Raw, from: Raw, items: readonly Item[]): Raw =>
  items.reduce((raw, item) => withPart(raw, from, item), to);

const stylesIn = (node: Json): string[] =>
  Array.isArray(node)
    ? node.flatMap(stylesIn)
    : isRaw(node)
      ? Object.entries(node).flatMap(([key, v]) =>
          key === "st" && typeof v === "string"
            ? v
                .split(",")
                .map(word => word.trim())
                .filter(word => word.startsWith("@"))
                .map(word => word.slice(1).trim())
            : stylesIn(v),
        )
      : [];

export function needsOf(deck: Raw, parts: readonly Raw[]): Item[] {
  const layouts = parts
      .flatMap(({ layout }) => (typeof layout === "string" ? [layout] : []))
      .filter(name => holds(deck, `layout/${name}`)),
    styles = stylesIn([...parts, ...layouts.map(name => within(deck, "layouts")[name]!)]).filter(
      name => holds(deck, `style/${name}`),
    );
  return [
    ...new Set([
      ...layouts.map((name): Item => `layout/${name}`),
      ...styles.map((name): Item => `style/${name}`),
    ]),
  ];
}

export function usedIn(src: Src, item: Item): Item[] {
  const deck = deckOf(src),
    seat = seatsOf(src).find(one => isPageItem(item) && alike(one.name, nameIn(item)));
  return needsOf(
    deck,
    isPageItem(item)
      ? [...bodiesOf(src, nameIn(item), seat, false).bodies.values()].map(body => body.raw)
      : [withPart({}, deck, item)],
  );
}

function bound(layer: Raw, own: Json | undefined, known: boolean, imported: boolean): Raw {
  if (isRaw(own))
    return own.from === undefined || layer.from !== undefined
      ? layer
      : { from: own.from, ...layer };
  if (known) return layer;
  const { from: _, ...rest } = layer;
  return imported ? { from: null, ...rest } : rest;
}

function apart(layer: Json, taken: Set<string>): Json {
  const own = new Set(idsWithin(layer)),
    busy = new Set([...taken, ...own]),
    to = new Map<string, string>();
  for (const id of own) {
    let free = id;
    for (let n = 2; taken.has(id) && busy.has(free); n++) free = `${id}-${n}`;
    to.set(id, free);
    busy.add(free);
    taken.add(free);
  }
  const renamed = (node: Json): Json =>
    Array.isArray(node)
      ? node.map(renamed)
      : isRaw(node)
        ? Object.fromEntries(
            Object.entries(node).map(([key, v]) => [
              key,
              key === "id" && typeof v === "string" ? to.get(v)! : renamed(v),
            ]),
          )
        : node;
  return renamed(layer);
}

function redeck(
  draft: Draft,
  mine: Src,
  base: Src | null,
  part: Raw,
  items: readonly Item[],
): void {
  const text = mine.texts[DECK_FILE],
    deck = rawIn(text);
  if (text === undefined || !deck || !items.length) return;
  const own = within(deck, "layouts"),
    old = base ? within(deckOf(base), "layouts") : {},
    imported = (deck.imported ?? null) !== null,
    left = withParts(deck, {}, items),
    taken = new Set(idsWithin([left.master ?? null, left.layouts ?? null]));
  const next = {
    ...part,
    ...(part.master === undefined ? {} : { master: apart(part.master, taken) }),
    layouts: Object.fromEntries(
      Object.entries(within(part, "layouts")).map(([name, layer]) => [
        name,
        apart(
          isRaw(layer) ? bound(layer, own[name], Object.hasOwn(old, name), imported) : layer,
          taken,
        ),
      ]),
    ),
  };
  draft.texts.set(DECK_FILE, rewritten(text, deck, withParts(deck, next, items)));
}

function sectioned(raw: Raw, section: string | null): Raw {
  if (section !== null) return { ...raw, section };
  const { section: _, ...rest } = raw;
  return rest;
}

const rewritten = (text: string, raw: Raw, next: Raw): string =>
  isDeepStrictEqual(raw, next) ? text : patchForge(text, next);

function rekey(draft: Draft, { texts }: Src, seat: Seat, section: string | null): void {
  for (const { file, raw } of [seat, ...seat.asides.values()])
    if (raw) draft.texts.set(file, rewritten(texts[file]!, raw, sectioned(raw, section)));
}

function bodiesOf({ texts }: Src, name: string, seat: Seat | undefined, own: boolean) {
  const read = (file: string): Body => ({ text: texts[file]!, raw: rawIn(texts[file]) ?? {}, own });
  const asides = Object.keys(texts).flatMap(file => {
    const at = variantIn(file);
    return at && alike(at.page, name) ? [[at.n, file] as const] : [];
  });
  return {
    bodies: new Map([
      ...(seat ? [[seat.use ?? 1, read(seat.file)] as const] : []),
      ...asides.map(([n, file]) => [n, read(file)] as const),
    ]),
    files: [...(seat ? [seat.file] : []), ...asides.map(([, file]) => file)],
  };
}

function settled(
  root: string,
  { files, texts }: Src,
  draft: Draft,
): { tree: string; list: string[] } {
  const next = new Map(files),
    turned = [...draft.texts].filter(([path, text]) => texts[path] !== text),
    ids = putBlobs(
      root,
      turned.map(([, text]) => Buffer.from(text)),
    ),
    fresh = new Map(turned.map(([path], k) => [path, ids[k]!]));
  for (const path of draft.gone) next.delete(path);
  for (const [path, id] of draft.files) next.set(path, id);
  for (const path of draft.texts.keys()) next.set(path, fresh.get(path) ?? files.get(path)!);
  const same = isDeepStrictEqual(
      draft.list,
      seatsOf({ texts }).map(seat => seat.file),
    ),
    list = same ? draft.list : numberedPages(draft.list),
    pages = draft.list.map(file => next.get(file)!);
  for (const file of draft.list) next.delete(file);
  list.forEach((file, k) => next.set(file, pages[k]!));
  return { tree: treeFrom(root, [...next]), list };
}

function stillStands(root: string, { texts }: Src, draft: Draft): void {
  const langs = rawIn(texts[DECK_FILE])?.langs;
  leftOver(
    root,
    Array.isArray(langs) ? langs.filter(lang => typeof lang === "string") : [],
    draft.list.map(file => rawIn(draft.texts.get(file) ?? texts[file]) ?? {}),
  );
}

const priorOf = (last: Decision | undefined): Prior =>
  new Map((last?.files ?? []).map(({ theirs, mine, blob }) => [theirs, { mine, blob }]));

function repointed(config: Raw, to: ReadonlyMap<string, string>): Raw {
  const next = moved(config, to) as Raw,
    { favicon, pptx } = next;
  if (typeof favicon === "string") next.favicon = to.get(favicon) ?? favicon;
  if (isRaw(pptx) && typeof pptx.template === "string")
    pptx.template = to.get(pptx.template) ?? pptx.template;
  return next;
}

function partPlanned(
  root: string,
  base: Src | null,
  theirs: Src,
  mine: Src,
  item: Item,
  counting: readonly Decision[],
): Planned {
  const draft = draftOf(seatsOf(mine)),
    [deck, own] = [theirs, mine].map(deckOf) as [Raw, Raw],
    setting = item === "settings",
    config = setting ? rawIn(theirs.texts[CONFIG_FILE]) : null,
    lacks = needsOf(deck, [withPart({}, deck, item)]).filter(one => !holds(own, one)),
    items = [item, ...lacks],
    part = withParts({}, deck, items);
  const { files, at, all } = brought(
    loadsIn(theirs, [part, config ?? {}, ...iconsIn(config).map(file => ({ file }))]),
    mine,
    new Set(
      usedBy(mine, new Set([DECK_FILE, ...(setting ? [CONFIG_FILE] : [])]), [
        withPart(own, {}, item),
      ]),
    ),
    priorOf(lastTaken(item, counting)),
    base?.files ?? new Map(),
  );
  draft.files = files;
  redeck(draft, mine, base, moved(part, at) as Raw, items);
  const text = mine.texts[CONFIG_FILE],
    raw = rawIn(text);
  if (config && text !== undefined && raw)
    draft.texts.set(CONFIG_FILE, rewritten(text, raw, repointed(config, at)));
  return {
    ...settled(root, mine, draft),
    file: DECK_FILE,
    told: [],
    came: lacks,
    more: { files: all },
  };
}

export function reordered(theirs: readonly Place[], mine: readonly Place[]): Place[] {
  const common = new Set(onlyIn(mine, theirs).map(([name]) => name)),
    behind = new Map<string | null, Place[]>([[null, []]]);
  let at: string | null = null,
    now: string | null = null;
  for (const [k, [name, section]] of mine.entries())
    if (common.has(name)) behind.set((at = name), []);
    else behind.get(at)!.push([name, section === (mine[k - 1]?.[1] ?? null) ? null : section]);
  return [
    ...behind.get(null)!,
    ...onlyIn(theirs, mine).flatMap(place => [place, ...behind.get(place[0])!]),
  ].map(([name, section]) => [name, (now = section ?? now)]);
}

function orderPlanned(
  root: string,
  base: Src | null,
  theirs: Src,
  mine: Src,
  counting: readonly Decision[],
): Planned {
  const own = seatsOf(mine),
    draft = draftOf(own),
    lists = listsIn(base, theirs, mine, counting),
    next = reordered(lists.theirs, lists.mine),
    seats = new Map(own.map(seat => [seat.name, seat])),
    keys = new Map(markedIn(own).map(({ file, section }) => [file, section])),
    twice = new Set(
      lists.mine.flatMap(([name, section], k) =>
        section !== null && section === lists.mine[k - 1]?.[1] ? [name] : [],
      ),
    );
  draft.list = next.map(([name]) => seats.get(name)!.file);
  for (const [k, [name, section]] of next.entries()) {
    const seat = seats.get(name)!,
      had = keys.get(seat.file)!,
      joins = section === (next[k - 1]?.[1] ?? null),
      key = joins && !(twice.has(name) && had === section) ? null : section;
    if (key !== had) rekey(draft, mine, seat, key);
  }
  return {
    ...settled(root, mine, draft),
    file: DECK_FILE,
    told: [],
    came: [],
    more: {
      order: { theirs: onlyIn(lists.theirs, lists.mine), mine: onlyIn(next, lists.theirs) },
    },
  };
}

const draftOf = (own: readonly Seat[]): Draft => ({
  list: own.map(seat => seat.file),
  texts: new Map(),
  files: new Map(),
  gone: new Set(),
});

export function planned(
  root: string,
  base: Src | null,
  theirs: Src,
  mine: Src,
  item: Item,
  counting: readonly Decision[],
  chain: Chain,
): Planned {
  if (item === "order") return orderPlanned(root, base, theirs, mine, counting);
  if (!isPageItem(item)) return partPlanned(root, base, theirs, mine, item, counting);
  const [was, his, own] = [base ? seatsOf(base) : [], seatsOf(theirs), seatsOf(mine)],
    name = nameIn(item),
    at = mapped(was, own, counting),
    here = at(name),
    there = his.find(seat => alike(seat.name, name)),
    old = was.find(seat => alike(seat.name, name)),
    last = lastTaken(item, counting);
  const draft = draftOf(own);
  if (!there) {
    draft.list = draft.list.filter(file => file !== here!.file);
    for (const file of [...bodiesOf(mine, here!.name, here, true).files, recordOf(here!.name)])
      draft.gone.add(file);
    for (const [file, section] of remarked(markedIn(own), draft.list))
      rekey(
        draft,
        mine,
        own.find(seat => seat.file === file)!,
        section,
      );
    stillStands(root, mine, draft);
    return { ...settled(root, mine, draft), file: here!.file, told: [], came: [], more: {} };
  }
  const landing =
    here?.name ??
    landingName({
      own: there.name,
      inBase: old !== undefined,
      here: own.map(seat => seat.name),
      used: namesUsed(root, chain.told),
      earlier: chain.told
        .filter(
          ({ take }) =>
            take?.side === "theirs" &&
            take.theirs !== null &&
            chain.ids.includes(take.from) &&
            alike(take.item, item),
        )
        .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
        .map(({ file }) => pageName(file)),
    });
  const places = placesOf(own),
    land = here
      ? null
      : landsIn(
          placesOf(his).map(([page, section]): Place => {
            const known = at(page)?.name ?? `\0${page}`;
            return [page === there.name ? landing : known, section];
          }),
          places,
          landing,
        ),
    file =
      here?.file ??
      FOLDER + basename(there.file).slice(0, -`${there.name}${EXT}`.length) + landing + EXT,
    section = land ? land.keys.get(landing)! : (markedIn([here!])[0]!.section ?? null);
  const [came, had] = [
      bodiesOf(theirs, there.name, there, false),
      bodiesOf(mine, landing, here, true),
    ],
    were = last?.variants ?? (old ? [old.use ?? 1, ...old.asides.keys()] : []),
    use = there.use ?? 1,
    next = mixed(came.bodies, had.bodies, new Set(were)),
    stays = [...next.values()].filter(body => body.own);
  const raws = [...came.bodies.values()].map(body => body.raw),
    deck = deckOf(theirs),
    lacks = needsOf(deck, raws).filter(one => !holds(deckOf(mine), one)),
    part = withParts({}, deck, lacks);
  const {
    files,
    at: to,
    all,
  } = brought(
    loadsIn(theirs, [...raws, part]),
    mine,
    new Set(
      usedBy(
        mine,
        new Set(had.files),
        stays.map(body => body.raw),
      ),
    ),
    priorOf(last),
    base?.files ?? new Map(),
  );
  for (const path of [...had.files, recordOf(landing)]) draft.gone.add(path);
  draft.files = files;
  redeck(draft, mine, base, moved(part, to) as Raw, lacks);
  const face = sectioned(moved(next.get(use)!.raw, to) as Raw, section);
  for (const [n, { text, raw, own: kept }] of next) {
    const body = sectioned((kept ? { ...raw } : moved(raw, to)) as Raw, section);
    if (n !== use) align(face, body);
    draft.texts.set(n === use ? file : variantFile(landing, n), rewritten(text, raw, body));
  }
  if (use !== 1) draft.texts.set(recordOf(landing), `${JSON.stringify({ use })}\n`);
  if (land) {
    const spot = land.after === null ? 0 : own.findIndex(seat => seat.name === land.after) + 1;
    draft.list = draft.list.toSpliced(spot, 0, file);
    for (const [page, key] of land.keys)
      if (page !== landing)
        rekey(
          draft,
          mine,
          own.find(seat => seat.name === page)!,
          key,
        );
  }
  stillStands(root, mine, draft);
  const { tree, list } = settled(root, mine, draft);
  return {
    tree,
    file: list.find(path => pageName(path) === landing)!,
    told: [...next].flatMap(([n, body]) => {
      const [before] = [...had.bodies].find(([, one]) => one === body) ?? [n];
      return before === n ? [] : [`${landing} 里你加的方案 ${before} 改成了方案 ${n}`];
    }),
    came: lacks,
    more: {
      files: all,
      variants: [...came.bodies.keys()].sort((a, b) => a - b),
      ...(land ? { placed: { after: land.after, theirs: land.theirs, mine: land.mine } } : {}),
    },
  };
}
