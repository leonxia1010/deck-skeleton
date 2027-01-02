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
import { basename, dirname, extname, join, posix, relative, resolve } from "node:path";
import { assetsIn, inAssets, strays } from "../../deck/assets.ts";
import { asUri } from "../../deck/chrome.ts";
import type { Font } from "../../deck/config.ts";
import { fontFaces } from "../../deck/fonts.ts";
import { HTML, onDisk, textOf } from "../shelf.ts";
import { aimedAt, filesFrom, type Kind, kindOf, relinked } from "../webfile.ts";
import type { Cut } from "./inpage.ts";

const TYPES: Readonly<Record<string, string>> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
  },
  SPECIAL = /[\s"'()<>&,;#?%\\\p{Cc}]/gu,
  BARE = "html,body{margin:0;background:transparent;overflow:hidden}",
  CALM =
    "@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.001s!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:0s!important}}";

export const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();
const named = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const decoded = (text: string) =>
  text.replace(/(?:%[\da-f]{2})+/gi, run => {
    try {
      return decodeURIComponent(run);
    } catch (e) {
      if (!(e instanceof URIError)) throw e;
      return run;
    }
  });
const encoded = (text: string, special: RegExp) =>
  text.replace(special, one => Buffer.from(one).toString("hex").replace(/../g, "%$&"));

type Aim = { path: string; tail: string };
function aimed(folder: string, ref: string): Aim | null {
  const url = URL.parse(ref, `${asUri(folder)}/`);
  return url?.protocol === "file:"
    ? {
        path: resolve(decoded(url.pathname)),
        tail: encoded(url.search + url.hash, /['();]/g),
      }
    : null;
}

export const within = (file: string, ref: string): string => `${file} 里的 ${ref}`;
export const NOWHERE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
export function without(
  root: string,
  kind: Kind,
  text: string,
  left: (ref: string) => void,
  folder = root,
  held: (to: Aim, given: string, framed: boolean) => string = (_, given) => given,
): string {
  return relinked(kind, text, (given, framed) => {
    const ref = given.trim(),
      to = aimed(folder, ref);
    if (!to) return given;
    if (!strays(root, to.path)) return held(to, given, framed);
    left(ref);
    return NOWHERE;
  });
}

export const inPage = (root: string, file: string, css: string): string =>
  relinked("css", css, given => {
    const to = aimed(dirname(file), given.trim());
    return to ? encoded(relative(root, to.path), SPECIAL) + to.tail : given;
  });

export class Keep {
  private readonly from = new Map<string, string>();
  private readonly made = new Map<string, string>();
  private readonly faced = new Map<string, Promise<string>>();
  private readonly fonts: readonly Font[];

  constructor(
    private readonly root: string,
    readonly deck: string,
    fonts: readonly Font[],
    private readonly letters: () => string,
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
    if (!isFile(path)) return null;
    const own = relative(this.root, path),
      name = inAssets(own)
        ? own
        : `${folder}/${named(readFileSync(path))}${extname(path).toLowerCase()}`;
    this.from.set(path, name);
    const kind = kindOf(path, true);
    if (!kind) return this.put(name, to => copyFileSync(path, to));
    const text = textOf(readFileSync(path)),
      now = this.moved(kind, text, dirname(path), name, ref => this.left(within(own, ref)));
    return this.put(name, to => (now === text ? copyFileSync(path, to) : writeFileSync(to, now)));
  }

  private moved(kind: Kind, text: string, folder: string, name: string, left = this.left): string {
    return without(this.root, kind, text, left, folder, ({ path, tail }, given) => {
      const now = this.file(path) ?? relative(this.root, path);
      return !inAssets(now) || aimedAt(name, given.trim()) === now
        ? given
        : encoded(posix.relative(posix.dirname(name), now), SPECIAL) + tail;
    });
  }

  called(ref: string): string {
    if (/^data:/i.test(ref)) return "写在页面里的文件";
    const own = this.own(ref);
    if (own !== null) return own;
    const to = aimed(this.root, ref.trim());
    return to && /^(file:|[\\/])/i.test(ref.trim()) ? basename(to.path) : ref;
  }

  own(ref: string): string | null {
    const to = aimed(this.root, ref.trim());
    return to && !strays(this.root, to.path) ? relative(this.root, to.path) : null;
  }

  picture(src: string): string | null {
    const data = /^data:([^;,]+)[^,]*?(;base64)?,([\s\S]*)$/.exec(src);
    if (data) {
      const ext = TYPES[data[1]!];
      if (!ext) return null;
      const bytes = data[2]
        ? Buffer.from(data[3]!, "base64")
        : Buffer.from(decoded(data[3]!.split(/[?#]/, 1)[0]!));
      return this.put(`assets/${named(bytes)}${ext}`, to => writeFileSync(to, bytes));
    }
    const to = aimed(this.root, src);
    return to && this.file(to.path);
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

  private face(family: string): Promise<string> {
    const known = this.faced.get(family);
    if (known) return known;
    const faces = fontFaces(
      this.root,
      this.letters(),
      this.fonts.filter(f => f.family === family),
    ).then(css =>
      css.replace(/url\(data:font\/woff2;base64,([^)]*)\)/g, (_, data: string) => {
        const bytes = Buffer.from(data, "base64");
        return `url(${basename(this.put(`assets/web/${named(bytes)}.woff2`, to => writeFileSync(to, bytes)))})`;
      }),
    );
    this.faced.set(family, faces);
    return faces;
  }

  async piece(name: string, { html, css, families }: Cut, lang: string): Promise<string> {
    const moved = (kind: Kind, text: string) =>
      this.moved(kind, text, this.root, `assets/web/${name}.html`, ref =>
        this.left(this.called(ref)),
      );
    const own = [...new Set(this.fonts.map(f => f.family))].filter(f => families.includes(f)),
      faces = (await Promise.all(own.map(f => this.face(f)))).join("");
    return this.text(
      `${name}.html`,
      `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<style>\n${faces}${moved("css", css)}\n${BARE}\n${CALM}\n</style>\n</head>\n<body>\n${moved("html", html)}\n</body>\n</html>\n`,
    );
  }

  again(): void {
    for (const path of this.made.keys()) rmSync(join(this.deck, path), { force: true });
    this.made.clear();
  }

  tidy(said: string): void {
    const shelf = onDisk(this.deck),
      used = new Set(
        [...this.from.values(), ...this.made.keys()]
          .filter(path => said.includes(JSON.stringify(path).slice(1, -1)))
          .flatMap(path => (kindOf(path, HTML.test(path)) ? filesFrom(shelf, path) : [path])),
      );
    for (const path of assetsIn(this.deck).files)
      if (!used.has(path)) rmSync(join(this.deck, path), { force: true });
    for (const [path, name] of this.from) if (!used.has(name)) this.from.delete(path);
  }

  unused(): string[] {
    const used = new Set(this.from.values());
    return assetsIn(this.root).files.filter(f => !used.has(f) && !basename(f).startsWith("."));
  }
}
