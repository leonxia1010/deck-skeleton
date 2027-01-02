import { GitError } from "../deck/archive.ts";
import { BrokenFile, Conflict, DeckError, plainMessage } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { lineOf, treeNow } from "./archive.ts";
import { skeletonVersion } from "./build.ts";
import { isWork, openCase, worksReceived } from "./case.ts";
import { isRaw, type Json } from "./deck.ts";
import { startOf } from "./follow.ts";
import { heard, pagesIn, placesOf, talkOf, toldBefore, tornIn } from "./heard.ts";
import { allHeld, drop, eachHeld, type Held, heldAny, heldIn, hold, ownRepo } from "./held.ts";
import { minute } from "./named.ts";
import { originAt } from "./numbers.ts";
import { signed } from "./pack.ts";
import { type Header, newerThan, type Parcel, readParcel } from "./parcel.ts";
import { pagesNow } from "./pages.ts";
import { recorded, TOLD } from "./recorded.ts";
import { everyLine, shown as plain } from "./shown.ts";
import { type Came, gather, NOTHING, unheardIn } from "./review.ts";
import { alike, countingIn, earlierOf, isOpen, replacedBy, type Row } from "./standing.ts";
import { awaiting, onPages } from "./threads.ts";
import { readHistory } from "./history.ts";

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

const UNREAD = "这一份现在读不出来，看不到改了什么";
export function whyStuck(error: unknown): string {
  if (error instanceof BrokenFile) throw error;
  const said = plainMessage(error);
  return said === null || error instanceof GitError ? UNREAD : everyLine(said);
}
export function legible<T>(job: () => T): T {
  try {
    return job();
  } catch (e) {
    throw new Conflict(whyStuck(e));
  }
}

export function received(root: string, id: string): Held {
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
  now = replacedBy(held.id, all) ? null : openCase(root, held, treeNow(root), all),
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
      const now = openCase(root, one, tree, all, startIn(one));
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

export function newWords(root: string, id: string, theirs: Json): number {
  if (theirs === null) return 0;
  const now = openCase(root, received(root, id), treeNow(root)),
    { known, by } = talkOf(now, toldBefore(root, now, worksReceived(root)));
  return unheardIn(root, { theirs, by, known, nameOf: page => page });
}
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
      now = replacedBy(id, all) ? null : openCase(root, held, treeNow(root), all),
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

export function decisionOn(root: string, id: string, item: string): string {
  treeSent(root, id);
  const all = allHeld(root, "received"),
    held = all.find(one => one.id === id)!,
    { applied } = readHistory(root),
    last = countingIn(applied, lineOf(root), [...earlierOf(held, all), id]).findLast(
      one => one.alone && alike(one.item, item),
    ),
    entry = last && applied.find(({ take }) => take?.patch === last.patch);
  if (!entry) throw new Conflict("这一样还没有定过，没有可撤的。重新看一眼现在的");
  return entry.id;
}
