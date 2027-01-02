import { lineOf } from "./archive.ts";
import { DECK_FILE } from "./deck.ts";
import { type History, readHistory } from "./edit.ts";
import { originsIn, startOf } from "./follow.ts";
import { allHeld, type Held } from "./held.ts";
import { type Chain, srcIn, srcNow } from "./merge.ts";
import { sizesApart } from "./fitted.ts";
import { numbersIn } from "./numbers.ts";
import { signed } from "./pack.ts";
import { rawIn } from "./shape.ts";
import {
  type Compared,
  countingIn,
  earlierOf,
  isGone,
  isOpen,
  isPageItem,
  nameIn,
  type Row,
  rowsOf,
  seatOf as among,
  type Side,
} from "./standing.ts";

type Opened = Pick<Compared, "base" | "theirs"> & {
  held: Held;
  start: Held | null;
  chain: Omit<Chain, "numbers">;
};
export type Case = Opened & Compared & { chain: Chain; rows: Row[] };

const chainOf = (held: Held, start: Held | null, all: readonly Held[]) =>
  start ? [...earlierOf(held, all), held.id] : [held.id];

function asOther(rows: readonly Row[], { seats }: Side): Row[] {
  return rows.map(row => {
    const { number, title } = among(seats, nameIn(row.item))!;
    return {
      ...row,
      number,
      title,
      label: `第 ${number} 页 ${title}${isOpen(row) ? "" : "，拿了"}`,
    };
  });
}

export function seenNow(
  root: string,
  opened: Opened,
  mine: Side,
  { applied }: Pick<History, "applied"> = readHistory(root),
): Case {
  const { held, start, theirs, chain } = opened,
    compared = { ...opened, mine, counting: countingIn(applied, lineOf(root), chain.ids) },
    rows = rowsOf(compared, signed(held.header.by)),
    wont = sizesApart(rawIn(theirs.texts[DECK_FILE]) ?? {}, rawIn(mine.texts[DECK_FILE]) ?? {});
  return {
    ...compared,
    chain: { ...chain, numbers: numbersIn(applied) },
    rows: (start ? rows : asOther(rows, theirs)).map(row =>
      isPageItem(row.item) && (isOpen(row) || isGone(row)) && row.how !== "dropped"
        ? { ...row, wont }
        : row,
    ),
  };
}

export function openCase(
  root: string,
  held: Held,
  tree: string,
  all: readonly Held[] = worksReceived(root),
  start = startOf(root, held),
): Case {
  const read = new Map<string, Uint8Array>(),
    base = start && srcIn(root, start.tree, read),
    theirs = srcIn(root, held.tree, read),
    history = readHistory(root),
    chain = {
      ids: chainOf(held, start, all),
      told: [...history.applied, ...history.undone],
      ...originsIn(root, held, start, all),
    };
  return seenNow(root, { held, start, base, theirs, chain }, srcNow(root, tree), history);
}

export const isWork = ({ header }: Held): boolean => header.kind !== "comments";
export const worksReceived = (root: string): Held[] => allHeld(root, "received").filter(isWork);
