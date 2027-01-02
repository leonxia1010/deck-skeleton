import { existsSync } from "node:fs";
import { join } from "node:path";
import { BrokenFile } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { besideOf, keep, type KeptAt, treeNow } from "./archive.ts";
import { noteKept } from "./asks.ts";
import { HISTORY, historyIn, numbersIn } from "./history.ts";
import { NUMBERS, type Numbers } from "./numbers.ts";

export type Moment = { tree: string; history: string | undefined; ts: string };

function historyText(root: string): string | undefined {
  const path = join(root, HISTORY);
  return existsSync(path) ? textAt(path) : undefined;
}

export function moment(root: string): Moment {
  const history = historyText(root),
    tree = treeNow(root),
    ts = new Date().toISOString();
  return historyText(root) === history ? { tree, history, ts } : moment(root);
}

export function keepMoment(root: string, seen: Moment, keptAt: KeptAt): string | null {
  const now = historyText(root) === seen.history ? seen : moment(root);
  return keep(
    root,
    now.tree,
    keptAt,
    id => noteKept(root, id, now.history, now.ts),
    () => {
      const numbers = numbersOf(now.history);
      return numbers.length ? JSON.stringify(numbers) : null;
    },
  );
}

function numbersOf(history: string | undefined): Numbers {
  try {
    return numbersIn(historyIn(history).applied);
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return [];
  }
}
export const numbersRead = (root: string): Numbers => numbersOf(historyText(root));

export function numbersAt(root: string, id: string): Numbers {
  const words = besideOf(root, id);
  if (!words) return [];
  const numbers: unknown = JSON.parse(words);
  return NUMBERS.fits(numbers) ? numbers : [];
}
