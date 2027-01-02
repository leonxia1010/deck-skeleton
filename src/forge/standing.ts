import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { inAssets } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import { pageName } from "../deck/names.ts";
import { isPage } from "./archive.ts";
import { CONFIG_FILE, DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import type { Change } from "./edit.ts";
import { needsOf } from "./fitted.ts";
import { shown } from "./parcel.ts";
import { Recent } from "./recent.ts";
import { PARTS as SAID, recorded } from "./recorded.ts";
import { type Marked, sectionName } from "./sections.ts";
import { filesUsed } from "./uses.ts";
import { inUse, variantIn } from "./variants.ts";
import { folded, type Shelf } from "./webfile.ts";
import type { Texts } from "./worked.ts";

export type Src = {
  texts: Texts;
  files: ReadonlyMap<string, string>;
  shelf: Shelf;
  tree?: string;
};
export type Side = Src & { seats: readonly Seat[]; readonly marks: Marks };
export type Compared = {
  base: Side | null;
  theirs: Side;
  mine: Side;
  counting: readonly Decision[];
};
export type Item =
  | `page/${string}`
  | "order"
  | "theme"
  | "master"
  | "guides"
  | `layout/${string}`
  | `style/${string}`
  | "settings";
export type Marks = ReadonlyMap<Item, string>;
export type Taken = NonNullable<Change["take"]>;
export type Decision = Taken & { file: string; alone: boolean };
export type Counted = { one: Decision; k: number };
export type Place = [page: string, section: string | null];
export type Lists = { base: Place[]; theirs: Place[]; mine: Place[] };
export type Row = {
  item: Item;
  state: "open" | "both" | "settled";
  how: Taken["how"];
  side?: Taken["side"];
  page: string | null;
  number: number | null;
  label: string;
  title: string | null;
  seen: string | null;
  scripts: string[];
  wont: string | null;
};
export type Aside = { file: string; raw: Raw | null };
export type Seat = {
  name: string;
  file: string;
  number: number;
  title: string;
  raw: Raw | null;
  use: number | null;
  asides: ReadonlyMap<number, Aside>;
};
export type Landing = {
  after: string | null;
  theirs: string | null;
  mine: string | null;
  keys: ReadonlyMap<string, string | null>;
};
type Read = {
  theirs: string | null;
  mine: string | null;
  last: Decision | null;
  at: string | null;
};
type Ids = (path: string) => string | null;
type Face = (seat: Seat | undefined) => string | null;
type Told = Pick<Row, "state" | "how" | "side">;
type Part = [item: Item, node: Json, files?: string[]];

const MOST_MARKED = 1_000_000;
const PAGE = "page/";
export const PARTS: Readonly<Record<string, string>> = {
  order: "顺序",
  theme: "主题",
  master: "母版",
  guides: "参考线",
  settings: "设置",
  layout: "版式",
  style: "样式",
};

export const pageItem = (name: string): Item => `${PAGE}${name}`;
export const isPageItem = (item: string): item is `page/${string}` => item.startsWith(PAGE);
export const nameIn = (item: string): string => item.slice(item.indexOf("/") + 1);
export const alike = (a: string, b: string): boolean => folded(a) === folded(b);

export function wordOf(item: string): string {
  if (isPageItem(item)) return nameIn(item);
  const [kind] = item.split("/") as [string];
  return kind === item ? (PARTS[item] ?? item) : `${PARTS[kind] ?? kind}/${shown(nameIn(item))}`;
}

export const nameOf = ({ item, title }: Pick<Row, "item" | "title">): string =>
  (item === "order" ? title : null) ?? wordOf(item);

const sorted = (node: Json): Json =>
  Array.isArray(node)
    ? node.map(sorted)
    : isRaw(node)
      ? Object.fromEntries(
          Object.keys(node)
            .sort(byCodePoint)
            .map(key => [key, sorted(node[key]!)]),
        )
      : node;
const digest = (node: Json): string =>
  createHash("sha1")
    .update(JSON.stringify(sorted(node)))
    .digest("hex");

export function rawIn(text: string | undefined): Raw | null {
  try {
    const data = JSON.parse(text ?? "") as Json;
    return isRaw(data) ? data : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

function titleOf(raw: Raw | null, langs: readonly string[], name: string): string {
  const titles = langs.flatMap(lang => {
    const side = raw?.[lang];
    return isRaw(side) && typeof side.title === "string" && side.title.trim() ? [side.title] : [];
  });
  return shown(titles[0] ?? name);
}

export function seatsOf({ texts }: Pick<Src, "texts">): Seat[] {
  const { langs } = rawIn(texts[DECK_FILE]) ?? {},
    said = Array.isArray(langs) ? langs.filter(lang => typeof lang === "string") : [];
  const asides = Map.groupBy(
    Object.keys(texts).flatMap(file => {
      const at = variantIn(file);
      return at ? [{ ...at, file, raw: rawIn(texts[file]) }] : [];
    }),
    ({ page }) => page,
  );
  return Object.keys(texts)
    .filter(isPage)
    .sort(byCodePoint)
    .map((file, k) => {
      const name = pageName(file),
        raw = rawIn(texts[file]);
      return {
        name,
        file,
        number: k + 1,
        title: titleOf(raw, said, name),
        raw,
        use: inUse(texts, name)[0] ?? null,
        asides: new Map((asides.get(name) ?? []).map(a => [a.n, { file: a.file, raw: a.raw }])),
      };
    });
}

export const markedIn = (seats: readonly Seat[]): Marked[] =>
  seats.map(({ file, raw }) => ({ file, section: sectionName(raw?.section) }));

export function placesOf(seats: readonly Pick<Seat, "name" | "raw">[]): Place[] {
  let now: string | null = null;
  return seats.map(({ name, raw }) => {
    now = sectionName(raw?.section) ?? now;
    return [name, now];
  });
}

export function idsIn({ files }: Pick<Src, "files">): Ids {
  const ids = new Map([...files].map(([path, id]) => [folded(path), id]));
  return path => ids.get(folded(path)) ?? null;
}

function markOf(src: Src): (node: Json, more?: readonly string[]) => string {
  const ids = idsIn(src);
  return (node, more = []) =>
    digest([node, [...filesUsed(src.shelf, node), ...more].map(path => [path, ids(path)])]);
}

export const unplaced = (raw: Raw | null): Json => {
  if (!raw) return null;
  const { section: _, ...rest } = raw;
  return rest;
};
const bodiesIn = ({ raw, use, asides }: Seat): Json => [
  use,
  unplaced(raw),
  [...asides].sort(([a], [b]) => a - b).map(([n, { raw: aside }]) => [n, unplaced(aside)]),
];

export const iconsIn = (config: Raw | null): string[] =>
  [config?.favicon, isRaw(config?.pptx) ? config.pptx.template : null].filter(
    (path): path is string => typeof path === "string" && inAssets(path),
  );

export function partsIn(deck: Raw, config: Raw | null): Part[] {
  const {
    theme = null,
    st = null,
    styles = null,
    master = null,
    guides = null,
    layouts = null,
    ...rest
  } = deck;
  const each = (kind: "layout" | "style", all: Json) =>
    Object.entries(isRaw(all) ? all : {}).map(([name, one]): Part => [`${kind}/${name}`, one]);
  return [
    ["theme", [theme, st]],
    ["master", master],
    ["guides", guides],
    ...each("layout", layouts),
    ...each("style", styles),
    ["settings", [config, rest], iconsIn(config)],
  ];
}
const isUnset = ([item, node]: Part): boolean =>
  node === null && (item === "master" || item === "guides");

const marked = new Recent<Marks>(MOST_MARKED);

function marksIn(src: Src, seats: readonly Seat[]): Marks {
  const known = src.tree === undefined ? undefined : marked.get(src.tree);
  if (known) return known;
  const mark = markOf(src),
    marks = new Map<Item, string>([
      ...seats.map((seat): [Item, string] => [pageItem(seat.name), mark(bodiesIn(seat))]),
      ["order", digest(placesOf(seats))],
      ...partsIn(rawIn(src.texts[DECK_FILE]) ?? {}, rawIn(src.texts[CONFIG_FILE]))
        .filter(part => !isUnset(part))
        .map(([item, node, files]): [Item, string] => [item, mark(node, files)]),
    ]);
  return src.tree === undefined ? marks : marked.set(src.tree, marks, marks.size);
}

export function sideOf(src: Src): Side {
  const seats = seatsOf(src);
  let marks: Marks | undefined;
  return {
    ...src,
    seats,
    get marks() {
      return (marks ??= marksIn(src, seats));
    },
  };
}

export function isBefore(line: ReadonlyMap<string, number>, id: string, kept: string): boolean {
  const [to, from] = [line.get(id), line.get(kept)];
  return to === undefined || from === undefined || to <= from;
}

export function countedIn(
  applied: readonly Change[],
  line: ReadonlyMap<string, number>,
): Counted[] {
  const wentPast = (
    { restore }: Change,
    { item, kept, file }: Pick<Decision, "item" | "kept" | "file">,
  ) => {
    if (!restore || kept === null) return false;
    const { id, page } = restore,
      covered =
        page === undefined ||
        (isPageItem(item) && file !== DECK_FILE && alike(pageName(file), page));
    return covered && isBefore(line, id, kept);
  };
  return applied.flatMap(({ take, file }, k) => {
    if (!take) return [];
    const { variants: _, numbers: _n, placed: _p, order: _o, with: came = [], ...rest } = take,
      all: Decision[] = [
        { ...take, file, alone: true },
        ...came.map(one => ({ ...rest, ...one, file, alone: false })),
      ];
    return all
      .filter(one => !applied.slice(k + 1).some(later => wentPast(later, one)))
      .map(one => ({ one, k }));
  });
}

export const countingIn = (
  applied: readonly Change[],
  line: ReadonlyMap<string, number>,
  chain: readonly string[],
): Decision[] =>
  countedIn(applied, line)
    .filter(({ one }) => chain.includes(one.from))
    .sort((a, b) => chain.indexOf(a.one.from) - chain.indexOf(b.one.from) || a.k - b.k)
    .map(({ one }) => one);

type Sent = { after: string[]; ts: string; base: string | null; by: string };
type Kept = { id: string; header: Sent };
const sameSender = (a: Sent, b: Sent): boolean => a.base === b.base && a.by === b.by;

export function earlierOf({ header }: Kept, held: readonly Kept[]): string[] {
  const known = new Map(held.map(one => [one.id, one.header]));
  return header.after.filter(id => {
    const old = known.get(id);
    return !old || sameSender(old, header);
  });
}

export function replacedBy<P extends Kept>(id: string, held: readonly P[]): P | null {
  const old = held.find(one => one.id === id)?.header;
  return held
    .filter(({ header }) => old && header.after.includes(id) && sameSender(old, header))
    .reduce<P | null>(
      (newest, one) => (newest && newest.header.ts >= one.header.ts ? newest : one),
      null,
    );
}

function readingOf(base: string | null, own: readonly Decision[]): Read {
  return own.reduce<Read>(
    (now, one) =>
      one.side === "mine"
        ? { ...now, theirs: one.theirs, last: one }
        : {
            theirs: one.theirs,
            mine: one.mine ?? null,
            last: one,
            at: isPageItem(one.item) ? pageName(one.file) : null,
          },
    { theirs: base, mine: base, last: null, at: null },
  );
}

const about = (item: string, counting: readonly Decision[]) =>
  counting.filter(one => (isPageItem(item) ? alike(one.item, item) : one.item === item));
const byName = new WeakMap<readonly Seat[], ReadonlyMap<string, Seat>>();
export function seatOf(seats: readonly Seat[], name: string | null): Seat | undefined {
  let named = byName.get(seats);
  if (!named) {
    named = new Map(seats.toReversed().map(seat => [folded(seat.name), seat]));
    byName.set(seats, named);
  }
  return name === null ? undefined : named.get(folded(name));
}

export const lastTaken = (item: Item, counting: readonly Decision[]): Decision | undefined =>
  about(item, counting).findLast(one => one.side === "theirs");

export function mapped(
  base: readonly Seat[],
  mine: readonly Seat[],
  counting: readonly Decision[],
): (name: string) => Seat | undefined {
  return name => {
    const landed = lastTaken(pageItem(name), counting);
    return seatOf(mine, landed ? pageName(landed.file) : (seatOf(base, name)?.name ?? null));
  };
}

export function listsIn({ base, theirs, mine, counting }: Compared): Lists {
  const was = base?.seats ?? [],
    at = mapped(was, mine.seats, counting),
    renamed = (seats: readonly Seat[]) =>
      placesOf(seats).flatMap(([page, section]): Place[] => {
        const here = at(page);
        return here ? [[here.name, section]] : [];
      });
  return { base: renamed(was), theirs: renamed(theirs.seats), mine: placesOf(mine.seats) };
}

export function onlyIn(places: readonly Place[], others: readonly Place[]): Place[] {
  const names = new Set(others.map(([name]) => name));
  return places.filter(([name]) => names.has(name));
}

function behind(places: readonly Place[], after: string | null, place: Place): Place[] {
  const rest = places.filter(([name]) => name !== place[0]);
  return rest.toSpliced(rest.findIndex(([name]) => name === after) + 1, 0, place);
}

function orderTold(
  { base, theirs, mine }: Lists,
  counting: readonly Decision[],
): (Told & { title: string }) | null {
  const last = counting.findLast(one => one.item === "order"),
    [his, own] = counting.reduce<[readonly Place[], readonly Place[]]>(
      ([his, own], { item, how, side, file, placed, order }) =>
        item === "order" && order
          ? [order.theirs, order.mine ?? own]
          : isPageItem(item) && how === "added" && side === "theirs" && placed
            ? [
                behind(his, placed.after, [pageName(file), placed.theirs]),
                behind(own, placed.after, [pageName(file), placed.mine]),
              ]
            : [his, own],
      [base, base],
    );
  const [there, here] = [onlyIn(theirs, mine), onlyIn(mine, theirs)],
    unmoved = (now: readonly Place[], then: readonly Place[]) =>
      isDeepStrictEqual(onlyIn(now, then), onlyIn(then, now));
  if (unmoved(there, onlyIn(his, here)))
    return last
      ? {
          state: "settled",
          how: "changed",
          side: last.side,
          title: last.title ?? recorded(SAID.order),
        }
      : null;
  if (isDeepStrictEqual(there, here)) return null;
  const sections = new Map(here),
    parted = there.some(([name, section]) => sections.get(name) !== section),
    moved = there.some(([name], k) => here[k]![0] !== name);
  return {
    state: unmoved(here, onlyIn(own, there)) ? "open" : "both",
    how: "changed",
    title: recorded(moved ? (parted ? SAID.orderAndSections : SAID.order) : SAID.sections),
  };
}

function standingNow(
  t: string | null,
  m: string | null,
  { theirs, mine, last }: Read,
  quiet: boolean,
): Told | null {
  const how = t === null ? "dropped" : m === null ? "added" : "changed";
  if (t === theirs) return last?.alone ? { state: "settled", how, side: last.side } : null;
  if (t === m || quiet) return null;
  return { state: m === mine ? "open" : "both", how };
}

const faces = new Recent<string>(MOST_MARKED);

export function twinsOf({ base, theirs, mine, counting }: Compared): ReadonlyMap<string, string> {
  const was = base?.seats ?? [],
    same = Map.groupBy(mine.seats, seat => mine.marks.get(pageItem(seat.name))!);
  return new Map(
    theirs.seats.flatMap(({ name }) => {
      if (seatOf(was, name) || lastTaken(pageItem(name), counting)) return [];
      const twins = same.get(theirs.marks.get(pageItem(name))!) ?? [],
        twin = seatOf(twins, name) ?? twins[0];
      return twin ? [[name, twin.name] as const] : [];
    }),
  );
}

function faceOf(src: Src | null): Face {
  if (!src) return () => null;
  const mark = markOf(src);
  return seat => {
    if (!seat) return null;
    const key = `${src.tree} ${seat.file}`,
      face = (src.tree && faces.get(key)) || mark(unplaced(seat.raw));
    return src.tree ? faces.set(key, face, 1) : face;
  };
}

const verdict = ({ side }: Told) => (side === "theirs" ? "收了" : "没收");
export const isGone = ({ state, how, side }: Told): boolean =>
  state === "settled" && how === "added" && side === "theirs";

function pageLabel(
  told: Told,
  by: string,
  {
    number,
    title,
    isNew,
    spare,
  }: { number: number; title: string; isNew: boolean; spare: boolean },
): string {
  const { state, how } = told,
    place = `第 ${number} 页`;
  if (how === "added") {
    const what = isNew ? `${by}加的「${title}」` : `你删掉的「${title}」`;
    if (state === "settled") return `${what}，${verdict(told)}`;
    return isNew ? what : `${what}，${by}改了`;
  }
  if (state === "settled") return `${place}，${verdict(told)}`;
  if (how === "dropped") return `${place}，${by}删了${state === "both" ? "，你改了" : ""}`;
  return `${place}，${state === "both" ? "两边都改了" : `${by}改了`}${spare ? "，没在用的方案" : ""}`;
}

function partLabel(told: Told, by: string): string {
  const { state, how } = told;
  if (state === "settled") return verdict(told);
  if (how === "dropped") return `${by}删了${state === "both" ? "，你改了" : ""}`;
  if (how === "added") return state === "both" ? `你删掉了，${by}改了` : `${by}加了`;
  return state === "both" ? "两边都改了" : `${by}改了`;
}

export function scriptsOf({ raw, asides }: Pick<Seat, "raw" | "asides">): string[] {
  return [
    ...new Set(
      [raw, ...[...asides.values()].map(aside => aside.raw)].flatMap(body => {
        const web = body?.web;
        return isRaw(web) && typeof web.js === "string" ? [web.js] : [];
      }),
    ),
  ];
}

function pageRows(compared: Compared, by: string): Row[] {
  const { base, theirs, mine, counting } = compared,
    [was, his, own] = [base?.seats ?? [], theirs.seats, mine.seats],
    [b, t, m] = [base?.marks ?? (new Map() as Marks), theirs.marks, mine.marks];
  const at = mapped(was, own, counting),
    [faceThen, faceNow, faceHere] = [base, theirs, mine].map(faceOf) as [Face, Face, Face],
    twins = twinsOf(compared);
  const [ids, ownIds] = [theirs, mine].map(idsIn) as [Ids, Ids],
    runs = new Set(own.flatMap(scriptsOf).map(ownIds));
  const firsts = new Set<string>();
  const names = [
    ...his.map(seat => seat.name),
    ...[
      ...was.map(seat => seat.name),
      ...counting.filter(one => isPageItem(one.item)).map(one => nameIn(one.item)),
    ].filter(name => !seatOf(his, name)),
  ].filter(name => !firsts.has(folded(name)) && firsts.add(folded(name)));
  const rowOf = (name: string): Row[] => {
    const [old, there, here] = [seatOf(was, name), seatOf(his, name), at(name)],
      markIn = (marks: Marks, seat: Seat | undefined) =>
        (seat && marks.get(pageItem(seat.name))) ?? null;
    const [now, seen] = [markIn(t, there), markIn(m, here)],
      read = readingOf(markIn(b, old), about(pageItem(name), counting)),
      isNew = !old && read.at === null;
    const told = standingNow(now, seen, read, there !== undefined && twins.has(there.name));
    if (!told) return [];
    const seat = here ?? there ?? old,
      fresh = isNew || (told.state === "open" && told.how === "added");
    const face = faceNow(there),
      spare = face !== null && (face === faceThen(old) || face === faceHere(here));
    const number = seat?.number ?? read.last?.number ?? 0,
      title = (there ?? here ?? old)?.title ?? name;
    return [
      {
        item: pageItem(name),
        ...told,
        page: here?.name ?? null,
        number,
        label: pageLabel(told, by, { number, title, isNew: fresh, spare }),
        title,
        seen,
        scripts:
          there && (told.state !== "settled" || isGone(told))
            ? scriptsOf(there)
                .filter(path => !runs.has(ids(path)))
                .map(shown)
            : [],
        wont: null,
      },
    ];
  };
  return names.flatMap(rowOf);
}

function orderRow(compared: Compared, by: string): Row[] {
  const { base, mine, counting } = compared,
    order = base && orderTold(listsIn(compared), counting);
  return order
    ? [
        {
          item: "order",
          ...order,
          page: null,
          number: null,
          label: partLabel(order, by),
          seen: mine.marks.get("order")!,
          scripts: [],
          wont: null,
        },
      ]
    : [];
}

function partRows({ base, theirs, mine, counting }: Compared, by: string): Row[] {
  if (!base) return [];
  const [b, t, m] = [base.marks, theirs.marks, mine.marks],
    parts = [
      ...new Set([...t.keys(), ...b.keys(), ...counting.map(one => one.item as Item)]),
    ].filter(item => !isPageItem(item) && item !== "order");
  const deck = rawIn(theirs.texts[DECK_FILE]) ?? {},
    needed = new Set(
      needsOf(
        deck,
        [
          { ...deck, styles: null },
          ...theirs.seats.flatMap(({ raw, asides }) => [
            raw,
            ...[...asides.values()].map(one => one.raw),
          ]),
        ].filter(raw => raw !== null),
      ),
    );
  return parts.flatMap((item): Row[] => {
    const [old, now, seen] = [b, t, m].map(marks => marks.get(item) ?? null) as [
        string | null,
        string | null,
        string | null,
      ],
      read = readingOf(old, about(item, counting)),
      fresh = old === null && seen === null && read.last === null,
      told = standingNow(now, seen, read, fresh && needed.has(item));
    return told
      ? [
          {
            item,
            ...told,
            page: null,
            number: null,
            label: partLabel(told, by),
            title: item.includes("/") ? shown(nameIn(item)) : null,
            seen,
            scripts: [],
            wont: null,
          },
        ]
      : [];
  });
}

export function rowsOf(compared: Compared, by: string): Row[] {
  const pages = pageRows(compared, by),
    gone = (row: Row) => !seatOf(compared.theirs.seats, nameIn(row.item));
  return [
    ...pages.filter(row => !gone(row)),
    ...pages.filter(gone).sort((x, y) => (x.number ?? 0) - (y.number ?? 0)),
    ...orderRow(compared, by),
    ...partRows(compared, by),
  ];
}

export function landsIn(theirs: readonly Place[], mine: readonly Place[], page: string): Landing {
  const here = new Map(mine),
    there = new Map(theirs),
    at = theirs.findIndex(([name]) => name === page),
    known = ([name]: Place) => here.has(name);
  const earlier = theirs.slice(0, at).findLast(known)?.[0] ?? null,
    later = theirs.slice(at + 1).find(known)?.[0] ?? null,
    spot = earlier === null ? 0 : mine.findIndex(([name]) => name === earlier) + 1,
    [next, under = null] = mine[spot] ?? [null],
    before = mine[spot - 1]?.[1] ?? null,
    starts = under !== null && under !== before;
  const own = there.get(page) ?? null,
    said = (places: ReadonlyMap<string, string | null>, name: string | null) =>
      name === null ? null : (places.get(name) ?? null);
  const joins = own === said(there, earlier),
    leads = !joins && later !== null && next === later && own === said(there, later);
  const [his, section] = joins
    ? [own, said(here, earlier)]
    : leads
      ? [own, said(here, later)]
      : next === null || starts
        ? [own, own]
        : [said(there, earlier), said(here, earlier)];
  return {
    after: earlier,
    theirs: his,
    mine: section,
    keys: new Map([
      [page, section === before ? null : section],
      ...(leads && starts ? [[next!, null] as const] : []),
    ]),
  };
}
