import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError, KEPT_BEFORE_RESTORE, onTheLine } from "../deck/archive.ts";
import { BadRequest, BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict, duplicates } from "../deck/pages.ts";
import { between, filesIn, isPage, keep, keptOn, swapFiles, textsIn, treeNow, treeOf } from "./archive.ts";
import { assemble } from "./build.ts";
import { CONFIG_FILE, DECK_FILE, loadDeck, type Json, type Raw } from "./deck.ts";
import { type Done, parseRaw, readHistory, recordRestore, type Shown } from "./edit.ts";
import { leftOver, movedPages, pagesNow, type Placed, readPages, writePages } from "./pages.ts";
import { drawable, type Past } from "./past.ts";
import { cutOf, type Files, type Patch } from "./patch.ts";
import { object, maybe, text } from "./shape.ts";
import { flawsOf, flawsTurned, folded, imagesIn, stateOf, swapped } from "./stands.ts";
import { readyWeb } from "./webblock.ts";
import { onDisk, pack } from "./webfile.ts";
import { type Texts, worked } from "./worked.ts";

type Landed = { file: string; moves: Record<string, string>; patch: Patch };

const ASKED = object({ id: text, page: maybe(text), by: maybe(text) });
const WONT = "退回以后稿子拼不出来，没退";

const pagesOf = (texts: Texts) => Object.keys(texts).filter(isPage);
const readable = (texts: Texts) => DECK_FILE in texts && !duplicates(pagesOf(texts));

function still(unmoved: boolean): void {
  if (!unmoved) throw new Conflict("稿子在这期间改过了，没退。再点一次，就从现在的样子退");
}

function cutsIn(before: Texts, after: Texts): Patch["cuts"] {
  const named = (texts: Texts) => new Map(Object.entries(texts).filter(([file]) => file !== CONFIG_FILE).map(([file, body]) => [file === DECK_FILE ? "" : pageName(file), body]));
  const was = named(before);
  return [...named(after)].flatMap(([page, body]) => {
    const old = was.get(page);
    return old === undefined || old === body ? [] : [{ ...(page ? { page } : {}), cut: cutOf(old, body) }];
  });
}

function patchOf(before: Texts, after: Texts, files: Files): Patch {
  const rest = files.filter(f => f.path !== DECK_FILE && !isPage(f.path));
  try {
    if (readable(before) && readable(after)) return { ...worked(before, after, new Date().toISOString(), [], new Set()).patch, cuts: cutsIn(before, after), ...(rest.length ? { files: rest } : {}) };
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

function imagesBack(root: string, id: string, page: Raw, then: string): Files {
  const used = new Set(imagesIn(page).flatMap(path => [path, ...(/\.(html?|css)$/i.test(path) ? pack(onDisk(then), path).files : [])]).map(folded));
  return [...filesIn(root, id)].flatMap(([path, blob]) => (used.has(folded(path)) && !existsSync(join(root, path)) ? [{ path, old: null, new: blob }] : []));
}

function turned(root: string, before: Texts, after: Texts, files: Files): { flaws?: string[] } {
  const was = stateOf(root, before);
  return flawsTurned(flawsOf(was), flawsOf({ ...stateOf(root, after), has: swapped(was, files).has }));
}

function putBack(root: string, before: Texts, after: Texts, files: Files, file: string): Landed {
  const patch = { ...patchOf(before, after, files), ...turned(root, before, after, files) };
  still(swapFiles(root, files) === undefined);
  return { file, moves: movedPages(pagesOf(before), pagesOf(after)), patch };
}

async function wholeBack(root: string, past: Past, id: string, was: string): Promise<() => Landed> {
  if (treeOf(root, id) === was) throw new Conflict("现在的稿子和那一份一样，不用退");
  const deck = await past.deck(id);
  await drawable(WONT, () => assemble(deck, null));
  const [before, after] = [textsIn(root, was), textsIn(root, id)];
  return () => putBack(root, before, after, between(root, was, id), DECK_FILE);
}

async function pageBack(root: string, past: Past, id: string, was: string, page: string): Promise<() => Landed> {
  const deck = await past.deck(id), then = deck.pages.map(p => `pages/${p.file}`), file = then.find(f => pageName(f) === page);
  if (!file) throw new ArchiveError("那一份存档里没有这一页");
  const before = textsIn(root, was), body = textsIn(root, id)[file]!, here = readPages(root), now = here.find(f => pageName(f) === page);
  const raw = parseRaw(body, file), images = imagesBack(root, id, raw, deck.root);
  if (now && before[now] === body && !images.length) throw new Conflict("这一页现在和那一份存档里的一样，不用退");
  const list = now ? here.map((f): Placed => ({ file: f })) : placed(here, then, file, body);
  await drawable(WONT, () => {
    const next = loadDeck(root, false, new Map([[now ?? file, raw]]), list.map(p => basename(p.file)));
    leftOver(root, next.langs, next.pages.map(p => p.raw));
    return assemble(next, null, undefined, () => readyWeb({ ...deck, pages: deck.pages.filter(p => `pages/${p.file}` === file) }));
  });
  if (now) return () => putBack(root, before, { ...before, [now]: body }, [{ path: now, old: filesIn(root, was).get(now)!, new: filesIn(root, id).get(file)! }, ...images], now);
  return () => {
    still(isDeepStrictEqual(pagesNow(root), here));
    const flaws = turned(root, before, { ...before, [file]: body }, images);
    still(swapFiles(root, images) === undefined);
    const { pages, moves } = writePages(root, list), kept = Object.entries(before).filter(([f]) => !isPage(f));
    const after = Object.fromEntries([...kept, ...list.map((p, k) => [pages[k]!, p.text ?? before[p.file]!])]);
    return { file: moves[file] ?? file, moves, patch: { ...patchOf(before, after, images), ...flaws } };
  };
}

export async function restore(root: string, past: Past, asked: Json, shown: Shown): Promise<Done> {
  if (!ASKED.fits(asked)) throw new BadRequest("要写 id：哪一份存档；只退一页再写 page：页的名字；by 写成文字");
  const { id, page, by = "" } = asked, was = treeNow(root);
  onTheLine(root, id);
  readHistory(root);
  const land = await (page === undefined ? wholeBack(root, past, id, was) : pageBack(root, past, id, was, page));
  still(treeNow(root) === was);
  keep(root, was, KEPT_BEFORE_RESTORE);
  const { file, moves, patch } = land();
  return recordRestore(root, shown, by, file, { id, ts: keptOn(root, id), ...(page === undefined ? {} : { page }), patch }, moves);
}
