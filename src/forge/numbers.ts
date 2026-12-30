import type { Change } from "./edit.ts";
import { list, number, object, type Shaped, text } from "./shape.ts";

export const NUMBERS = list(object({ page: text, at: list(object({ n: number, of: text })) }));
export type Numbers = Shaped<typeof NUMBERS>;

export const seatsAt = (numbers: Numbers, page: string): Numbers[number]["at"] =>
  numbers.find(one => one.page === page)?.at ?? [];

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

export const broughtBy = (id: string, by: string, n: number): string => `${id} ${by}/${n}`;
export function bringerIn(origin: string): { id: string; by: string } | null {
  const [, id, by] = /^(\S+) (.+)\/[^/]*$/.exec(origin) ?? [];
  return id !== undefined && by !== undefined ? { id, by } : null;
}

export const firstNumber = (of: string): number => Number(of.slice(of.lastIndexOf("/") + 1));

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
