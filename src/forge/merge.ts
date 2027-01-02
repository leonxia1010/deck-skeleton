import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inAssets } from "../deck/assets.ts";
import { pageName } from "../deck/names.ts";
import { blobs, filesIn, putBlobs, textsIn, treeFrom } from "./archive.ts";
import { elsewhere, moved } from "./bring.ts";
import { versionList } from "./audience.ts";
import { CONFIG_FILE, configOf, DECK_FILE, isRaw, type Raw } from "./deck.ts";
import type { Change } from "./history.ts";
import {
  apart,
  fitTo,
  groupOf,
  holds,
  type Item,
  langsIn,
  layersFor,
  needsOf,
  unseenHere,
  within,
} from "./fitted.ts";
import type { Origins } from "./follow.ts";
import { patchForge } from "./format.ts";
import { idsWithin } from "./newblock.ts";
import { bringerIn, type Numbers, originAt, seatsAt } from "./numbers.ts";
import { leftOver, namesUsed, numberedPages } from "./pages.ts";
import { remarked } from "./sections.ts";
import { rawIn } from "./shape.ts";
import { folded, onDisk, type Shelf, walked } from "./shelf.ts";
import {
  alike,
  type Compared,
  type Decision,
  iconsIn,
  idsIn,
  isPageItem,
  type Landing,
  landsIn,
  lastTaken,
  listsIn,
  mapped,
  markedIn,
  nameIn,
  onlyIn,
  type Place,
  placesOf,
  type Seat,
  type Side,
  sideOf,
  type Src,
} from "./standing.ts";
import { filesUsed, named, ORIGINAL } from "./uses.ts";
import { align, recordOf, variantFile, variantIn } from "./variants.ts";

export type Load = { entry: string; files: readonly (readonly [path: string, id: string])[] };
export type Prior = ReadonlyMap<string, { mine: string; blob: string }>;
type Brought = NonNullable<Decision["files"]>;
export type Chain = Origins & {
  ids: readonly string[];
  told: readonly Change[];
  numbers: Numbers;
};
export type Spot = { after?: string | undefined };
export type Planned = {
  tree: string;
  file: string;
  told: string[];
  fitted: string[];
  came: Item[];
  more: Pick<Decision, "files" | "variants" | "numbers" | "placed" | "order">;
};
type Draft = {
  list: string[];
  texts: Map<string, string>;
  files: Map<string, string>;
  gone: Set<string>;
};
type Body = { text: string; raw: Raw; own: boolean };
type Landed = { there: Seat; old: Seat | undefined; last: Decision | undefined; landing: string };

const FOLDER = "pages/",
  EXT = ".forge",
  LOADING = /\.(html?|css|svg)$/i,
  AT_ONCE = 200,
  SHARED = ["theme", "st", "styles", "master", "guides", "layouts"];

export function srcNow(root: string, tree: string): Side {
  return sideOf({ texts: textsIn(root, tree), files: filesIn(root, tree), shelf: onDisk(root) });
}

export function srcIn(root: string, tree: string, known = new Map<string, Uint8Array>()): Side {
  const files = filesIn(root, tree),
    idOf = idsIn({ files });
  const ahead = [...new Set([...files].flatMap(([path, id]) => (LOADING.test(path) ? [id] : [])))];
  const fetched = (id: string) => {
    if (!known.has(id))
      for (const [one, bytes] of blobs(root, [
        id,
        ...ahead.filter(other => !known.has(other)).slice(0, AT_ONCE),
      ]))
        known.set(one, bytes);
    return known.get(id)!;
  };
  const shelf: Shelf = {
    root: "/",
    has: path => idOf(path) !== null,
    read: path => {
      const id = idOf(path);
      return id === null ? new Uint8Array() : fetched(id);
    },
    stamp: path => idOf(path) ?? "",
    strays: () => false,
    walked: walked(),
  };
  return sideOf({ texts: textsIn(root, tree), files, shelf, tree });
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

export function usedIn(src: Side, item: Item): Item[] {
  const deck = deckOf(src),
    seat = src.seats.find(one => isPageItem(item) && alike(one.name, nameIn(item)));
  return needsOf(
    deck,
    isPageItem(item)
      ? [...bodiesOf(src, nameIn(item), seat, false).bodies.values()].map(body => body.raw)
      : [withPart({}, deck, item)],
  );
}

function redeck(draft: Draft, mine: Src, part: Raw, items: readonly Item[]): void {
  const text = mine.texts[DECK_FILE],
    deck = rawIn(text);
  if (text === undefined || !deck || !items.length) return;
  draft.texts.set(DECK_FILE, rewritten(text, deck, withParts(deck, part, items)));
}

function partFor(deck: Raw, own: Raw, items: readonly Item[]): { part: Raw; told: string[] } {
  const part = withParts({}, deck, items),
    left = withParts(own, {}, items),
    taken = new Set(idsWithin([left.master ?? null, left.layouts ?? null])),
    master: Raw = part.master === undefined ? {} : { master: apart(part.master, taken) },
    { layouts, told } = layersFor(deck, own, items, taken);
  return { part: { ...part, ...master, layouts }, told };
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
  { files, texts, seats }: Side,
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
      seats.map(seat => seat.file),
    ),
    list = same ? draft.list : numberedPages(draft.list),
    pages = draft.list.map(file => next.get(file)!);
  for (const file of draft.list) next.delete(file);
  list.forEach((file, k) => next.set(file, pages[k]!));
  return { tree: treeFrom(root, [...next]), list };
}

const versionsIn = (root: string, src: Src) =>
  versionList(configOf(root, langsIn(deckOf(src)), rawIn(src.texts[CONFIG_FILE]) ?? {}).versions);

function stillStands(root: string, src: Src, draft: Draft): void {
  const { texts } = src;
  leftOver(
    root,
    langsIn(deckOf(src)),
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
  { base, theirs, mine, counting }: Compared,
  item: Item,
): Planned {
  const draft = draftOf(mine.seats),
    [deck, own] = [theirs, mine].map(deckOf) as [Raw, Raw],
    setting = item === "settings",
    config = setting ? rawIn(theirs.texts[CONFIG_FILE]) : null,
    lacks = needsOf(deck, [withPart({}, deck, item)]).filter(one => !holds(own, one)),
    items = [item, ...lacks],
    { part, told } = partFor(deck, own, items);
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
  redeck(draft, mine, moved(part, at) as Raw, items);
  const text = mine.texts[CONFIG_FILE],
    raw = rawIn(text);
  if (config && text !== undefined && raw)
    draft.texts.set(CONFIG_FILE, rewritten(text, raw, repointed(config, at)));
  return {
    ...settled(root, mine, draft),
    file: DECK_FILE,
    told: [],
    fitted: told,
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

function orderPlanned(root: string, compared: Compared): Planned {
  const { mine } = compared,
    own = mine.seats,
    draft = draftOf(own),
    lists = listsIn(compared),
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
    fitted: [],
    came: [],
    more: {
      order: { theirs: onlyIn(lists.theirs, lists.mine), mine: onlyIn(next, lists.theirs) },
    },
  };
}

function landsAfter(places: readonly Place[], page: string, { after }: Spot): Landing {
  const [name, section] = places.find(([name]) => after !== undefined && alike(name, after)) ??
    places.at(-1) ?? [null, null];
  return { after: name, theirs: section, mine: section, keys: new Map([[page, null]]) };
}

const draftOf = (own: readonly Seat[]): Draft => ({
  list: own.map(seat => seat.file),
  texts: new Map(),
  files: new Map(),
  gone: new Set(),
});

function variantsHere(
  his: ReadonlyMap<number, Body>,
  own: ReadonlyMap<number, Body>,
  { there, old, last, landing }: Landed,
  chain: Chain,
): { next: Map<number, Body>; stays: Body[]; numbers: Numbers; told: string[] } {
  const sits = (n: number) => originAt(chain.numbers, landing, n),
    were = new Set(
      last?.variants?.map(n => originAt(last.numbers ?? [], landing, n)) ??
        (old ? [old.use ?? 1, ...old.asides.keys()].map(n => chain.startedAs(old.name, n)) : []),
    ),
    next = mixed(
      his,
      own,
      new Set([...own.keys()].filter(n => were.has(sits(n)) || chain.isHis(sits(n)))),
    ),
    stays = [...next.values()].filter(body => body.own);
  const sat = new Map([...own].map(([n, body]) => [body, n])),
    known = seatsAt(chain.numbers, landing),
    kept = new Set(stays.map(body => sits(sat.get(body)!))),
    cameAs = (n: number) => {
      const of = chain.originOf(there.name, n);
      return kept.has(of) ? chain.broughtAs(there.name, n) : of;
    },
    now = [
      ...known.filter(({ n }) => !own.has(n) && !next.has(n)),
      ...[...next].map(([n, body]) => ({
        n,
        of: body.own ? sits(sat.get(body)!) : cameAs(n),
      })),
    ].sort((a, b) => a.n - b.n),
    renumbered = [...next].flatMap(([to, body]) => {
      const from = sat.get(body) ?? to;
      return from === to ? [] : [{ from, to }];
    });
  return {
    next,
    stays,
    numbers:
      known.length || now.some(({ n, of }) => of !== String(n)) ? [{ page: landing, at: now }] : [],
    told: renumbered.map(
      ({ from, to }) =>
        `${landing} 里${bringerIn(sits(from))?.by ?? "你"}加的方案 ${from} 改成了方案 ${to}`,
    ),
  };
}

export function planned(
  root: string,
  compared: Compared,
  item: Item,
  chain: Chain,
  at: Spot = {},
): Planned {
  if (item === "order") return orderPlanned(root, compared);
  if (!isPageItem(item)) return partPlanned(root, compared, item);
  const { base, theirs, mine, counting } = compared,
    [was, his, own] = [base?.seats ?? [], theirs.seats, mine.seats],
    name = nameIn(item),
    seated = mapped(was, own, counting),
    here = seated(name),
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
    return {
      ...settled(root, mine, draft),
      file: here!.file,
      told: [],
      fitted: [],
      came: [],
      more: {},
    };
  }
  const landing =
    here?.name ??
    landingName({
      own: there.name,
      inBase: old !== undefined,
      here: own.map(seat => seat.name),
      used: [...namesUsed(root, chain.told), ...was.map(seat => seat.name)],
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
      : !base
        ? landsAfter(places, landing, at)
        : landsIn(
            placesOf(his).map(([page, section]): Place => {
              const known = seated(page)?.name ?? `\0${page}`;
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
    use = there.use ?? 1,
    { next, stays, numbers, told } = variantsHere(
      came.bodies,
      had.bodies,
      { there, old, last, landing },
      chain,
    );
  const deck = deckOf(mine),
    bodies = [...came.bodies.values()],
    fit = fitTo(
      bodies.map(body => body.raw),
      deckOf(theirs),
      deck,
      new Set(idsWithin([...had.bodies.values()].map(body => body.raw))),
    ),
    fitted = new Map(bodies.map((body, k) => [body, fit.pages[k]!])),
    part = { layouts: fit.layouts, styles: fit.styles };
  const {
    files,
    at: to,
    all,
  } = brought(
    loadsIn(theirs, [...fit.pages, part]),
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
  redeck(draft, mine, moved(part, to) as Raw, fit.came);
  const landed = (body: Body) =>
      sectioned(body.own ? { ...body.raw } : (moved(fitted.get(body)!, to) as Raw), section),
    face = landed(next.get(use)!);
  for (const [n, one] of next) {
    const { text, raw } = one,
      body = landed(one);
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
    told,
    fitted: [...fit.told, ...unseenHere(face, langsIn(deck), versionsIn(root, mine))],
    came: fit.came,
    more: {
      files: all,
      variants: [...came.bodies.keys()].sort((a, b) => a - b),
      ...(numbers.length ? { numbers } : {}),
      ...(land ? { placed: { after: land.after, theirs: land.theirs, mine: land.mine } } : {}),
    },
  };
}
