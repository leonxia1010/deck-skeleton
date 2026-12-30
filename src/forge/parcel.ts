import { strToU8, zipSync } from "fflate";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { inAssets } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import { FILE_NAME, FONT_LOOKS, FONT_WORDS } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { asText } from "../deck/json.ts";
import { pageName } from "../deck/names.ts";
import { CONFIG_FILE, DECK_FILE, isPageFile, isRaw, type Json, type Raw } from "./deck.ts";
import { json, leaf, list, object, oneOf, rule, text } from "./shape.ts";
import { pathShown, shown } from "./shown.ts";
import { type Fault, named } from "./uses.ts";
import { isRecord, pageOf, variantIn } from "./variants.ts";
import { LINK } from "./web/link.ts";
import { folded, textOf } from "./webfile.ts";
import type { Texts } from "./worked.ts";

export { shown };

export type Header = {
  v: 1;
  kind: "deck" | "changes" | "comments";
  ts: string;
  by: string;
  title: string;
  skeleton: string;
  base: string | null;
  baseBy: string;
  after: string[];
};
export type Manifest = { header: Header; tree: Record<string, string>; comments: Json | null };
export type Parcel = { id: string; manifest: Manifest; bytes: ReadonlyMap<string, Uint8Array> };
type Part = { place: string; node: Json; lists: Json[] };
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
const MOST_FILES = 20_000,
  MOST_BYTES = 2 ** 30,
  MOST_SAID = 2 ** 25,
  MOST_LEVELS = 200,
  LONGEST_PATH = 1000,
  LONGEST_NAME = 240;
const SHA = /^[0-9a-f]{40}$/,
  STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/,
  SKELETON = /^(v\d+\.\d+\.\d+|dev)$/;
const END = Buffer.from("PK\x05\x06"),
  LISTED = 0x02014b50,
  DEFLATED = 8;

const PICTURES = new Set(["image", "bg_image", "poster"]),
  OUTSIDE = /^([/~]|\.\.(\/|$))/,
  UNSEEN = /[\\\p{Cc}\p{Bidi_Control}\u2028\u2029]/u,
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
  v: leaf("1", (v): v is 1 => v === 1),
  kind: oneOf(["deck", "changes", "comments"]),
  by: text,
  title: text,
  skeleton: like(SKELETON),
  baseBy: text,
  after: list(ID),
  ts: rule(like(STAMP), ts => (Number.isNaN(Date.parse(ts)) ? { at: "", says: "不对" } : null)),
  base: leaf("编号或 null", (v): v is string | null => v === null || isId(v)),
});
const MANIFEST = object({
  header: HEADER,
  tree: LISTED_FILES,
  comments: json,
});

const broken = () => new DeckError("这个文件坏了或没下完，让对方再发一次");
export const strange = (what: string) =>
  new DeckError(`这个文件里有不该有的东西（${what}），没打开。让对方用「打包给同事」重新打一份`);
const huge = () =>
  new DeckError(
    `这个文件里的东西太多，没打开。最多 ${MOST_FILES} 个文件，拆开最多 1 GB。让对方删掉 assets/ 里用不着的，再打包一次`,
  );

const wordy = () =>
  new DeckError("这个文件带的批注太多，没打开。批注最多 32 MB，让对方删掉用不着的，再发一次");
const saysTooMuch = (comments: Manifest["comments"]) =>
  Buffer.byteLength(JSON.stringify(comments)) > MOST_SAID;

export const sha1 = (...parts: (string | Uint8Array)[]) =>
  parts.reduce((hash, part) => hash.update(part), createHash("sha1")).digest("hex");
export const blobId = (content: Uint8Array): string => sha1(`blob ${content.length}\0`, content);
const tooMuch = (sizes: readonly number[]) =>
  sizes.length > MOST_FILES || sizes.reduce((sum, size) => sum + size, 0) > MOST_BYTES;
const sizesIn = (tree: Manifest["tree"], bytes: Parcel["bytes"]) =>
  Object.values(tree).map(blob => bytes.get(blob)?.length ?? 0);

const isPage = (path: string) => path.startsWith("pages/");
const isSource = (path: string) =>
  path === DECK_FILE ||
  path === CONFIG_FILE ||
  path.startsWith("assets/") ||
  /^pages\/[^/]+\.forge$/.test(path) ||
  (isPage(path) && isRecord(path));

export const staysInside = (path: string): boolean =>
  path.split("/").every(name => !["", ".", "..", ".git"].includes(name.toLowerCase()));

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
      .filter(path => isPage(path) && isPageFile(path) && !variantIn(path))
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

function tooDeep(node: Json): boolean {
  let level = [node];
  for (let k = 0; k < MOST_LEVELS && level.length; k++)
    level = level.flatMap(v => (typeof v === "object" && v !== null ? Object.values(v) : []));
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

export function linksIn(node: Json): string[] {
  if (Array.isArray(node)) return node.flatMap(linksIn);
  if (!isRaw(node)) return [];
  return Object.entries(node).flatMap(([key, v]) =>
    key === "href" && typeof v === "string" && v ? [v] : linksIn(v),
  );
}

const blocksIn = (list: Json | undefined): Raw[] =>
  Array.isArray(list) ? list.filter(isRaw).flatMap(block => [block, ...blocksIn(block.group)]) : [];

function unnamed(list: Json): boolean {
  const ids = blocksIn(list).map(block => block.id);
  return !ids.every(name => typeof name === "string" && name) || new Set(ids).size < ids.length;
}

export const pagesIn = (texts: Texts): string[] =>
  Object.keys(texts)
    .filter(file => isPage(file) && isPageFile(file))
    .sort(byCodePoint)
    .map(pageName);
export function placeIn(file: string, pages: readonly string[]): string {
  const at = pages.indexOf(pageOf(file)) + 1,
    variant = variantIn(file);
  return at ? `第 ${at} 页${variant ? `的方案 ${variant.n} ` : ""}` : `${file} `;
}

function partsOf(
  file: string,
  raw: Raw,
  langs: readonly string[],
  pages: readonly string[],
): Part[] {
  if (file === DECK_FILE) {
    const { master = null, layouts = null, styles: _, ...rest } = raw,
      listsOf = (layer: Json) => (isRaw(layer) ? langs.map(lang => layer[lang] ?? null) : []);
    const layers = [
      ["母版", master] as const,
      ...Object.entries(isRaw(layouts) ? layouts : {}).map(
        ([name, layer]) => [`版式「${shown(name)}」`, layer] as const,
      ),
    ];
    return [
      ...layers.map(([place, node]) => ({ place, node, lists: listsOf(node) })),
      { place: `${DECK_FILE} `, node: rest, lists: [] },
    ];
  }
  return [
    {
      place: placeIn(file, pages),
      node: raw,
      lists: langs.map(lang => (isRaw(raw[lang]) ? (raw[lang].blocks ?? null) : null)),
    },
  ];
}

const isOutside = (path: string) => OUTSIDE.test(posix.normalize(path));
const leftBehind = (what: string, path: string, fix: string) =>
  `${what} ${shown(path)} ${isOutside(path) ? "在稿子目录外面" : "不在 assets/ 里"}，带不过去。${fix}再打包`;

const fontFaults = (font: Raw): [value: string, why: string][] =>
  Object.entries(FONT_LOOKS).flatMap(([key, { like }]) => {
    const said = key in font ? asText(font[key]) : "";
    return FONT_WORDS.test(said)
      ? []
      : [
          [
            said,
            `${CONFIG_FILE} 里字体的 ${key} 写的 ${shown(said)} 不对，只用字母、数字、空格和 . _ % + -，如 ${like}。改好再打包`,
          ],
        ];
  });

function settingFaults({ fonts, favicon, pptx, output }: Raw): [value: string, why: string][] {
  const listed = Array.isArray(fonts) ? fonts : [],
    files = [
      ...listed.map(font => ["字体", isRaw(font) ? font.file : null] as const),
      ["网页图标", favicon] as const,
      ["模板", isRaw(pptx) ? pptx.template : null] as const,
    ];
  const found = files.flatMap(([what, path]): [string, string][] => {
    if (typeof path !== "string" || !path || inAssets(path)) return [];
    return [[path, leftBehind(what, path, `放进 assets/，改掉 ${CONFIG_FILE} 里的路径`)]];
  });
  if (typeof output === "string" && output && !FILE_NAME.test(output))
    found.push([
      output,
      `${CONFIG_FILE} 的 output 写的 ${shown(output)} 不是文件名。写成 "store-plan" 这样，不带文件夹，再打包`,
    ]);
  return [...found, ...listed.filter(isRaw).flatMap(fontFaults)];
}

export function unfit(texts: Texts): Fault[] {
  const pages = pagesIn(texts),
    told = parsed(texts[DECK_FILE] ?? "")?.langs,
    langs = Array.isArray(told) ? told.filter(lang => typeof lang === "string") : [];
  const found = Object.entries(texts).flatMap(([file, words]) => {
    const raw = parsed(words),
      page = isPage(file) ? pageOf(file) : "",
      fault = (where: string, why: string): Fault => ({ page, where: `${file} ${where}`, why });
    if (!raw)
      return [fault("不是一段好的 JSON", `${file} 写坏了，不是一整段 {…} 的 JSON。改好再打包`)];
    if (file === CONFIG_FILE)
      return settingFaults(raw).map(([value, why]) => fault(`里的 ${shown(value)}`, why));
    if (isRecord(file)) return [];
    return partsOf(file, raw, langs, pages).flatMap(({ place, node, lists }) => [
      ...named(node)
        .filter(([, path]) => !inAssets(path))
        .map(([key, path]) =>
          fault(
            `里的 ${shown(path)}`,
            leftBehind(`${place}的${PICTURES.has(key) ? "图" : "文件"}`, path, "放进 assets/ "),
          ),
        ),
      ...linksIn(node)
        .filter(link => !LINK.test(link))
        .map(link =>
          fault(
            `里的 ${shown(link)}`,
            `${place}有个链接不是网址（${shown(link)}）。改成网址或去掉再打包`,
          ),
        ),
      ...(lists.some(unnamed)
        ? [
            fault(
              "里没有 id 的块",
              `${place}有个块没有 id，或者和别的块重了。在 ${file} 里给它写一个，再打包`,
            ),
          ]
        : []),
    ]);
  });
  return [...new Map(found.map(fault => [fault.why, fault])).values()];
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

function unzipped(zip: Buffer): { listing: Uint8Array; bytes: Map<string, Uint8Array> } {
  const entries = entriesOf(zip),
    odd = entries.find(
      ({ name }) =>
        name !== LISTING && !(name.startsWith(FILES) && SHA.test(name.slice(FILES.length))),
    );
  if (odd) throw strange(shown(odd.name));
  const listing = entries.find(e => e.name === LISTING),
    contents = entries.filter(e => e.name !== LISTING);
  if (tooMuch(contents.map(e => e.size)) || tooMuch([listing?.size ?? 0])) throw huge();
  if (!listing) throw broken();
  const bytes = new Map(contents.map(e => [e.name.slice(FILES.length), unpacked(zip, e)]));
  for (const [blob, content] of bytes) if (blobId(content) !== blob) throw broken();
  return { listing: unpacked(zip, listing), bytes };
}

export function manifestOf(words: string): Manifest | null {
  const data = parsed(words);
  return MANIFEST.fits(data) ? data : null;
}

function manifestIn(listing: Uint8Array): Manifest {
  const data = parsed(new TextDecoder("utf-8", { fatal: true }).decode(listing)),
    header = data?.header;
  if (isRaw(header) && typeof header.v === "number" && header.v > 1)
    throw new DeckError(
      `这个文件是用骨架 ${shown(String(header.skeleton))} 做的，这里的骨架旧，读不了。先更新技能，再打开`,
    );
  if (!MANIFEST.fits(data)) throw broken();
  return data;
}

function checked(
  { header: { kind }, tree }: Manifest,
  bytes: Parcel["bytes"],
  zipped: boolean,
): void {
  const files = Object.keys(tree),
    blobs = new Set(Object.values(tree)),
    extra = [...bytes.keys()].find(blob => !blobs.has(blob));
  if (zipped !== (kind !== "comments") || (!zipped && files.length)) throw broken();
  if (!zipped) return;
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
    (kind === "deck" && ![...blobs].every(blob => bytes.has(blob)))
  )
    throw broken();
  if (tooMuch(sizesIn(tree, bytes))) throw huge();
  const texts = Object.entries(tree).flatMap(([file, blob]) =>
    file.startsWith("assets/") || !bytes.has(blob) ? [] : [[file, textOf(bytes.get(blob)!)]],
  );
  const [fault] = unfit(Object.fromEntries(texts));
  if (fault) throw strange(fault.where);
}

export function readParcel(file: Uint8Array): Parcel {
  return orBroken(() => {
    const data = Buffer.from(file.buffer, file.byteOffset, file.length),
      zipped = data.toString("latin1", 0, 2) === ZIPPED;
    if (!zipped && file.length > MOST_SAID) throw wordy();
    const { listing, bytes } = zipped
        ? unzipped(data)
        : { listing: file, bytes: new Map<string, Uint8Array>() },
      manifest = manifestIn(listing);
    if (zipped && saysTooMuch(manifest.comments)) throw wordy();
    checked(manifest, bytes, zipped);
    return { id: sha1(listing), manifest, bytes };
  });
}

export function writeParcel(
  manifest: Manifest,
  bytes: ReadonlyMap<string, Uint8Array>,
): Uint8Array {
  if (saysTooMuch(manifest.comments))
    throw new DeckError("这份稿子的批注太多，没打包。批注最多 32 MB，删掉用不着的，再打包");
  const listing = strToU8(JSON.stringify(manifest));
  if (manifest.header.kind === "comments") return listing;
  const files = Object.keys(manifest.tree),
    odd = files.find(path => !sourcePath(path)),
    twin = twinIn(files);
  if (odd !== undefined && isPage(odd) && !isSource(odd))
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
  if (tooMuch(sizesIn(manifest.tree, bytes)))
    throw new DeckError(
      `这份稿子太大，没打包。最多 ${MOST_FILES} 个文件，加起来最多 1 GB。删掉 assets/ 里用不着的，再打包`,
    );
  return zipSync({
    [LISTING]: listing,
    ...Object.fromEntries([...bytes].map(([blob, content]) => [FILES + blob, content])),
  });
}
