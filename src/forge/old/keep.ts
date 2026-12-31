import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assetsIn, inAssets, strays } from "../../deck/assets.ts";
import { asUri } from "../../deck/chrome.ts";
import type { Font } from "../../deck/config.ts";
import { fontFaces } from "../../deck/fonts.ts";
import { relinked } from "../webfile.ts";
import type { Cut } from "./inpage.ts";

const TYPES: Readonly<Record<string, string>> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
  },
  REFERRED =
    /((?:\s(?:src|href|poster|data|xlink:href)=["']|url\(["']?)(?:\.\/)?)(assets\/[^"')\s]+)/g,
  SETS = /(\s(?:srcset|imagesrcset)=")([^"]*)"/g,
  BARE = "html,body{margin:0;background:transparent;overflow:hidden}",
  CALM =
    "@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.001s!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:0s!important}}";

const named = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const listed = (path: string) => {
  try {
    return decodeURIComponent(path.split(/[?#]/, 1)[0]!);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    return path;
  }
};

export const NOWHERE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
export function without(
  root: string,
  kind: "html" | "css",
  text: string,
  left: (ref: string) => void,
): string {
  return relinked(kind, text, ref => {
    const url = URL.parse(ref.trim(), `${asUri(root)}/`);
    if (url?.protocol !== "file:" || !strays(root, fileURLToPath(url))) return ref;
    left(ref.trim());
    return NOWHERE;
  });
}

export class Keep {
  private readonly from = new Map<string, string>();
  private readonly made = new Map<string, string>();
  private readonly fonts: readonly Font[];

  constructor(
    private readonly root: string,
    readonly deck: string,
    fonts: readonly Font[],
    private readonly left: (ref: string) => void,
  ) {
    this.fonts = fonts.filter(f => !strays(root, f.file));
  }

  private put(name: string, write: (to: string) => void): string {
    const to = join(this.deck, name);
    mkdirSync(dirname(to), { recursive: true });
    write(to);
    return name;
  }

  file(path: string, folder = "assets"): string | null {
    const known = this.from.get(path);
    if (known !== undefined) return known;
    if (strays(this.root, path)) return null;
    if (!existsSync(path) || !statSync(path).isFile()) return null;
    const own = relative(this.root, path),
      name = inAssets(own)
        ? own
        : `${folder}/${named(readFileSync(path))}${extname(path).toLowerCase()}`;
    this.from.set(path, name);
    return this.put(name, to => copyFileSync(path, to));
  }

  picture(src: string): string | null {
    if (src.startsWith("file:")) return this.file(fileURLToPath(src.split(/[?#]/, 1)[0]!));
    const data = /^data:([^;,]+)[^,]*?(;base64)?,([\s\S]*)$/.exec(src);
    if (data) {
      const ext = TYPES[data[1]!];
      if (!ext) return null;
      const bytes = data[2] ? Buffer.from(data[3]!, "base64") : Buffer.from(listed(data[3]!));
      return this.put(`assets/${named(bytes)}${ext}`, to => writeFileSync(to, bytes));
    }
    return /^[a-z][a-z\d+.-]*:/i.test(src) ? null : this.file(resolve(this.root, listed(src)));
  }

  text(name: string, text: string): string {
    const dot = name.lastIndexOf("."),
      [stem, ext] = [name.slice(0, dot), name.slice(dot)];
    for (let n = 1; ; n++) {
      const path = `assets/web/${stem}${n > 1 ? `-${n}` : ""}${ext}`,
        had = this.made.get(path);
      if (had === text) return path;
      if (had !== undefined) continue;
      this.made.set(path, text);
      return this.put(path, to => writeFileSync(to, text));
    }
  }

  async piece(name: string, { html, css, families }: Cut, lang: string): Promise<string> {
    const gone = new Set<string>();
    const refer = (ref: string): string => {
      const kept = this.file(join(this.root, listed(ref)));
      if (!kept) gone.add(ref);
      return `../${(kept ?? ref).slice("assets/".length)}`;
    };
    const aimed = (kind: "html" | "css", text: string) =>
      without(this.root, kind, text, this.left)
        .replace(REFERRED, (_, head: string, ref: string) => `${head}${refer(ref)}`)
        .replace(
          SETS,
          (_, head: string, list: string) =>
            `${head}${list.replace(/(^|[\s,])(assets\/[^\s,]+)/g, (__, gap: string, ref: string) => `${gap}${refer(ref)}`)}"`,
        );
    const fonts = this.fonts.filter(f => families.includes(f.family)),
      faces = fonts.length ? await fontFaces(this.root, html + css, [...fonts]) : "";
    return this.text(
      `${name}.html`,
      `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<style>\n${faces}${aimed("css", css)}\n${BARE}\n${CALM}\n</style>\n</head>\n<body>\n${aimed("html", html)}\n</body>\n</html>\n`,
    );
  }

  again(): void {
    for (const path of this.made.keys()) rmSync(join(this.deck, path), { force: true });
    this.made.clear();
  }

  tidy(said: string): void {
    const used = new Set<string>();
    const visit = (path: string) => {
      if (used.has(path)) return;
      used.add(path);
      const text = this.made.get(path);
      if (text === undefined || !/\.(html|css|svg)$/.test(path)) return;
      for (const [, , ref] of text.matchAll(/((?:["'(,\s])\.\.\/)([^"')\s,]+)/g))
        visit(`assets/${ref}`);
    };
    const all = [...this.from.values(), ...this.made.keys()];
    for (const path of all) if (said.includes(JSON.stringify(path).slice(1, -1))) visit(path);
    for (const path of assetsIn(this.deck).files)
      if (!used.has(path)) rmSync(join(this.deck, path), { force: true });
  }

  unused(): string[] {
    const used = new Set(this.from.values());
    return assetsIn(this.root).files.filter(f => !used.has(f) && !basename(f).startsWith("."));
  }
}
