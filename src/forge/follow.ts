import { textsIn } from "./archive.ts";
import { allOrNothing, type Change, patchIn, readHistory, type Shown } from "./edit.ts";
import type { Held } from "./held.ts";
import { type Numbers, numbersIn, originAt } from "./numbers.ts";
import { signed } from "./pack.ts";
import { reseat, REVIEW_FILES } from "./review.ts";
import { earlierOf, type Seat, seatOf, seatsOf } from "./standing.ts";
import { seated } from "./threads.ts";

export type OriginOf = (page: string, n: number) => string;

export const REVIEWED = REVIEW_FILES.map(path => ({ path }));

export const numbersNow = (root: string): Numbers => numbersIn(readHistory(root).applied);

export function originsIn(
  root: string,
  held: Held,
  start: Held | null,
  all: readonly Held[],
): OriginOf {
  const seats = ({ tree }: Held) => seatsOf({ texts: textsIn(root, tree) }),
    was = start ? seats(start) : [],
    has = (his: readonly Seat[], page: string, n: number) => {
      const seat = seatOf(his, page);
      return seat !== undefined && (seat.use === n || seat.asides.has(n));
    };
  return (page, n) => {
    if (has(was, page, n)) return originAt(start!.numbers ?? [], seatOf(was, page)!.name, n);
    const first = earlierOf(held, all).find(id => {
      const one = all.find(other => other.id === id);
      return !one || has(seats(one), page, n);
    });
    return `${first ?? held.id}/${n}`;
  };
}

export function whoseIn(all: readonly Held[]): (origin: string) => string {
  return origin => {
    const from = origin.slice(0, origin.lastIndexOf("/")),
      one =
        all.find(({ id }) => id === from) ?? all.find(({ header }) => header.after.includes(from));
    return from && one ? signed(one.header.by) : "你";
  };
}

export function follow(root: string, was: Numbers): void {
  const now = numbersNow(root);
  reseat(root, state => seated(state, was, now));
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
