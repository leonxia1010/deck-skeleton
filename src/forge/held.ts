import { realpathSync } from "node:fs";
import { ArchiveError, gitBytes, whyUnavailable } from "../deck/archive.ts";
import { DeckError } from "../deck/error.ts";
import { makeRepo } from "../deck/newdeck.ts";
import { blobs, fed, filesIn, GONE, putBlobs, textsIn, treeFrom, treeNow } from "./archive.ts";
import type { Json } from "./deck.ts";
import {
  type Header,
  type Manifest,
  manifestOf,
  type Parcel,
  shown,
  strange,
  unfit,
} from "./parcel.ts";

export type Pile = "given" | "received";
export type Held = { id: string; header: Header; tree: string; comments: Json | null };
export type Doing = "打包" | "收稿" | "导出能写批注的网页";
type Ref = { id: string; commit: string };
type Pileful = { held: Held[]; unread: { id: string; error: unknown }[] };

const REFS: Record<Pile, string> = {
  given: "refs/deck-given/",
  received: "refs/deck-received/",
};
const LISTING = "parcel.json",
  DECK = "deck";
const CANNOT: Record<Doing, { wont: string; again: string }> = {
  打包: { wont: "打不了包", again: "再打包" },
  收稿: { wont: "收不了稿", again: "再收" },
  导出能写批注的网页: { wont: "导不出能写批注的网页", again: "再导出" },
};

export const hasGit = (): boolean =>
  Bun.which("git", { PATH: process.env.PATH ?? "" }) !== null &&
  Bun.spawnSync(["git", "--version"], { env: process.env, stdout: "ignore", stderr: "ignore" })
    .exitCode === 0;

export function ownRepo(root: string, doing: Doing, make = true): void {
  const { wont, again } = CANNOT[doing];
  if (!hasGit())
    throw new DeckError(
      `${doing}要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），${again}`,
    );
  const top = gitBytes(root, ["rev-parse", "--show-toplevel"], { tolerate: [128] });
  if (top === null) {
    if (make) makeRepo(root);
  } else if (realpathSync(top.toString().replace(/\n$/, "")) !== realpathSync(root))
    throw new DeckError(
      `稿子文件夹放在另一个 git 仓库里面，${wont}。把稿子文件夹挪到那个仓库外面${again}`,
    );
  else if (gitBytes(root, ["rev-parse", "--show-object-format"])!.toString().trim() === "sha256")
    throw new DeckError(
      `这份稿子的 git 仓库是 SHA-256 格式的，${wont}：两份稿子要靠编号认出同一份内容，只认 SHA-1 格式。把稿子文件夹里的 .git 挪到别处${again}，会新建一个 SHA-1 的仓库；以前的存档留在挪走的 .git 里，这份稿子里不再有`,
    );
}

function refsIn(root: string, pile: Pile): Ref[] {
  if (whyUnavailable(root)) return [];
  return gitBytes(root, ["for-each-ref", "--format=%(refname:lstrip=2) %(objectname)", REFS[pile]])!
    .toString()
    .split("\n")
    .filter(Boolean)
    .map(line => {
      const [id, commit] = line.split(" ") as [string, string];
      return { id, commit };
    });
}

function kindsOf(root: string, names: readonly string[]): { type: string; id: string }[] {
  if (!names.length) return [];
  return fed(
    root,
    ["cat-file", "--batch-check=%(objecttype) %(objectname)"],
    names.map(name => `${name}\n`).join(""),
  )
    .toString()
    .trimEnd()
    .split("\n")
    .map(line => {
      const [type, id] = line.split(" ") as [string, string];
      return { type, id };
    });
}

function read(root: string, refs: readonly Ref[]): Held[] {
  const found = kindsOf(
      root,
      refs.flatMap(({ commit }) => [`${commit}:${LISTING}`, `${commit}:${DECK}`]),
    ),
    listings = blobs(
      root,
      refs.map((_, k) => found[2 * k]!.id),
    );
  return refs.map(({ id }, k) => {
    const listing = manifestOf(listings.get(found[2 * k]!.id)!.toString()),
      deck = found[2 * k + 1]!;
    if (!listing || (deck.type !== "tree" && Object.keys(listing.tree).length))
      throw new ArchiveError(GONE);
    const { header, comments } = listing;
    return { id, header, tree: deck.type === "tree" ? deck.id : treeFrom(root, []), comments };
  });
}

export function eachHeld(root: string, pile: Pile): Pileful {
  const refs = refsIn(root, pile),
    out: Pileful = { held: [], unread: [] };
  try {
    return { ...out, held: read(root, refs) };
  } catch {
    for (const ref of refs)
      try {
        out.held.push(...read(root, [ref]));
      } catch (error) {
        out.unread.push({ id: ref.id, error });
      }
    return out;
  }
}
export const allHeld = (root: string, pile: Pile): Held[] => eachHeld(root, pile).held;
export const isHeld = (root: string, pile: Pile, id: string): boolean =>
  refsIn(root, pile).some(ref => ref.id === id);
export const heldIn = (root: string, pile: Pile, id: string): Held | null =>
  read(
    root,
    refsIn(root, pile).filter(ref => ref.id === id),
  )[0] ?? null;
export const heldAny = (root: string, id: string): Held | null =>
  heldIn(root, "given", id) ?? heldIn(root, "received", id);

function deckTree(root: string, { manifest, bytes }: Parcel): string {
  const files = Object.entries(manifest.tree),
    ids = [...new Set(Object.values(manifest.tree))],
    absent = kindsOf(root, ids).flatMap(({ type }, k) => (type === "blob" ? [] : ids[k]!));
  if (!absent.every(id => bytes.has(id)))
    throw new DeckError(
      "这个文件里只有改动，这份稿子里找不到它开始时的样子，收不了。让对方用「打包给同事」发整份",
    );
  putBlobs(
    root,
    absent.map(id => bytes.get(id)!),
  );
  const tree = treeFrom(root, files),
    kept = filesIn(root, tree),
    dropped = files.find(([path]) => !kept.has(path));
  if (dropped) throw strange(shown(dropped[0]));
  const [fault] = unfit(textsIn(root, tree));
  if (fault) throw strange(fault.where);
  return tree;
}

export function hold(root: string, pile: Pile, parcel: Parcel): Held {
  const { id, manifest } = parcel,
    known = heldIn(root, pile, id);
  if (known) return known;
  const tree = deckTree(root, parcel);
  point(root, pile, id, manifest);
  return { id, header: manifest.header, tree, comments: manifest.comments };
}

function point(root: string, pile: Pile, id: string, manifest: Manifest): void {
  const [listing] = putBlobs(root, [Buffer.from(JSON.stringify(manifest))]) as [string],
    whole = treeFrom(root, [
      [LISTING, listing],
      ...Object.entries(manifest.tree).map(([path, blob]) => [`${DECK}/${path}`, blob] as const),
    ]),
    commit = gitBytes(root, ["commit-tree", whole, "-m", manifest.header.kind])!;
  gitBytes(root, ["update-ref", REFS[pile] + id, commit.toString().trim()]);
}

export const giveNow = (root: string, id: string, manifest: Omit<Manifest, "tree">): void =>
  point(root, "given", id, {
    ...manifest,
    tree: Object.fromEntries(filesIn(root, treeNow(root))),
  });

export function drop(root: string, id: string, pile: Pile = "received"): void {
  if (isHeld(root, pile, id)) gitBytes(root, ["update-ref", "-d", REFS[pile] + id]);
}
