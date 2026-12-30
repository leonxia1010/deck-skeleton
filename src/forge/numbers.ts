import type { Change } from "./edit.ts";
import { leaf, list, number, object, type Shaped, text } from "./shape.ts";
import { caseless } from "./shown.ts";

export const NUMBERS = list(object({ page: text, at: list(object({ n: number, of: text })) }));
export type Numbers = Shaped<typeof NUMBERS>;

const OWN = /^[1-9]\d{0,14}$/,
  LABEL = /^([1-9]\d{0,14}|[0-9a-f]{40})$/;
export const isLabel = (v: unknown): v is string => typeof v === "string" && LABEL.test(v);
export const ORIGINS = list(
  object({
    page: text,
    at: list(object({ n: number, of: leaf("方案的出处", isLabel) })),
  }),
);
export const isOwn = (of: string): boolean => OWN.test(of);

export function seatsAt(numbers: Numbers, page: string): Numbers[number]["at"] {
  const name = caseless(page),
    here =
      numbers.find(one => one.page === page) ?? numbers.find(one => caseless(one.page) === name);
  return here?.at ?? [];
}

export const originAt = (numbers: Numbers, page: string, n: number): string =>
  seatsAt(numbers, page).find(one => one.n === n)?.of ?? String(n);

export function numberOf(numbers: Numbers, page: string, of: string): number | null {
  const at = seatsAt(numbers, page),
    own = Number(of);
  return (
    at.find(one => one.of === of)?.n ??
    (Number.isNaN(own) || at.some(({ n }) => n === own) ? null : own)
  );
}

export const broughtBy = (id: string, by: string, of: string): string => `${id} ${by}/${of}`;
export function bringerIn(origin: string): { id: string; by: string; of: string } | null {
  const [, id, by, of] = /^(\S+) (.+)\/([^/]*)$/.exec(origin) ?? [];
  return id !== undefined && by !== undefined && of !== undefined ? { id, by, of } : null;
}

export const numbersIn = (applied: readonly Pick<Change, "take" | "restore">[]): Numbers => [
  ...new Map(
    applied
      .flatMap(({ take, restore }) => (take ?? restore)?.numbers ?? [])
      .map(one => [one.page, one]),
  ).values(),
];

export const turnedTo = (then: Numbers, now: Numbers): Numbers =>
  [...new Set([...now, ...then].map(({ page }) => page))]
    .map(page => ({ page, at: seatsAt(then, page) }))
    .filter(({ page, at }) => {
      const here = seatsAt(now, page);
      return (
        at.length !== here.length ||
        at.some(({ n, of }, k) => n !== here[k]!.n || of !== here[k]!.of)
      );
    });
