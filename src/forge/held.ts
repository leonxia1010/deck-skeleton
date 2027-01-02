import { realpathSync } from "node:fs";
import {
  ArchiveError,
  gitBytes,
  isOneShot,
  objectFormat,
  repoAround,
  whyUnavailable,
} from "../deck/archive.ts";
import { DeckError } from "../deck/error.ts";
import { makeRepo } from "../deck/repo.ts";
import { blobs, filesIn, GONE, putBlobs, textsIn, treeFrom, treeNow } from "./archive.ts";
import type { Json } from "./deck.ts";
import { Recent } from "./recent.ts";
import { mustFit, mustRead } from "./limits.ts";
import type { Numbers } from "./numbers.ts";
import {
  besidesIn,
  described,
  type Header,
  type Kept,
  keptOf,
  type Parcel,
  type Sizes,
  strange,
} from "./parcel.ts";
import { shown } from "./shown.ts";
import { mustSeat, unfit } from "./travel.ts";

export type Pile = "given" | "received";
export type Held = {
  id: string;
  header: Header;
  tree: string;
  comments: Json | null;
  origins?: Numbers;
  heard?: string[];
  numbers?: Numbers;
  late?: true;
};
export type Doing = "打包" | "收稿" | "导出能写批注的网页";
type Ref = { id: string; commit: string };
type Pileful = { held: Held[]; unread: { id: string; error: unknown }[] };

export const REFS: Record<Pile, string> = {
  given: "refs/deck-given/",
  received: "refs/deck-received/",
};
const MOST_KNOWN = 2 ** 26;
const LISTING = "parcel.json",
  DECK = "deck";
const CANNOT: Record<Doing, { wont: string; again: string }> = {
  打包: { wont: "打不了包", again: "再打包" },
  收稿: { wont: "收不了稿", again: "再收" },
  导出能写批注的网页: { wont: "导不出能写批注的网页", again: "再导出" },
};

let gitFound = false;
export function hasGit(): boolean {
  if (gitFound) return true;
  const found =
    Bun.which("git", { PATH: process.env.PATH ?? "" }) !== null &&
    Bun.spawnSync(["git", "--version"], { env: process.env, stdout: "ignore", stderr: "ignore" })
      .exitCode === 0;
  gitFound = found && isOneShot();
  return found;
}

export function ownRepo(root: string, doing: Doing, make = true): void {
  const { wont, again } = CANNOT[doing];
  if (!hasGit())
    throw new DeckError(
      `${doing}要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），${again}`,
    );
  const repo = repoAround(root);
  if (repo === null) {
    if (make) makeRepo(root);
  } else if (realpathSync(repo.top) !== realpathSync(root))
    throw new DeckError(
      `稿子文件夹放在另一个 git 仓库里面，${wont}。把稿子文件夹挪到那个仓库外面${again}`,
    );
  else if (objectFormat(root) === "sha256")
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

function kindsOf(
  root: string,
  names: readonly string[],
): { type: string; id: string; size: number }[] {
  if (!names.length) return [];
  return gitBytes(root, ["cat-file", "--batch-check=%(objecttype) %(objectname) %(objectsize)"], {
    stdin: names.map(name => `${name}\n`).join(""),
  })!
    .toString()
    .trimEnd()
    .split("\n")
    .map(line => {
      const [type, id, size] = line.split(" ") as [string, string, string?];
      return { type, id, size: Number(size) };
    });
}

export function sizesIn(root: string, ids: readonly string[]): Sizes {
  return new Map(kindsOf(root, ids).map(({ size }, k) => [ids[k]!, size]));
}

const known = new Recent<Omit<Held, "id">>(MOST_KNOWN);

function read(root: string, refs: readonly Ref[]): Held[] {
  const had = new Map(refs.map(({ commit }) => [commit, known.get(commit)])),
    fresh = refs.filter(({ commit }) => !had.get(commit)),
    found = kindsOf(
      root,
      fresh.flatMap(({ commit }) => [`${commit}:${LISTING}`, `${commit}:${DECK}`]),
    ),
    listings = blobs(
      root,
      fresh.map((_, k) => found[2 * k]!.id),
    );
  for (const [k, { commit }] of fresh.entries()) {
    const bytes = listings.get(found[2 * k]!.id)!,
      listing = keptOf(bytes.toString()),
      deck = found[2 * k + 1]!;
    if (!listing || (deck.type !== "tree" && Object.keys(listing.tree).length))
      throw new ArchiveError(GONE);
    const { tree: _, ...said } = listing,
      tree = deck.type === "tree" ? deck.id : treeFrom(root, []);
    had.set(commit, known.set(commit, { ...said, tree }, bytes.length));
  }
  return refs.map(({ id, commit }) => ({ id, ...had.get(commit)! }));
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
export const heldIds = (root: string, pile: Pile): Set<string> =>
  new Set(refsIn(root, pile).map(({ id }) => id));
export const isHeld = (root: string, pile: Pile, id: string): boolean =>
  heldIds(root, pile).has(id);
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
    here = kindsOf(root, ids),
    absent = here.flatMap(({ type }, k) => (type === "blob" ? [] : ids[k]!));
  if (!absent.every(id => bytes.has(id)))
    throw new DeckError(
      "这个文件里只有改动，这份稿子里找不到它开始时的样子，收不了。让对方用「打包给同事」发整份",
    );
  mustFit(
    described(
      manifest.tree,
      new Map(
        here.map(({ type, size }, k) => {
          const id = ids[k]!;
          return [id, type === "blob" ? size : bytes.get(id)!.length];
        }),
      ),
    ),
    "打开",
  );
  putBlobs(
    root,
    absent.map(id => bytes.get(id)!),
  );
  const tree = treeFrom(root, files),
    kept = filesIn(root, tree),
    dropped = files.find(([path]) => !kept.has(path));
  if (dropped) throw strange(shown(dropped[0]));
  const texts = textsIn(root, tree);
  mustRead(texts, "打开");
  mustSeat(manifest, texts);
  const [fault] = unfit(texts);
  if (fault) throw strange(fault.where);
  return tree;
}

export function hold(root: string, pile: Pile, parcel: Parcel, numbers?: Numbers): Held {
  const { id, manifest } = parcel,
    known = heldIn(root, pile, id);
  if (known) return known;
  const tree = deckTree(root, parcel),
    late = pile === "received" && allHeld(root, pile).some(one => one.header.after.includes(id)),
    more = besidesIn({ numbers, ...(late && { late }) });
  point(root, pile, id, { ...manifest, ...more });
  return { id, ...manifest, ...more, tree };
}

export const noteHeard = (root: string, { id, tree, ...said }: Held, heard: string[]) =>
  point(root, "received", id, {
    ...said,
    tree: Object.fromEntries(filesIn(root, tree)),
    heard,
  });

function point(root: string, pile: Pile, id: string, manifest: Kept): void {
  const [listing] = putBlobs(root, [Buffer.from(JSON.stringify(manifest))]) as [string],
    whole = treeFrom(root, [
      [LISTING, listing],
      ...Object.entries(manifest.tree).map(([path, blob]) => [`${DECK}/${path}`, blob] as const),
    ]),
    commit = gitBytes(root, ["commit-tree", whole, "-m", manifest.header.kind])!;
  gitBytes(root, ["update-ref", REFS[pile] + id, commit.toString().trim()]);
}

export const giveNow = (root: string, id: string, manifest: Omit<Kept, "tree">): void =>
  point(root, "given", id, {
    ...manifest,
    tree: Object.fromEntries(filesIn(root, treeNow(root))),
  });

export function drop(root: string, id: string, pile: Pile = "received"): void {
  if (isHeld(root, pile, id)) gitBytes(root, ["update-ref", "-d", REFS[pile] + id]);
}
