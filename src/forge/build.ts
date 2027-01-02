import { existsSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { ArchiveError, KEPT_AT_BUILD, whyUnavailable } from "../deck/archive.ts";
import { inAssets } from "../deck/assets.ts";
import { audienceCss, inlineAssets, readText } from "../deck/build.ts";
import { byCodePoint } from "../deck/chars.ts";
import { escape } from "../deck/charts.ts";
import { outputName, versionName, type Version, type View } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { fontFaces } from "../deck/fonts.ts";
import { pageName } from "../deck/names.ts";
import { checkOutput, outputOf, writeOutput } from "../deck/output.ts";
import { textAt } from "../deck/read.ts";
import { sha1 } from "../deck/serve.ts";
import { validateDocument } from "../pptx/parser.ts";
import type { JsonObject } from "../pptx/schema.ts";
import type { KeptAt } from "./archive.ts";
import {
  carriesNotes,
  everyLayer,
  type Held,
  heldToo,
  oursInside,
  readerSeesNotes,
} from "./audience.ts";
import {
  type Audience,
  DECK_FILE,
  type Deck,
  layersOf,
  type Note,
  type Page,
  type Raw,
  loadDeck,
  pageFiles,
  saveIds,
} from "./deck.ts";
import type { Part } from "./edit.ts";
import { effectFiles, effectsOf } from "./effects.ts";
import { flatten, shown, type Cut } from "./flatten.ts";
import { drift, keptLine, requireImported } from "./import.ts";
import { keepMoment, moment } from "./kept.ts";
import { linkProblems } from "./links.ts";
import type { Made } from "./order.ts";
import { pageOnly } from "./pageonly.ts";
import { sectionsOf } from "./sections.ts";
import { chartProblems, sectionProblems, turnProblems, variantProblems } from "./stands.ts";
import { align, variantFiles, variantIn } from "./variants.ts";
import { dataUri, PLACEHOLDER_LABEL } from "./web/blocks.ts";
import { EFFECTS_SCRIPT } from "./web/effects.ts";
import { LINEBREAK } from "./web/linebreak.ts";
import { LIVE_SCRIPT } from "./web/live.ts";
import { renderDeckHtml, renderPanelHtml } from "./web/render.ts";
import { escapeHtml, fileMark, SCALE } from "./web/paint.ts";
import { inScript, webScript } from "./web/shelf.ts";
import { guideLines, shellCss, SHELL_SCRIPT } from "./web/shell.ts";
import { forWeb } from "./stills.ts";
import { type Effects, effectsBeside, readyWeb, webSources } from "./webblock.ts";

export type Listing = {
  id: string;
  name: Version["name"];
  audience: string;
  notes: string | false;
  count: number;
  body: string;
  same: string;
};
export type Info = {
  view: Cut | null;
  pages: Page[];
  notes: Map<string, Map<string, string>>;
  withNotes: boolean;
  byLang: Map<string, string[]>;
  versions: Listing[];
  warnings: string[];
  fonts: string;
  leftOut: string[];
  size: [number, number];
  web: Record<string, string>;
  frame: string;
  held: Map<string, Held>;
  toComment: boolean;
};
export type ReviewMark = {
  readonly base: string;
  readonly by: string;
  readonly ts: string;
  readonly title: string;
  readonly skeleton: string;
  readonly file: string;
};

const BUNDLED = basename(import.meta.dir) === "skeleton";
export const FRONT = BUNDLED
  ? import.meta.dir
  : join(import.meta.dir, "..", "..", "skill", "skeleton");
const FINAL_MARK = /\sdata-(?:(?:page-)?for=|off=")/;
const NOWHERE = /<a href="#(?!\d+[/"])[^"]*"/g;
const CJK = /[　-〿一-鿿＀-￯]+/g;
const AWAY = new HTMLRewriter().on("[data-off]", { element: el => void el.remove() });
const DEV_STYLE = ["guides.css", "versions.css"];
const DEV_SCRIPT = ["guides.js", "versions.js"];
const DRAWN_FILES = /(src=")(assets\/[^"]+)/g,
  WHOLE = /^()(assets\/.+)$/gs;
const ODD_NAME = /["'()&<>\s]/;

export function front(name: string): string {
  return readText(join(FRONT, name)).replace(/\n+$/, "");
}

async function pack(): Promise<{ js: string; css: string }> {
  if (BUNDLED) return { js: front("forge-edit.js"), css: front("forge-edit.css") };
  const { outputs } = await Bun.build({
    entrypoints: ["main.js", "main.css"].map(name => join(import.meta.dir, "front", name)),
    target: "browser",
    format: "esm",
    minify: { whitespace: true },
    plugins: [pageOnly],
  });
  const output = (ext: string) =>
    outputs
      .find(o => o.path.endsWith(ext))!
      .text()
      .then(text => text.trimEnd());
  return {
    js: `(function () {\n'use strict';\n${await output(".js")}\n})();`,
    css: await output(".css"),
  };
}

let packed: ReturnType<typeof pack> | undefined;
export const ownFront = () => (packed ??= pack());

function noteHtml(note: Note, marked: boolean): string {
  const lines = escape(note.text.trim()).replaceAll("\n", "<br>");
  return marked && note.for?.length
    ? `<p data-for="${escape(note.for.join(" "))}">${lines}</p>`
    : `<p>${lines}</p>`;
}

function notesOf(
  deck: Deck,
  pages: readonly Page[],
  view: View | null,
): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  if (view?.notes === false) return out;
  for (const p of pages) {
    const byLang = new Map<string, string>();
    for (const l of deck.langs) {
      const notes = p.sides
        .get(l)!
        .notes.filter(n => n.text.trim() && (view === null || shown(n.for, view.notes as string)));
      if (notes.length) byLang.set(l, notes.map(n => noteHtml(n, view === null)).join(""));
    }
    if (byLang.size) out.set(p.name, byLang);
  }
  return out;
}

function listing(deck: Deck): Listing[] {
  const out: Listing[] = [],
    seenBody = new Map<string, string>(),
    seenAll = new Map<string, string>();
  const first = (seen: Map<string, string>, key: string, vid: string) => {
    if (!seen.has(key)) seen.set(key, vid);
    return seen.get(key)!;
  };
  for (const [vid, v] of deck.config.versions) {
    const flats = deck.langs.map(l => flatten(deck, l, v));
    if (!flats[0]!.pages.length)
      throw new DeckError(`版本 ${vid} 里一页都没有：所有页面都隐藏了，或标成了只给别的版本看`);
    const panels = flats.map(f => f.doc.panels as Raw[]);
    const body = JSON.stringify([
      flats[0]!.pages.map(p => p.name),
      panels.map(list => list.map(({ memo: _, ...p }) => p)),
      flats.map(f => [f.doc.master, f.doc.layouts]),
    ]);
    const whole = JSON.stringify([body, panels.map(list => list.map(p => p.memo ?? null))]);
    out.push({
      id: vid,
      name: v.name,
      audience: v.audience,
      notes: v.notes,
      count: flats[0]!.pages.length,
      body: first(seenBody, body, vid),
      same: first(seenAll, whole, vid),
    });
  }
  return out;
}

function assetUrl(root: string, light = true): (path: string) => string {
  const assets = join(root, "assets") + sep;
  return path =>
    path.startsWith(assets) && !ODD_NAME.test(relative(root, path))
      ? relative(root, path).split(sep).join("/")
      : dataUri(light ? forWeb(path) : path);
}

const withFiles = (root: string, html: string): string =>
  inlineAssets(root, html, null, DRAWN_FILES);
const OPENING = `<script>if(/^http/.test(location.protocol)&&!/[?&]show(=|&|$)/.test(location.search)&&!/^deck-pv:/.test(name))document.documentElement.className="fe-opening"</script>`;
const iconTag = (root: string, icon: string): string =>
  icon
    ? `<link rel="icon" href="${escapeHtml(inAssets(icon) ? inlineAssets(root, icon, null, WHOLE) : icon)}">\n`
    : "";
const filled = (shell: string, parts: Readonly<Record<string, string>>): string =>
  shell.replace(/\{\{(\w+)\}\}/g, (_, key: string) => parts[key]!);

function withFile(html: string, page: Page): string {
  return withEffects(html, page).replace(
    /^<section /,
    () => `<section data-file="${escape(`pages/${page.file}`)}" `,
  );
}

function withEffects(html: string, page: Page): string {
  const marks = effectsOf(page)
    .map(([key, path]) => ` ${fileMark(key, path)}`)
    .join("");
  return html.replace(/^<section/, () => `<section${marks}`);
}

function withLayer(html: string, part: Exclude<Part, { kind: "page" }>): string {
  const layer =
    part.kind === "master"
      ? `data-layer="master"`
      : `data-layer="layout" data-name="${escape(part.name)}"`;
  return html.replace(
    /^<section class="slide" data-page="[^"]*"/,
    () => `<section class="slide" data-file="${DECK_FILE}" ${layer}`,
  );
}

function layerSections(deck: Deck, lang: string, editing = false): string[] {
  const doc = flatten(deck, lang, null, editing).doc;
  const layouts = Object.entries((doc.layouts ?? {}) as Record<string, Raw>);
  const parts: [Exclude<Part, { kind: "page" }>, Raw][] = [
    [{ kind: "master" }, { blocks: (doc.master as Raw).blocks!, master: false }],
    ...layouts.map(([name, { blocks }]): [Exclude<Part, { kind: "page" }>, Raw] => [
      { kind: "layout", name },
      { layout: name, blocks: blocks! },
    ]),
  ];
  const bare = Object.fromEntries(
    layouts.map(([name, layout]) => [name, { ...layout, blocks: [] }]),
  );
  const web = renderDeckHtml(
    validateDocument({
      ...doc,
      layouts: bare,
      panels: parts.map(([, panel]) => panel),
    } as JsonObject),
    { baseDir: deck.root, lang, assetUrl: assetUrl(deck.root), marks: true, prefix: "m" },
  );
  return web.sections.map((html, k) => withLayer(html, parts[k]![0]));
}

const plainNotes = (notes: Map<string, Map<string, string>>) =>
  Object.fromEntries([...notes].map(([name, n]) => [name, Object.fromEntries(n)]));

type Ready = (deck: Deck) => string[] | Promise<string[]>;
export type PageHtml = {
  secs: string[];
  notes: Record<string, Record<string, string>>;
  look?: string;
  effects?: Effects;
};

export function drawer(
  deck: Deck,
  spare: Readonly<Record<string, string>> = {},
): (file: string) => PageHtml {
  const sides = deck.langs.map(lang => {
    const { doc, pages } = flatten(deck, lang, null, true);
    return {
      lang,
      pages,
      doc: validateDocument(doc as JsonObject),
      given: {
        baseDir: deck.root,
        pages: pages.map(p => p.name),
        lang,
        assetUrl: assetUrl(deck.root),
        marks: true,
        spare,
      },
    };
  });
  return file => {
    if (file === DECK_FILE) {
      const webs = sides.map(({ lang, pages, doc, given }) => ({
        lang,
        pages,
        web: renderDeckHtml(doc, given),
      }));
      const secs = webs.flatMap(({ lang, pages, web }) => [
        ...web.sections.map((html, k) => withFile(html, pages[k]!)),
        ...layerSections(deck, lang, true),
      ]);
      return {
        secs: secs.map(html => withFiles(deck.root, html)),
        notes: plainNotes(notesOf(deck, deck.pages, null)),
        look: coloursIn(webs[0]!.web.css),
      };
    }
    const k = deck.pages.findIndex(p => `pages/${p.file}` === file),
      page = deck.pages[k];
    if (!page) throw new DeckError(`${file} 不在稿子里了`);
    return {
      secs: sides.map(({ doc, given }) =>
        withFiles(deck.root, withFile(renderPanelHtml(doc, k, given).html, page)),
      ),
      notes: plainNotes(notesOf(deck, [page], null)),
    };
  };
}

export const pageHtml = (
  deck: Deck,
  file: string,
  spare: Readonly<Record<string, string>> = {},
): PageHtml => drawer(deck, spare)(file);

type Seated = { home: string; deck: Deck; raw: Raw };

function seated(
  root: string,
  file: string,
  given: ReadonlyMap<string, Raw>,
  pages: readonly string[],
): Seated {
  const { page, n } = variantIn(file)!,
    name = pages.find(f => pageName(f) === page),
    home = `pages/${name}`;
  if (!name) throw new DeckError(`${file} 是 ${page} 的方案 ${n}，可是稿子里没有 ${page} 这一页了`);
  const read = (path: string): Raw => {
    const held = given.get(path);
    return held
      ? structuredClone(held)
      : loadDeck(root, true, new Map(), [basename(path)]).pages[0]!.raw;
  };
  const raw = read(file);
  align(read(home), raw);
  return { home, raw, deck: loadDeck(root, false, new Map([...given, [home, raw]]), pages) };
}

export function fileHtml(
  root: string,
  file: string,
  given: ReadonlyMap<string, Raw> = new Map(),
  pages: readonly string[] = pageFiles(root),
  spare: Readonly<Record<string, string>> = {},
): PageHtml {
  if (!variantIn(file)) return pageHtml(loadDeck(root, false, given, pages), file, spare);
  const { home, deck } = seated(root, file, given, pages),
    html = pageHtml(deck, home, spare),
    at = (path: string) => `data-file="${escape(path)}"`;
  return {
    ...html,
    secs: html.secs.map(sec => sec.replace(at(home), () => at(file))),
    ...effectsBeside(
      root,
      deck.pages.find(page => `pages/${page.file}` === home)!,
    ),
  };
}

function stampBeside(root: string): string[] {
  return variantFiles(root).flatMap(file => {
    try {
      return saveIds(loadDeck(root, true, new Map(), [basename(file)]));
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return [];
    }
  });
}

export function lookOf(deck: Deck): string {
  const { css } = renderDeckHtml(
    validateDocument(flatten(deck, deck.langs[0]!, null).doc as JsonObject),
    { baseDir: deck.root, assetUrl: assetUrl(deck.root) },
  );
  return coloursIn(css);
}
const coloursIn = (css: string) => css.match(/--\w+:#[0-9a-f]+/gi)!.join(";");

export async function assemble(
  deck: Deck,
  cut: Cut | null,
  showing = true,
  ready: Ready = readyWeb,
  review: ReviewMark | null = null,
): Promise<[string, Info]> {
  const view = cut && { ...cut, parked: false };
  const cfg = deck.config,
    root = deck.root;
  const final = view !== null;
  const byLang = new Map<string, string[]>(),
    warnings = await ready(deck);
  const held = new Map<string, Held>();
  let css = "",
    pages: Page[] = [],
    size: [number, number] = [0, 0];
  for (const lang of deck.langs) {
    const flat = flatten(deck, lang, view);
    pages = flat.pages;
    held.set(lang, flat.held);
    if (!pages.length)
      throw new DeckError("这一版里一页都没有：所有页面都隐藏了，或标成了只给别的版本看");
    const parsed = validateDocument(flat.doc as JsonObject);
    size = [parsed.width * SCALE, parsed.height * SCALE];
    const web = renderDeckHtml(parsed, {
      baseDir: root,
      pages: pages.map(p => p.name),
      lang,
      assetUrl: assetUrl(root, showing),
      marks: !final,
    });
    css = web.css;
    byLang.set(
      lang,
      web.sections.map((html, k) =>
        final ? (showing ? withEffects(html, pages[k]!) : html) : withFile(html, pages[k]!),
      ),
    );
    warnings.push(
      ...web.warnings.map(w => `画${deck.langs.length > 1 ? ` ${lang} ` : ""}网页时：${w}`),
    );
  }
  const versions = final ? [] : listing(deck);
  const withNotes = showing && (view === null || view.notes !== false);
  const notes = notesOf(deck, pages, view);
  const config: Record<string, unknown> = {
    id: review ? review.base : basename(root),
    size,
    langs: deck.langs,
    titles: Object.fromEntries(cfg.title),
    pages: pages.map(p => p.name),
    compare: null,
    old: [],
    anchor: "data-id",
  };
  const sections = sectionsOf(deck.pages)
    .map(s => ({ name: s.name, pages: s.pages.filter(p => pages.includes(p)).map(p => p.name) }))
    .filter(s => s.name !== null && s.pages.length);
  if (sections.length) config.sections = sections;
  if (withNotes) config.notes = plainNotes(notes);
  if (!final) {
    config.versions = versions.map(({ same: _, ...version }) => version);
    config.guides = guideLines(deck.guides);
  }
  if (review) config.review = review;
  const configJson = inScript(config);
  const drawn = deck.langs
    .flatMap(l => [...byLang.get(l)!, ...(final ? [] : layerSections(deck, l))])
    .join("\n");
  const pagesHtml = review ? drawn.replace(NOWHERE, "<a") : drawn;
  if (final && FINAL_MARK.test(pagesHtml + configJson))
    throw new DeckError("这一版拼出来的网页里还留着版本标记（data-for）或页面外面的东西，没出文件");
  const web = webSources(deck, pagesHtml),
    effects = /\sdata-(?:css|js)="/.test(pagesHtml);
  const own = final && !review ? null : await ownFront();
  const page = (fonts: string, webs: string) =>
    filled(front("shell.html"), {
      LANG: deck.langs[0]!,
      FAVICON: iconTag(root, cfg.favicon),
      HEAD: final ? "" : OPENING,
      TITLE: escape(cfg.title.get(deck.langs[0]!)!),
      FONTS: fonts,
      STYLE: front("deck.css"),
      REVIEW_STYLE: final
        ? (own?.css ?? "")
        : [...DEV_STYLE.map(front), own!.css].join("\n") + audienceCss(cfg.versions),
      NOTES_STYLE: withNotes ? front("notes.css") : "",
      THEME: `${css}\n${shellCss(size)}`,
      CONFIG: configJson,
      SCRIPT: `${LIVE_SCRIPT}\n${front("deck.js")}`,
      REVIEW_SCRIPT: final ? (own?.js ?? "") : [...DEV_SCRIPT.map(front), own!.js].join("\n"),
      NOTES_SCRIPT: [
        withNotes ? front("notes.js") : "",
        LINEBREAK,
        SHELL_SCRIPT,
        webs,
        effects ? EFFECTS_SCRIPT : "",
      ]
        .filter(Boolean)
        .join("\n"),
      PAGES: pagesHtml,
    });
  const drawnByEffects = effectFiles(deck)
    .map(([, path]) => web[path] ?? "")
    .join("");
  const fonts = cfg.fonts.length
    ? await fontFaces(root, page("", "") + drawnByEffects, cfg.fonts)
    : "";
  const out = withFiles(root, page(fonts, webScript(web)));
  const names = new Set(pages.map(p => p.name));
  const leftOut = deck.pages.filter(p => !p.hidden && !names.has(p.name)).map(p => p.name);
  const { pages: _pages, notes: _notes, sections: _sections, ...shared } = config;
  const frame = sha1(
    JSON.stringify([
      {
        ...shared,
        versions: versions.map(({ id, name, audience, notes }) => ({ id, name, audience, notes })),
      },
      cfg.favicon,
      own,
      effects,
    ]),
  );
  return [
    out,
    {
      view,
      pages,
      notes,
      withNotes,
      byLang,
      versions,
      warnings,
      fonts,
      leftOut,
      size,
      web,
      frame,
      held,
      toComment: review !== null,
    },
  ];
}

function audiencesIn(deck: Deck): Set<string> {
  const out = new Set<string>();
  const add = (f: Audience) => f?.forEach(a => out.add(a));
  const blocks = (list: readonly Raw[]) =>
    list.forEach(b => {
      add(b.for as Audience);
      if (Array.isArray(b.group)) blocks(b.group as Raw[]);
    });
  for (const [, layer] of layersOf(deck)) for (const list of layer.blocks.values()) blocks(list);
  for (const p of deck.pages) {
    if (p.hidden) continue;
    add(p.for);
    for (const side of p.sides.values()) {
      blocks(side.blocks);
      side.notes.forEach(n => add(n.for));
    }
  }
  return out;
}

export function skeletonVersion(root: string): string {
  const file = join(root, "skeleton", "VERSION");
  return existsSync(file) ? textAt(file).trim() : "dev";
}

export function oursOf(
  deck: Deck,
  name: string,
  { view, withNotes, notes, held, toComment }: Info,
): string | null {
  const all = [...held.values()].reduce(heldToo),
    inside = oursInside(deck.config.versions, view ? all : everyLayer(all));
  if (!withNotes || !notes.size) return inside;
  if (!toComment) return `${carriesNotes(name)}。网页里按 N 就能看到讲稿`;
  return [readerSeesNotes(name), ...(inside === null ? [] : [inside])].join("。");
}

export function report(
  deck: Deck,
  name: string,
  out: string,
  info: Info,
  say: (line: string) => void,
): void {
  const langs = deck.langs,
    shownNames = info.pages.map(p => p.name);
  say(
    `已拼好 ${name}：${shownNames.length} 页 × ${langs.length} 种语言，${Math.floor(Buffer.byteLength(out) / 1024)} KB，骨架 ${skeletonVersion(deck.home)}`,
  );
  if (info.view === null) {
    const groups = new Map<string, Listing[]>();
    for (const v of info.versions) groups.set(v.same, [...(groups.get(v.same) ?? []), v]);
    say(
      "版本：" +
        [...groups.values()]
          .map(
            g =>
              g.map(v => versionName(v.id, v.name)).join("、") +
              ` ${g[0]!.count} 页` +
              (g[0]!.notes ? "" : "，不带讲稿"),
          )
          .join("；") +
        (groups.size < info.versions.length ? "。名字写在一起的几种现在拼出来一模一样" : ""),
    );
  } else {
    say(
      `版本：${versionName(info.view.id, info.view.name)}` +
        (info.view.notes ? "，带讲稿" : "，不带讲稿") +
        (info.leftOut.length ? "。别的版本才有的页没进来：" + info.leftOut.join("  ") : ""),
    );
  }
  const known = new Set(
    [...deck.config.versions.values()].flatMap(v => [v.audience, ...(v.notes ? [v.notes] : [])]),
  );
  for (const a of [...audiencesIn(deck)].filter(a => !known.has(a)).sort(byCodePoint)) {
    say(`注意，稿子里标了 "for": ["${a}"]，但没有哪个版本是给 ${a} 看的，这些内容哪个版本都不出现`);
  }
  if (info.withNotes)
    say(
      `讲者备注：${info.notes.size} 页有` +
        (info.notes.size < shownNames.length
          ? "，没写的：" + shownNames.filter(n => !info.notes.has(n)).join("  ")
          : ""),
    );
  const ours = oursOf(deck, name, info);
  if (ours) say(`注意，${ours}`);
  say(
    "页号：" +
      info.pages.map((p, k) => `${k + 1}=${p.name}` + (p.hidden ? "（隐藏）" : "")).join("  "),
  );
  for (const w of [
    ...info.warnings,
    ...chartProblems(deck),
    ...turnProblems(deck),
    ...linkProblems(deck),
    ...variantProblems(deck),
  ])
    say("注意，" + w);
  const changed = drift(deck),
    kept = keptLine(deck);
  if (changed) say("注意，" + changed);
  if (kept) say(kept);
  const hidden = info.pages.filter(p => p.hidden).map(p => p.name);
  if (hidden.length) say("隐藏：" + hidden.join("  "));
  for (const l of langs) {
    if (!l.toLowerCase().startsWith("en")) continue;
    info.byLang.get(l)!.forEach((sec, k) => {
      let body = AWAY.transform(sec)
        .replace(PLACEHOLDER_LABEL, " ")
        .replace(/<[^>]+>/g, " ");
      for (const keep of deck.config.keepCJK) body = body.replaceAll(keep, "");
      const left = body.match(CJK);
      if (left) say(`注意，英文第 ${k + 1} 页（${shownNames[k]}）还有中文：${left.join(" ")}`);
    });
    if (info.withNotes)
      shownNames.forEach((n, k) => {
        const left = (info.notes.get(n)?.get(l) ?? "").replace(/<[^>]+>/g, " ").match(CJK);
        if (left) say(`注意，英文第 ${k + 1} 页（${n}）的讲者备注里有中文：${left.join(" ")}`);
      });
  }
}

export function stampIds(deck: Deck, say: (line: string) => void): string[] {
  const files = [...saveIds(deck), ...stampBeside(deck.root)];
  for (const file of files) say(`补上了块的 id：${file}`);
  return files;
}

function archiving<T>(say: (line: string) => void, job: () => T): T | null {
  try {
    return job();
  } catch (e) {
    if (!(e instanceof ArchiveError)) throw e;
    say(`注意，存档没留上：${e.message}`);
    return null;
  }
}

async function put(
  deck: Deck,
  view: Cut | null,
  name: string,
  say: (line: string) => void,
  ready?: Ready,
): Promise<Info> {
  const file = outputOf(undefined, join(deck.home, name));
  checkOutput(file);
  const [out, info] = await assemble(deck, view, undefined, ready);
  if (view) info.warnings.push(...sectionProblems(deck, view));
  writeOutput(file, out);
  report(deck, name, out, info, say);
  return info;
}

export async function web(deck: Deck, view: Cut, say: (line: string) => void): Promise<Made> {
  const name = outputName(deck.home, deck.config, view.file),
    info = await put(deck, view, name, say);
  return { file: join(deck.home, name), ours: oursOf(deck, name, info), warnings: info.warnings };
}

export async function build(
  root: string,
  say: (line: string) => void = line => console.log(line),
  keptAt: KeptAt = KEPT_AT_BUILD,
  ready?: Ready,
): Promise<{ deck: Deck; info: Info; written: string[] }> {
  const deck = loadDeck(root);
  requireImported(deck);
  const written = stampIds(deck, say),
    seen = whyUnavailable(root) ? null : archiving(say, () => moment(root)),
    info = await put(deck, null, "index.html", say, ready);
  if (seen && archiving(say, () => keepMoment(root, seen, keptAt)))
    say("存档：源文件和上一份不一样，留了一份");
  return { deck, info, written };
}
