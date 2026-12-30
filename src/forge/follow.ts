import { textsIn } from "./archive.ts";
import { allOrNothing, type Change, patchIn, readHistory, type Shown } from "./edit.ts";
import type { Held } from "./held.ts";
import { bringerIn, broughtBy, type Numbers, numbersIn, originAt } from "./numbers.ts";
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
): { originOf: OriginOf; isHis: (origin: string) => boolean } {
  const by = signed(held.header.by),
    earlier = earlierOf(held, all),
    read = new Map<string, Seat[]>(),
    seatIn = ({ id, tree }: Held, page: string, n: number): Seat | undefined => {
      if (!read.has(id)) read.set(id, seatsOf({ texts: textsIn(root, tree) }));
      const seat = seatOf(read.get(id)!, page);
      return seat && (seat.use === n || seat.asides.has(n)) ? seat : undefined;
    };
  return {
    originOf: (page, n) => {
      const was = start && seatIn(start, page, n);
      if (was) return originAt(start.numbers ?? [], was.name, n);
      const first = earlier.find(id => {
        const one = all.find(other => other.id === id);
        return !one || seatIn(one, page, n) !== undefined;
      });
      return broughtBy(first ?? held.id, by, n);
    },
    isHis: origin => {
      const from = bringerIn(origin);
      return from?.by === by && [...earlier, held.id].includes(from.id);
    },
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
