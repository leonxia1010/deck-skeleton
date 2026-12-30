import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitBytes } from "../deck/archive.ts";
import { inAssets, keepIn, linkedOut, linkLine, outTo, readIn } from "../deck/assets.ts";
import { outputName } from "../deck/config.ts";
import { reviewFile, write } from "../deck/edit.ts";
import { BrokenFile, DeckError, plainMessage } from "../deck/error.ts";
import { dump, type Json as Loose } from "../deck/json.ts";
import { SKIP } from "../deck/newdeck.ts";
import { checkOutput, outputOf, writeOutput } from "../deck/output.ts";
import { textAt } from "../deck/read.ts";
import { ForgeError } from "../pptx/schema.ts";
import { blobs, filesIn, isText, textsIn, treeNow } from "./archive.ts";
import { repliesNow } from "./asks.ts";
import { assemble, skeletonVersion, stampIds } from "./build.ts";
import { type Changed, changedBetween } from "./changed.ts";
import { CONFIG_FILE, type Deck, DECK_FILE, isRaw, type Json, loadDeck, type Raw } from "./deck.ts";
import { formatForge } from "./format.ts";
import { drop, hold, ownRepo, sizesIn } from "./held.ts";
import { numbersRead } from "./kept.ts";
import { labelIn, labelsNow } from "./labels.ts";
import { broughtBy, type Numbers } from "./numbers.ts";
import { mustRead } from "./limits.ts";
import { requireImported, sizeText } from "./import.ts";
import type { Sending } from "./order.ts";
import {
  blobId,
  checkNames,
  ID,
  isDotted,
  LISTED_FILES,
  type Manifest,
  pagesIn,
  type Parcel,
  placeIn,
  readParcel,
  sha1,
  shown,
  strange,
  unfit,
  writeParcel,
} from "./parcel.ts";
import { json, leaf, list, object, type Shaped, text } from "./shape.ts";
import { everyLine, inName, pathShown } from "./shown.ts";
import { rawIn } from "./standing.ts";
import { arrived, carried, isOld, placed, writtenSince } from "./threads.ts";
import { filesUsed } from "./uses.ts";
import { variantIn } from "./variants.ts";
import { checkWeb } from "./webblock.ts";
import { folded, onDisk } from "./webfile.ts";
import type { Texts } from "./worked.ts";

const FROM = "review/from.json",
  COMMENTS = "review/comments.json",
  NOBODY = "同事";
const ORIGIN = object({
  v: leaf("1", (v): v is 1 => v === 1),
  base: ID,
  by: text,
  ts: text,
  title: text,
  tree: LISTED_FILES,
  comments: json,
  sent: list(ID),
});

export type Made = { file: string; name: string; pages: number; size: number; told: string };
export type Origin = Shaped<typeof ORIGIN>;

export const senderIn = (by: string): string => by.replace(/\s+/g, " ").trim();
export const signed = (by: string): string => shown(by) || NOBODY;

function put(root: string, file: string, data: Json): void {
  keepIn(root, [file]);
  mkdirSync(dirname(join(root, file)), { recursive: true });
  write(join(root, file), `${JSON.stringify(data, null, 2)}\n`);
}

function originIn(words: string): Origin | null {
  try {
    const data: unknown = JSON.parse(words);
    return ORIGIN.fits(data) ? data : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

export function originOf(root: string): Origin | null {
  if (!existsSync(join(root, FROM))) return null;
  readIn(root, FROM);
  const origin = originIn(textAt(join(root, FROM)));
  if (origin) return origin;
  throw new BrokenFile(`${FROM} 写坏了，看不出这份稿子是从哪一份来的。删掉它，再用 pack 发整份`);
}

export function startFrom(root: string, { id, manifest }: Parcel): void {
  const {
    header: { by, ts, title },
    tree,
    comments,
    origins = [],
  } = manifest;
  if (comments !== null && !isRaw(comments)) throw strange("批注");
  put(root, FROM, { v: 1, base: id, by, ts, title, tree, comments, sent: [] });
  if (!comments) return;
  const { state } = arrived(comments, (page, spot) => {
    if ("variant" in spot) return spot;
    const label = labelIn(origins, page, spot);
    return label === null ? null : { waits: broughtBy(id, signed(by), label) };
  });
  put(root, COMMENTS, state);
}

export async function standing<T>(
  job: () => T | Promise<T>,
  told = (why: string) => `稿子现在拼不出来，没打包：${why}`,
): Promise<T> {
  try {
    return await job();
  } catch (e) {
    const why = e instanceof ForgeError ? e.message : plainMessage(e);
    if (why === null) throw e;
    throw new DeckError(told(everyLine(why)));
  }
}

function whyLeft(root: string, path: string): string {
  if (linkedOut(root, path))
    return `${linkLine(root, path)}，带不过去。把文件本身放进 assets/ 再打包`;
  const said = gitBytes(root, ["check-ignore", "-v", "--no-index", "--", path], {
      tolerate: [1, 128],
    }),
    list = said && /^(.*?):\d+:/.exec(said.toString())?.[1];
  if (!list)
    return `${path} 在一个链接后面，或者在另一个 git 仓库里，带不过去。把文件本身直接放进 assets/，改掉稿子里的路径再打包`;
  return list === ".gitignore"
    ? `${path} 被这份稿子的 .gitignore 排除了，带不过去。从 .gitignore 里去掉这一行再打包`
    : `${path} 被 ${list} 排除了，带不过去。从那个文件里去掉这一行再打包`;
}

function textsOnDisk(root: string): string[] {
  const pages = join(root, "pages");
  return [
    DECK_FILE,
    CONFIG_FILE,
    ...(existsSync(pages) ? readdirSync(pages).map(name => `pages/${name}`) : []),
  ].filter(isText);
}

function filesNamed({ root, config }: Deck, texts: Texts): [file: string, path: string][] {
  const shelf = onDisk(root);
  return [
    ...Object.entries(texts).flatMap(([file, words]) =>
      filesUsed(shelf, JSON.parse(words) as Json).map((path): [string, string] => [file, path]),
    ),
    ...[config.favicon, config.pptx.template].map((path): [string, string] => [CONFIG_FILE, path]),
  ].filter(([, path]) => inAssets(path) && shelf.has(path));
}

function filesTaken(deck: Deck, texts: Texts): string[] {
  const named = filesNamed(deck, texts),
    pages = pagesIn(texts);
  refuse(
    named
      .filter(([, path]) => isDotted(path))
      .map(
        ([file, path]) =>
          `${placeIn(file, pages)}用的 ${pathShown(path)} 里有以点开头的名字，带不过去。改个名字，用它的地方也跟着改，再打包`,
      ),
  );
  return [...new Set(named.map(([, path]) => path))];
}

function refuse(whys: Iterable<string>): void {
  const all = [...new Set(whys)];
  if (all.length) throw new DeckError(all.join("\n"));
}

const listing = (root: string, tree: string) =>
  new Map(
    [...filesIn(root, tree)].filter(
      ([path]) => !SKIP.has(basename(path)) && !(path.startsWith("assets/") && isDotted(path)),
    ),
  );

function travelling(deck: Deck): { files: Map<string, string>; texts: Texts } {
  const { root } = deck,
    tree = treeNow(root),
    files = listing(root, tree),
    listed = new Set([...files.keys()].map(folded)),
    left = (paths: readonly string[]) =>
      paths.filter(path => !listed.has(folded(path))).map(path => whyLeft(root, path));
  refuse(left(textsOnDisk(root)));
  const texts = textsIn(root, tree);
  mustRead(texts, "打包");
  refuse(unfit(texts).map(({ why }) => why));
  refuse(left(filesTaken(deck, texts)));
  return { files, texts };
}

const plain = (read: Loose) => JSON.parse(dump(read)) as Raw;

function commentsOf(root: string): Json {
  const state = plain(reviewFile(root, "comments.json"));
  if (isOld(state))
    throw new DeckError(
      "这份稿子的批注还是旧格式，带不过去。先在网页上打开这份稿子，批注会换成新格式，再打包",
    );
  return Object.keys(state).length ? carried(state, plain(repliesNow(root))) : null;
}

type News = Changed & { written: number };

const newsSince = (
  root: string,
  origin: Origin,
  files: ReadonlyMap<string, string>,
  comments: Json,
): News => ({
  ...changedBetween(root, new Map(Object.entries(origin.tree)), files),
  written: writtenSince(comments, origin.comments),
});

function newsLine(changed: string, added: string, dropped: string, written: number): string {
  return [
    changed && `改了${changed}`,
    added && `加了 ${added}`,
    dropped && `删了 ${dropped}`,
    written && `新写了 ${written} 条批注`,
  ]
    .filter(Boolean)
    .join("，");
}

function byName({ pages, added, dropped, whole, written }: News): string {
  const changed = [...pages.map(({ name }) => name), ...whole];
  return newsLine(
    changed.length ? ` ${changed.join("、")}` : "",
    added.join("、"),
    dropped.join("、"),
    written,
  );
}

const unsent = (idle: readonly string[]): string =>
  `${idle.map(pathShown).join("、")} 没有哪一页在用，不会发回去；要发就先把它用到页里`;

export function changedSince(root: string, origin: Origin): Sending {
  const { pages, added, dropped, whole, idle, written } = newsSince(
      root,
      origin,
      listing(root, treeNow(root)),
      commentsOf(root),
    ),
    numbers = pages.length ? `第 ${pages.map(({ number }) => number).join("、")} 页` : "",
    count = (names: string[]) => (names.length ? `${names.length} 页` : "");
  return {
    told: newsLine(
      [numbers, whole.join("、")].filter(Boolean).join("和"),
      count(added),
      count(dropped),
      written,
    ),
    ...(idle.length && { left: unsent(idle) }),
  };
}

const notCopy = () =>
  new DeckError("这份稿子不是别人打包过来的，没有「改动」可发。要发就发整份：pack");

export function changedHere(root: string): Sending {
  const origin = originOf(root);
  if (!origin) throw notCopy();
  return changedSince(root, origin);
}

function toSendBack(
  root: string,
  origin: Origin,
  files: ReadonlyMap<string, string>,
  comments: Json,
): { told: string; idle: string[] } {
  const news = newsSince(root, origin, files, comments),
    told = byName(news),
    { idle } = news;
  if (told) return { told, idle };
  throw new DeckError(
    idle.length
      ? `页面和设置都和拿到的时候一样，没有要发回的。${unsent(idle)}`
      : "和拿到的时候一样，没有要发回的",
  );
}

const labelled = (origins: Numbers) => (origins.length ? { origins } : {});
const formatFor = (origins: Numbers) => (origins.length ? 2 : 1);

export const titleOf = ({ config, langs }: Deck) => config.title.get(langs[0]!)!;
const startOf = (origin: Origin | null) => ({
  base: origin?.base ?? null,
  baseBy: origin?.by ?? "",
  after: origin?.sent ?? [],
});

function steadyIds(texts: Texts): () => string {
  const all = JSON.stringify(texts);
  let made = 0;
  return () => {
    let id: string;
    do id = `b${sha1(`${made++} ${all}`).slice(0, 8)}`;
    while (all.includes(id));
    return id;
  };
}

function readyTexts(root: string): { deck: Deck; texts: Texts } {
  const files = textsOnDisk(root);
  for (const file of files) readIn(root, file);
  const texts = Object.fromEntries(files.map(file => [file, textAt(join(root, file))])),
    given = new Map(
      files.flatMap(file => {
        const raw = rawIn(texts[file]);
        return raw ? [[file, raw] as const] : [];
      }),
    ),
    fresh = steadyIds(texts),
    deck = loadDeck(root, false, given, undefined, fresh);
  for (const file of files.filter(file => variantIn(file) && given.has(file)))
    loadDeck(root, true, given, [basename(file)], fresh);
  return {
    deck,
    texts: Object.fromEntries(
      files.map(file => {
        const [text, raw] = [texts[file]!, given.get(file)];
        return [file, raw && !isDeepStrictEqual(raw, JSON.parse(text)) ? formatForge(raw) : text];
      }),
    ),
  };
}

export function packOf(root: string): Parcel {
  if (!existsSync(join(root, DECK_FILE)))
    throw new DeckError(`${root} 里没有 ${DECK_FILE}，不是 forge 版的稿子，没有页可拿`);
  try {
    checkNames(textsOnDisk(root));
    const { deck, texts } = readyTexts(root);
    refuse(unfit(texts).map(({ why }) => why));
    const used = filesTaken(deck, texts),
      shelf = onDisk(root);
    refuse(
      used
        .filter(path => shelf.strays(path))
        .map(path => `${linkLine(root, path)}，带不过去。把文件本身放进 assets/ 再打包`),
    );
    const files = [
        ...Object.entries(texts).map(([path, text]) => [path, Buffer.from(text)] as const),
        ...used.map(path => [path, shelf.read(path)] as const),
      ].map(([path, bytes]) => ({ path, bytes, id: blobId(bytes) })),
      origin = originOf(root),
      { origins } = labelsNow(root, origin, texts, numbersRead(root));
    return readParcel(
      writeParcel(
        {
          header: {
            v: formatFor(origins),
            kind: "deck",
            ts: new Date(
              Math.max(...files.map(({ path }) => statSync(join(root, path)).mtimeMs)),
            ).toISOString(),
            by: "",
            title: titleOf(deck),
            skeleton: skeletonVersion(root),
            ...startOf(origin),
          },
          tree: Object.fromEntries(files.map(({ path, id }) => [path, id])),
          comments: null,
          ...labelled(origins),
        },
        new Map(files.map(({ id, bytes }) => [id, bytes])),
      ),
    );
  } catch (e) {
    const why = plainMessage(e);
    if (why === null) throw e;
    throw new DeckError(
      `${root} 现在读不了，没拿：${why.replaceAll(/再打包(一次)?/g, "再拿一次")}`,
    );
  }
}

export const writtenIn = (root: string): Json => (originOf(root) ? commentsOf(root) : null);

export async function pack(
  root: string,
  { by, output, back = false }: { by: string; output?: string | undefined; back?: boolean },
  say: (line: string) => void = () => {},
): Promise<Made> {
  checkNames(textsOnDisk(root));
  const deck = await standing(() => {
    const loaded = loadDeck(root);
    requireImported(loaded);
    return loaded;
  });
  const origin = originOf(root);
  if (back && !origin) throw notCopy();
  const comments = commentsOf(root),
    sender = senderIn(by),
    stem = outputName(root, deck.config, "external").slice(0, -".html".length),
    own = `${stem}-${back ? `${inName(sender) || NOBODY}改的` : "给同事"}.deck`,
    file = output === undefined ? join(root, own) : resolve(output),
    out = outputOf(output, join(root, own));
  if (output === undefined) keepIn(root, [own]);
  else outTo(root, output);
  checkOutput(out);
  ownRepo(root, "打包");
  stampIds(deck, say);
  const { files, texts } = travelling(deck);
  const [, { warnings }] = await standing(() => assemble(deck, null, undefined, checkWeb));
  for (const warning of warnings) say(`注意，${warning}`);
  const news = back ? toSendBack(root, origin!, files, comments) : null,
    held = new Set(back ? Object.values(origin!.tree) : []),
    numbers = numbersRead(root),
    { origins, spotOf } = labelsNow(root, origin, texts, numbers);
  if (news?.idle.length) say(`注意，${unsent(news.idle)}`);
  for (const path of news?.idle ?? []) files.delete(path);
  const manifest: Manifest = {
    header: {
      v: formatFor(origins),
      kind: back ? "changes" : "deck",
      ts: new Date().toISOString(),
      by: sender,
      title: titleOf(deck),
      skeleton: skeletonVersion(root),
      ...startOf(origin),
    },
    tree: Object.fromEntries(files),
    comments: isRaw(comments) ? placed(comments, spotOf) : null,
    ...labelled(origins),
  };
  const parcel = writeParcel(
      manifest,
      blobs(
        root,
        [...files.values()].filter(id => !held.has(id)),
      ),
      sizesIn(root, [...files.values()]),
    ),
    read = readParcel(parcel);
  hold(root, "given", read, numbers);
  const undo = [() => drop(root, read.id, "given")];
  try {
    if (origin) {
      put(root, FROM, { ...origin, sent: [...origin.sent, read.id] });
      undo.push(() => put(root, FROM, origin));
    }
    writeOutput(out, parcel);
  } catch (e) {
    for (const step of undo.reverse()) step();
    throw e;
  }
  const pages = deck.pages.length,
    done = `打包好了：${output ?? own}，`,
    size = sizeText(parcel.length);
  return {
    file,
    name: basename(file),
    pages,
    size: parcel.length,
    told:
      news === null
        ? `${done}${pages} 页，${size}。里面有讲稿、对内的页和批注，只给自己人`
        : `${done}${size}。${news.told}。发回给${signed(origin!.by)}`,
  };
}
