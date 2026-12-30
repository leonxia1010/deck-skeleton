import { textsIn } from "./archive.ts";
import { heldAny, heldIn } from "./held.ts";
import { isLabel, isOwn, numberOf, type Numbers, originAt } from "./numbers.ts";
import type { Origin } from "./pack.ts";
import { sha1 } from "./parcel.ts";
import { type Seat, seatOf, seatsOf } from "./standing.ts";
import type { Spot } from "./threads.ts";
import { folded } from "./webfile.ts";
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

type LabelOf = (origin: string) => string;

function labelsOn(page: string, before: readonly Sent[]): LabelOf {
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
  return origin => label(origin, isOwn(origin) ? origin : sha1(origin));
}

function seatLabels(seat: Seat, numbers: Numbers, labelOf: LabelOf): Numbers[number]["at"] {
  const told = new Set<string>();
  return numbersAtSeat(seat).map(n => {
    const origin = originAt(numbers, seat.name, n),
      of = labelOf(origin),
      twice = told.has(of);
    told.add(of);
    return { n, of: twice ? sha1(`${origin}/${n}`) : of };
  });
}

export type Labelled = { origins: Numbers; spotOf: (page: string, spot: Spot) => Spot | null };

export function labelsNow(
  root: string,
  origin: Origin | null,
  texts: Texts,
  numbers: Numbers,
): Labelled {
  if (!origin) return { origins: [], spotOf: (_, spot) => ("variant" in spot ? spot : null) };
  const before = sentBefore(root, origin),
    seats = seatsOf({ texts }),
    turned = new Set(
      [numbers, ...before.flatMap(file => [file.numbers, file.origins])].flatMap(all =>
        all.map(({ page }) => folded(page)),
      ),
    );
  const origins = seats
    .filter(({ name }) => turned.has(folded(name)))
    .map(seat => ({
      page: seat.name,
      at: seatLabels(seat, numbers, labelsOn(seat.name, before)),
    }))
    .filter(({ at }) => at.some(({ n, of }) => of !== String(n)));
  return {
    origins,
    spotOf: (page, spot) => {
      if ("variant" in spot && numbersOn({ seats }, page).includes(spot.variant)) return spot;
      const meant = "waits" in spot ? spot.waits : originAt(numbers, page, spot.variant),
        waits = labelsOn(page, before)(meant),
        variant = numberOf(origins, page, waits);
      return variant === null ? { waits } : { variant };
    },
  };
}

export function labelIn(origins: Numbers, page: string, spot: Spot): string | null {
  if ("variant" in spot) return originAt(origins, page, spot.variant);
  return isLabel(spot.waits) && numberOf(origins, page, spot.waits) === null ? spot.waits : null;
}
