import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BrokenFile, reasonOf } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { CONFIG_FILE, DECK_FILE, parseRaw } from "./deck.ts";
import { sourceFiles } from "./book.ts";
import { HISTORY, historyIn } from "./history.ts";
import type { Texts } from "./paths.ts";
import { asideOf, isRecord, recordFiles, usesIn } from "./variants.ts";

export type Unread = { file: string; why: string };

const textNow = (root: string, file: string) => textAt(join(root, file));
const besidePages = (root: string): string[] =>
  [HISTORY, CONFIG_FILE].filter(file => existsSync(join(root, file)));
const filesNow = (root: string): string[] => [
  ...sourceFiles(root),
  ...recordFiles(root),
  ...besidePages(root),
];

export const snapshot = (root: string): Texts =>
  Object.fromEntries(filesNow(root).map(file => [file, textNow(root, file)]));

function unreadAt(file: string, e: unknown, reason = reasonOf(e)): Unread {
  if (reason === null) throw e;
  return { file, why: `${file} 现在读不出来：${reason}` };
}

export function unreadFolder(root: string, folder: string): Unread | null {
  try {
    readdirSync(join(root, folder));
    return null;
  } catch (e) {
    const isFile = e instanceof Error && "code" in e && e.code === "ENOTDIR";
    return unreadAt(folder, e, isFile ? "是文件，不是目录" : reasonOf(e));
  }
}

export function readable(root: string): { texts: Texts; unread: Unread[] } {
  const texts: Texts = {},
    pages = unreadFolder(root, "pages"),
    unread = pages ? [pages] : [];
  for (const file of pages ? [DECK_FILE, ...besidePages(root)] : filesNow(root))
    try {
      texts[file] = textNow(root, file);
    } catch (e) {
      unread.push(unreadAt(file, e));
    }
  return { texts, unread };
}

export function unreadIn(texts: Texts): Unread[] {
  return Object.entries(texts).flatMap(([file, text]) => {
    try {
      if (isRecord(file)) usesIn(texts)(asideOf(file)!);
      else if (file === HISTORY) historyIn(text);
      else parseRaw(text, file);
      return [];
    } catch (e) {
      if (!(e instanceof BrokenFile)) throw e;
      return [{ file, why: e.message }];
    }
  });
}

export const turnedFiles = (before: Texts, now: Texts): string[] =>
  Object.keys({ ...before, ...now }).filter(file => file !== HISTORY && before[file] !== now[file]);
