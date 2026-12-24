import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ArchiveError, KEPT_BEFORE_RESTORE, onTheLine } from "../deck/archive.ts";
import { write } from "../deck/edit.ts";
import { BadRequest, BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict, duplicates } from "../deck/pages.ts";
import { between, isPage, keep, keptOn, putBack, treeNow, treeOf } from "./archive.ts";
import { assemble } from "./build.ts";
import { DECK_FILE, loadDeck, type Json } from "./deck.ts";
import { type Done, parseRaw, readHistory, recordRestore, type Shown } from "./edit.ts";
import { leftOver, pagesNow, type Placed, readPages, writePages } from "./pages.ts";
import { drawable, type Past } from "./past.ts";
import { cutOf, type Patch } from "./patch.ts";
import { object, maybe, text } from "./shape.ts";
import { snapshot, type Texts, worked } from "./worked.ts";

const ASKED = object({ id: text, page: maybe(text), by: maybe(text) });
const WONT = "退回以后稿子拼不出来，没退";

const readable = (root: string) => existsSync(join(root, DECK_FILE)) && !duplicates(pagesNow(root));

function cutsIn(before: Texts, after: Texts): Patch["cuts"] {
  const named = (texts: Texts) => new Map(Object.entries(texts).flatMap(([file, body]) => (file === DECK_FILE ? [["", body]] : isPage(file) ? [[pageName(file), body]] : []) as [string, string][]));
  const was = named(before);
  return [...named(after)].flatMap(([page, body]) => {
    const old = was.get(page);
    return old === undefined || old === body ? [] : [{ ...(page ? { page } : {}), cut: cutOf(old, body) }];
  });
}

function patchOf(root: string, before: Texts | null, was: string, now: string): Patch {
  const files = between(root, was, now, false).map(({ path, old, new: id }) => ({ path, old, new: id }));
  const rest = files.filter(f => f.path !== DECK_FILE && !isPage(f.path));
  try {
    if (before) return { ...worked(root, before, new Date().toISOString(), [], new Set()).patch, cuts: cutsIn(before, snapshot(root)), ...(rest.length ? { files: rest } : {}) };
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
  }
  return { touches: [], cuts: [], files };
}

function placed(here: readonly string[], then: readonly string[], file: string, body: string): Placed[] {
  const list = here.map((f): Placed => ({ file: f })), names = here.map(pageName);
  const before = then.slice(0, then.indexOf(file)).map(pageName).reverse().find(name => names.includes(name));
  return list.toSpliced(before === undefined ? 0 : names.indexOf(before) + 1, 0, { file, text: body, like: file });
}

async function wholeBack(root: string, past: Past, id: string, now: string): Promise<() => { file: string; moves: Record<string, string> }> {
  if (treeOf(root, id) === now) throw new Conflict("现在的稿子和那一份一样，不用退");
  const deck = await past.deck(id);
  await drawable(WONT, () => assemble(deck, null));
  return () => {
    const here = new Map(pagesNow(root).map(f => [pageName(f), f]));
    putBack(root, id);
    return { file: DECK_FILE, moves: Object.fromEntries(pagesNow(root).flatMap(f => (here.has(pageName(f)) && here.get(pageName(f)) !== f ? [[here.get(pageName(f))!, f]] : []))) };
  };
}

async function pageBack(root: string, past: Past, id: string, page: string): Promise<() => { file: string; moves: Record<string, string> }> {
  const deck = await past.deck(id), then = deck.pages.map(p => `pages/${p.file}`), file = then.find(f => pageName(f) === page);
  if (!file) throw new ArchiveError("那一份存档里没有这一页");
  const body = readFileSync(join(deck.root, file), "utf8"), here = readPages(root), now = here.find(f => pageName(f) === page);
  if (now && readFileSync(join(root, now), "utf8") === body) throw new Conflict("这一页现在和那一份存档里的一样，不用退");
  const list = now ? here.map((f): Placed => ({ file: f })) : placed(here, then, file, body);
  await drawable(WONT, () => {
    const next = loadDeck(root, false, new Map([[now ?? file, parseRaw(body, file)]]), list.map(p => basename(p.file)));
    leftOver(root, next.langs, next.pages.map(p => p.raw));
    return assemble(next, null);
  });
  return () => {
    if (now) {
      write(join(root, now), body);
      return { file: now, moves: {} };
    }
    const { moves } = writePages(root, list);
    return { file: moves[file] ?? file, moves };
  };
}

export async function restore(root: string, past: Past, asked: Json, shown: Shown): Promise<Done> {
  if (!ASKED.fits(asked)) throw new BadRequest("要写 id：哪一份存档；只退一页再写 page：页的名字；by 写成文字");
  const { id, page, by = "" } = asked, was = treeNow(root);
  onTheLine(root, id);
  readHistory(root);
  const go = await (page === undefined ? wholeBack(root, past, id, was) : pageBack(root, past, id, page));
  const before = readable(root) ? snapshot(root) : null, ts = keptOn(root, id);
  keep(root, was, KEPT_BEFORE_RESTORE);
  const { file, moves } = go();
  return recordRestore(root, shown, by, file, { id, ts, ...(page === undefined ? {} : { page }), patch: patchOf(root, before, was, treeNow(root)) }, moves);
}
