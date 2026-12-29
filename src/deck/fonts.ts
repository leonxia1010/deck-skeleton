import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parentPort, Worker } from "node:worker_threads";
import subsetFont from "subset-font";
import { readIn } from "./assets.ts";
import { DeckError } from "./error.ts";
import type { Font } from "./config.ts";
import { cssString } from "./css.ts";
import { dump } from "./json.ts";

const KEEP = 40;
const ALL_NAME_IDS = Array.from({ length: 0x10000 }, (_, k) => k);
const ALWAYS = [
  ...range(0x20, 0x7f),
  ...range(0xa0, 0x100),
  ...[..."‘’“”–…×→←"].map(c => c.codePointAt(0)!),
];

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from }, (_, k) => from + k);
}

function cacheDir(): string {
  return join(tmpdir(), "deck-skeleton-fonts");
}

function remember(key: string, data: string): void {
  try {
    const dir = cacheDir();
    if (!existsSync(dir)) mkdirSync(dir);
    const tmp = join(dir, `${key}.${randomUUID()}.tmp`);
    writeFileSync(tmp, data, "ascii");
    renameSync(tmp, join(dir, key));
    const byAge = readdirSync(dir)
      .map(f => join(dir, f))
      .map(f => [f, statSync(f).mtimeMs] as const)
      .sort((a, b) => a[1] - b[1]);
    for (const [old] of byAge.slice(0, -KEEP)) unlinkSync(old);
  } catch {}
}

type Ask = { id: number; path: string; text: string };
type Answer = { id: number; woff2: Uint8Array } | { id: number; error: string };

const asked = new Map<
  number,
  { resolve: (woff2: Uint8Array) => void; reject: (e: Error) => void }
>();
let helperEntry: string | undefined;
let helper: Worker | undefined;
let lastId = 0;

export function subsetInHelper(entry: string): void {
  helperEntry = entry;
}

async function subsetHere(path: string, text: string): Promise<Uint8Array> {
  return new Uint8Array(
    await subsetFont(readFileSync(path), text, {
      targetFormat: "woff2",
      preserveNameIds: ALL_NAME_IDS,
    }),
  );
}

function inHelper(entry: string, path: string, text: string): Promise<Uint8Array> {
  if (!helper) {
    const started = new Worker(entry);
    started.on("message", (data: Answer) => {
      const waiting = asked.get(data.id)!;
      asked.delete(data.id);
      if (!asked.size) started.unref();
      if ("error" in data) waiting.reject(new Error(data.error));
      else waiting.resolve(data.woff2);
    });
    started.on("error", (e: Error) => {
      for (const waiting of asked.values()) waiting.reject(e);
      asked.clear();
      helper = undefined;
    });
    helper = started;
  }
  const id = ++lastId;
  helper.ref();
  helper.postMessage({ id, path, text } satisfies Ask);
  return new Promise((resolve, reject) => asked.set(id, { resolve, reject }));
}

export function answerSubsets(): void {
  parentPort!.on("message", async (data: Ask) => {
    try {
      parentPort!.postMessage({
        id: data.id,
        woff2: await subsetHere(data.path, data.text),
      } satisfies Answer);
    } catch (e) {
      parentPort!.postMessage({
        id: data.id,
        error: e instanceof Error ? e.message : String(e),
      } satisfies Answer);
    }
  });
}

async function subset(file: string, path: string, chars: number[]): Promise<string> {
  if (!existsSync(path) || !statSync(path).isFile())
    throw new DeckError(
      `deck.json 的 fonts 里的字体文件不在：${file}。放回去，或改 deck.json 里的路径`,
    );
  const st = statSync(path, { bigint: true });
  const key = createHash("sha1")
    .update(dump([path, st.mtimeNs, st.size, chars], { ascii: true }))
    .digest("hex");
  const cached = join(cacheDir(), key);
  if (existsSync(cached) && statSync(cached).isFile()) return readFileSync(cached, "ascii");
  let woff2: Uint8Array;
  try {
    const text = chars.map(c => String.fromCodePoint(c)).join("");
    woff2 = helperEntry ? await inHelper(helperEntry, path, text) : await subsetHere(path, text);
  } catch (e) {
    const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
    throw new DeckError(
      `${file} 截不出字，多半不是字体文件（${why}）。换成 .ttf、.otf 或 .woff2 字体`,
    );
  }
  const data = Buffer.from(woff2).toString("base64");
  remember(key, data);
  return data;
}

export async function fontFaces(root: string, text: string, fonts: Font[]): Promise<string> {
  const seen = new Set<number>(ALWAYS);
  for (const c of text) seen.add(c.codePointAt(0)!);
  const chars = [...seen].sort((a, b) => a - b);
  const out: string[] = [];
  for (const f of fonts) {
    readIn(root, f.file);
    const data = await subset(f.file, isAbsolute(f.file) ? f.file : join(root, f.file), chars);
    out.push(
      `@font-face{font-family:${cssString(f.family, "'")};src:url(data:font/woff2;base64,${data}) format('woff2');` +
        `font-weight:${f.weight};font-style:${f.style};font-display:block}`,
    );
  }
  return out.join("\n") + "\n";
}
