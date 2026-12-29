import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError, KEPT_BEFORE_RESTORE, onTheLine } from "../deck/archive.ts";
import { BadRequest, BrokenFile, DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { Conflict, duplicates } from "../deck/pages.ts";
import {
  between,
  filesIn,
  isAside,
  isPage,
  isText,
  keptOn,
  swapFiles,
  textsIn,
  treeNow,
  treeOf,
} from "./archive.ts";
import { assemble } from "./build.ts";
import { DECK_FILE, loadDeck, type Json, type Raw } from "./deck.ts";
import {
  type Done,
  parseRaw,
  readHistory,
  recordRestore,
  allOrNothing,
  type Shown,
} from "./edit.ts";
import { keepMoment, moment } from "./kept.ts";
import {
  leftOver,
  movedPages,
  pagesNow,
  type Placed,
  placed,
  readPages,
  writePages,
} from "./pages.ts";
import { drawable, type Past } from "./past.ts";
import { cutOf, type Files, type Patch } from "./patch.ts";
import { object, maybe, text } from "./shape.ts";
import { stayed } from "./stayed.ts";
import { flawsOf, flawsTurned, type State, stateOf, swapped } from "./stands.ts";
import { faultsIn, filesUsed } from "./uses.ts";
import { asideOf, inUse, keyAt, usesIn, variantFile, variantIn } from "./variants.ts";
import { checkWeb } from "./webblock.ts";
import { folded, onDisk, type Shelf } from "./webfile.ts";
import { type Texts, worked } from "./worked.ts";

type Ready = { files: Files; land: () => Landed };
type Landed = { file: string; moves: Record<string, string>; patch: Patch; left?: string[] };

const ASKED = object({ id: text, page: maybe(text), by: maybe(text) });
const WONT = "退回以后稿子拼不出来，没退";

const pagesOf = (texts: Texts) => Object.keys(texts).filter(isPage);
const readable = (texts: Texts) => DECK_FILE in texts && !duplicates(pagesOf(texts));

function still(unmoved: boolean): void {
  if (!unmoved) throw new Conflict("稿子在这期间改过了，没退。再点一次，就从现在的样子退");
}

function cutsIn(before: Texts, after: Texts): Patch["cuts"] {
  const named = (texts: Texts) =>
    new Map(
      Object.entries(texts)
        .filter(([file]) => file === DECK_FILE || isPage(file))
        .map(([file, body]) => [file === DECK_FILE ? "" : keyAt(file, usesIn(texts)), body]),
    );
  const was = named(before);
  return [...named(after)].flatMap(([page, body]) => {
    const old = was.get(page);
    return old === undefined || old === body
      ? []
      : [{ ...(page ? { page } : {}), cut: cutOf(old, body) }];
  });
}

function sameUse(before: Texts, after: Texts): boolean {
  const [was, now] = [usesIn(before), usesIn(after)],
    had = pagesOf(before).map(pageName);
  return pagesOf(after)
    .map(pageName)
    .every(name => !had.includes(name) || was(name) === now(name));
}

const pagesOnly = (texts: Texts): Texts =>
  Object.fromEntries(Object.entries(texts).filter(([file]) => !variantIn(file)));

function patchOf(root: string, before: Texts, after: Texts, files: Files): Patch {
  const rest = files.filter(f => f.path !== DECK_FILE && !isPage(f.path));
  try {
    if (readable(before) && readable(after) && sameUse(before, after))
      return {
        ...worked(
          root,
          pagesOnly(before),
          pagesOnly(after),
          new Date().toISOString(),
          [],
          new Set(),
        ).patch,
        cuts: cutsIn(before, after),
        ...(rest.length ? { files: rest } : {}),
      };
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
  }
  return { touches: [], cuts: [], files };
}

function filesBack(
  root: string,
  id: string,
  was: string,
  here: State,
  then: Shelf,
  raws: readonly Raw[],
  own: readonly string[],
): { files: Files; left: string[] } {
  const [old, held] = [filesIn(root, id), filesIn(root, was)],
    twins = new Map([...held.keys()].map(path => [folded(path), path]));
  const used = new Set(raws.flatMap(raw => filesUsed(then, raw)).map(folded)),
    elsewhere = new Set(
      [...here.raws]
        .filter(([file]) => !own.includes(file))
        .flatMap(([, page]) => filesUsed(here.shelf, page))
        .map(folded),
    );
  const files: Files = [],
    left: string[] = [];
  for (const [path, blob] of old) {
    if (!used.has(folded(path)) || isText(path)) continue;
    if (!here.shelf.has(path)) files.push({ path, old: null, new: blob });
    else {
      const at = held.has(path) ? path : twins.get(folded(path)),
        kept = at && held.get(at);
      if (!at || !kept || kept === blob) continue;
      if (elsewhere.has(folded(path))) left.push(at);
      else files.push({ path: at, old: kept, new: blob });
    }
  }
  return { files, left };
}

function turned(root: string, before: Texts, after: Texts, files: Files): { flaws?: string[] } {
  const was = stateOf(root, before);
  return flawsTurned(
    flawsOf(was),
    flawsOf({ ...stateOf(root, after), shelf: swapped(was, files).shelf }),
  );
}

function putBack(root: string, before: Texts, after: Texts, files: Files, file: string): Landed {
  const patch = { ...patchOf(root, before, after, files), ...turned(root, before, after, files) };
  still(swapFiles(root, files) === undefined);
  return { file, moves: movedPages(pagesOf(before), pagesOf(after)), patch };
}

async function wholeBack(root: string, past: Past, id: string, was: string): Promise<Ready> {
  if (treeOf(root, id) === was) throw new Conflict("现在的稿子和那一份一样，不用退");
  const deck = await past.deck(id);
  await drawable(WONT, () => assemble(deck, null, undefined, checkWeb));
  const [before, after] = [textsIn(root, was), textsIn(root, id)];
  const files = between(root, was, id);
  return { files, land: () => putBack(root, before, after, files, DECK_FILE) };
}

async function pageBack(
  root: string,
  past: Past,
  id: string,
  was: string,
  page: string,
): Promise<Ready> {
  const deck = await past.deck(id),
    then = deck.pages.map(p => `pages/${p.file}`),
    file = then.find(f => pageName(f) === page);
  if (!file) throw new ArchiveError("那一份存档里没有这一页");
  const before = textsIn(root, was),
    old = textsIn(root, id),
    body = old[file]!,
    here = readPages(root),
    now = here.find(f => pageName(f) === page);
  const raw = parseRaw(body, file),
    state = stateOf(root, before);
  const [had, has] = [old, before].map(texts =>
    Object.keys(texts).filter(path => isAside(path) && asideOf(path) === page),
  ) as [string[], string[]];
  const [held, saved] = [filesIn(root, was), filesIn(root, id)],
    numbered = new Set([usesIn(old)(page), ...had.flatMap(path => variantIn(path)?.n ?? [])]);
  const later = [
    ...(now ? inUse(before, page).map(n => ({ n, from: now })) : []),
    ...has
      .flatMap(from => variantIn(from) ?? [])
      .map(({ n }) => ({ n, from: variantFile(page, n) })),
  ]
    .filter(({ n }) => !numbered.has(n))
    .map(({ n, from }) => ({ path: variantFile(page, n), from }));
  const { files, left } = filesBack(
      root,
      id,
      was,
      state,
      onDisk(deck.root),
      [
        raw,
        ...[...stateOf(root, old).raws].flatMap(([path, aside]) =>
          had.includes(path) ? [aside] : [],
        ),
      ],
      [...(now ? [now] : []), ...has].filter(path => !later.some(l => l.from === path)),
    ),
    told = left.length ? { left } : {};
  for (const path of new Set([...had, ...has, ...later.map(l => l.path)])) {
    const stays = later.find(l => l.path === path),
      prev = held.get(path) ?? null,
      next = (stays ? held.get(stays.from) : saved.get(path)) ?? null;
    if (prev !== next) files.push({ path, old: prev, new: next });
  }
  if (now && before[now] === body && !files.length)
    throw new Conflict(
      left.length
        ? `这一页自己没变，变的是它用的文件：${stayed(left)}。要它们也回到那时，就退整份`
        : "这一页现在和那一份存档里的一样，不用退",
    );
  const beside = {
    ...Object.fromEntries(Object.entries(before).filter(([path]) => !has.includes(path))),
    ...Object.fromEntries(had.map(path => [path, old[path]!])),
    ...Object.fromEntries(later.map(l => [l.path, before[l.from]!])),
  };
  const list = now ? here.map((f): Placed => ({ file: f })) : placed(here, then, file, body);
  await drawable(WONT, () => {
    const next = loadDeck(
      root,
      false,
      new Map([[now ?? file, raw]]),
      list.map(p => basename(p.file)),
    );
    leftOver(
      root,
      next.langs,
      next.pages.map(p => p.raw),
    );
    const wrong = faultsIn(swapped(state, files).shelf, next).filter(f => f.page === page);
    if (wrong.length)
      throw new DeckError(wrong.map(({ where, why }) => `${where}：${why}`).join("\n"));
    return assemble(next, null, undefined, () => []);
  });
  if (now)
    return {
      files,
      land: () => ({
        ...putBack(
          root,
          before,
          { ...beside, [now]: body },
          [{ path: now, old: held.get(now)!, new: saved.get(file)! }, ...files],
          now,
        ),
        ...told,
      }),
    };
  return {
    files,
    land: () => {
      still(isDeepStrictEqual(pagesNow(root), here));
      const flaws = turned(root, before, { ...before, [file]: body }, files);
      still(swapFiles(root, files) === undefined);
      const { pages, moves } = writePages(root, list),
        kept = Object.entries(beside).filter(([f]) => !isPage(f));
      const after = Object.fromEntries([
        ...kept,
        ...list.map((p, k) => [pages[k]!, p.text ?? before[p.file]!]),
      ]);
      return {
        file: moves[file] ?? file,
        moves,
        patch: { ...patchOf(root, before, after, files), ...flaws },
        ...told,
      };
    },
  };
}

export async function restore(root: string, past: Past, asked: Json, shown: Shown): Promise<Done> {
  if (!ASKED.fits(asked))
    throw new BadRequest("要写 id：哪一份存档；只退一页再写 page：页的名字；by 写成文字");
  const { id, page, by = "" } = asked,
    seen = moment(root),
    was = seen.tree;
  onTheLine(root, id);
  readHistory(root);
  const { files, land } = await (page === undefined
    ? wholeBack(root, past, id, was)
    : pageBack(root, past, id, was, page));
  still(treeNow(root) === was);
  keepMoment(root, seen, KEPT_BEFORE_RESTORE);
  return allOrNothing(root, shown, files, () => {
    const { file, moves, patch, left } = land();
    return recordRestore(
      root,
      shown,
      by,
      file,
      {
        id,
        ts: keptOn(root, id),
        ...(page === undefined ? {} : { page }),
        ...(left ? { left } : {}),
        patch,
      },
      moves,
    );
  });
}
