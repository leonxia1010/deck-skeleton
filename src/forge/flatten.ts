import type { Version, View } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { LANG } from "../deck/topptx.ts";
import { moving, still, transitionOf } from "./motion.ts";
import { CLIENT, meet, readersOf, type Held, type Readers } from "./audience.ts";
import {
  blockWhere,
  DECK_FILE,
  expandSt,
  expandTree,
  type Audience,
  type Block,
  type Deck,
  type Layer,
  type Page,
  type Raw,
} from "./deck.ts";
import { onPage } from "./frame.ts";
import { sectionsFor } from "./sections.ts";
import { asPicture } from "./webblock.ts";

export type Flat = { doc: Raw; pages: Page[]; held: Held };
export type Pick = { vid: string; withNotes?: boolean };
export type Cut = Version & { id: string; file: string; parked: boolean };
type Seen = View & { readonly parked?: boolean };

export const shown = (f: Audience, audience: string) => !f?.length || f.includes(audience);
export const inVersion = ({ audience }: View, page: Page): boolean =>
  !page.hidden && shown(page.for, audience);

function seenBy(blocks: readonly Raw[], audience: string): Raw[] {
  return blocks
    .filter(b => shown(b.for as Audience, audience))
    .map(b => (Array.isArray(b.group) ? { ...b, group: seenBy(b.group as Raw[], audience) } : b));
}
const bare = (blocks: readonly Raw[]): Raw[] =>
  blocks.map(({ for: _, ...b }) =>
    Array.isArray(b.group) ? { ...b, group: bare(b.group as Raw[]) } : b,
  );

export function cutOf(deck: Deck, { vid, withNotes }: Pick): Cut {
  const version = deck.config.versions.get(vid);
  if (!version)
    throw new DeckError(
      `这份稿子没有叫 ${vid} 的版本。有的是：${[...deck.config.versions.keys()].join("、")}`,
    );
  if (!withNotes || version.notes !== false)
    return { ...version, id: vid, file: vid, parked: version.notes !== false };
  return {
    ...version,
    notes: version.audience,
    id: vid,
    file: vid === "external" ? "with-notes" : `${vid}-with-notes`,
    parked: true,
  };
}

export function flatten(deck: Deck, lang: string, view: Seen | null, editing = false): Flat {
  const cfg = deck.config;
  if (!deck.langs.includes(lang)) throw new DeckError(`${DECK_FILE} 的 langs 里没有 ${lang}`);
  const doc: Raw = {
    schema_version: "forge.v1",
    unit: "pt",
    width: deck.width,
    height: deck.height,
    title: cfg.title.get(lang)!,
    lang: Object.hasOwn(LANG, lang) ? LANG[lang]! : lang,
  };
  if (deck.theme) doc.theme = deck.theme;
  if (deck.st !== null) doc.st = expandSt(deck.st, deck.styles, `${DECK_FILE} 的 st`);
  if (deck.guides) doc.guides = deck.guides;
  const size = [deck.width, deck.height] as const;
  const client = cfg.versions.get(CLIENT)?.audience,
    marked = new Set<string>(),
    onLayer = new Map<string | null, Set<string>>();
  let parked = false;
  const noted = (who: Readers, into: Set<string>): Readers => {
    if (who && (client === undefined || !who.includes(client))) who.forEach(a => into.add(a));
    return who;
  };
  const holds = (list: readonly Raw[]): boolean =>
    list.some(b => !Array.isArray(b.group) || holds(b.group as Raw[]));
  const note = (list: readonly Raw[], within: Readers, into: Set<string>): void =>
    list.forEach(b => {
      const own = readersOf(b.for),
        both = meet(within, own),
        who = both?.length ? both : own,
        inner = Array.isArray(b.group) ? (b.group as Raw[]) : null;
      if (inner && !holds(inner)) return;
      noted(who, into);
      if (inner) note(inner, who, into);
    });
  const placed = (list: readonly Raw[]) =>
    list.flatMap(b =>
      onPage(b, size, off => {
        if (view && !view.parked) return [];
        parked = true;
        return [{ ...off, _off: true }];
      }),
    );
  const blocks = (list: readonly Block[], file: string, within: Readers, into: Set<string>) => {
    const left = placed(view ? seenBy(list, view.audience) : list);
    note(left, within, into);
    return (expandTree(view ? bare(left) : left, deck.styles, blockWhere(file, lang)) as Raw[]).map(
      b => asPicture(deck, b, editing),
    );
  };
  const layer = (l: Layer, where: string, name: string | null): Raw => ({
    ...(l.from === name ? {} : { from: l.from }),
    ...(l.colorMap === null ? {} : { color_map: l.colorMap }),
    ...(l.bg === null ? {} : { bg_color: l.bg }),
    ...(l.bgImage === null ? {} : { bg_image: l.bgImage }),
    ...(l.master ? {} : { master: false }),
    blocks: blocks(l.blocks.get(lang)!, where, null, onLayer.set(name, new Set()).get(name)!).map(
      still,
    ),
  });
  doc.master = layer(deck.master, `${DECK_FILE} 的 master`, null);
  if (deck.layouts.size)
    doc.layouts = Object.fromEntries(
      [...deck.layouts].map(([name, l]) => [
        name,
        layer(l, `${DECK_FILE} 的 layouts.${name}`, name),
      ]),
    );
  const seen = (p: Page) => !view || inVersion(view, p),
    pages = deck.pages.filter(seen),
    sections = view ? sectionsFor(deck.pages, seen, lang) : [];
  if (sections.length) doc.sections = sections;
  doc.panels = pages.map(p => {
    const side = p.sides.get(lang)!;
    const panel: Raw = {};
    if (side.title !== null) panel.title = side.title;
    panel.blocks = moving(
      deck,
      p,
      lang,
      blocks(side.blocks, `pages/${p.file}`, noted(readersOf(p.for), marked), marked),
    ).map(b => (view && b._off ? still(b) : b));
    if (!p.master) panel.master = false;
    if (view === null) {
      if (p.hidden) panel.hidden = true;
      if (p.for?.length) panel.for = p.for;
    } else {
      const notes =
        view.notes === false
          ? []
          : side.notes
              .filter(n => shown(n.for, view.notes as string))
              .map(n => n.text.trim())
              .filter(Boolean);
      if (notes.length) panel.memo = notes.join("\n");
    }
    if (p.layout !== null) panel.layout = p.layout;
    if (p.bg !== null) panel.bg_color = p.bg;
    const transition = transitionOf(deck, p);
    if (transition) panel.transition = { effect: transition };
    return panel;
  });
  const drawn = (name: string | null) =>
    pages.some(
      p =>
        p.master &&
        (name === null
          ? p.layout === null || (deck.layouts.get(p.layout)?.master ?? true)
          : p.layout === name),
    );
  const undrawn = new Set<string>();
  for (const [name, marks] of onLayer) marks.forEach(a => (drawn(name) ? marked : undrawn).add(a));
  return {
    doc,
    pages,
    held: {
      marked: [...marked],
      undrawn: [...undrawn],
      parked,
      hidden: view === null && deck.pages.some(p => p.hidden),
    },
  };
}
