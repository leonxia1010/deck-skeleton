import { type Dirent, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ValueError } from "../python.ts";

type Exports = Readonly<{
  memory: WebAssembly.Memory;
  alloc: (length: number) => number;
  add_font: (id: number, pointer: number, length: number) => void;
  output_pointer: () => number;
  output_len: () => number;
  render: (pointer: number, length: number, width: number, linux: number) => number;
  has_text: (pointer: number, length: number) => number;
  webp_to_png: (pointer: number, length: number) => number;
  tiff_to_png: (pointer: number, length: number) => number;
}>;

export const WASM = join(import.meta.dir, "raster.wasm");
const FONT_FILE = /\.(?:ttf|ttc|otf|otc|TTF|TTC|OTF|OTC)$/;
const MAX_WIDTH = 2 ** 32 - 1;
const TOO_LARGE = 2;

export class TooLargeError extends ValueError {
  override name = "TooLargeError";
}

let loaded: Exports | null = null;
let fontFiles: string[] | null = null;

function wasm(): Exports {
  if (loaded) return loaded;
  const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(WASM)), {
    env: {
      font_size: (id: number) => statSync(fontFiles![id]!).size,
      font_read: (id: number, pointer: number) =>
        new Uint8Array(wasm().memory.buffer).set(readFileSync(fontFiles![id]!), pointer),
    },
  });
  loaded = instance.exports as unknown as Exports;
  return loaded;
}

function put(bytes: Uint8Array): readonly [number, number] {
  const exports = wasm();
  const pointer = exports.alloc(bytes.length) >>> 0;
  new Uint8Array(exports.memory.buffer, pointer, bytes.length).set(bytes);
  return [pointer, bytes.length];
}

function output(): Uint8Array {
  const exports = wasm();
  return new Uint8Array(
    exports.memory.buffer,
    exports.output_pointer() >>> 0,
    exports.output_len() >>> 0,
  ).slice();
}

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function collectFonts(dir: string, seen: Set<string>, found: string[]): void {
  for (const entry of entries(dir)) {
    const path = join(dir, entry.name);
    if (entry.isFile()) {
      if (FONT_FILE.test(entry.name)) found.push(path);
    } else if (entry.isDirectory()) {
      collectFonts(path, seen, found);
    } else if (entry.isSymbolicLink()) {
      let real: string;
      try {
        real = realpathSync(path);
      } catch {
        continue;
      }
      if (seen.has(real)) continue;
      seen.add(real);
      const kind = statSync(real, { throwIfNoEntry: false });
      if (kind?.isFile() && FONT_FILE.test(real)) found.push(real);
      else if (kind?.isDirectory()) collectFonts(real, seen, found);
    }
  }
}

function systemFontDirs(): string[] {
  if (process.platform === "darwin") {
    const assets = "/System/Library/AssetsV2";
    const mobile = entries(assets)
      .filter(entry => entry.name.startsWith("com_apple_MobileAsset_Font"))
      .map(entry => join(assets, entry.name));
    return [
      "/Library/Fonts",
      "/System/Library/Fonts",
      ...mobile,
      "/Network/Library/Fonts",
      join(homedir(), "Library", "Fonts"),
    ];
  }
  return [
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    join(homedir(), ".fonts"),
    join(homedir(), ".local", "share", "fonts"),
  ];
}

function loadFonts(): void {
  if (fontFiles) return;
  const seen = new Set<string>();
  const found: string[] = [];
  for (const dir of systemFontDirs()) collectFonts(dir, seen, found);
  fontFiles = found;
  const exports = wasm();
  found.forEach((path, id) => exports.add_font(id, ...put(readFileSync(path))));
}

export function svgToPng(markup: string, width: number): Uint8Array {
  if (width > MAX_WIDTH) throw new Error("out of range integral type conversion attempted");
  const exports = wasm();
  const svg = new TextEncoder().encode(markup);
  const [pointer, length] = put(svg);
  if (exports.has_text(pointer, length)) loadFonts();
  const status = exports.render(...put(svg), width, process.platform === "linux" ? 1 : 0);
  const result = output();
  if (status !== 0) throw new ValueError(new TextDecoder().decode(result));
  return result;
}

export function webpToPng(bytes: Uint8Array): Uint8Array {
  const status = wasm().webp_to_png(...put(bytes));
  const result = output();
  if (status !== 0) throw new ValueError(new TextDecoder().decode(result));
  return result;
}

export function tiffToPng(bytes: Uint8Array): Uint8Array {
  try {
    const status = wasm().tiff_to_png(...put(bytes));
    const result = output();
    if (status === 0) return result;
    throw new (status === TOO_LARGE ? TooLargeError : ValueError)(new TextDecoder().decode(result));
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    loaded = null;
    fontFiles = null;
    throw new ValueError(error.message);
  }
}
