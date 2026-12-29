import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keep, treeNow } from "./archive.ts";
import { noteKept } from "./asks.ts";
import { HISTORY } from "./edit.ts";

export type Moment = { tree: string; history: string | undefined; ts: string };

function historyText(root: string): string | undefined {
  const path = join(root, HISTORY);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

export function moment(root: string): Moment {
  const history = historyText(root),
    tree = treeNow(root),
    ts = new Date().toISOString();
  return historyText(root) === history ? { tree, history, ts } : moment(root);
}

export function keepMoment(root: string, seen: Moment, keptAt: string): string | null {
  const now = historyText(root) === seen.history ? seen : moment(root);
  return keep(root, now.tree, keptAt, id => noteKept(root, id, now.history, now.ts));
}
