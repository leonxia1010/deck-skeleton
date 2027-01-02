import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { keepIn } from "../deck/assets.ts";
import { DeckError, plainMessage } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { write } from "../deck/store.ts";
import { checkFile, forgeFiles, rawAt, type Shown, type Where } from "./book.ts";
import { parseRaw, type Raw } from "./deck.ts";
import {
  type Change,
  groupsShown,
  type History,
  HISTORY,
  orderIn,
  readHistory,
  type Recorded,
  refile,
} from "./history.ts";
import { changesMd, NOTES, reckoned } from "./listing.ts";
import { namesUsed, pagesNow } from "./pages.ts";
import { type Files, PAGE } from "./patch.ts";
import { flawsOf, flawsTurned, stateNow } from "./stands.ts";
import { type Group, recordFiles, variantFiles } from "./variants.ts";
import type { WebState } from "./webtext.ts";

export function remember(
  root: string,
  was: ReadonlySet<string>,
  history: History,
  change: Change,
  into: Change | null,
  wanted = true,
): void {
  const { flaws } = flawsTurned(
    new Set(into?.flaws).symmetricDifference(was),
    flawsOf(stateNow(root)),
  );
  if (flaws) change.flaws = flaws;
  if (into) history.applied.pop();
  record(root, history, wanted ? change : null);
}

export function record(root: string, history: History, change: Change | null): void {
  if (change) history.applied.push(change);
  history.undone = [];
  writeHistory(root, history);
}

export function writeHistory(root: string, history: History): void {
  keepIn(root, [HISTORY, NOTES]);
  mkdirSync(join(root, "review"), { recursive: true });
  write(join(root, HISTORY), JSON.stringify(history, null, 2) + "\n");
  write(join(root, NOTES), changesMd(root, reckoned(root, history)));
}

function returned(path: string, was: Buffer | null, now: Buffer | null): boolean {
  const spare = `${path}.tmp`;
  try {
    rmSync(spare, { force: true });
    if (was === null) {
      if (now) rmSync(path);
    } else if (!now?.equals(was)) {
      writeFileSync(spare, was);
      renameSync(spare, path);
    }
    return true;
  } catch (e) {
    if (plainMessage(e) === null) throw e;
    return false;
  }
}

export function allOrNothing<T>(
  root: string,
  shown: Shown,
  files: readonly Pick<Files[number], "path">[],
  job: () => T,
): T {
  keepIn(root, [HISTORY, NOTES]);
  const review = join(root, "review"),
    probe = join(existsSync(review) ? review : root, ".changes.json.tmp");
  const paths = () =>
    new Set([
      ...forgeFiles(root),
      ...variantFiles(root),
      ...recordFiles(root),
      HISTORY,
      NOTES,
      ...files.map(f => f.path),
    ]);
  const bytesOf = (path: string) =>
    statSync(join(root, path), { throwIfNoEntry: false })?.isFile()
      ? readFileSync(join(root, path))
      : null;
  const before = new Map([...paths()].map(path => [path, bytesOf(path)])),
    back = shown.held();
  try {
    writeFileSync(probe, before.get(HISTORY) ?? "");
    rmSync(probe);
    return job();
  } catch (e) {
    back();
    const stuck = [...new Set([...before.keys(), ...paths()])].filter(
      path => !returned(join(root, path), before.get(path) ?? null, bytesOf(path)),
    );
    if (stuck.length)
      throw new DeckError(
        `${plainMessage(e) ?? String(e)}；${stuck.join("、")} 也没能退回改之前的样子。先看磁盘是不是满了、文件夹能不能写，再从存档里退回`,
      );
    throw e;
  }
}

let seq = 0;

function changeId(): string {
  return "c" + Date.now().toString(36) + (seq++ % 1296).toString(36).padStart(2, "0");
}

const stamp = () => new Date().toISOString().slice(0, 19) + "Z";

export const entry = (
  by: string,
  op: Recorded,
  at: Where,
  more: Partial<Omit<Change, "id" | "ts" | "by" | "op" | keyof Where>>,
  id = changeId(),
): Change => ({ id, ts: stamp(), by, op, ...at, lang: "", block: PAGE, steps: [], ...more });

export type Done = {
  file: string;
  rev: string;
  change: Change | null;
  undo: Change | null;
  redo: Change | null;
  files?: string[];
  made?: string[];
  revs?: Record<string, string>;
  pages?: string[];
  moves?: Record<string, string>;
  stays?: string;
  web?: WebState;
};
export type Undone = {
  files: string[];
  undone: number;
  left: number;
  gone: { page: string; variant?: number; n: number }[];
};

export function done(file: string, rev: string, change: Change | null, history: History): Done {
  return {
    file,
    rev,
    change,
    undo: history.applied.at(-1) ?? null,
    redo: history.undone.at(-1) ?? null,
  };
}

export function editState(
  root: string,
  shown: Shown,
): {
  revs: Record<string, string>;
  raws: Record<string, Raw>;
  pages: string[];
  taken: string[];
  variants: Record<string, Group>;
  undo: Change | null;
  redo: Change | null;
} {
  const history = readHistory(root),
    aside = variantFiles(root).filter(file => rawAt(root, file) !== null);
  const texts = [...forgeFiles(root), ...aside].map(f => [f, textAt(join(root, f))] as const);
  const revs = Object.fromEntries(texts.map(([f, t]) => [f, shown.keep(f, t)]));
  const raws = Object.fromEntries(texts.map(([f, t]) => [f, parseRaw(t, f)]));
  return {
    revs,
    raws,
    pages: pagesNow(root),
    variants: groupsShown(root, orderIn(history.applied)),
    taken: namesUsed(root, [...history.applied, ...history.undone]),
    undo: history.applied.at(-1) ?? null,
    redo: history.undone.at(-1) ?? null,
  };
}

export function seenRaws(shown: Shown, { file, rev, revs = {} }: Done): Record<string, Raw> {
  const texts = Object.entries({ [file]: rev, ...revs }).map(
    ([f, r]) => [f, shown.text(f, r)] as const,
  );
  return Object.fromEntries(
    texts.flatMap(([f, text]) => (text === undefined ? [] : [[f, parseRaw(text, f)] as const])),
  );
}

export function pageState(root: string, file: string, shown: Shown): { rev: string; raw: Raw } {
  checkFile(root, file);
  const text = textAt(join(root, file));
  return { rev: shown.keep(file, text), raw: parseRaw(text, file) };
}

export function recordTurn(
  root: string,
  shown: Shown,
  by: string,
  file: string,
  op: Recorded,
  what: string,
  more: Pick<Change, "restore" | "take">,
  moves: Record<string, string>,
): Done {
  const history = readHistory(root);
  refile(history, moves);
  const change = entry(by, op, { file }, { what, ...more });
  record(root, history, change);
  return done(file, "", change, history);
}
