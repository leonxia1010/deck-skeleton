import { langName } from "../deck/build.ts";
import { audiences, noteAudiences, readersOf, type Version } from "./audience.ts";
import { isRaw, type Json, type Raw } from "./deck.ts";
import { idsWithin } from "./newblock.ts";
import { recorded, TOLD } from "./recorded.ts";
import { shown } from "./shown.ts";

export type Item =
  | `page/${string}`
  | "order"
  | "theme"
  | "master"
  | "guides"
  | `layout/${string}`
  | `style/${string}`
  | "settings";
export type Fitted = { pages: Raw[]; layouts: Raw; styles: Raw; came: Item[]; told: string[] };
type Beside = { near?: readonly string[]; stay?: ReadonlySet<string> };

const LAYOUT = "layout/",
  STYLE = "style/";

export const groupOf = (item: Item) =>
  item.startsWith(LAYOUT) ? "layouts" : item.startsWith(STYLE) ? "styles" : null;
export const within = (deck: Raw, group: string): Raw => {
  const all = deck[group];
  return isRaw(all) ? all : {};
};
const named = (item: Item) => item.slice(item.indexOf("/") + 1);
export const holds = (deck: Raw, item: Item): boolean =>
  Object.hasOwn(within(deck, groupOf(item)!), named(item));

const stylesIn = (node: Json): string[] =>
  Array.isArray(node)
    ? node.flatMap(stylesIn)
    : isRaw(node)
      ? Object.entries(node).flatMap(([key, v]) =>
          key === "st" && typeof v === "string"
            ? v
                .split(",")
                .map(word => word.trim())
                .filter(word => word.startsWith("@"))
                .map(word => word.slice(1).trim())
            : stylesIn(v),
        )
      : [];

export function needsOf(
  deck: Raw,
  parts: readonly Raw[],
  wanted: (item: Item) => boolean = () => true,
): Item[] {
  const comes = (item: Item) => holds(deck, item) && wanted(item),
    layouts = parts
      .flatMap(({ layout }) => (typeof layout === "string" ? [layout] : []))
      .filter(name => comes(`${LAYOUT}${name}`)),
    styles = stylesIn([...parts, ...layouts.map(name => within(deck, "layouts")[name]!)]).filter(
      name => comes(`${STYLE}${name}`),
    );
  return [
    ...new Set([
      ...layouts.map((name): Item => `${LAYOUT}${name}`),
      ...styles.map((name): Item => `${STYLE}${name}`),
    ]),
  ];
}

export function apart<T extends Json>(
  node: T,
  taken: Set<string>,
  { near = [], stay = new Set() }: Beside = {},
): T {
  const own = new Set(idsWithin(node)),
    busy = new Set([...taken, ...near, ...own]),
    to = new Map<string, string>();
  for (const id of own) {
    let free = id;
    for (let n = 2; taken.has(id) && !stay.has(id) && busy.has(free); n++) free = `${id}-${n}`;
    to.set(id, free);
    busy.add(free);
  }
  for (const id of to.values()) taken.add(id);
  const renamed = (at: Json): Json =>
    Array.isArray(at)
      ? at.map(renamed)
      : isRaw(at)
        ? Object.fromEntries(
            Object.entries(at).map(([key, v]) => [
              key,
              key === "id" && typeof v === "string" ? to.get(v)! : renamed(v),
            ]),
          )
        : at;
  return renamed(node) as T;
}

export const langsIn = ({ langs }: Raw): string[] =>
  Array.isArray(langs) ? langs.filter(lang => typeof lang === "string") : [];
const isKept = (block: Json) => isRaw(block) && block.keep !== undefined;

export function layersFor(
  from: Raw,
  to: Raw,
  items: readonly Item[],
  taken: Set<string>,
  near: readonly string[] = [],
): { layouts: Raw; told: string[] } {
  const [there, here] = [from, to].map(deck => within(deck, "layouts")) as [Raw, Raw],
    mine = to.imported ?? null,
    same = mine !== null && mine === from.imported,
    left = new Set<string>();
  const fresh = (name: string, layer: Raw): Raw => {
    const { from: _, ...rest } = layer,
      whole = same ? layer : { ...(mine === null ? {} : { from: null }), ...rest };
    return {
      ...Object.fromEntries(
        Object.entries(whole).map(([key, list]) => {
          if (same || !Array.isArray(list)) return [key, list];
          for (const id of idsWithin(list.filter(isKept))) left.add(JSON.stringify([name, id]));
          return [key, list.filter(block => !isKept(block))];
        }),
      ),
      ...Object.fromEntries(
        langsIn(to)
          .filter(lang => !(lang in layer))
          .map(lang => [lang, []]),
      ),
    };
  };
  const layouts = Object.fromEntries(
    items
      .filter(item => groupOf(item) === "layouts")
      .map(named)
      .filter(name => Object.hasOwn(there, name))
      .map(name => {
        const layer = there[name]!,
          own = here[name];
        if (!isRaw(layer)) return [name, layer];
        const next = !isRaw(own)
          ? fresh(name, layer)
          : own.from === undefined || layer.from !== undefined
            ? layer
            : { from: own.from, ...layer };
        return [name, apart(next, taken, { near })];
      }),
  );
  return {
    layouts,
    told: left.size ? [recorded(TOLD.left, { n: left.size })] : [],
  };
}

function translated(pages: readonly Raw[], from: Raw, to: Raw): { pages: Raw[]; told: string[] } {
  const own = langsIn(from),
    lacking = langsIn(to).filter(lang => !own.includes(lang)),
    told = new Set<string>();
  const filled = pages.map(page => {
    const first = own.find(lang => isRaw(page[lang])),
      missing = lacking.filter(lang => !isRaw(page[lang]));
    if (first === undefined || !missing.length) return page;
    const words = missing.map(langName).join("、");
    told.add(
      recorded(TOLD.copied, {
        langs: `${words}${/\w$/.test(words) ? " " : ""}`,
        lang: shown(langName(first)),
      }),
    );
    return {
      ...page,
      ...Object.fromEntries(missing.map(lang => [lang, structuredClone(page[first]!)])),
    };
  });
  return { pages: filled, told: [...told] };
}

const ownEffects = ({ web }: Raw): boolean =>
  isRaw(web) && [web.css, web.js].some(path => typeof path === "string");

export function fitTo(
  pages: readonly Raw[],
  from: Raw,
  to: Raw,
  stay: ReadonlySet<string> = new Set(),
): Fitted {
  const came = needsOf(from, pages, item => !holds(to, item)),
    taken = new Set(idsWithin([to.master ?? null, to.layouts ?? null])),
    layers = layersFor(from, to, came, taken, idsWithin([...pages])),
    whole = translated(pages, from, to);
  return {
    pages: pages.some(ownEffects) ? whole.pages : apart(whole.pages, taken, { stay }),
    layouts: layers.layouts,
    styles: Object.fromEntries(
      came
        .filter(item => groupOf(item) === "styles")
        .map(named)
        .map(name => [name, within(from, "styles")[name]!]),
    ),
    came,
    told: [...whole.told, ...layers.told],
  };
}

export function sizesApart(from: Raw, to: Raw): string | null {
  const [there, here] = [from, to].map(({ width, height }) => `${width}×${height}`);
  return there === here ? null : recorded(TOLD.sizes, { from: shown(there!), to: here! });
}

const marksWithin = (node: Json | undefined): (readonly string[])[] =>
  Array.isArray(node)
    ? node.flatMap(marksWithin)
    : isRaw(node)
      ? [...[readersOf(node.for) ?? []].filter(who => who.length), ...marksWithin(node.group)]
      : [];

export function unseenHere(
  page: Raw,
  langs: readonly string[],
  versions: readonly Version[],
): string[] {
  const known = [...audiences(versions), ...noteAudiences(versions)],
    lost = (all: readonly (readonly string[])[]) =>
      all.filter(who => !who.some(one => known.includes(one)));
  const readers = (all: readonly (readonly string[])[]) =>
    [...new Set(all.flat())].map(shown).join("、");
  const whole = lost([readersOf(page.for) ?? []].filter(who => who.length));
  if (whole.length) return [recorded(TOLD.unseen, { names: readers(whole) })];
  const [most = []] = langs
    .map(lang => page[lang])
    .filter(isRaw)
    .map(({ blocks, notes }) => lost([...marksWithin(blocks), ...marksWithin(notes)]))
    .sort((a, b) => b.length - a.length);
  return most.length ? [recorded(TOLD.unseenSome, { n: most.length, names: readers(most) })] : [];
}
