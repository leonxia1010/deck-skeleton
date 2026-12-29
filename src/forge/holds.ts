import { isDeepStrictEqual as same } from "node:util";
import type { Json, Raw } from "./deck.ts";
import { raw } from "./shape.ts";

const ALONE = String.raw`\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai}`,
  WORD = new RegExp(String.raw`${ALONE}|(?:(?!${ALONE})[\p{L}\p{N}])+`, "gu");
const NAMES = new Set([
  "layout",
  "transition",
  "section",
  "image",
  "bg_image",
  "vector",
  "poster",
  "html",
]);
const RUN = 4;

const isRaw = (v: Json | undefined): v is Raw => raw.fits(v);
const isNumbers = (v: Json | undefined): v is number[] =>
  Array.isArray(v) && v.length > 0 && v.every(n => typeof n === "number");

function wordsIn(v: Json | undefined): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(wordsIn).join("\n");
  return isRaw(v)
    ? Object.entries(v)
        .flatMap(([key, held]) => (key === "id" ? [] : [wordsIn(held)]))
        .join("\n")
    : "";
}

function shared(a: readonly string[], b: readonly string[]): Set<number> {
  const longest = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      longest[i]![j] =
        a[i] === b[j]
          ? longest[i + 1]![j + 1]! + 1
          : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
  const out = new Set<number>();
  for (let [i, j] = [0, 0]; i < a.length && j < b.length;)
    if (a[i] === b[j]) {
      out.add(i++);
      j++;
    } else if (longest[i + 1]![j]! >= longest[i]![j + 1]!) i++;
    else j++;
  return out;
}

function wordsStay(was: string, made: string, now: string): boolean {
  if (made.trim() && now.includes(made) && !(was && now.includes(was))) return true;
  const words = (text: string): string[] => text.match(WORD) ?? [],
    theirs = words(made);
  const old = shared(theirs, words(was)),
    kept = shared(theirs, words(now)),
    fresh = theirs.flatMap((_, k) => (old.has(k) ? [] : [k])),
    stay = new Set(fresh.filter(k => kept.has(k)));
  return (
    stay.size > 0 &&
    (stay.size * 2 >= fresh.length ||
      [...stay].some(k => Array.from({ length: RUN }, (_, n) => k + n).every(n => stay.has(n))))
  );
}

const partsIn = (v: Json | undefined): readonly Json[] =>
  Array.isArray(v)
    ? v.flatMap(x => (Array.isArray(x) ? x : isRaw(x) && Array.isArray(x.tr) ? x.tr : [x]))
    : v === undefined
      ? []
      : [v];

function numbersStay(
  key: string,
  was: Json | undefined,
  made: readonly number[],
  now: readonly number[],
): boolean {
  const units = key === "bbox" ? [[0, 1], [2], [3]] : made.map((_, k) => [k]),
    at = (v: Json | undefined, unit: readonly number[]) =>
      unit.map(k => (Array.isArray(v) ? v[k] : undefined));
  return (
    made.length === now.length &&
    units.some(
      unit =>
        same(at([...now], unit), at([...made], unit)) && !same(at(was, unit), at([...made], unit)),
    )
  );
}

export function holds(
  key: string,
  was: Json | undefined,
  made: Json | undefined,
  now: Json | undefined,
): boolean {
  if (made === undefined || now === undefined || same(was, made)) return false;
  if (same(now, made)) return true;
  if (NAMES.has(key)) return false;
  if (isNumbers(made) && isNumbers(now)) return numbersStay(key, was, made, now);
  if (isRaw(made) && isRaw(now) && !Array.isArray(made.runs))
    return Object.keys(made).some(k => holds(k, isRaw(was) ? was[k] : undefined, made[k], now[k]));
  const [before, here] = [partsIn(was), partsIn(now)],
    fresh = partsIn(made).filter(part => wordsIn(part) && !before.some(b => same(b, part)));
  return (
    fresh.some(part => typeof part !== "string" && here.some(h => same(h, part))) ||
    wordsStay(wordsIn(was), wordsIn(made), wordsIn(now))
  );
}
