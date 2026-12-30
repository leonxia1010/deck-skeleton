import { textsIn } from "./archive.ts";
import { heldAny, heldIn } from "./held.ts";
import { isOwn, type Numbers, originAt, seatsAt } from "./numbers.ts";
import type { Origin } from "./pack.ts";
import { sha1 } from "./parcel.ts";
import { type Seat, seatOf, seatsOf } from "./standing.ts";
import type { Texts } from "./worked.ts";

type Sent = { seats: Seat[]; numbers: Numbers; origins: Numbers };

export const numbersAtSeat = ({ use, asides }: Seat): number[] =>
  [use ?? 1, ...asides.keys()].sort((a, b) => a - b);

const numbersOn = ({ seats }: Pick<Sent, "seats">, page: string): number[] => {
  const seat = seatOf(seats, page);
  return seat ? numbersAtSeat(seat) : [];
};

function sentBefore(root: string, { base, sent }: Origin): Sent[] {
  const start = heldAny(root, base),
    seatsIn = (tree: string) => seatsOf({ texts: textsIn(root, tree) });
  return [
    ...(start ? [{ seats: seatsIn(start.tree), numbers: [], origins: [] }] : []),
    ...sent.flatMap(id => {
      const one = heldIn(root, "given", id);
      return one
        ? [{ seats: seatsIn(one.tree), numbers: one.numbers ?? [], origins: one.origins ?? [] }]
        : [];
    }),
  ];
}

function labelsOn(page: string, before: readonly Sent[], now: Omit<Sent, "origins">) {
  const labels = new Map<string, string>(),
    used = new Set<string>();
  const label = (of: string, wanted: string): string => {
    const known = labels.get(of);
    if (known !== undefined) return known;
    const made = used.has(wanted) ? sha1(of) : wanted;
    labels.set(of, made);
    used.add(made);
    return made;
  };
  for (const file of before)
    for (const n of numbersOn(file, page))
      label(originAt(file.numbers, page, n), originAt(file.origins, page, n));
  const told = new Set<string>();
  return numbersOn(now, page).map(n => {
    const origin = originAt(now.numbers, page, n),
      of = label(origin, isOwn(origin) ? origin : sha1(origin)),
      twice = told.has(of);
    told.add(of);
    return { n, of: twice ? sha1(`${origin}/${n}`) : of };
  });
}

export function labelsNow(
  root: string,
  origin: Origin | null,
  texts: Texts,
  numbers: Numbers,
): Numbers {
  if (!origin) return [];
  const before = sentBefore(root, origin),
    pages = new Set(
      [numbers, ...before.flatMap(file => [file.numbers, file.origins])].flatMap(all =>
        all.map(({ page }) => page),
      ),
    ),
    now = { seats: seatsOf({ texts }), numbers };
  return [...pages]
    .map(page => ({ page, at: labelsOn(page, before, now) }))
    .filter(({ at }) => at.some(({ n, of }) => of !== String(n)));
}

export function readsRight(
  texts: Texts,
  numbers: Numbers,
  origins: Numbers,
): (page: string, n: number) => boolean {
  const seats = seatsOf({ texts });
  return (page, n) =>
    numbersOn({ seats }, page).includes(n) ||
    (originAt(numbers, page, n) === String(n) &&
      !seatsAt(origins, page).some(({ of }) => of === String(n)));
}
