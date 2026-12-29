import { existsSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { gitBytes } from "../deck/archive.ts";
import { inAssets, keepIn, linkedOut, linkLine, outTo } from "../deck/assets.ts";
import { outputName } from "../deck/config.ts";
import { reviewFile } from "../deck/edit.ts";
import { DeckError, plainMessage } from "../deck/error.ts";
import { dump, type Json as Loose } from "../deck/json.ts";
import { SKIP } from "../deck/newdeck.ts";
import { ForgeError } from "../pptx/schema.ts";
import { blobs, filesIn, isText, textsIn, treeNow } from "./archive.ts";
import { repliesNow } from "./asks.ts";
import { assemble, skeletonVersion, stampIds } from "./build.ts";
import { CONFIG_FILE, type Deck, DECK_FILE, type Json, loadDeck, type Raw } from "./deck.ts";
import { hold, ownRepo } from "./held.ts";
import { requireImported, sizeText } from "./import.ts";
import { type Manifest, readParcel, unfit, writeParcel } from "./parcel.ts";
import { carried } from "./threads.ts";
import { filesUsed } from "./uses.ts";
import { checkWeb } from "./webblock.ts";
import { folded, onDisk } from "./webfile.ts";
import type { Texts } from "./worked.ts";

export type Made = { file: string; name: string; pages: number; size: number; told: string };

async function standing<T>(job: () => T | Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    const why = e instanceof ForgeError ? e.message : plainMessage(e);
    if (why === null) throw e;
    throw new DeckError(`稿子现在拼不出来，没打包：${why}`);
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
  return basename(list) === ".gitignore" && !isAbsolute(list)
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

function filesNamed({ root, config }: Deck, texts: Texts): string[] {
  const shelf = onDisk(root);
  return [
    ...Object.values(texts).flatMap(words => filesUsed(shelf, JSON.parse(words) as Json)),
    config.favicon,
    config.pptx.template,
  ].filter(path => inAssets(path) && shelf.has(path));
}

function refuse(whys: Iterable<string>): void {
  const all = [...new Set(whys)];
  if (all.length) throw new DeckError(all.join("\n"));
}

function travelling(deck: Deck): Map<string, string> {
  const { root } = deck,
    tree = treeNow(root),
    files = new Map([...filesIn(root, tree)].filter(([path]) => !SKIP.has(basename(path)))),
    listed = new Set([...files.keys()].map(folded)),
    left = (paths: readonly string[]) =>
      paths.filter(path => !listed.has(folded(path))).map(path => whyLeft(root, path));
  refuse(left(textsOnDisk(root)));
  const texts = textsIn(root, tree);
  refuse(unfit(texts).map(({ why }) => why));
  refuse(left(filesNamed(deck, texts)));
  return files;
}

const plain = (read: Loose) => JSON.parse(dump(read)) as Raw;

function commentsOf(root: string): Json {
  const state = plain(reviewFile(root, "comments.json"));
  return Object.keys(state).length ? carried(state, plain(repliesNow(root))) : null;
}

export async function pack(
  root: string,
  { by, output }: { by: string; output?: string | undefined },
  say: (line: string) => void = () => {},
): Promise<Made> {
  const deck = await standing(() => {
    const loaded = loadDeck(root);
    requireImported(loaded);
    return loaded;
  });
  ownRepo(root, "打包");
  stampIds(deck, say);
  const files = travelling(deck);
  await standing(() => assemble(deck, null, undefined, checkWeb));
  const manifest: Manifest = {
    header: {
      v: 1,
      kind: "deck",
      ts: new Date().toISOString(),
      by: by.replace(/\s+/g, " ").trim(),
      title: deck.config.title.get(deck.langs[0]!)!,
      skeleton: skeletonVersion(root),
      base: null,
      baseBy: "",
      after: [],
    },
    tree: Object.fromEntries(files),
    comments: commentsOf(root),
  };
  const parcel = writeParcel(manifest, blobs(root, files.values())),
    own = `${outputName(root, deck.config, "external").slice(0, -".html".length)}-给同事.deck`,
    file = output === undefined ? join(root, own) : resolve(output);
  if (output === undefined) keepIn(root, [own]);
  else outTo(root, output);
  hold(root, "given", readParcel(parcel));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, parcel);
  renameSync(tmp, file);
  const pages = deck.pages.length;
  return {
    file,
    name: basename(file),
    pages,
    size: parcel.length,
    told: `打包好了：${output ?? own}，${pages} 页，${sizeText(parcel.length)}。里面有讲稿、对内的页和批注，只给自己人`,
  };
}
