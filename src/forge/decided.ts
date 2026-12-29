import { Conflict } from "../deck/pages.ts";
import { lineOf } from "./archive.ts";
import { readHistory } from "./edit.ts";
import { heldIn } from "./held.ts";
import { alike, countingIn } from "./standing.ts";
import { treeSent } from "./take.ts";

export function decisionOn(root: string, id: string, item: string): string {
  treeSent(root, id);
  const { header } = heldIn(root, "received", id)!,
    { applied } = readHistory(root),
    last = countingIn(applied, lineOf(root), [...header.after, id]).findLast(
      one => one.alone && alike(one.item, item),
    ),
    entry = last && applied.find(({ take }) => take?.patch === last.patch);
  if (!entry) throw new Conflict("这一样还没有定过，没有可撤的。重新看一眼现在的");
  return entry.id;
}
