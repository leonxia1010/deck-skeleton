import { whyUnavailable } from "../deck/archive.ts";
import { lineOf, newest } from "./archive.ts";
import { DECK_FILE } from "./deck.ts";
import { allHeld } from "./held.ts";
import type { Change } from "./history.ts";
import {
  alike,
  type Counted,
  countedIn,
  type Decision,
  earlierOf,
  isPageItem,
} from "./standing.ts";

type Thing = Pick<Decision, "from" | "item" | "file">;
export type Bar = { why: "gone" | "later" | "since"; by: Change | null; after: boolean };

function sameThing(root: string): (a: Thing, b: Thing) => boolean {
  const all = allHeld(root, "received"),
    after = new Map(all.map(one => [one.id, earlierOf(one, all)])),
    linked = (a: string, b: string) =>
      a === b || after.get(a)?.includes(b) || after.get(b)?.includes(a) || false;
  return (a, b) =>
    isPageItem(a.item) && isPageItem(b.item)
      ? (alike(a.item, b.item) && linked(a.from, b.from)) ||
        (a.file === b.file && a.file !== DECK_FILE)
      : a.item === b.item;
}

function revived(
  applied: readonly Change[],
  at: number,
  line: ReadonlyMap<string, number>,
): Counted[] {
  const had = new Set(countedIn(applied, line).map(({ one, k }) => `${k} ${one.item}`));
  return countedIn(applied.toSpliced(at, 1), line)
    .map(({ one, k }) => ({ one, k: k < at ? k : k + 1 }))
    .filter(({ one, k }) => !had.has(`${k} ${one.item}`));
}

export function countAgain(root: string, entries: readonly Change[]): void {
  if (!entries.some(({ take }) => take) || whyUnavailable(root)) return;
  const kept = newest(root);
  for (const { take } of entries) if (take) take.kept = kept;
}

export function revivedBy(root: string, applied: readonly Change[], at: number): Change[] {
  if (!applied[at]!.restore || whyUnavailable(root)) return [];
  return [...new Set(revived(applied, at, lineOf(root)).map(({ k }) => applied[k]!))];
}

export function barTo(root: string, applied: readonly Change[], at: number): Bar | null {
  const { take, restore, file } = applied[at]!;
  if ((!take && !restore) || whyUnavailable(root)) return null;
  const line = lineOf(root),
    counted = countedIn(applied, line),
    same = sameThing(root),
    bar = (why: Bar["why"], found: Counted | undefined): Bar => ({
      why,
      by: found ? applied[found.k]! : null,
      after: !!found && found.k > at,
    });
  if (!take) {
    const back = revived(applied, at, line).filter(({ one }) => one.side === "theirs"),
      found = counted.find(({ one, k }) => k > at && back.some(was => same(was.one, one)));
    return found ? bar("since", found) : null;
  }
  const again = (one: Decision) => same(one, { ...take, file });
  if (!counted.some(({ one, k }) => k === at && one.alone))
    return bar(
      "gone",
      counted.findLast(({ one }) => one.alone && again(one)),
    );
  const later =
    take.side === "theirs"
      ? counted.findLast(({ one, k }) => k > at && one.side === "theirs" && again(one))
      : undefined;
  return later ? bar("later", later) : null;
}
