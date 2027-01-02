import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { inAssets, strays } from "./assets.ts";
import { WORD_CHARS } from "./chars.ts";
import { BrokenFile, Conflict } from "./error.ts";
import { isObj, parse, type Json } from "./json.ts";
import { posixName, splitext } from "./names.ts";
import { readText } from "./read.ts";

const STEM_BAD = new RegExp(`[^${WORD_CHARS}\\u4e00-\\u9fff.\\-]+`, "gu");

const IMAGE_TYPES = new Map([
  ["image/png", [".png"]],
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/gif", [".gif"]],
  ["image/webp", [".webp"]],
  ["image/svg+xml", [".svg"]],
]);

export function strictBase64(text: string): Buffer | null {
  let quad = 0,
    pads = 0,
    padding = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "=") {
      padding = true;
      if (quad === 0 && i === 0) return null;
      if (quad >= 2 && quad + ++pads >= 4) {
        if (i + 1 < text.length) return null;
        quad = 0;
        break;
      }
      continue;
    }
    if (!/[A-Za-z0-9+/]/.test(ch) || padding) return null;
    pads = 0;
    quad = (quad + 1) % 4;
  }
  return quad === 0 ? Buffer.from(text.replace(/=+$/, ""), "base64") : null;
}

export function write(path: string, text: string): void {
  const tmp = path + ".tmp";
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

const REVIEW_FILES = {
  "changes.json": {
    empty: () => [],
    fits: (v: Json) => Array.isArray(v) && v.every(isObj),
    shape: "改动记录的列表 […]",
  },
  "done.json": {
    empty: () => [],
    fits: (v: Json) => Array.isArray(v) && v.every(x => typeof x === "string"),
    shape: '编号的列表，如 ["e1a2b3"]',
  },
  "comments.json": { empty: () => ({}), fits: isObj, shape: " {…}" },
  "replies.json": { empty: () => ({}), fits: isObj, shape: " {…}" },
} satisfies Record<string, { empty: () => Json; fits: (v: Json) => boolean; shape: string }>;

export function reviewFile(root: string, name: keyof typeof REVIEW_FILES): Json {
  const f = join(root, "review", name);
  const { empty, fits, shape } = REVIEW_FILES[name];
  if (!existsSync(f)) return empty();
  let data: Json;
  try {
    data = parse(readText(f));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new BrokenFile(`review/${name} 写坏了，不是合法的 JSON（${e.message}）。改好以后再试`);
  }
  if (!fits(data)) throw new BrokenFile(`review/${name} 写坏了，要写成${shape}。改好以后再试`);
  return data;
}

export function storedImage(
  root: string,
  oldSrc: string,
  name: string,
  kind: string,
  data: Buffer,
): string {
  let [stem, ext] = splitext(posixName(name));
  stem = stem.replace(STEM_BAD, "-").replace(/^[-.]+|[-.]+$/g, "") || "image";
  const exts = IMAGE_TYPES.get(kind);
  if (!exts) throw new Conflict("图片只能是 png、jpg、gif、webp、svg");
  ext = exts.includes(ext.toLowerCase()) ? ext : exts[0]!;
  const folder = inAssets(oldSrc) ? posix.dirname(oldSrc) : "assets";
  if (strays(root, folder))
    throw new Conflict(
      `图没存：${folder} 是个链接，或者在链接里，指到稿子目录外面。把链接换成真的文件夹，再选一次图`,
    );
  for (let n = 1; ; n++) {
    const rel = `${folder}/${stem}${n === 1 ? "" : `-${n}`}${ext.toLowerCase()}`;
    if (strays(root, rel)) continue;
    const full = join(root, rel);
    if (!existsSync(full)) {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, data);
      return rel;
    }
    if (readFileSync(full).equals(data)) return rel;
  }
}
