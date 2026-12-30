import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join as inside } from "node:path";
import { keepIn } from "../deck/assets.ts";
import { reviewFile, write } from "../deck/edit.ts";
import { DeckError } from "../deck/error.ts";
import { dump, type Json as Loose } from "../deck/json.ts";
import { pageName } from "../deck/names.ts";
import { repliesNow } from "./asks.ts";
import { type Deck, isRaw, type Json, loadDeck, type Raw } from "./deck.ts";
import { readHistory, walk } from "./edit.ts";
import { numbersIn } from "./numbers.ts";
import { pagesNow } from "./pages.ts";
import {
  isOld,
  joined,
  type ReviewGiven,
  reviewMd,
  type ReviewState,
  seated,
  shed,
} from "./threads.ts";

const COMMENTS = "review/comments.json",
  REVIEW = "review/review.md";
export const REVIEW_FILES = [COMMENTS, REVIEW] as const;

export type Coming = {
  theirs: Json;
  known: readonly Json[];
  by: string;
  nameOf: (page: string) => string | null;
  only?: readonly string[];
  here?: readonly string[];
};
export type Came = { added: number; pages: string[]; dropped: number };
export type Gathered = { came: Came; back: () => boolean };

export const NOTHING: Gathered = {
  came: { added: 0, pages: [], dropped: 0 },
  back: () => true,
};

const plain = (read: Loose) => JSON.parse(dump(read)) as Json;
const stateIn = (comments: Json): ReviewState => (isRaw(comments) ? comments : {});

function blocksAt(deck: Deck, name: string | null, lang: string): ReadonlySet<string> {
  const page = deck.pages.find(one => one.name === name),
    side = page?.sides.get(lang),
    layout = page?.layout ? deck.layouts.get(page.layout) : undefined;
  if (!page || !side) return new Set();
  const under = page.master
    ? [
        ...(layout?.master === false ? [] : (deck.master.blocks.get(lang) ?? [])),
        ...(layout?.blocks.get(lang) ?? []),
      ]
    : [];
  return new Set(
    walk([...under, ...side.blocks]).flatMap(({ id }) => (typeof id === "string" ? [id] : [])),
  );
}

type Facts = Pick<ReviewGiven, "title" | "langs" | "pages"> & { deck: Deck | null };
function factsOf(root: string): Facts {
  try {
    const deck = loadDeck(root);
    return {
      title: deck.config.title.get(deck.langs[0]!)!,
      langs: deck.langs,
      pages: deck.pages.map(({ name }) => name),
      deck,
    };
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return { title: "", langs: [], pages: pagesNow(root).map(pageName), deck: null };
  }
}

function lostIn(deck: Deck | null, state: ReviewState): (thread: Raw) => boolean {
  const pageOf = new Map(
    Object.entries(isRaw(state.pages) ? state.pages : {}).flatMap(([name, page]) =>
      (isRaw(page) && Array.isArray(page.marks) ? page.marks : []).map(thread => [thread, name]),
    ),
  );
  return thread =>
    deck !== null &&
    isRaw(thread.at) &&
    !blocksAt(deck, pageOf.get(thread) ?? null, String(thread.lang)).has(String(thread.at.e));
}

type File = { at: string; was: Buffer | null };
const bytesAt = (at: string): Buffer | null => (existsSync(at) ? readFileSync(at) : null);
const isStill = ({ at, was }: File): boolean => {
  const now = bytesAt(at);
  return now === null || was === null ? now === was : now.equals(was);
};
function restored(files: readonly File[], made: string | null): void {
  for (const { at, was } of files) {
    rmSync(`${at}.tmp`, { force: true });
    if (was) writeFileSync(at, was);
    else rmSync(at, { force: true });
  }
  if (made !== null && !readdirSync(made).length) rmdirSync(made);
}

const mineIn = (root: string) => stateIn(plain(reviewFile(root, "comments.json")));

export function unheardIn(root: string, { theirs, known, by, nameOf, only }: Coming): number {
  const his = shed(stateIn(theirs), plain(repliesNow(root)) as Raw);
  return joined(mineIn(root), his, known.map(stateIn), by, nameOf, only).added;
}

function textsOf(root: string, state: ReviewState, replies = plain(repliesNow(root)) as Raw) {
  const { deck, ...facts } = factsOf(root),
    done = reviewFile(root, "done.json") as Json[];
  return [
    `${JSON.stringify(state, null, 2)}\n`,
    reviewMd(state, { ...facts, compare: null, done, replies, lost: lostIn(deck, state) }),
  ];
}

export function reseat(root: string, seated: (state: ReviewState) => ReviewState | null): void {
  const state = seated(mineIn(root));
  if (!state) return;
  keepIn(root, REVIEW_FILES);
  for (const [k, text] of textsOf(root, state).entries())
    write(inside(root, REVIEW_FILES[k]!), text);
}

export function gather(root: string, coming: Coming): Gathered {
  const { theirs, known, by, nameOf, only, here } = coming,
    his = stateIn(theirs),
    before = known.map(stateIn),
    join = (mine: ReviewState, from: ReviewState) =>
      joined(mine, from, before, by, nameOf, only, here),
    { state: _, moved: _m, ...brings } = join({}, his);
  if (!brings.added) return { came: brings, back: () => true };
  keepIn(root, REVIEW_FILES);
  const replies = plain(repliesNow(root)) as Raw,
    folder = inside(root, "review"),
    made = existsSync(folder) ? null : folder,
    files = REVIEW_FILES.map((path): File => {
      const at = inside(root, path);
      return { at, was: bytesAt(at) };
    });
  const mine = mineIn(root),
    { state, moved, ...came } = join(mine, shed(his, replies));
  if (!came.added && !moved) return { came, back: () => true };
  if (isOld(mine))
    throw new DeckError(
      `这份稿子的批注还是旧格式，${by}带来的批注加不进去。先在网页上打开这份稿子，批注会换成新格式，再收一次`,
    );
  const now = numbersIn(readHistory(root).applied),
    texts = textsOf(root, seated(state, now, now) ?? state, replies);
  if (!isStill(files[0]!)) return gather(root, coming);
  try {
    mkdirSync(folder, { recursive: true });
    for (const [k, { at }] of files.entries()) write(at, texts[k]!);
  } catch (e) {
    restored(files, made);
    throw e;
  }
  return {
    came,
    back: () => {
      if (!isStill({ at: files[0]!.at, was: Buffer.from(texts[0]!) })) return false;
      restored(files, made);
      return true;
    },
  };
}
