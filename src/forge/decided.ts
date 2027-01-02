import { Conflict } from "../deck/error.ts";
import { lineOf } from "./archive.ts";
import { readHistory } from "./edit.ts";
import { allHeld } from "./held.ts";
import { treeSent } from "./receive.ts";
import { alike, countingIn, earlierOf } from "./standing.ts";

export function decisionOn(root: string, id: string, item: string): string {
  treeSent(root, id);
  const all = allHeld(root, "received"),
    held = all.find(one => one.id === id)!,
    { applied } = readHistory(root),
    last = countingIn(applied, lineOf(root), [...earlierOf(held, all), id]).findLast(
      one => one.alone && alike(one.item, item),
    ),
    entry = last && applied.find(({ take }) => take?.patch === last.patch);
  if (!entry) throw new Conflict("这一样还没有定过，没有可撤的。重新看一眼现在的");
  return entry.id;
}
