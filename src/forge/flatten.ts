import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Version } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { LANG } from "../deck/topptx.ts";
import { moving, still, transitionOf } from "./motion.ts";
import { blockWhere, DECK_FILE, expandSt, expandTree, type Audience, type Block, type Deck, type Page, type Raw } from "./deck.ts";

export type Flat = { doc: Raw; pages: Page[]; warnings: string[] };

export const shown = (f: Audience, audience: string) => !f?.length || f.includes(audience);

function keep(blocks: readonly Raw[], audience: string): Raw[] {
  return blocks.filter(b => shown(b.for as Audience, audience)).map(({ for: _, ...b }) => (Array.isArray(b.group) ? { ...b, group: keep(b.group as Raw[], audience) } : b));
}

function templateOf(root: string, template: string): string {
  const path = resolve(root, template);
  if (!existsSync(path) || !statSync(path).isFile()) throw new DeckError(`deck.json 的 pptx.template 指的文件不存在：${template}`);
  return realpathSync(path);
}

export function versionOf(deck: Deck, vid: string): Version {
  const view = deck.config.versions.get(vid);
  if (!view) throw new DeckError(`这份稿子没有叫 ${vid} 的版本。有的是：${[...deck.config.versions.keys()].join("、")}`);
  return view;
}

export function flatten(deck: Deck, lang: string, vid: string | null): Flat {
  const cfg = deck.config;
  if (!deck.langs.includes(lang)) throw new DeckError(`${DECK_FILE} 的 langs 里没有 ${lang}`);
  const view = vid === null ? null : versionOf(deck, vid);
  const px = cfg.pptx;
  const warnings: string[] = [];
  const doc: Raw = {
    schema_version: "forge.v1", unit: "pt", width: deck.width, height: deck.height,
    title: cfg.title.get(lang)!, lang: Object.hasOwn(LANG, lang) ? LANG[lang]! : lang,
  };
  if (px.template) doc.template = templateOf(deck.root, px.template);
  if (deck.theme) doc.theme = deck.theme;
  if (deck.st !== null) doc.st = expandSt(deck.st, deck.styles, `${DECK_FILE} 的 st`);
  if (deck.guides) doc.guides = deck.guides;
  const blocks = (list: readonly Block[], file: string) => expandTree(view ? keep(list, view.audience) : [...list], deck.styles, blockWhere(file, lang)) as Raw[];
  if (!px.template) doc.master = { blocks: blocks(deck.master.get(lang)!, `${DECK_FILE} 的 master`).map(still) };
  const pages = view ? deck.pages.filter(p => !p.hidden && shown(p.for, view.audience)) : deck.pages;
  const names = pages.map(p => p.name);
  for (const name of px.layouts.keys()) if (!names.includes(name)) warnings.push(`deck.json 的 pptx.layouts 里的页面「${name}」不在稿子里`);
  doc.panels = pages.map(p => {
    const side = p.sides.get(lang)!;
    const panel: Raw = {};
    if (side.title !== null) panel.title = side.title;
    panel.blocks = moving(deck, p, lang, blocks(side.blocks, `pages/${p.file}`));
    if (!p.master) panel.master = false;
    if (view === null) {
      if (p.hidden) panel.hidden = true;
      if (p.for?.length) panel.for = p.for;
    } else {
      const notes = view.notes === false ? [] : side.notes.filter(n => shown(n.for, view.notes as string)).map(n => n.text.trim()).filter(Boolean);
      if (notes.length) panel.memo = notes.join("\n");
    }
    const layout = px.template ? (px.layouts.get(p.name) || px.layout) : null;
    if (layout) panel.layout = layout;
    if (p.bg !== null) panel.bg_color = p.bg;
    const transition = transitionOf(deck, p);
    if (transition) panel.transition = { effect: transition };
    return panel;
  });
  return { doc, pages, warnings };
}
