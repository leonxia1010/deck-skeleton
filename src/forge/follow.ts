import { lineOf, textsIn } from "./archive.ts";
import { allOrNothing, type Change, patchIn, readHistory, type Shown } from "./edit.ts";
import { allHeld, heldAny } from "./held.ts";
import { signed } from "./pack.ts";
import { reseat, REVIEW_FILES } from "./review.ts";
import {
  alike,
  countingIn,
  earlierOf,
  isBefore,
  pageItem,
  seatsOf,
  type Taken,
} from "./standing.ts";
import { onVariants, renumbered } from "./threads.ts";

export type Renumbered = NonNullable<Taken["renumbered"]>;
type Turned = Pick<Change, "take" | "restore">;

export const REVIEWED = REVIEW_FILES.map(path => ({ path }));
export const numbersIn = ({ take, restore }: Turned): Renumbered =>
  take?.renumbered ?? restore?.renumbered ?? [];
const back = (numbers: Renumbered): Renumbered =>
  numbers.map(({ page, from, to }) => ({ page, from: to, to: from }));

function then(first: Renumbered, second: Renumbered): Renumbered {
  const at = (all: Renumbered, page: string, n: number) =>
    all.find(one => one.page === page && one.from === n);
  return [
    ...first.map(one => ({ ...one, to: at(second, one.page, one.to)?.to ?? one.to })),
    ...second.filter(({ page, from }) => !at(first, page, from)),
  ].filter(({ from, to }) => from !== to);
}

export function numbersBack(root: string, id: string): Renumbered {
  const line = lineOf(root);
  return readHistory(root)
    .applied.filter(({ take, restore }) => {
      const kept = (take ?? restore)?.kept ?? null;
      return kept !== null && isBefore(line, id, kept);
    })
    .reduceRight<Renumbered>((all, change) => then(all, back(numbersIn(change))), []);
}

function notHereYet(root: string, applied: readonly Change[]): Set<string> {
  const line = lineOf(root);
  const all = allHeld(root, "received");
  return new Set(
    all.flatMap(one => {
      const { id, header, comments } = one,
        his = onVariants(comments, signed(header.by)),
        start = header.base === null || !his.length ? null : heldAny(root, header.base);
      if (!start) return [];
      const was = seatsOf({ texts: textsIn(root, start.tree) }),
        given = new Set(onVariants(start.comments, "").flatMap(({ names }) => names)),
        counting = countingIn(applied, line, [...earlierOf(one, all), id]);
      return his.flatMap(({ page, variant, names }) => {
        const seat = was.find(({ name }) => alike(name, page)),
          known =
            given.has(names[0]!) ||
            (seat && (seat.use === variant || seat.asides.has(variant))) ||
            counting.some(
              ({ item, side, variants }) =>
                side === "theirs" && alike(item, pageItem(page)) && variants?.includes(variant),
            );
        return known ? [] : names;
      });
    }),
  );
}

export function follow(root: string, change: Change, forward = true): void {
  const all = numbersIn(change),
    turned = Map.groupBy(forward ? all : back(all), ({ page }) => page);
  if (!all.length) return;
  const others = readHistory(root).applied.filter(({ id }) => id !== change.id),
    waiting = notHereYet(root, change.restore ? [...others, change] : others);
  reseat(root, state =>
    renumbered(
      state,
      page => {
        const numbers = turned.get(page);
        return numbers && new Map(numbers.map(({ from, to }) => [from, to]));
      },
      waiting,
    ),
  );
}

export function followed<T>(
  root: string,
  shown: Shown,
  change: Change | undefined,
  forward: boolean,
  job: () => T,
): T {
  if (!change || !numbersIn(change).length) return job();
  return allOrNothing(root, shown, [...REVIEWED, ...(patchIn(change)?.files ?? [])], () => {
    const done = job();
    follow(root, change, forward);
    return done;
  });
}
