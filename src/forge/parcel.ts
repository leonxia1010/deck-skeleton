import { strToU8, zipSync } from "fflate";
import { createHash } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";
import { byCodePoint } from "../deck/chars.ts";
import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { CONFIG_FILE, DECK_FILE, isPageFile, isRaw, type Json, type Raw } from "./deck.ts";
import {
  listingFits,
  listingReadable,
  LONGEST_PATH,
  MOST_SAID,
  mustFit,
  mustRead,
  type Sized,
} from "./limits.ts";
import { NUMBERS, type Numbers, ORIGINS } from "./numbers.ts";
import { staysInside, underPages } from "./paths.ts";
import { json, leaf, list, maybe, object, oneOf, rule, text } from "./shape.ts";
import { folded, textOf } from "./shelf.ts";
import { pathShown, shown } from "./shown.ts";
import { broken, mustSeat, parsed, unfit } from "./travel.ts";
import { isRecord, variantIn } from "./variants.ts";

export type Header = {
  v: 1 | 2;
  kind: "deck" | "changes" | "comments";
  ts: string;
  by: string;
  title: string;
  skeleton: string;
  base: string | null;
  baseBy: string;
  after: string[];
};
export type Manifest = {
  header: Header;
  tree: Record<string, string>;
  comments: Json | null;
  origins?: Numbers;
};
export type Kept = Manifest & { heard?: string[]; numbers?: Numbers; late?: true };
export type Parcel = { id: string; manifest: Manifest; bytes: ReadonlyMap<string, Uint8Array> };
export type Sizes = ReadonlyMap<string, number>;
type Entry = {
  name: string;
  method: number;
  sum: number;
  packed: number;
  size: number;
  at: number;
};

const LISTING = "parcel.json",
  FILES = "files/",
  ZIPPED = "PK";
const LONGEST_NAME = 240;
const SHA = /^[0-9a-f]{40}$/,
  STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/,
  SKELETON = /^(v\d+\.\d+\.\d+|dev)$/;
const END = Buffer.from("PK\x05\x06"),
  LISTED = 0x02014b50,
  DEFLATED = 8;

const UNSEEN = /[\\\p{Cc}\p{Bidi_Control}\u2028\u2029]/u,
  NAMED = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u;

const isId = (v: unknown): v is string => typeof v === "string" && SHA.test(v);
const like = (form: RegExp) =>
  leaf("一串字", (v): v is string => typeof v === "string" && form.test(v));
export const ID = leaf("编号", isId),
  LISTED_FILES = leaf(
    "清单",
    (v): v is Record<string, string> => isRaw(v as Json) && Object.values(v as Raw).every(isId),
  );
const HEADER = object({
  v: leaf("1 或 2", (v): v is 1 | 2 => v === 1 || v === 2),
  kind: oneOf(["deck", "changes", "comments"]),
  by: text,
  title: text,
  skeleton: like(SKELETON),
  baseBy: text,
  after: list(ID),
  ts: rule(like(STAMP), ts => (Number.isNaN(Date.parse(ts)) ? { at: "", says: "不对" } : null)),
  base: leaf("编号或 null", (v): v is string | null => v === null || isId(v)),
});
const LISTING_FIELDS = {
    header: HEADER,
    tree: LISTED_FILES,
    comments: json,
    origins: maybe(ORIGINS),
  },
  MANIFEST = object(LISTING_FIELDS),
  KEPT = object({
    ...LISTING_FIELDS,
    heard: maybe(list(text)),
    numbers: maybe(NUMBERS),
    late: maybe(leaf("true", (v): v is true => v === true)),
  });

export const strange = (what: string) =>
  new DeckError(`这个文件里有不该有的东西（${what}），没打开。让对方用「打包给同事」重新打一份`);
const wordy = () =>
  new DeckError("这个文件带的批注太多，没打开。批注最多 32 MB，让对方删掉用不着的，再发一次");
const saysTooMuch = (comments: Manifest["comments"]) =>
  Buffer.byteLength(JSON.stringify(comments)) > MOST_SAID;

export const sha1 = (...parts: (string | Uint8Array)[]) =>
  parts.reduce((hash, part) => hash.update(part), createHash("sha1")).digest("hex");
export const blobId = (content: Uint8Array): string => sha1(`blob ${content.length}\0`, content);
const sizesOf = (bytes: Parcel["bytes"]): Sizes =>
  new Map([...bytes].map(([blob, content]) => [blob, content.length]));
export const described = (tree: Manifest["tree"], sizes: Sizes): Sized =>
  Object.entries(tree).map(([path, blob]) => [path, sizes.get(blob) ?? 0]);

const isSource = (path: string) =>
  path === DECK_FILE ||
  path === CONFIG_FILE ||
  path.startsWith("assets/") ||
  /^pages\/[^/]+\.forge$/.test(path) ||
  (underPages(path) && isRecord(path));

export function newerThan(skeleton: string, here: string): boolean {
  const [made, mine] = [skeleton, here].map(said => /^v(\d+)\.(\d+)\./.exec(said)?.slice(1));
  if (!made || !mine) return false;
  const [major, minor] = made.map((part, k) => Number(part) - Number(mine[k])) as [number, number];
  return major > 0 || (major === 0 && minor > 0);
}

export const isDotted = (path: string): boolean =>
  path.split("/").some(name => name.startsWith("."));

export function sourcePath(path: string): boolean {
  if (
    !isSource(path) ||
    path.length > LONGEST_PATH ||
    path.split("/").some(name => Buffer.byteLength(name) > LONGEST_NAME) ||
    !path.isWellFormed() ||
    path.normalize() !== path ||
    UNSEEN.test(path) ||
    isDotted(path)
  )
    return false;
  return staysInside(path);
}

function twinIn(paths: readonly string[]): string | undefined {
  const keyed = paths
    .map(path => ({ path, key: folded(path).replaceAll("/", "\0") }))
    .sort((a, b) => byCodePoint(a.key, b.key));
  return keyed.find(
    ({ key }, k) =>
      k > 0 && (key === keyed[k - 1]!.key || key.startsWith(`${keyed[k - 1]!.key}\0`)),
  )?.path;
}

type Misnamed = { files: string[]; what: string };

function misnamed(paths: readonly string[]): Misnamed | null {
  const pages = paths
      .filter(path => underPages(path) && isPageFile(path) && !variantIn(path))
      .sort(byCodePoint),
    seats = new Map<string, number>();
  for (const [k, file] of pages.entries()) {
    const name = pageName(file),
      twin = seats.get(folded(name));
    if (!NAMED.test(name)) return { files: [file], what: `第 ${k + 1} 页没有名字` };
    seats.set(folded(name), k);
    if (twin === undefined) continue;
    const other = pageName(pages[twin]!);
    return {
      files: [pages[twin]!, file],
      what:
        other === name
          ? `第 ${twin + 1} 页和第 ${k + 1} 页都叫 ${pathShown(name)}`
          : `第 ${twin + 1} 页 ${pathShown(other)} 和第 ${k + 1} 页 ${pathShown(name)} 的名字只差大小写`,
    };
  }
  return null;
}

export function checkNames(paths: readonly string[]): void {
  const odd = misnamed(paths);
  if (!odd) return;
  const [file, twin] = odd.files.map(pathShown);
  throw new DeckError(
    `${odd.what}，带不过去。${twin ? `把 ${file} 或 ${twin} 改个名字` : `给 ${file} 在数字后面写上名字`}再打包`,
  );
}

function orBroken<T>(job: () => T): T {
  try {
    return job();
  } catch (e) {
    if (e instanceof DeckError) throw e;
    throw broken();
  }
}

function entriesOf(zip: Buffer): Entry[] {
  const end = zip.lastIndexOf(END),
    count = zip.readUInt16LE(end + 10),
    out: Entry[] = [];
  if (end < 0 || end + 22 + zip.readUInt16LE(end + 20) !== zip.length) throw broken();
  for (let k = 0, at = zip.readUInt32LE(end + 16); k < count; k++) {
    if (zip.readUInt32LE(at) !== LISTED) throw broken();
    const [name, extra, note] = [28, 30, 32].map(field => zip.readUInt16LE(at + field)) as [
      number,
      number,
      number,
    ];
    out.push({
      name: zip.toString("utf8", at + 46, at + 46 + name),
      method: zip.readUInt16LE(at + 10),
      sum: zip.readUInt32LE(at + 16),
      packed: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      at: zip.readUInt32LE(at + 42),
    });
    at += 46 + name + extra + note;
  }
  return out;
}

function unpacked(zip: Buffer, { method, sum, packed, size, at }: Entry): Uint8Array {
  const from = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28),
    body = zip.subarray(from, from + packed);
  if (method !== DEFLATED) throw broken();
  const bytes = inflateRawSync(body, { maxOutputLength: Math.max(size, 1) });
  if (bytes.length !== size || crc32(bytes) !== sum) throw broken();
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
}

export const besidesIn = ({
  origins,
  heard,
  numbers,
  late,
}: Pick<Kept, "origins" | "heard" | "numbers" | "late">) => ({
  ...(origins?.length && { origins }),
  ...(heard && { heard }),
  ...(numbers?.length && { numbers }),
  ...(late && { late }),
});

export function keptOf(words: string): Kept | null {
  const data = parsed(words);
  if (!KEPT.fits(data)) return null;
  const { header, tree, comments, ...more } = data;
  return { header, tree, comments, ...besidesIn(more) };
}

function manifestIn(listing: Uint8Array): Manifest {
  const words = new TextDecoder("utf-8", { fatal: true }).decode(listing);
  listingReadable(words);
  const data = parsed(words),
    header = data?.header;
  if (isRaw(header) && typeof header.v === "number" && header.v > 2)
    throw new DeckError(
      `这个文件是用骨架 ${shown(String(header.skeleton))} 做的，这里的骨架旧，读不了。先更新技能，再打开`,
    );
  if (!MANIFEST.fits(data)) throw broken();
  const { v, kind, ts, by, title, skeleton, base, baseBy, after } = data.header;
  return {
    header: { v, kind, ts, by, title, skeleton, base, baseBy, after },
    tree: data.tree,
    comments: data.comments,
    ...besidesIn({ origins: data.origins }),
  };
}

function listed({ header: { kind }, tree }: Manifest, sizes: Sizes): void {
  const files = Object.keys(tree),
    blobs = new Set(Object.values(tree)),
    extra = [...sizes.keys()].find(blob => !blobs.has(blob));
  const odd = files.find(path => !sourcePath(path)) ?? twinIn(files);
  if (odd !== undefined) throw strange(pathShown(odd));
  const unclear = misnamed(files);
  if (unclear)
    throw new DeckError(
      `这个文件里${unclear.what}，没打开。让对方${unclear.files.length > 1 ? "改掉一个名字" : "写上名字"}，再打包一次`,
    );
  if (extra) throw strange(FILES + extra);
  if (
    ![DECK_FILE, CONFIG_FILE].every(file => Object.hasOwn(tree, file)) ||
    (kind === "deck" && ![...blobs].every(blob => sizes.has(blob)))
  )
    throw broken();
  mustFit(described(tree, sizes), "打开");
}

function unzipped(zip: Buffer): Parcel {
  const entries = entriesOf(zip),
    odd = entries.find(
      ({ name }) =>
        name !== LISTING && !(name.startsWith(FILES) && SHA.test(name.slice(FILES.length))),
    );
  if (odd) throw strange(shown(odd.name));
  const listing = entries.find(e => e.name === LISTING),
    contents = entries.filter(e => e.name !== LISTING),
    blobOf = ({ name }: Entry) => name.slice(FILES.length);
  mustFit(
    contents.map(e => [e.name, e.size]),
    "打开",
  );
  if (!listing) throw broken();
  listingFits(listing.size);
  const said = unpacked(zip, listing),
    manifest = manifestIn(said);
  if (saysTooMuch(manifest.comments)) throw wordy();
  if (manifest.header.kind === "comments") throw broken();
  listed(manifest, new Map(contents.map(e => [blobOf(e), e.size])));
  const bytes = new Map(contents.map(e => [blobOf(e), unpacked(zip, e)]));
  for (const [blob, content] of bytes) if (blobId(content) !== blob) throw broken();
  const texts = Object.fromEntries(
    Object.entries(manifest.tree).flatMap(([file, blob]) =>
      file.startsWith("assets/") || !bytes.has(blob) ? [] : [[file, textOf(bytes.get(blob)!)]],
    ),
  );
  mustRead(texts, "打开");
  mustSeat(manifest, texts);
  const [fault] = unfit(texts);
  if (fault) throw strange(fault.where);
  return { id: sha1(said), manifest, bytes };
}

function comments(listing: Uint8Array): Parcel {
  if (listing.length > MOST_SAID) throw wordy();
  const manifest = manifestIn(listing);
  if (manifest.header.kind !== "comments" || Object.keys(manifest.tree).length || manifest.origins)
    throw broken();
  return { id: sha1(listing), manifest, bytes: new Map() };
}

export function readParcel(file: Uint8Array): Parcel {
  return orBroken(() => {
    const data = Buffer.from(file.buffer, file.byteOffset, file.length);
    return data.toString("latin1", 0, 2) === ZIPPED ? unzipped(data) : comments(file);
  });
}

export function writeParcel(
  manifest: Manifest,
  bytes: ReadonlyMap<string, Uint8Array>,
  sizes = sizesOf(bytes),
): Uint8Array {
  if (saysTooMuch(manifest.comments))
    throw new DeckError("这份稿子的批注太多，没打包。批注最多 32 MB，删掉用不着的，再打包");
  const listing = strToU8(JSON.stringify(manifest));
  if (manifest.header.kind === "comments") return listing;
  const files = Object.keys(manifest.tree),
    odd = files.find(path => !sourcePath(path)),
    twin = twinIn(files);
  if (odd !== undefined && underPages(odd) && !isSource(odd))
    throw new DeckError(`${pathShown(odd)} 不是页面文件，带不过去。从 pages/ 里挪走再打包`);
  if (odd !== undefined && isDotted(odd))
    throw new DeckError(`${pathShown(odd)} 里有以点开头的名字，带不过去。改个名字再打包`);
  if (odd !== undefined)
    throw new DeckError(
      `${pathShown(odd)} 这个文件名带不过去：里面有反斜杠或看不见的字符，或者太长。改个名字再打包`,
    );
  if (twin !== undefined)
    throw new DeckError(`${pathShown(twin)} 和另一个文件只差大小写，带不过去。改个名字再打包`);
  checkNames(files);
  mustFit(described(manifest.tree, sizes), "打包");
  return zipSync({
    [LISTING]: listing,
    ...Object.fromEntries([...bytes].map(([blob, content]) => [FILES + blob, content])),
  });
}
