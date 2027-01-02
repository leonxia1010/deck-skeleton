import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError, KEPT_BEFORE_RESTORE } from "../deck/archive.ts";
import { BadRequest, BrokenFile, Conflict, DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { duplicates } from "../deck/pages.ts";
import {
  between,
  filesIn,
  keptOn,
  newest,
  noLinks,
  snapshot,
  swapFiles,
  textsIn,
  treeNow,
  type Verb,
} from "./archive.ts";
import { bookFrom } from "./worked-book.ts";
import { assemble } from "./build.ts";
import { DECK_FILE, type Json, loadDeck, parseRaw, type Raw } from "./deck.ts";
import { differenceOf } from "./difference.ts";
import type { Shown } from "./book.ts";
import { allOrNothing, type Done, recordTurn } from "./store.ts";
import { follow, numbersNow, REVIEWED } from "./follow.ts";
import { readHistory } from "./history.ts";
import { keepMoment, moment, numbersAt } from "./kept.ts";
import { type Numbers, originAt, turnedTo } from "./numbers.ts";
import {
  leftOver,
  movedPages,
  pagesNow,
  type Placed,
  placed,
  readPages,
  writePages,
} from "./pages.ts";
import { drawable, type Past, UNREADABLE } from "./past.ts";
import { cutIn, type Files, type Patch } from "./patch.ts";
import { isAside, isPage, isText, type Texts } from "./paths.ts";
import { recorded, SAID } from "./recorded.ts";
import { object, maybe, text } from "./shape.ts";
import { folded, onDisk, type Shelf } from "./shelf.ts";
import { stayed } from "./stayed.ts";
import { flawsOf, flawsTurned, type State, stateOf, swapped } from "./stands.ts";
import { faultsIn, filesUsed } from "./uses.ts";
import { asideOf, inUse, keyAt, usesIn, variantFile, variantIn } from "./variants.ts";
import { checkWeb } from "./webblock.ts";

export type Ready = { files: Files; land: () => Landed };
type PageReady = Ready & { back?: readonly number[]; stays?: readonly number[] };
export type Landed = { file: string; moves: Record<string, string>; patch: Patch; left?: string[] };

const ASKED = object({ id: text, page: maybe(text), by: maybe(text) });
const WONT: Record<Verb, { load: string; stand: string }> = {
  退: { load: UNREADABLE, stand: "退回以后稿子拼不出来，没退" },
  收: { load: "收了以后稿子拼不出来，没收", stand: "收了以后稿子拼不出来，没收" },
};

const pagesOf = (texts: Texts) => Object.keys(texts).filter(isPage);
const readable = (texts: Texts) => DECK_FILE in texts && !duplicates(pagesOf(texts));

export function still(unmoved: boolean, verb: Verb, again = "再点一次"): void {
  if (!unmoved)
    throw new Conflict(`稿子在这期间改过了，没${verb}。${again}，就从现在的样子${verb}`);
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
    return old === undefined || old === body ? [] : [cutIn(page, old, body)];
  });
}

function sameUse(before: Texts, after: Texts): boolean {
  const [was, now] = [usesIn(before), usesIn(after)],
    had = pagesOf(before).map(pageName),
    has = pagesOf(after).map(pageName);
  return [...had, ...has].every(
    name => was(name) === now(name) || !had.includes(name) || !has.includes(name),
  );
}

const pagesOnly = (texts: Texts): Texts =>
  Object.fromEntries(Object.entries(texts).filter(([file]) => !variantIn(file)));

export function patchOf(root: string, before: Texts, after: Texts, files: Files): Patch {
  const rest = files.filter(f => f.path !== DECK_FILE && !isPage(f.path));
  try {
    if (readable(before) && readable(after) && sameUse(before, after)) {
      const difference = differenceOf(bookFrom(pagesOnly(before)), bookFrom(pagesOnly(after)));
      return {
        cuts: cutsIn(before, after),
        ...difference,
        ...(rest.length ? { files: rest } : {}),
      };
    }
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
  }
  return { touches: [], cuts: [], files };
}

function filesBack(
  root: string,
  tree: string,
  was: string,
  here: State,
  then: Shelf,
  raws: readonly Raw[],
  own: readonly string[],
): { files: Files; left: string[] } {
  const [old, held] = [filesIn(root, tree), filesIn(root, was)],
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

export function turned(
  root: string,
  before: Texts,
  after: Texts,
  files: Files,
): { flaws?: string[] } {
  const was = stateOf(root, before);
  return flawsTurned(
    flawsOf(was),
    flawsOf({ ...stateOf(root, after), shelf: swapped(was, files).shelf }),
  );
}

function putBack(
  root: string,
  before: Texts,
  after: Texts,
  files: Files,
  file: string,
  verb: Verb,
): Landed {
  const patch = { ...patchOf(root, before, after, files), ...turned(root, before, after, files) };
  still(swapFiles(root, files, verb) === undefined, verb);
  return { file, moves: movedPages(pagesOf(before), pagesOf(after)), patch };
}

export async function landTree(
  root: string,
  past: Past,
  was: string,
  tree: string,
  verb: Verb,
): Promise<Ready> {
  const { load, stand } = WONT[verb],
    deck = await past.deck(tree, load);
  await drawable(stand, () => assemble(deck, null, undefined, checkWeb));
  const [before, after] = [textsIn(root, was), textsIn(root, tree)];
  const files = between(root, was, tree);
  noLinks(root, files, verb);
  return { files, land: () => putBack(root, before, after, files, DECK_FILE, verb) };
}

async function pageBack(
  root: string,
  past: Past,
  tree: string,
  was: string,
  page: string,
): Promise<PageReady> {
  const deck = await past.deck(tree),
    then = deck.pages.map(p => `pages/${p.file}`),
    file = then.find(f => pageName(f) === page);
  if (!file) throw new ArchiveError("那一份存档里没有这一页");
  const before = textsIn(root, was),
    old = textsIn(root, tree),
    body = old[file]!,
    here = readPages(root),
    now = here.find(f => pageName(f) === page);
  const raw = parseRaw(body, file),
    state = stateOf(root, before);
  const [had, has] = [old, before].map(texts =>
    Object.keys(texts).filter(path => isAside(path) && asideOf(path) === page),
  ) as [string[], string[]];
  const [held, saved] = [filesIn(root, was), filesIn(root, tree)],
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
      tree,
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
    told = left.length ? { left } : {},
    sides = {
      back: [...numbered],
      stays: later.flatMap(({ path }) => variantIn(path)?.n ?? []),
    };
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
  await drawable(WONT.退.stand, () => {
    const next = loadDeck(root, {
      given: new Map([[now ?? file, raw]]),
      files: list.map(p => basename(p.file)),
    });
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
      ...sides,
      land: () => ({
        ...putBack(
          root,
          before,
          { ...beside, [now]: body },
          [{ path: now, old: held.get(now)!, new: saved.get(file)! }, ...files],
          now,
          "退",
        ),
        ...told,
      }),
    };
  return {
    files,
    ...sides,
    land: () => {
      still(isDeepStrictEqual(pagesNow(root), here), "退");
      const flaws = turned(root, before, { ...before, [file]: body }, files);
      still(swapFiles(root, files) === undefined, "退");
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

function pageNumbers(
  id: string,
  page: string,
  then: Numbers,
  now: Numbers,
  back: readonly number[],
  stays: readonly number[],
): Numbers {
  const kept = stays.map(n => ({ n, of: originAt(now, page, n) })),
    at = [
      ...back.map(n => {
        const of = originAt(then, page, n);
        return { n, of: kept.some(one => one.of === of) ? `${id}/${n}` : of };
      }),
      ...kept,
    ].sort((a, b) => a.n - b.n);
  return at.every(({ n, of }) => originAt(now, page, n) === of) ? [] : [{ page, at }];
}

export async function restore(root: string, past: Past, asked: Json, shown: Shown): Promise<Done> {
  if (!ASKED.fits(asked))
    throw new BadRequest("要写 id：哪一份存档；只退一页再写 page：页的名字；by 写成文字");
  const { id, page, by = "" } = asked,
    seen = moment(root),
    was = seen.tree,
    tree = snapshot(root, id);
  readHistory(root);
  if (page === undefined && tree === was) throw new Conflict("现在的稿子和那一份一样，不用退");
  const ready: PageReady = await (page === undefined
      ? landTree(root, past, was, tree, "退")
      : pageBack(root, past, tree, was, page)),
    { files, land, back = [], stays = [] } = ready;
  still(treeNow(root) === was, "退");
  const kept = keepMoment(root, seen, KEPT_BEFORE_RESTORE) ?? newest(root),
    now = numbersNow(root),
    then = numbersAt(root, id),
    numbers =
      page === undefined ? turnedTo(then, now) : pageNumbers(id, page, then, now, back, stays);
  return allOrNothing(root, shown, [...files, ...(numbers.length ? REVIEWED : [])], () => {
    const { file, moves, patch, left } = land();
    const done = recordTurn(
      root,
      shown,
      by,
      file,
      "restore",
      recorded(page === undefined ? SAID.wholeRestored : SAID.pageRestored),
      {
        restore: {
          id,
          ts: keptOn(root, id),
          ...(page === undefined ? {} : { page }),
          kept,
          ...(numbers.length ? { numbers } : {}),
          ...(left ? { left } : {}),
          patch,
        },
      },
      moves,
    );
    if (numbers.length) follow(root, now);
    return done;
  });
}
