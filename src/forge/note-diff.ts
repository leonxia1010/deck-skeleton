import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitBytes } from "../deck/archive.ts";
import { pageName } from "../deck/names.ts";
import { isPage } from "./archive.ts";
import { isRaw, type Json, type Raw } from "./deck.ts";
import { pagesNow } from "./pages.ts";

export type NoteDiff = Record<string, "only" | "also">;

const notesOf = (page: Raw) =>
  Object.values(page).map(side => (isRaw(side) ? (side.notes ?? []) : []));
const drawnOf = (page: Raw) =>
  Object.entries(page).map(([key, side]) => [key, isRaw(side) ? { ...side, notes: [] } : side]);
function pageIn(bytes: Buffer): Raw | null {
  try {
    const page = JSON.parse(bytes.toString()) as Json;
    return isRaw(page) ? page : null;
  } catch {
    return null;
  }
}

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
      pageIn(gitBytes(root, ["show", `${id}:${old}`])!),
      pageIn(readFileSync(join(root, live))),
    ];
    if (!before || !after || isDeepStrictEqual(notesOf(before), notesOf(after))) continue;
    out[name] = isDeepStrictEqual(drawnOf(before), drawnOf(after)) ? "only" : "also";
  }
  return out;
}
