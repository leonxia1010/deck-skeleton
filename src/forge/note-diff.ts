import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitBytes } from "../deck/archive.ts";
import { pageName } from "../deck/names.ts";
import { isPage } from "./archive.ts";
import { isRaw, type Raw } from "./deck.ts";
import { pagesNow } from "./pages.ts";
import { rawIn } from "./shape.ts";

export type NoteDiff = Record<string, "only" | "also">;

const notesOf = (page: Raw) =>
  Object.values(page).map(side => (isRaw(side) ? (side.notes ?? []) : []));
const drawnOf = (page: Raw) =>
  Object.entries(page).map(([key, side]) => [key, isRaw(side) ? { ...side, notes: [] } : side]);

export function noteDiff(root: string, id: string, pages: readonly string[]): NoteDiff {
  const named = (files: readonly string[]) =>
    new Map(files.map(file => [pageName(basename(file)), file]));
  const then = named(
      gitBytes(root, ["ls-tree", "-r", "-z", "--name-only", id, "pages/"])!
        .toString()
        .split("\0")
        .filter(isPage),
    ),
    now = named(pagesNow(root)),
    out: NoteDiff = {};
  for (const name of pages) {
    const [old, live] = [then.get(name), now.get(name)];
    if (!old || !live) continue;
    const [before, after] = [
      rawIn(gitBytes(root, ["show", `${id}:${old}`])!.toString()),
      rawIn(readFileSync(join(root, live)).toString()),
    ];
    if (!before || !after || isDeepStrictEqual(notesOf(before), notesOf(after))) continue;
    out[name] = isDeepStrictEqual(drawnOf(before), drawnOf(after)) ? "only" : "also";
  }
  return out;
}
