import { textsIn } from "./archive.ts";
import type { Shown } from "./book.ts";
import { allOrNothing } from "./store.ts";
import { type Held, heldAny, isHeld } from "./held.ts";
import { type Change, numbersIn, patchIn, readHistory } from "./history.ts";
import { labelIn, numbersAtSeat } from "./labels.ts";
import { bringerIn, broughtBy, isOwn, type Numbers, originAt } from "./numbers.ts";
import { originOf as copiedFrom, signed } from "./pack.ts";
import { reseat, REVIEW_FILES } from "./review.ts";
import { earlierOf, type Seat, seatOf, seatsOf } from "./standing.ts";
import { seated, type Spot } from "./threads.ts";

export type OriginOf = (page: string, n: number) => string;
export type KnownAs = (page: string, origin: string) => string;

export const REVIEWED = REVIEW_FILES.map(path => ({ path }));

export const numbersNow = (root: string): Numbers => numbersIn(readHistory(root).applied);

export type Origins = {
  originOf: OriginOf;
  startedAs: OriginOf;
  broughtAs: OriginOf;
  spokenOf: (page: string, spot: Spot) => string | null;
  knownAs: KnownAs;
  isHis: (origin: string) => boolean;
};

export const startOf = (root: string, { header: { base } }: Held): Held | null =>
  base === null ? null : heldAny(root, base);

function startsAs(root: string, start: Held | null, all: readonly Held[]): OriginOf {
  if (!start) return (_, n) => String(n);
  if (isHeld(root, "given", start.id)) return (page, n) => originAt(start.numbers ?? [], page, n);
  if (copiedFrom(root)?.base === start.id) return (_, n) => String(n);
  return originsIn(root, start, startOf(root, start), all).originOf;
}

export function originsIn(
  root: string,
  held: Held,
  start: Held | null,
  all: readonly Held[],
): Origins {
  const by = signed(held.header.by),
    earlier = earlierOf(held, all),
    read = new Map<string, Seat[]>(),
    seatIn = ({ id, tree }: Held, page: string): Seat | undefined => {
      if (!read.has(id)) read.set(id, seatsOf({ texts: textsIn(root, tree) }));
      return seatOf(read.get(id)!, page);
    },
    carries = (one: Held, page: string, of: string) => {
      const seat = seatIn(one, page);
      return !!seat && numbersAtSeat(seat).some(n => originAt(one.origins ?? [], page, n) === of);
    },
    labelOf = (page: string, n: number) => originAt(held.origins ?? [], page, n),
    named = (page: string, of: string) => {
      const first = earlier.find(id => {
        const one = all.find(other => other.id === id);
        return !one || one.late || carries(one, page, of);
      });
      return broughtBy(first ?? held.id, by, of);
    },
    bringer = (origin: string) => {
      const from = bringerIn(origin);
      return from?.by === by && [...earlier, held.id].includes(from.id) ? from : null;
    };
  let starts: OriginOf | undefined;
  const startedAs: OriginOf = (page, n) => (starts ??= startsAs(root, start, all))(page, n);
  const calledAs = (page: string, of: string): string => {
    const was = start && seatIn(start, page);
    return was && isOwn(of) && numbersAtSeat(was).includes(Number(of))
      ? startedAs(was.name, Number(of))
      : named(page, of);
  };
  return {
    originOf: (page, n) => calledAs(page, labelOf(page, n)),
    startedAs,
    broughtAs: (page, n) => named(page, labelOf(page, n)),
    spokenOf: (page, spot) => {
      const of = labelIn(held.origins ?? [], page, spot);
      return of === null ? null : calledAs(page, of);
    },
    knownAs: (page, origin) => {
      const from = bringer(origin);
      return from && !isOwn(from.of) ? named(page, from.of) : origin;
    },
    isHis: origin => bringer(origin) !== null,
  };
}

export function follow(root: string, was: Numbers, known?: KnownAs): void {
  const now = numbersNow(root);
  reseat(root, state => seated(state, was, now, known));
}

export function followed<T>(
  root: string,
  shown: Shown,
  change: Change | undefined,
  job: () => T,
): T {
  if (!change || !(change.take ?? change.restore)?.numbers) return job();
  const was = numbersNow(root);
  return allOrNothing(root, shown, [...REVIEWED, ...(patchIn(change)?.files ?? [])], () => {
    const done = job();
    follow(root, was);
    return done;
  });
}
