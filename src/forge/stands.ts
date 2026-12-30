import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { byCodePoint } from "../deck/chars.ts";
import { type Config, versionName } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { checkLeft, Conflict } from "../deck/pages.ts";
import { textAt } from "../deck/read.ts";
import { validateDocument } from "../pptx/parser.ts";
import { ForgeError, type JsonObject } from "../pptx/schema.ts";
import { isPage, isText, swappedIn } from "./archive.ts";
import { seenByNone } from "./audience.ts";
import { chartIn, faultTags, whyUndrawn, whyWrong } from "./chart-edit.ts";
import {
  CONFIG_FILE,
  type Deck,
  DECK_FILE,
  isRaw,
  type Json,
  layersOf,
  loadDeck,
  pageFiles,
  type Raw,
} from "./deck.ts";
import { type Cut, flatten, inVersion } from "./flatten.ts";
import { NEVER_TURNED } from "./offpage.ts";
import type { Files } from "./patch.ts";
import { sectionsOf } from "./sections.ts";
import { chartBlocks, type Fault, faultsIn, filesUsed } from "./uses.ts";
import { pageless, unclearUse, variantFiles, variantIn } from "./variants.ts";
import { renderDeckHtml } from "./web/render.ts";
import { folded, onDisk, type Shelf, swappedOn } from "./webfile.ts";

export type State = {
  root: string;
  raws: ReadonlyMap<string, Raw>;
  pages: readonly string[];
  shelf: Shelf;
};
type Flaw = ["empty" | "unseen" | "missing" | "broken" | "chart", ...string[]];
type Look = { flaws: Set<string>; deck: Deck | null; why: string; faults: Fault[] };

function rawOf(text: string): Raw | null {
  try {
    const raw = JSON.parse(text) as Json;
    return isRaw(raw) ? raw : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

const rawsIn = (texts: Iterable<readonly [string, string]>) =>
  new Map(
    [...texts].flatMap(([file, text]) => {
      const raw = rawOf(text);
      return raw ? [[file, raw] as const] : [];
    }),
  );

export function stateOf(root: string, texts: Readonly<Record<string, string>>): State {
  return {
    root,
    raws: rawsIn(Object.entries(texts)),
    pages: Object.keys(texts).filter(isPage),
    shelf: onDisk(root),
  };
}

export function stateNow(root: string): State {
  const files = [DECK_FILE, CONFIG_FILE, ...pageFiles(root).map(f => `pages/${f}`)].filter(f =>
    existsSync(resolve(root, f)),
  );
  return stateOf(root, Object.fromEntries(files.map(f => [f, textAt(resolve(root, f))])));
}

export function swapped(state: State, files: Files): State {
  const made = swappedIn(state.root, files),
    gone = files.filter(f => f.new === null);
  const texts = [...made].flatMap(([path, { bytes }]) =>
    isText(path) ? [[path, Buffer.from(bytes).toString()] as const] : [],
  );
  const swaps = new Map([
    ...gone.map(f => [folded(f.path), null] as const),
    ...[...made].map(([path, file]) => [folded(path), file] as const),
  ]);
  const raws = new Map(state.raws);
  for (const { path } of files) raws.delete(path);
  const pages = new Set(state.pages);
  for (const { path } of gone) pages.delete(path);
  for (const [path] of texts) if (isPage(path)) pages.add(path);
  return {
    ...state,
    raws: new Map([...raws, ...rawsIn(texts)]),
    pages: [...pages].sort(byCodePoint),
    shelf: swappedOn(state.shelf, swaps),
  };
}

function load(state: State): Pick<Look, "deck" | "why"> {
  const lost = [DECK_FILE, CONFIG_FILE].find(f => !state.shelf.has(f)),
    bad = [DECK_FILE, CONFIG_FILE, ...state.pages].find(f => !state.raws.has(f));
  if (lost ?? bad)
    return { deck: null, why: lost ? `${lost} 没了` : `${bad} 写坏了，不是合法的 JSON` };
  try {
    return {
      deck: loadDeck(
        state.root,
        false,
        new Map([...state.raws].map(([file, raw]) => [file, structuredClone(raw)])),
        state.pages.map(f => basename(f)),
      ),
      why: "",
    };
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return { deck: null, why: e.message };
  }
}

const unreadVariants = ({ root, raw, pages }: Deck): string[] =>
  variantFiles(root).flatMap(file => {
    if (!pages.some(p => p.name === variantIn(file)!.page)) return [];
    try {
      loadDeck(root, false, new Map([[DECK_FILE, raw]]), [basename(file)]);
      return [];
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return [e.message];
    }
  });

export const variantProblems = (deck: Deck): string[] => [
  ...pageless(deck),
  ...unclearUse(deck),
  ...unreadVariants(deck),
];

export const sectionProblems = ({ pages }: Pick<Deck, "pages">, cut: Cut): string[] =>
  sectionsOf(pages).flatMap(({ name, first, pages }) => {
    const left = pages.filter(page => inVersion(cut, page));
    return name === null || inVersion(cut, first) || !left.length
      ? []
      : [
          `「${name}」这一节的名字写在 ${first.name} 这一页上，这一页不在「${versionName(cut.id, cut.name)}」这个版本里，可是这个版本里还有 ${left.length} 页归在这个名字下面。不想让对方看到这个名字，就从 ${left[0]!.name} 起新开一节`,
        ];
  });

const chartFlaws = (page: string, lang: string, id: string, chart: Raw | null): string[] =>
  faultTags(chart).map(tag => JSON.stringify(["chart", page, lang, id, tag] satisfies Flaw));

export const chartProblems = (deck: Deck, langs: readonly string[] = deck.langs): string[] =>
  chartBlocks(deck).flatMap(({ lang, where, block }) =>
    langs.includes(lang) ? whyUndrawn(chartIn(block)).map(why => `${where}：${why}`) : [],
  );

const TURNLESS = { table: "表格", chart: "图表" } as const;

const turnless = (blocks: readonly Raw[]): [id: string, kind: string][] =>
  blocks.flatMap(block => {
    const kind = NEVER_TURNED.find(name => block[name] !== undefined);
    return [
      ...(kind && block.rot ? [[String(block.id), TURNLESS[kind]] as [string, string]] : []),
      ...(Array.isArray(block.group) ? turnless(block.group as Raw[]) : []),
      ...(isRaw(block.block) ? turnless([{ ...block.block, id: block.id! }]) : []),
    ];
  });

export const turnProblems = (deck: Deck, langs: readonly string[] = deck.langs): string[] => [
  ...new Set(
    [
      ...layersOf(deck).map(([name, layer]) => [name, layer.blocks] as const),
      ...deck.pages.map(
        ({ file, sides }) =>
          [
            `pages/${file}`,
            new Map([...sides].map(([lang, side]) => [lang, side.blocks])),
          ] as const,
      ),
    ].flatMap(([file, blocks]) =>
      langs.flatMap(lang =>
        turnless(blocks.get(lang)!).map(
          ([id, kind]) =>
            `${file} 的块 ${id}：写了 rot，可是${kind}转不了，网页和 PPTX 里都正着放。删掉 rot`,
        ),
      ),
    ),
  ),
];

function chartsHeld(node: Json | undefined): string[] {
  if (Array.isArray(node)) return node.flatMap(chartsHeld);
  return isRaw(node)
    ? [
        ...faultTags(chartIn(node)).map(tag => JSON.stringify([String(node.id), tag])),
        ...Object.values(node).flatMap(chartsHeld),
      ]
    : [];
}

const shownIn = (deck: Deck) =>
  deck.pages.map((p): [boolean, readonly string[] | null] => [p.hidden, p.for]);

function emptyIn(config: Config, deck: Deck): string[] {
  return [...config.versions].flatMap(([id, v]) =>
    shownIn(deck).some(([hidden, who]) => !hidden && (!who?.length || who.includes(v.audience)))
      ? []
      : [id],
  );
}

function look(state: State): Look {
  const { deck, why } = load(state),
    found: Flaw[] = [],
    faults = deck ? faultsIn(state.shelf, deck) : [];
  for (const file of [DECK_FILE, ...state.pages])
    for (const path of filesUsed(state.shelf, state.raws.get(file)))
      if (!state.shelf.has(path))
        found.push(["missing", file === DECK_FILE ? "" : pageName(file), path]);
  if (deck) {
    for (const { file } of deck.config.fonts)
      if (!state.shelf.has(file)) found.push(["missing", "", file]);
    for (const { page } of faults) found.push(["broken", page]);
    for (const id of emptyIn(deck.config, deck)) found.push(["empty", id]);
    const audiences = [...deck.config.versions.values()].map(v => v.audience);
    for (const page of deck.pages)
      for (const [lang, id] of seenByNone(page.raw, deck.langs, audiences))
        found.push(["unseen", page.name, lang, id]);
  }
  const charts = deck
    ? chartBlocks(deck).flatMap(({ page, lang, block }) =>
        chartFlaws(page, lang, String(block.id), chartIn(block)),
      )
    : [];
  return { flaws: new Set([...found.map(f => JSON.stringify(f)), ...charts]), deck, why, faults };
}

export const flawsOf = (state: State): Set<string> => look(state).flaws;

export function flawsTurned(
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): { flaws?: string[] } {
  const flaws = [...before.symmetricDifference(after)];
  return flaws.length ? { flaws } : {};
}

export function cantDraw(deck: Deck): string | null {
  try {
    for (const lang of deck.langs)
      renderDeckHtml(validateDocument(flatten(deck, lang, null).doc as JsonObject), {
        baseDir: deck.root,
        assetUrl: path => path,
      });
    return null;
  } catch (e) {
    if (!(e instanceof DeckError || e instanceof ForgeError)) throw e;
    return e.message;
  }
}

export function mustStand(
  now: State,
  next: State,
  known: readonly string[],
  verb: string,
  held: Json = [],
): void {
  const [was, is] = [look(now), look(next)],
    charts = new Set(chartsHeld(held));
  const fresh = [...is.flaws]
    .filter(f => !was.flaws.has(f) && !known.includes(f))
    .map(f => JSON.parse(f) as Flaw)
    .filter(([kind, , , id, tag]) => kind !== "chart" || !charts.has(JSON.stringify([id, tag])));
  const readable = next.raws.has(DECK_FILE) && next.raws.has(CONFIG_FILE),
    torn = is.deck ? cantDraw(is.deck) : is.why;
  if (torn !== null && !(readable && (was.deck === null || cantDraw(was.deck) !== null)))
    throw new Conflict(`${verb}以后稿子拼不出来，没${verb}：${torn}`);
  if (is.deck && fresh.some(([kind]) => kind === "empty"))
    checkLeft(is.deck.config, shownIn(is.deck) as [boolean, readonly string[] | null][]);
  if (fresh.some(([kind]) => kind === "unseen"))
    throw new Conflict(
      `${verb}以后有的内容哪个版本都看不到，没${verb}。先把里面或外面标的那一处改掉`,
    );
  const [, page, path] = fresh.find(([kind]) => kind === "missing") ?? [];
  if (path !== undefined)
    throw new Conflict(
      `${verb}以后${page ? ` ${page} 这一页里` : "整份稿子"}用的 ${path} 就没了，没${verb}。先把用它的地方换掉，或者把这个文件放回来`,
    );
  const broken = is.faults.find(f =>
    fresh.some(([kind, name]) => kind === "broken" && name === f.page),
  );
  if (broken)
    throw new Conflict(`${verb}以后稿子拼不出来，没${verb}：${broken.where}：${broken.why}`);
  const [, on, lang, id] = fresh.find(([kind]) => kind === "chart") ?? [];
  if (id === undefined) return;
  const at = JSON.stringify([on, lang, id]),
    wrong = new Set(
      fresh.flatMap(([kind, page, l, block, tag]) =>
        kind === "chart" && JSON.stringify([page, l, block]) === at ? [tag] : [],
      ),
    );
  const chart = chartIn(
      chartBlocks(is.deck!).find(
        ({ page, lang: l, block }) => JSON.stringify([page, l, String(block.id)]) === at,
      )!.block,
    ),
    old = new Set(faultTags(chart).filter(tag => !wrong.has(tag)));
  throw new Conflict(
    `${verb}以后${on ? ` ${on} 这一页` : "母版里"}的图表画不对，没${verb}：${whyWrong(chart, old)}`,
  );
}
