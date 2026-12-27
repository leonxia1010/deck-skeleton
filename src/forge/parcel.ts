import { strToU8, zipSync } from "fflate";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { DeckError } from "../deck/error.ts";
import { CONFIG_FILE, DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import { json, leaf, list, object, oneOf, rule, text } from "./shape.ts";

export type Header = {
  v: 1; kind: "deck" | "changes" | "comments"; ts: string; by: string; title: string; skeleton: string;
  base: string | null; baseBy: string; after: string[];
};
export type Manifest = { header: Header; tree: Record<string, string>; comments: Json | null };
export type Parcel = { id: string; manifest: Manifest; bytes: ReadonlyMap<string, Uint8Array> };
type Entry = { name: string; method: number; packed: number; size: number; at: number };

const LISTING = "parcel.json", FILES = "files/", ZIPPED = "PK";
const MOST_FILES = 20_000, MOST_BYTES = 2 ** 30, MOST_LEVELS = 200, MOST_SHOWN = 80;
const SHA = /^[0-9a-f]{40}$/, STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/, SKELETON = /^(v\d+\.\d+\.\d+|dev)$/;
const END = Buffer.from("PK\x05\x06"), LISTED = 0x02014b50, STORED = 0, DEFLATED = 8;

const isId = (v: unknown): v is string => typeof v === "string" && SHA.test(v);
const id = leaf("编号", isId), like = (form: RegExp) => leaf("一串字", (v): v is string => typeof v === "string" && form.test(v));
const HEADER = object({
  v: leaf("1", (v): v is 1 => v === 1), kind: oneOf(["deck", "changes", "comments"]), by: text, title: text, skeleton: like(SKELETON), baseBy: text, after: list(id),
  ts: rule(like(STAMP), ts => (Number.isNaN(Date.parse(ts)) ? { at: "", says: "不对" } : null)), base: leaf("编号或 null", (v): v is string | null => v === null || isId(v)),
});
const MANIFEST = object({ header: HEADER, tree: leaf("清单", (v): v is Record<string, string> => isRaw(v as Json) && Object.values(v as Raw).every(isId)), comments: json });

const broken = () => new DeckError("这个文件坏了或没下完，让对方再发一次");
const strange = (what: string) => new DeckError(`这个文件里有不该有的东西（${what}），没打开。让对方用「打包给同事」重新打一份`);
const huge = () => new DeckError(`这个文件里的东西太多，没打开。最多 ${MOST_FILES} 个文件，拆开最多 1 GB。让对方删掉 assets/ 里用不着的，再打包一次`);
const shown = (said: string) => said.slice(0, MOST_SHOWN).replace(/\p{Cc}/gu, c => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`) + (said.length > MOST_SHOWN ? "…" : "");

const sha1 = (...parts: (string | Uint8Array)[]) => parts.reduce((hash, part) => hash.update(part), createHash("sha1")).digest("hex");
const tooMuch = (sizes: readonly number[]) => sizes.length > MOST_FILES || sizes.reduce((sum, size) => sum + size, 0) > MOST_BYTES;
const sizesIn = (tree: Manifest["tree"], bytes: Parcel["bytes"]) => Object.values(tree).map(blob => bytes.get(blob)?.length ?? 0);

function tooDeep(node: Json): boolean {
  let level = [node];
  for (let k = 0; k < MOST_LEVELS && level.length; k++) level = level.flatMap(v => (typeof v === "object" && v !== null ? Object.values(v) : []));
  return level.length > 0;
}

function parsed(words: string): Raw | null {
  try {
    const data = JSON.parse(words) as Json;
    return isRaw(data) && !tooDeep(data) ? data : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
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
  const end = zip.lastIndexOf(END), count = zip.readUInt16LE(end + 10), out: Entry[] = [];
  if (end < 0 || end + 22 + zip.readUInt16LE(end + 20) !== zip.length) throw broken();
  for (let k = 0, at = zip.readUInt32LE(end + 16); k < count; k++) {
    if (zip.readUInt32LE(at) !== LISTED) throw broken();
    const [name, extra, note] = [28, 30, 32].map(field => zip.readUInt16LE(at + field)) as [number, number, number];
    out.push({ name: zip.toString("utf8", at + 46, at + 46 + name), method: zip.readUInt16LE(at + 10), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24), at: zip.readUInt32LE(at + 42) });
    at += 46 + name + extra + note;
  }
  return out;
}

function unpacked(zip: Buffer, { method, packed, size, at }: Entry): Uint8Array {
  const from = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28), body = zip.subarray(from, from + packed);
  if (method !== STORED && method !== DEFLATED) throw broken();
  const bytes = method === STORED ? body : inflateRawSync(body, { maxOutputLength: Math.max(size, 1) });
  if (bytes.length !== size) throw broken();
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
}

function unzipped(zip: Buffer): { listing: Uint8Array; bytes: Map<string, Uint8Array> } {
  const entries = entriesOf(zip), odd = entries.find(({ name }) => name !== LISTING && !(name.startsWith(FILES) && SHA.test(name.slice(FILES.length))));
  if (odd) throw strange(shown(odd.name));
  if (tooMuch(entries.map(e => e.size))) throw huge();
  const listing = entries.find(e => e.name === LISTING);
  if (!listing) throw broken();
  const bytes = new Map(entries.filter(e => e !== listing).map(e => [e.name.slice(FILES.length), unpacked(zip, e)]));
  for (const [blob, content] of bytes) if (sha1(`blob ${content.length}\0`, content) !== blob) throw broken();
  return { listing: unpacked(zip, listing), bytes };
}

function manifestIn(listing: Uint8Array): Manifest {
  const data = parsed(new TextDecoder("utf-8", { fatal: true }).decode(listing)), header = data?.header;
  if (isRaw(header) && typeof header.v === "number" && header.v > 1) throw new DeckError(`这个文件是用骨架 ${shown(String(header.skeleton))} 做的，这里的骨架旧，读不了。先更新技能，再打开`);
  if (!MANIFEST.fits(data)) throw broken();
  return data;
}

function checked({ header: { kind }, tree }: Manifest, bytes: Parcel["bytes"], zipped: boolean): void {
  const files = Object.keys(tree), blobs = new Set(Object.values(tree)), extra = [...bytes.keys()].find(blob => !blobs.has(blob));
  if (zipped !== (kind !== "comments") || (!zipped && files.length)) throw broken();
  if (!zipped) return;
  if (extra) throw strange(FILES + extra);
  if (![DECK_FILE, CONFIG_FILE].every(file => Object.hasOwn(tree, file)) || (kind === "deck" && ![...blobs].every(blob => bytes.has(blob)))) throw broken();
  if (tooMuch(sizesIn(tree, bytes))) throw huge();
}

export function readParcel(file: Uint8Array): Parcel {
  return orBroken(() => {
    const data = Buffer.from(file.buffer, file.byteOffset, file.length), zipped = data.toString("latin1", 0, 2) === ZIPPED;
    const { listing, bytes } = zipped ? unzipped(data) : { listing: file, bytes: new Map<string, Uint8Array>() }, manifest = manifestIn(listing);
    checked(manifest, bytes, zipped);
    return { id: sha1(listing), manifest, bytes };
  });
}

export function writeParcel(manifest: Manifest, bytes: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const listing = strToU8(JSON.stringify(manifest));
  if (manifest.header.kind === "comments") return listing;
  if (tooMuch(sizesIn(manifest.tree, bytes))) throw new DeckError(`这份稿子太大，没打包。最多 ${MOST_FILES} 个文件，加起来最多 1 GB。删掉 assets/ 里用不着的，再打包`);
  return zipSync({ [LISTING]: listing, ...Object.fromEntries([...bytes].map(([blob, content]) => [FILES + blob, content])) });
}
