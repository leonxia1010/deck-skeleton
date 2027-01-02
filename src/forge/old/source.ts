import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { linkedOut, linkLine, strays } from "../../deck/assets.ts";
import {
  assemble,
  audiencesIn,
  loadMaster,
  type Page as OldPage,
  pageFiles,
  parsePage,
  readPage,
} from "../../deck/build.ts";
import { asUri } from "../../deck/chrome.ts";
import { type Config, readConfig, readRaw } from "../../deck/config.ts";
import { DeckError } from "../../deck/error.ts";
import { fontFaces } from "../../deck/fonts.ts";
import { stamp, tree, walk } from "../../deck/html.ts";
import type { Obj } from "../../deck/json.ts";
import { readText } from "../../deck/read.ts";
import { CONFIG_FILE, DECK_FILE } from "../deck.ts";
import { textOf } from "../shelf.ts";
import { aimedAt, type Kind, kindOf } from "../webfile.ts";
import { inPage, isFile, within, without } from "./keep.ts";

export type Source = {
  root: string;
  stage: string;
  raw: Obj;
  cfg: Config;
  pages: OldPage[];
  readers: Readers;
  outside: string[];
  sheets: ReadonlySet<string>;
};
export type Readers = { each: readonly string[]; of: (who: string) => readonly string[] };
export type Shown = {
  who: string;
  html: string;
  pages: string[];
  sections: ReadonlyMap<string, readonly string[]>;
  notes: ReadonlyMap<string, ReadonlyMap<string, string>>;
};

const SECTION = /<section\b[\s\S]*?<\/section>/g,
  HIDDEN = "<!-- hidden -->",
  NEEDED = ["shell.html", "deck.css", "deck.js"],
  ALSO = ["deck-tokens.css", "notes.css", "notes.js", "VERSION"],
  SKELETON = [...NEEDED, ...ALSO].map(name => `skeleton/${name}`),
  STYLES = ["theme.css", "tokens.css"],
  REVIEWS = ["comments.json", "replies.json", "done.json"].map(name => `review/${name}`),
  OLDEST = [0, 5] as const;

function mustBeOwn(root: string, names: readonly string[]): void {
  for (const name of names)
    if (lstatSync(join(root, name), { throwIfNoEntry: false }) && linkedOut(root, name))
      throw new DeckError(`没转：${linkLine(root, name)}。把链接换成真的文件，再转一次`);
}

const tooOld = (version: string): boolean => {
  const [, major, minor] = /^v?(\d+)\.(\d+)\./.exec(version) ?? [];
  if (major === undefined) return false;
  const [a, b] = [Number(major) - OLDEST[0], Number(minor) - OLDEST[1]];
  return a < 0 || (a === 0 && b < 0);
};

export function mustBeOld(given: string, deck: string): string {
  const root = realpathSync(resolve(given));
  if (existsSync(join(root, DECK_FILE)))
    throw new DeckError(
      `${given} 已经是 forge 版的稿子，不用转，直接用。要另存一份，把整个文件夹复制过去`,
    );
  if (!existsSync(join(root, CONFIG_FILE)) || !existsSync(join(root, "pages")))
    throw new DeckError(
      `${given} 不是 HTML 版的稿子（没有 deck.json 或 pages/）。--from 后面写稿子的文件夹，里面有 deck.json 和 pages/ 的那一层`,
    );
  if (!relative(root, deck).startsWith(".."))
    throw new DeckError(`新稿子不能放在老稿子里面，换一个地方：${deck}`);
  const gone = NEEDED.filter(name => !existsSync(join(root, "skeleton", name)));
  if (gone.length)
    throw new DeckError(
      `${given} 的 skeleton/ 里缺 ${gone.join("、")}，老稿子自己都拼不出来。先用 HTML 版的技能跑一次 upgrade，再来转`,
    );
  mustBeOwn(root, ["skeleton/VERSION"]);
  const version = join(root, "skeleton", "VERSION"),
    made = existsSync(version) ? readText(version).trim() : "v0.0.0";
  if (tooOld(made))
    throw new DeckError(
      `${given} 的骨架是 ${existsSync(version) ? made : "没写版本的老骨架"}，能转的是 v${OLDEST.join(".")}.0 和更新的。先用 HTML 版的技能在它上面跑一次 upgrade，再来转`,
    );
  return root;
}

const stamped = (text: string): string => text.replace(SECTION, section => stamp(section));

export const outsideLine = (ref: string): string => `${ref} 在老稿子的文件夹外面，没搬`;

function stageOf(root: string, stage: string): Pick<Source, "outside" | "sheets"> {
  const outside = new Set<string>(),
    sheets = new Set<string>();
  const put = (name: string, text: string) => {
    mkdirSync(dirname(join(stage, name)), { recursive: true });
    writeFileSync(join(stage, name), text);
  };
  const read = new Set<string>();
  const cleaned = (kind: Kind, text: string, left: (ref: string) => void, folder = root): string =>
    without(root, kind, text, left, folder, ({ path }, given, framed) => {
      const inner = kindOf(path, framed);
      if (inner && !read.has(path) && isFile(path)) {
        read.add(path);
        const own = relative(root, path);
        cleaned(
          inner,
          textOf(readFileSync(path)),
          ref => outside.add(outsideLine(within(own, ref))),
          dirname(path),
        );
      }
      return given;
    });
  const inside = (kind: Kind, text: string, where = "") =>
    cleaned(kind, text, ref => outside.add(outsideLine(`${where}${ref}`)));
  const styled = (html: string): string => {
    let out = html;
    for (const { tag, attrs, start, openEnd } of [...walk(tree(html))].toReversed()) {
      const { rel, href, media } = Object.fromEntries(attrs);
      if (tag !== "link" || !href || !/(^|\s)stylesheet(\s|$)/i.test(rel ?? "")) continue;
      const own = aimedAt("", href.trim()),
        path = join(root, own);
      if (strays(root, path) || !isFile(path)) continue;
      sheets.add(own);
      const css = without(root, "css", textOf(readFileSync(path)), () => {}, dirname(path));
      out = `${out.slice(0, start)}<style${media ? ` media="${media.replaceAll('"', "&quot;")}"` : ""}>${inPage(root, path, css).replace(/<\/style/gi, "<\\/style")}</style>${out.slice(openEnd)}`;
    }
    return out;
  };
  for (const name of STYLES)
    if (existsSync(join(root, name))) put(name, inside("css", readText(join(root, name))));
  for (const name of SKELETON) {
    if (!existsSync(join(root, name))) continue;
    mkdirSync(dirname(join(stage, name)), { recursive: true });
    copyFileSync(join(root, name), join(stage, name));
  }
  put(CONFIG_FILE, readText(join(root, CONFIG_FILE)));
  if (existsSync(join(root, "master.html")))
    put(
      "master.html",
      styled(
        inside("html", stamped(readText(join(root, "master.html"))), "母版的 ").replaceAll(
          'data-e="',
          'data-e="m',
        ),
      ),
    );
  for (const [k, [name, text]] of pageFiles(root).entries())
    put(
      `pages/${name}`,
      styled(inside("html", stamped(text.replace(HIDDEN, "")), `第 ${k + 1} 页的 `)),
    );
  return { outside: [...outside], sheets };
}

const fitting = (page: OldPage, who: string): boolean =>
  !page.for?.length || page.for.includes(who);

function readersIn(cfg: Config, pages: readonly OldPage[], root: string): Readers {
  const used = new Set([
      ...pages.flatMap(p => [...p.used]),
      ...[...loadMaster(root, cfg.langs).values()].flatMap(inner => [
        ...audiencesIn(inner, "master.html"),
      ]),
    ]),
    alike = [
      ...new Set(
        [...cfg.versions.values()].flatMap(v => [v.audience, ...(v.notes ? [v.notes] : [])]),
      ),
    ].filter(a => !used.has(a)),
    of = (who: string) => (who === alike[0] ? alike : [who]);
  return { each: [...used, ...alike.slice(0, 1)], of };
}

export function openOld(root: string, stage: string): Source {
  mustBeOwn(root, [
    CONFIG_FILE,
    "master.html",
    ...STYLES,
    ...SKELETON,
    ...REVIEWS,
    ...readdirSync(join(root, "pages"))
      .filter(name => name.endsWith(".html"))
      .map(name => `pages/${name}`),
  ]);
  const raw = readRaw(root),
    cfg = readConfig(root, raw);
  const staged = stageOf(root, stage);
  const pages = pageFiles(root).map(([name, text]) => {
    const page = readPage(name, text.replace(HIDDEN, ""), cfg.langs);
    return { ...page, hidden: parsePage(name, text, cfg.langs).hidden };
  });
  if (!pages.length) throw new DeckError("老稿子的 pages/ 里没有页面");
  return { root, stage, raw, cfg, pages, readers: readersIn(cfg, pages, root), ...staged };
}

export async function shownTo(source: Source, who: string): Promise<Shown | null> {
  const { root, stage, cfg, pages } = source;
  if (!pages.some(page => fitting(page, who))) return null;
  const [made, info] = await assemble(
    stage,
    { ...cfg, fonts: [], versions: new Map([["all", { name: {}, audience: who, notes: who }]]) },
    { view: { audience: who, notes: who }, inline: false, notesUi: false },
  );
  const fonts = cfg.fonts.length ? await fontFaces(root, made, cfg.fonts) : "";
  return {
    who,
    html: made.replace(
      /<head[^>]*>/i,
      head => `${head}<base href="${asUri(root)}/">${fonts && `<style data-face>${fonts}</style>`}`,
    ),
    pages: info.shown,
    sections: info.byLang,
    notes: info.notes as Shown["notes"],
  };
}
