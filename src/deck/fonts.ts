import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import subsetFont from "subset-font";
import { dump, str, type Json, type Obj } from "./json.ts";

const KEEP = 40;
const ALL_NAME_IDS = Array.from({ length: 0x10000 }, (_, k) => k);
const ALWAYS = [...range(0x20, 0x7f), ...range(0xa0, 0x100), ...[..."‘’“”–…×→←"].map(c => c.codePointAt(0)!)];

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
    const tmp = join(dir, key + ".tmp");
    writeFileSync(tmp, data, "ascii");
    renameSync(tmp, join(dir, key));
    const byAge = readdirSync(dir).map(f => join(dir, f)).map(f => [f, statSync(f).mtimeMs] as const).sort((a, b) => a[1] - b[1]);
    for (const [old] of byAge.slice(0, -KEEP)) unlinkSync(old);
  } catch {}
}

async function subset(path: string, chars: number[]): Promise<string> {
  const st = statSync(path, { bigint: true });
  const key = createHash("sha1").update(dump([path, st.mtimeNs, st.size, chars], { ascii: true })).digest("hex");
  const cached = join(cacheDir(), key);
  if (existsSync(cached) && statSync(cached).isFile()) return readFileSync(cached, "ascii");
  const woff2 = await subsetFont(readFileSync(path), chars.map(c => String.fromCodePoint(c)).join(""), { targetFormat: "woff2", preserveNameIds: ALL_NAME_IDS });
  const data = Buffer.from(woff2).toString("base64");
  remember(key, data);
  return data;
}

export async function fontFaces(root: string, text: string, fonts: Json[]): Promise<string> {
  const seen = new Set<number>(ALWAYS);
  for (const c of text) seen.add(c.codePointAt(0)!);
  const chars = [...seen].sort((a, b) => a - b);
  const out: string[] = [];
  for (const raw of fonts) {
    const f = raw as Obj;
    const file = str(f.file);
    const data = await subset(isAbsolute(file) ? file : join(root, file), chars);
    out.push(`@font-face{font-family:'${str(f.family)}';src:url(data:font/woff2;base64,${data}) format('woff2');`
      + `font-weight:${str("weight" in f ? f.weight : "400")};font-style:${str("style" in f ? f.style : "normal")};font-display:block}`);
  }
  return out.join("\n") + "\n";
}
