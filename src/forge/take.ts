import { KEPT_BEFORE_TAKE } from "../deck/archive.ts";
import { BadRequest, Conflict, DeckError, plainMessage } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { newest, treeNow } from "./archive.ts";
import { assemble } from "./build.ts";
import { type Case, openCase, seenNow, worksReceived } from "./case.ts";
import { DECK_FILE, type Json } from "./deck.ts";
import { follow, REVIEWED } from "./follow.ts";
import { chainIn, namesHere, talkOf } from "./heard.ts";
import { type Held, ownRepo } from "./held.ts";
import { keepMoment, moment } from "./kept.ts";
import { type Planned, planned, srcNow, usedIn } from "./merge.ts";
import { signed } from "./pack.ts";
import { pagesNow } from "./pages.ts";
import { drawable, type Past } from "./past.ts";
import { laterSaid, legible, received, standingOf, whyStuck } from "./receive.ts";
import { CHANGED, recorded, TOLD } from "./recorded.ts";
import { shown as plain } from "./shown.ts";
import { landTree, still } from "./restore.ts";
import { gather } from "./review.ts";
import { list, maybe, object, oneOf, text, textOrNull } from "./shape.ts";
import { onDisk } from "./shelf.ts";
import {
  isGone,
  isOpen,
  isPageItem,
  listsIn,
  nameIn,
  onlyIn,
  pageItem,
  replacedBy,
  type Row,
  seatOf as among,
  type Side,
  type Taken,
  wordOf,
} from "./standing.ts";
import { onPages } from "./threads.ts";
import { faultsIn } from "./uses.ts";
import { ON_PAGE, type Voice } from "./voice.ts";
import type { Shown } from "./book.ts";
import type { Item } from "./fitted.ts";
import type { Change } from "./history.ts";
import { allOrNothing, recordTurn } from "./store.ts";

export type Stopped = { item: Item; why: string; untouched: Item[] };
export type Took = {
  changes: Change[];
  rows: Row[];
  told: string[];
  comments: Partial<Record<Item, number>>;
  stopped: Stopped | null;
};
export type Asked = { side?: Taken["side"] | undefined; scripts?: boolean | undefined };
export type Preview = {
  secs: string[];
  look: string;
  fonts: string;
  web: Record<string, string>;
};

const ASKED = object({
  id: text,
  items: list(object({ item: text, seen: maybe(textOrNull) })),
  side: maybe(oneOf(["theirs", "mine"])),
  scripts: maybe(oneOf([true, false])),
  by: maybe(text),
  after: maybe(text),
});

const voiceFor = (voice: Voice, { start }: Pick<Case, "start">): Voice =>
  start ? voice : { ...voice, settled: voice.settledOther, wont: (_, why) => why };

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
  if (!among(mine.seats, after))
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
    now = legible(() => openCase(root, held, treeNow(root))),
    row = now.rows.find(one => one.item === item);
  if (!row) throw new Conflict(SAME);
  if (row.how === "dropped") throw new Conflict(`${signed(held.header.by)}删了这一页，没有可看的`);
  if (row.wont !== null) throw new Conflict(`${WONT}：${row.wont}`);
  placeFor(now, after, signed(held.header.by), ON_PAGE);
  const { tree, file } = await drawable(WONT, () =>
      planned(root, now, row.item, now.chain, { after }),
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
  theirs: theirs.marks.get(row.item) ?? null,
});
const EMPTY = { touches: [], cuts: [] };

function orderKept(now: Case): Pick<Taken, "order"> {
  const lists = listsIn(now);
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
  { seats }: Side,
  { file, came, fitted }: Pick<Planned, "file" | "came" | "fitted">,
): string {
  const at = among(seats, pageName(file))!.number,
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
  let now = legible(() => openCase(root, held, treeNow(root))),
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
  const landed = (mine: Side, rest: readonly Row[]): void => {
    const then = rest.length ? seenNow(root, now, mine).rows : [];
    for (const { item } of rest)
      if (rowOf(item)?.seen === due.get(item))
        due.set(item, then.find(row => row.item === item)?.seen ?? null);
  };
  const land = async (first: Row, rest: readonly Row[]): Promise<Change> => {
    const seen = moment(root);
    now = seenNow(root, now, srcNow(root, seen.tree));
    const fresh = rowOf(first.item);
    if (fresh && fresh.seen !== due.get(first.item)) throw new Conflict(said.stale(fresh));
    const row = checked(fresh, asked, giver, said);
    if (side === "mine") return keepMine(root, now, row, shown, by);
    placeFor(now, after, giver, voice);
    const plan = planned(root, now, row.item, now.chain, { after }),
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
        [there, here] = [now.theirs.marks, landing.marks];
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
    landed(landing, rest);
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
