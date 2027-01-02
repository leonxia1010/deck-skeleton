import { pageName } from "../deck/names.ts";
import { textsIn } from "./archive.ts";
import type { Case } from "./case.ts";
import { isRaw, type Json, type Raw } from "./deck.ts";
import type { Origins } from "./follow.ts";
import { type Held, noteHeard } from "./held.ts";
import { landingName } from "./merge.ts";
import { originAt } from "./numbers.ts";
import { signed } from "./pack.ts";
import { sourcePath } from "./parcel.ts";
import { pagesNow } from "./pages.ts";
import { recorded, SPOTS, TOLD } from "./recorded.ts";
import { type Came, gather, type Gathered, NOTHING } from "./review.ts";
import {
  earlierOf,
  lastTaken,
  mapped,
  pageItem,
  seatOf as among,
  seatsOf,
  twinsOf,
} from "./standing.ts";
import { awaiting, onPages } from "./threads.ts";

export function namesHere(now: Case): {
  seated: (page: string) => string | undefined;
  twins: ReadonlyMap<string, string>;
  nameOf: (page: string) => string | null;
} {
  const { base, theirs, mine, counting } = now,
    [was, his, own] = [base?.seats ?? [], theirs.seats, mine.seats],
    at = mapped(was, own, counting),
    twins = twinsOf(now),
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

export function chainIn({ held }: Case, all: readonly Held[]): Held[] {
  const earlier = earlierOf(held, all);
  return all.filter(({ id }) => id === held.id || earlier.includes(id));
}
export const talkOf = (
  { held, start, chain }: Case,
  told: readonly Json[],
  spokenOf: Origins["spokenOf"] = chain.spokenOf,
) => ({
  theirs: awaiting(held.comments, spokenOf),
  by: signed(held.header.by),
  known: [start?.comments ?? null, ...told],
});

export function toldBefore(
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

export function heard(root: string, now: Case, all: readonly Held[], fresh: boolean): Gathered {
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

export function placesOf(root: string, pages: readonly string[]): string {
  const here = pagesNow(root).map(pageName),
    at = pages.map(name => here.indexOf(name) + 1),
    numbers = at.filter(Boolean).sort((a, b) => a - b);
  if (!numbers.length) return at.length ? recorded(SPOTS.gone) : "";
  return recorded(at.includes(0) ? SPOTS.both : SPOTS.pages, { names: numbers.join("、") });
}
export const tornIn = ({ dropped }: Came): string[] =>
  dropped ? [recorded(TOLD.torn, { n: dropped })] : [];

export const pagesIn = (comments: Json | null): Raw =>
  isRaw(comments) && isRaw(comments.pages) ? comments.pages : {};
