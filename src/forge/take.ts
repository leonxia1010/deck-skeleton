import { GitError, KEPT_BEFORE_TAKE } from "../deck/archive.ts";
import { BadRequest, BrokenFile, DeckError, plainMessage } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict } from "../deck/pages.ts";
import { lineOf, newest, textsIn, treeNow } from "./archive.ts";
import { assemble, skeletonVersion } from "./build.ts";
import { DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import { allOrNothing, type Change, readHistory, recordTurn, type Shown } from "./edit.ts";
import { follow, type Origins, originsIn, REVIEWED, startOf } from "./follow.ts";
import {
  allHeld,
  drop,
  eachHeld,
  type Held,
  heldAny,
  heldIn,
  hold,
  noteHeard,
  ownRepo,
} from "./held.ts";
import { keepMoment, moment } from "./kept.ts";
import { type Chain, landingName, type Planned, planned, srcIn, srcNow, usedIn } from "./merge.ts";
import { sizesApart } from "./fitted.ts";
import { minute } from "./named.ts";
import { numbersIn, originAt } from "./numbers.ts";
import { signed } from "./pack.ts";
import {
  type Header,
  newerThan,
  type Parcel,
  readParcel,
  shown as plain,
  sourcePath,
} from "./parcel.ts";
import { pagesNow } from "./pages.ts";
import { drawable, type Past } from "./past.ts";
import { CHANGED, PARTS, recorded, SPOTS, TOLD } from "./recorded.ts";
import { everyLine } from "./shown.ts";
import { landTree, still } from "./restore.ts";
import { type Came, gather, type Gathered, NOTHING, unheardIn } from "./review.ts";
import { list, maybe, object, oneOf, text, textOrNull } from "./shape.ts";
import {
  alike,
  countingIn,
  type Decision,
  earlierOf,
  isPageItem,
  type Item,
  lastTaken,
  isGone,
  type Marks,
  listsIn,
  mapped,
  marksIn,
  nameIn,
  nameOf,
  onlyIn,
  pageItem,
  rawIn,
  replacedBy,
  type Row,
  rowsOf,
  seatOf,
  seatsOf,
  type Src,
  type Taken,
  twinsOf,
  wordOf,
} from "./standing.ts";
import { awaiting, onPages } from "./threads.ts";
import { faultsIn } from "./uses.ts";
import { onDisk } from "./webfile.ts";

export type Standing = {
  id: string;
  by: string;
  ts: string;
  title: string;
  whole: boolean;
  newer: string | null;
  rows: Row[];
};
export type Waiting = Standing & { stuck: string | null };
export type Received = Standing & { fresh: boolean; comments: Came; told?: string[] };
export type Stopped = { item: Item; why: string; untouched: Item[] };
export type Took = {
  changes: Change[];
  rows: Row[];
  told: string[];
  comments: Partial<Record<Item, number>>;
  stopped: Stopped | null;
};
export type Asked = { side?: Taken["side"] | undefined; scripts?: boolean | undefined };
export type Voice = {
  settled: (row: Row) => string;
  gone: (row: Row) => string;
  settledOther: (row: Row) => string;
  both: (row: Row, by: string) => string;
  wont: (row: Row, why: string) => string;
  scripts: (paths: string) => string;
  stale: (row: Row) => string;
  seated: (by: string) => string;
  again: string;
};
export type Preview = {
  secs: string[];
  look: string;
  fonts: string;
  web: Record<string, string>;
};
type Case = {
  held: Held;
  start: Held | null;
  base: Src | null;
  theirs: Src;
  chain: Chain;
  counting: Decision[];
  mine: Src;
  rows: Row[];
};

const ASKED = object({
  id: text,
  items: list(object({ item: text, seen: maybe(textOrNull) })),
  side: maybe(oneOf(["theirs", "mine"])),
  scripts: maybe(oneOf([true, false])),
  by: maybe(text),
  after: maybe(text),
});
const CARRIED = (scripts: string) =>
  `这一页带着一段程序（${scripts}），收进来会在你的电脑上跑。信得过`;
const SEATED = (by: string) => `${by}发回的页照他那边的位置放，不能挑放在哪儿`;

export const EVERY = "all";
const AS_PAGE = "页/",
  BARE: ReadonlySet<string> = new Set([
    EVERY,
    ...(["order", "theme", "master", "guides", "settings"] as const).map(wordOf),
    ...[PARTS.order, PARTS.sections, PARTS.orderAndSections].map(words => recorded(words)),
  ]);
export const quoted = (word: string): string =>
  /^(?!~)[\p{L}\p{N}_./~-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/gu;
function inShort(name: string): boolean {
  const seen = name.replace(UNSEEN, "");
  return !BARE.has(seen) && !/^\p{Dash}/u.test(seen);
}
export const typedAs = (row: Pick<Row, "item" | "title">): string[] => {
  if (!isPageItem(row.item)) return [nameOf(row), wordOf(row.item)];
  const name = nameIn(row.item);
  return [...(inShort(name) ? [name] : []), `${AS_PAGE}${name}`];
};
export const typedOf = (row: Pick<Row, "item" | "title">): string => quoted(typedAs(row)[0]!);

export const placeOf = ({ item, page, number, title }: Row): string =>
  !isPageItem(item)
    ? nameOf({ item, title })
    : page === null && title !== null
      ? `「${title}」`
      : `第 ${number} 页`;

const ON_PAGE: Voice = {
  settled: row => `${placeOf(row)}已经定过了。要改主意，先撤掉那一条`,
  gone: row => `${placeOf(row)}收过，后来从稿子里删掉了，现在就不在稿子里，不用再留我的`,
  settledOther: row => `${placeOf(row)}已经拿过了。要重新拿，先撤掉那一条`,
  both: row => `${placeOf(row)}两边都改了，没收。写明用谁的再收`,
  wont: (row, why) => `${placeOf(row)}收不了：${why}`,
  scripts: paths => `${CARRIED(paths)}再点一次`,
  stale: row => `${placeOf(row)}刚又改过，没收。看一眼现在的再点`,
  seated: by => SEATED(by),
  again: "再点一次",
};
export const BY_COMMAND: Voice = {
  settled: row =>
    `${typedOf(row)} 已经定过了（${row.side === "theirs" ? "收了" : "没收"}）。要改主意，先在「改动历史」里撤掉那一条`,
  gone: row => `${typedOf(row)} 收过，后来从稿子里删掉了，现在就不在稿子里。要再收，去掉 --mine`,
  settledOther: row => `${typedOf(row)} 已经拿过了。要重新拿，先在「改动历史」里撤掉那一条`,
  both: (row, by) => `${placeOf(row)}两边都改了，没收。用${by}的加 --theirs，留我的加 --mine`,
  wont: (row, why) => `${placeOf(row)}收不了：${why}。留我的加 --mine`,
  scripts: paths => `${CARRIED(paths)}再加 --with-scripts`,
  stale: row => `${placeOf(row)}刚又改过，没收。看一眼现在的，再收一次`,
  seated: by => `${SEATED(by)}。去掉 --after 再收`,
  again: "再跑一次",
};

export const isOpen = ({ state }: Row): boolean => state !== "settled";
const among = seatOf;

const voiceFor = (voice: Voice, { start }: Pick<Case, "start">): Voice =>
  start ? voice : { ...voice, settled: voice.settledOther, wont: (_, why) => why };

const chainOf = (held: Held, start: Held | null, all: readonly Held[]) =>
  start ? [...earlierOf(held, all), held.id] : [held.id];

function asOther(rows: readonly Row[], theirs: Src): Row[] {
  const his = seatsOf(theirs);
  return rows.map(row => {
    const { number, title } = among(his, nameIn(row.item))!;
    return {
      ...row,
      number,
      title,
      label: `第 ${number} 页 ${title}${isOpen(row) ? "" : "，拿了"}`,
    };
  });
}

function caseOf(
  root: string,
  held: Held,
  tree: string,
  known?: Pick<Case, "start" | "base" | "theirs" | "chain">,
  start = known ? known.start : startOf(root, held),
  all?: readonly Held[],
): Case {
  const read = new Map<string, Uint8Array>(),
    { base, theirs } = known ?? {
      base: start && srcIn(root, start.tree, read),
      theirs: srcIn(root, held.tree, read),
    };
  const { applied, undone } = readHistory(root),
    works = known ? [] : (all ?? worksReceived(root)),
    ids = known?.chain.ids ?? chainOf(held, start, works),
    counting = countingIn(applied, lineOf(root), ids),
    mine = srcNow(root, tree),
    rows = rowsOf(base, theirs, mine, counting, signed(held.header.by)),
    wont = sizesApart(rawIn(theirs.texts[DECK_FILE]) ?? {}, rawIn(mine.texts[DECK_FILE]) ?? {});
  return {
    held,
    start,
    base,
    theirs,
    chain: {
      ...(known?.chain ?? {
        ids,
        told: [...applied, ...undone],
        ...originsIn(root, held, start, works),
      }),
      numbers: numbersIn(applied),
    },
    counting,
    mine,
    rows: (start ? rows : asOther(rows, theirs)).map(row =>
      isPageItem(row.item) && (isOpen(row) || isGone(row)) && row.how !== "dropped"
        ? { ...row, wont }
        : row,
    ),
  };
}

const isWork = ({ header }: Held): boolean => header.kind !== "comments";
const worksReceived = (root: string): Held[] => allHeld(root, "received").filter(isWork);

const UNREAD = "这一份现在读不出来，看不到改了什么";
function whyStuck(error: unknown): string {
  if (error instanceof BrokenFile) throw error;
  const said = plainMessage(error);
  return said === null || error instanceof GitError ? UNREAD : everyLine(said);
}
function legible<T>(job: () => T): T {
  try {
    return job();
  } catch (e) {
    throw new Conflict(whyStuck(e));
  }
}

function received(root: string, id: string): Held {
  const held = legible(() => heldIn(root, "received", id));
  if (!held || !isWork(held))
    throw new Conflict("收到的这一份已经不在这份稿子里了。把文件再收一次");
  return held;
}

export function treeSent(root: string, id: string): string {
  ownRepo(root, "收稿", false);
  return received(root, id).tree;
}

function standing(
  root: string,
  held: Held,
  all: readonly Held[],
  now = replacedBy(held.id, all)
    ? null
    : caseOf(root, held, treeNow(root), undefined, undefined, all),
): Standing {
  const { id, header } = held;
  return {
    id,
    by: signed(header.by),
    ts: header.ts,
    title: plain(header.title),
    whole: (now ? now.start : startOf(root, held)) === null,
    newer: replacedBy(id, all)?.id ?? null,
    rows: now ? now.rows : [],
  };
}

export function standingOf(root: string, id: string): Standing {
  ownRepo(root, "收稿", false);
  return legible(() => standing(root, received(root, id), worksReceived(root)));
}

export function waiting(root: string): Waiting[] {
  ownRepo(root, "收稿", false);
  const { held: received, unread } = eachHeld(root, "received"),
    all = received.filter(isWork);
  if (!all.length && !unread.length) return [];
  const starts = new Map(
      [...received, ...allHeld(root, "given")].map((held): [string, Held] => [held.id, held]),
    ),
    tree = treeNow(root),
    startIn = ({ header: { base } }: Held) => (base === null ? null : starts.get(base));
  const stuck = (id: string, error: unknown, header?: Header): Waiting => ({
    id,
    by: header ? signed(header.by) : "",
    ts: header?.ts ?? "",
    title: header ? plain(header.title) : "",
    whole: false,
    newer: null,
    rows: [],
    stuck: whyStuck(error),
  });
  const rowFor = (one: Held): Waiting => {
    try {
      const now = caseOf(root, one, tree, undefined, startIn(one), all);
      return { ...standing(root, one, all, now), stuck: null };
    } catch (e) {
      return stuck(one.id, e, one.header);
    }
  };
  return [
    ...all
      .filter(({ id, header }) => header.base !== null && !replacedBy(id, all))
      .map(rowFor)
      .filter(({ stuck, whole, rows }) => stuck !== null || (!whole && rows.some(isOpen)))
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)),
    ...unread.map(({ id, error }) => stuck(id, error)),
  ];
}

export const laterSaid = (
  root: string,
  { by, newer }: Pick<Standing, "by" | "newer">,
): string | null =>
  newer === null
    ? null
    : `${by}后来又发过一份（${minute(received(root, newer).header.ts)}），这一份里有的那一份都有`;

function namesHere({ base, theirs, mine, counting }: Case): {
  seated: (page: string) => string | undefined;
  twins: ReadonlyMap<string, string>;
  nameOf: (page: string) => string | null;
} {
  const [was, his, own] = [base ? seatsOf(base) : [], seatsOf(theirs), seatsOf(mine)],
    at = mapped(was, own, counting),
    twins = twinsOf(base, theirs, mine, counting),
    seated = (page: string) => {
      const landed = lastTaken(pageItem(page), counting);
      return at(page)?.name ?? (landed ? pageName(landed.file) : among(was, page)?.name);
    };
  return {
    seated,
    twins,
    nameOf: page => {
      const name = seated(page) ?? twins.get(page);
      if (name !== undefined) return name;
      if (among(his, page) || !sourcePath(`pages/${page}.forge`)) return null;
      return landingName({
        own: page,
        inBase: false,
        here: own.map(seat => seat.name),
        used: [],
        earlier: [],
      });
    },
  };
}

function chainIn({ held }: Case, all: readonly Held[]): Held[] {
  const earlier = earlierOf(held, all);
  return all.filter(({ id }) => id === held.id || earlier.includes(id));
}
const talkOf = (
  { held, start, chain }: Case,
  told: readonly Json[],
  spokenOf: Origins["spokenOf"] = chain.spokenOf,
) => ({
  theirs: awaiting(held.comments, spokenOf),
  by: signed(held.header.by),
  known: [start?.comments ?? null, ...told],
});

function toldBefore(
  root: string,
  now: Case,
  all: readonly Held[],
  { seated } = namesHere(now),
): Json[] {
  return chainIn(now, all)
    .filter(({ id }) => id !== now.held.id)
    .map(({ tree, comments, heard: also = [] }) => {
      const his = seatsOf({ texts: textsIn(root, tree) });
      return onPages(
        comments,
        page => seated(page) !== undefined || !among(his, page) || also.includes(page),
      );
    });
}

function heard(root: string, now: Case, all: readonly Held[], fresh: boolean): Gathered {
  if (!now.start) return NOTHING;
  const { held } = now,
    { heard: had = [] } = held,
    names = namesHere(now),
    due = Object.keys(pagesIn(held.comments)).filter(
      page => names.twins.has(page) && !had.includes(page),
    );
  if (!fresh && !due.length) return NOTHING;
  const gathered = gather(root, {
    ...talkOf(now, toldBefore(root, now, all, names), (page, spot) => {
      const twin = names.twins.get(page);
      return twin === undefined || "waits" in spot
        ? now.chain.spokenOf(page, spot)
        : originAt(now.chain.numbers, twin, spot.variant);
    }),
    nameOf: names.nameOf,
    ...(fresh ? {} : { only: due }),
  });
  if (due.length) noteHeard(root, held, [...had, ...due]);
  return {
    came: gathered.came,
    back: () => {
      if (!gathered.back()) return false;
      if (due.length && !fresh) noteHeard(root, held, had);
      return true;
    },
  };
}

export function newWords(root: string, id: string, theirs: Json): number {
  if (theirs === null) return 0;
  const now = caseOf(root, received(root, id), treeNow(root)),
    { known, by } = talkOf(now, toldBefore(root, now, worksReceived(root)));
  return unheardIn(root, { theirs, by, known, nameOf: page => page });
}

export function placesOf(root: string, pages: readonly string[]): string {
  const here = pagesNow(root).map(pageName),
    at = pages.map(name => here.indexOf(name) + 1),
    numbers = at.filter(Boolean).sort((a, b) => a - b);
  if (!numbers.length) return at.length ? recorded(SPOTS.gone) : "";
  return recorded(at.includes(0) ? SPOTS.both : SPOTS.pages, { names: numbers.join("、") });
}
export const tornIn = ({ dropped }: Came): string[] =>
  dropped ? [recorded(TOLD.torn, { n: dropped })] : [];

const pagesIn = (comments: Json | null): Raw =>
  isRaw(comments) && isRaw(comments.pages) ? comments.pages : {};
const threadsAt = (page: Json): number =>
  isRaw(page) && Array.isArray(page.marks) ? page.marks.length : 0;

function listened(root: string, parcel: Parcel): ReturnType<typeof arrive> {
  const {
      id,
      manifest: { header, comments: theirs },
    } = parcel,
    start = header.base === null ? null : heldIn(root, "given", header.base);
  if (!start)
    throw new DeckError(
      "这些批注不是写在这份稿子导出的网页上的，没收。在当初导出那个网页的那份稿子里收",
    );
  const by = signed(header.by),
    fresh = heldIn(root, "received", id) === null,
    given = new Set(Object.keys(pagesIn(start.comments))),
    stray = Object.entries(pagesIn(theirs))
      .filter(([page]) => !given.has(page))
      .reduce((sum, [, page]) => sum + threadsAt(page), 0),
    earlier = allHeld(root, "received")
      .filter(held => !isWork(held) && held.header.base === start.id && held.id !== id)
      .map(({ comments }) => comments),
    here = pagesNow(root).map(pageName);
  hold(root, "received", parcel);
  try {
    const { came, back } = fresh
        ? gather(root, {
            theirs: awaiting(
              onPages(theirs, page => given.has(page)),
              (page, spot) =>
                "variant" in spot ? originAt(start.numbers ?? [], page, spot.variant) : null,
            ),
            known: [start.comments, ...earlier],
            by,
            nameOf: page => here.find(name => alike(name, page)) ?? page,
          })
        : NOTHING,
      places = placesOf(root, came.pages);
    return {
      received: {
        id,
        by,
        ts: header.ts,
        title: plain(header.title),
        whole: false,
        newer: null,
        rows: [],
        fresh,
        comments: came,
        told: [
          came.added
            ? recorded(places ? TOLD.commentsAt : TOLD.comments, {
                who: by,
                n: came.added,
                spots: places,
              })
            : recorded(TOLD.noComments, { who: by }),
          ...(fresh && stray ? [recorded(TOLD.stray, { n: stray })] : []),
          ...tornIn(came),
        ],
      },
      back: () => {
        if (fresh && back()) drop(root, id);
      },
    };
  } catch (e) {
    if (fresh) drop(root, id);
    throw e;
  }
}

export const receive = (root: string, file: Uint8Array): Received => arrive(root, file).received;

export function arrive(
  root: string,
  file: Uint8Array | Parcel,
): { received: Received; back: () => void } {
  ownRepo(root, "收稿", false);
  const parcel = file instanceof Uint8Array ? readParcel(file) : file,
    { kind, skeleton, base, baseBy } = parcel.manifest.header,
    here = skeletonVersion(root),
    giver = plain(baseBy);
  if (newerThan(skeleton, here))
    throw new DeckError(
      `这个文件是用骨架 ${skeleton} 做的，这份稿子是 ${here}，会读错。先把骨架升级，再收一次`,
    );
  if (kind === "comments") return listened(root, parcel);
  if (kind === "changes" && (base === null || !heldAny(root, base)))
    throw new DeckError(
      giver
        ? `这份改动是接着${giver}打包的那一份改的，这份稿子没见过那一份，对不上。让${giver}把他那份打包发给你，先收那一份，再收这一份`
        : "这份改动是接着另一份稿子改的，对不上。让对方用「打包给同事」发整份",
    );
  ownRepo(root, "收稿");
  const fresh = heldIn(root, "received", parcel.id) === null,
    held = hold(root, "received", parcel),
    { id } = held;
  try {
    const all = worksReceived(root),
      now = replacedBy(id, all)
        ? null
        : caseOf(root, held, treeNow(root), undefined, undefined, all),
      { came, back } = now ? heard(root, now, all, fresh) : NOTHING;
    return {
      received: { ...standing(root, held, all, now), fresh, comments: came },
      back: () => {
        if (back() && fresh) drop(root, id);
      },
    };
  } catch (e) {
    if (fresh) drop(root, id);
    throw e;
  }
}

const SAME = "这一样现在两边一样，没有要收的。重新看一眼现在的",
  WONT = "收不了";

function currentOf(root: string, id: string): Held {
  const held = received(root, id),
    newer = replacedBy(id, worksReceived(root)),
    later = laterSaid(root, { by: signed(held.header.by), newer: newer?.id ?? null });
  if (later) throw new Conflict(later);
  return held;
}

function placeFor(
  { start, mine }: Case,
  after: string | undefined,
  by: string,
  voice: Voice,
): void {
  if (after === undefined) return;
  if (start) throw new Conflict(voice.seated(by));
  if (!among(seatsOf(mine), after))
    throw new Conflict(`没有 ${plain(after)} 这一页了，不知道放在哪儿。重新看一眼现在的页再拿`);
}

export async function preview(
  root: string,
  past: Past,
  id: string,
  item: string,
  after?: string,
): Promise<Preview> {
  ownRepo(root, "收稿", false);
  if (!isPageItem(item)) throw new Conflict(`${wordOf(item)}不是一页，没有可看的`);
  const held = currentOf(root, id),
    now = legible(() => caseOf(root, held, treeNow(root))),
    { rows, base, theirs, mine, counting, chain } = now,
    row = rows.find(one => one.item === item);
  if (!row) throw new Conflict(SAME);
  if (row.how === "dropped") throw new Conflict(`${signed(held.header.by)}删了这一页，没有可看的`);
  if (row.wont !== null) throw new Conflict(`${WONT}：${row.wont}`);
  placeFor(now, after, signed(held.header.by), ON_PAGE);
  const { tree, file } = await drawable(WONT, () =>
      planned(root, base, theirs, mine, row.item, counting, chain, { after }),
    ),
    name = pageName(file),
    deck = await past.deck(tree, WONT);
  await drawable(WONT, () => {
    const wrong = faultsIn(onDisk(deck.root), deck).filter(fault => fault.page === name);
    if (wrong.length)
      throw new DeckError(wrong.map(({ where, why }) => `${where}：${why}`).join("\n"));
    return assemble(
      { ...deck, config: { ...deck.config, favicon: "" } },
      null,
      undefined,
      () => [],
    );
  });
  return past.apart(tree, name);
}

export function checked(
  row: Row | undefined,
  { side, scripts }: Asked,
  by: string,
  voice: Voice,
): Row {
  if (!row) throw new Conflict(SAME);
  if (isGone(row) && side === "mine") throw new Conflict(voice.gone(row));
  if (!isOpen(row) && !isGone(row)) throw new Conflict(voice.settled(row));
  if (row.state === "both" && side === undefined) throw new Conflict(voice.both(row, by));
  if (side === "mine") return row;
  if (row.wont !== null) throw new Conflict(voice.wont(row, row.wont));
  if (row.scripts.length && !scripts) throw new Conflict(voice.scripts(row.scripts.join("、")));
  return row;
}

const decided = ({ held, start, theirs }: Case, row: Row) => ({
  from: held.id,
  by: plain(held.header.by),
  item: row.item,
  how: row.how,
  ...(row.number === null ? {} : { number: row.number }),
  ...(row.title === null ? {} : { title: row.title }),
  ...(start ? {} : { deck: plain(held.header.title) }),
  theirs: marksIn(theirs).get(row.item) ?? null,
});
const EMPTY = { touches: [], cuts: [] };

function orderKept({ base, theirs, mine, counting }: Case): Pick<Taken, "order"> {
  const lists = listsIn(base, theirs, mine, counting);
  return { order: { theirs: onlyIn(lists.theirs, lists.mine) } };
}

function keepMine(root: string, now: Case, row: Row, shown: Shown, by: string): Change {
  const file = Object.keys(now.mine.texts).find(
    path =>
      row.page !== null &&
      path !== DECK_FILE &&
      path.endsWith(".forge") &&
      pageName(path) === row.page,
  );
  return allOrNothing(
    root,
    shown,
    [],
    () =>
      recordTurn(
        root,
        shown,
        by,
        file ?? DECK_FILE,
        "take",
        recorded(CHANGED.take),
        {
          take: {
            ...decided(now, row),
            side: "mine",
            kept: newest(root),
            ...(row.item === "order" ? orderKept(now) : {}),
            patch: EMPTY,
          },
        },
        {},
      ).change!,
  );
}

function besides(
  { theirs, held }: Case,
  changes: readonly Change[],
  rows: readonly Row[],
): string[] {
  const used = new Set(
    changes.flatMap(({ take }) =>
      take!.side === "theirs" ? usedIn(theirs, take!.item as Item) : [],
    ),
  );
  return rows
    .filter(row => isOpen(row) && used.has(row.item))
    .map(({ item }) => {
      const [kind, name] = wordOf(item).split(/\/(.*)/s);
      return `「${name}」这个${kind}${signed(held.header.by)}也改了，在清单里另外收`;
    });
}

function tookOther(
  { held }: Case,
  { number }: Row,
  tree: Pick<Src, "texts">,
  { file, came, fitted }: Pick<Planned, "file" | "came" | "fitted">,
): string {
  const at = among(seatsOf(tree), pageName(file))!.number,
    beside = came.map(item => {
      const [kind, name] = wordOf(item).split(/\/(.*)/s);
      return `${kind}「${name}」`;
    });
  return [
    recorded(beside.length ? TOLD.tookWith : TOLD.took, {
      deck: plain(held.header.title),
      n: number!,
      page: at,
      parts: beside.join("、"),
    }),
    ...fitted,
  ].join("。");
}

export async function take(
  root: string,
  past: Past,
  asked: Json,
  shown: Shown,
  voice: Voice = ON_PAGE,
): Promise<Took> {
  const fault = ASKED.fault(asked);
  if (fault || !ASKED.fits(asked)) throw new BadRequest(`收哪几样${fault?.at}${fault?.says}`);
  ownRepo(root, "收稿", false);
  const { id, side, by = "" } = asked,
    held = currentOf(root, id);
  let now = legible(() => caseOf(root, held, treeNow(root))),
    { after } = asked;
  const giver = signed(held.header.by),
    said = voiceFor(voice, now);
  placeFor(now, after, giver, voice);
  if (side === "mine" && !now.start)
    throw new Conflict(
      `《${plain(held.header.title)}》是另一份稿子，只有拿和不拿，没有留我的。不想要的页不写就行`,
    );
  const rowOf = (item: string) => now.rows.find(row => row.item === item);
  const rows = [
    ...new Map(
      asked.items.map(({ item, seen }) => {
        const row = checked(rowOf(item), asked, giver, said);
        if (seen !== undefined && seen !== row.seen) throw new Conflict(said.stale(row));
        return [item, row];
      }),
    ).values(),
  ];
  const changes: Change[] = [],
    told: string[] = [],
    comments: Took["comments"] = {};
  let kept: string | null | undefined,
    stopped: Stopped | null = null;
  const due = new Map(rows.map(row => [row.item, row.seen])),
    came = new Set<string>();
  const landed = (tree: string, rest: readonly Row[]): void => {
    const then = rest.length ? caseOf(root, held, tree, now).rows : [];
    for (const { item } of rest)
      if (rowOf(item)?.seen === due.get(item))
        due.set(item, then.find(row => row.item === item)?.seen ?? null);
  };
  const land = async (first: Row, rest: readonly Row[]): Promise<Change> => {
    const seen = moment(root);
    now = caseOf(root, held, seen.tree, now);
    const fresh = rowOf(first.item);
    if (fresh && fresh.seen !== due.get(first.item)) throw new Conflict(said.stale(fresh));
    const row = checked(fresh, asked, giver, said);
    if (side === "mine") return keepMine(root, now, row, shown, by);
    placeFor(now, after, giver, voice);
    const plan = planned(root, now.base, now.theirs, now.mine, row.item, now.counting, now.chain, {
        after,
      }),
      ready = await landTree(root, past, seen.tree, plan.tree, "收");
    still(treeNow(root) === seen.tree, "收", voice.again);
    kept ??= keepMoment(root, seen, KEPT_BEFORE_TAKE) ?? newest(root);
    const landing = srcNow(root, plan.tree),
      waits =
        now.start !== null &&
        isPageItem(row.item) &&
        namesHere(now).nameOf(nameIn(row.item)) === null,
      files = [...ready.files, ...(waits || plan.more.numbers ? REVIEWED : [])];
    const change = allOrNothing(root, shown, files, () => {
      const { moves, patch } = ready.land(),
        [there, here] = [now.theirs, landing].map(src => marksIn(src)) as [Marks, Marks];
      const { change: made } = recordTurn(
        root,
        shown,
        by,
        plan.file,
        "take",
        recorded(CHANGED.take),
        {
          take: {
            ...decided(now, row),
            side: "theirs",
            mine: here.get(isPageItem(row.item) ? pageItem(pageName(plan.file)) : row.item) ?? null,
            kept: kept!,
            ...(plan.came.length
              ? {
                  with: plan.came.map(item => ({
                    item,
                    theirs: there.get(item)!,
                    mine: here.get(item)!,
                  })),
                }
              : {}),
            ...plan.more,
            patch,
          },
        },
        moves,
      );
      if (plan.more.numbers)
        follow(root, now.chain.numbers, (page, origin) =>
          page === pageName(plan.file) ? now.chain.knownAs(nameIn(row.item), origin) : origin,
        );
      if (waits) {
        const told = chainIn(now, worksReceived(root)).map(({ comments: his, heard: also = [] }) =>
            onPages(his, page => also.includes(page)),
          ),
          { added } = gather(root, {
            ...talkOf(now, told),
            nameOf: () => pageName(plan.file),
            only: [nameIn(row.item)],
            here: pagesNow(root).map(pageName),
          }).came;
        if (added) comments[row.item] = added;
      }
      return made!;
    });
    if (now.start) {
      const word = isPageItem(row.item) ? pageName(plan.file) : wordOf(row.item);
      told.push(...plan.told, ...plan.fitted.map(line => `${word}：${line}`));
    } else {
      told.push(tookOther(now, row, landing, plan));
      after = pageName(plan.file);
    }
    for (const item of plan.came) came.add(item);
    landed(plan.tree, rest);
    return change;
  };
  for (const [k, row] of rows.entries()) {
    if (came.has(row.item)) {
      told.push(`${wordOf(row.item)} 跟着前面收的一起进来了`);
      continue;
    }
    try {
      changes.push(await land(row, rows.slice(k + 1)));
    } catch (e) {
      const why = plainMessage(e);
      if (why === null || rows.length === 1) throw e;
      stopped = { item: row.item, why, untouched: rows.slice(k + 1).map(({ item }) => item) };
      break;
    }
  }
  let left: Row[] = [];
  try {
    left = standingOf(root, id).rows;
    told.push(...besides(now, changes, left));
  } catch (e) {
    told.push(`剩下的几样列不出来：${whyStuck(e)}`);
  }
  return {
    changes,
    rows: left,
    told,
    comments,
    stopped,
  };
}
