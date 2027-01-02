import { isDeepStrictEqual } from "node:util";
import { pageName } from "../deck/names.ts";
import type { Json, Raw } from "./deck.ts";
import { laidIn } from "./format.ts";
import {
  isRaw,
  json,
  list,
  maybe,
  number,
  object,
  oneOf,
  raw,
  rule,
  type Shape,
  type Shaped,
  source,
  text,
  textOrNull,
} from "./shape.ts";

export const PAGE = "";

export const STEP = rule(
  object({
    lang: text,
    key: maybe(text),
    at: maybe(number),
    prev: maybe(textOrNull),
    next: maybe(textOrNull),
    in: maybe(text),
    old: maybe(json),
    new: maybe(json),
  }),
  s => {
    if (s.key !== undefined) return null;
    if (s.old === undefined && s.new === undefined)
      return { at: "的 key ", says: "没写，要写成一串字" };
    const part = (["old", "new"] as const).find(k => s[k] !== undefined && !raw.fits(s[k]));
    return part ? { at: `的 ${part} `, says: "不对，没写 key 时要写成整块 {…}" } : null;
  },
);
export const CUT = object({
  at: number,
  old: text,
  new: text,
  laid: maybe(object({ old: list(text), new: list(text) })),
});
export const CUTS = list(object({ page: maybe(text), cut: CUT }));
export const TOUCH = object({
  page: maybe(text),
  layout: maybe(text),
  block: text,
  step: STEP,
  copy: maybe(oneOf([true])),
});
const TURNED = rule(
  object({ before: list(text), after: list(text), bodies: raw as Shape<Record<string, string>> }),
  turned => {
    const [was, now] = [turned.before, turned.after].map(files => new Set(files.map(pageName))) as [
      Set<string>,
      Set<string>,
    ];
    return object({
      bodies: object(
        Object.fromEntries([...was.symmetricDifference(now)].map(name => [name, source])),
      ),
    }).fault(turned);
  },
);
const BODIES = rule(raw as Shape<Record<string, string>>, bodies =>
  object(Object.fromEntries(Object.keys(bodies).map(n => [n, source]))).fault(bodies),
);
const VARIED = object({
  page: text,
  from: number,
  to: number,
  old: BODIES,
  new: BODIES,
  copy: maybe(oneOf([true])),
});
const FILES = list(object({ path: text, old: textOrNull, new: textOrNull }));
export const PATCH = object({
  touches: list(TOUCH),
  cuts: CUTS,
  pages: maybe(TURNED),
  variants: maybe(list(VARIED)),
  files: maybe(FILES),
  flaws: maybe(list(text)),
});

export type Step = Shaped<typeof STEP>;
export type Cut = Shaped<typeof CUT>;
export type Cuts = Shaped<typeof CUTS>;
export type Touch = Shaped<typeof TOUCH>;
export type Turned = Shaped<typeof TURNED>;
export type Varied = Shaped<typeof VARIED>;
export type Files = Shaped<typeof FILES>;

export const wholeTouch = (at: Pick<Touch, "page" | "layout">, body: Raw): Touch => ({
  ...at,
  block: PAGE,
  step: { lang: "", new: body },
});
export type Patch = Shaped<typeof PATCH>;
export type Spot = { page?: string; layout?: string };
type Side = { spot: Spot; lang: string; blocks: Raw[] };
type Found = { keys: Touch[]; outs: Touch[]; ins: Touch[] };

export function narrowed(before: string, after: string): Cut {
  const top = Math.min(before.length, after.length);
  let at = 0,
    tail = 0;
  while (at < top && before[at] === after[at]) at++;
  while (tail < top - at && before[before.length - 1 - tail] === after[after.length - 1 - tail])
    tail++;
  return {
    at,
    old: before.slice(at, before.length - tail),
    new: after.slice(at, after.length - tail),
  };
}

export function cutOf(before: string, after: string): Cut {
  const laid = { old: laidIn(before, after), new: laidIn(after, before) };
  return {
    ...narrowed(before, after),
    ...(laid.old.length || laid.new.length ? { laid } : {}),
  };
}

export const cutIn = (key: string, before: string, after: string): Cuts[number] => ({
  ...(key ? { page: key } : {}),
  cut: cutOf(before, after),
});

export const turned = ({ at, old, new: now, laid }: Cut): Cut => ({
  at,
  old: now,
  new: old,
  ...(laid ? { laid: { old: laid.new, new: laid.old } } : {}),
});

export function spliced(text: string, cut: Cut): string | null {
  return text.startsWith(cut.old, cut.at)
    ? text.slice(0, cut.at) + cut.new + text.slice(cut.at + cut.old.length)
    : null;
}

export function neighbours(
  blocks: readonly Raw[],
  k: number,
): { prev?: string | null; next?: string | null } {
  const idAt = (at: number) =>
    at < 0 || at >= blocks.length
      ? null
      : typeof blocks[at]!.id === "string"
        ? (blocks[at]!.id as string)
        : undefined;
  return { prev: idAt(k - 1), next: idAt(k + 1) };
}

const flip = <T extends { old?: Json; new?: Json }>({ old, new: now, ...rest }: T) => ({
  ...rest,
  ...(now === undefined ? {} : { old: now }),
  ...(old === undefined ? {} : { new: old }),
});

const flipped = (files: Files): Files =>
  files.map(({ path, old, new: now }) => ({ path, old: now, new: old }));

export function staysOn(pages: Turned | undefined, page: string): boolean {
  const on = (files: readonly string[]) => files.some(file => pageName(file) === page);
  return !pages || on(pages.before) === on(pages.after);
}

export function inverse({ touches, cuts, pages, variants, files, flaws }: Patch): Patch {
  return {
    touches: touches.map(t => ({ ...t, step: flip(t.step) as Step })).reverse(),
    cuts: cuts.map(({ cut, ...where }) => ({ ...where, cut: turned(cut) })),
    ...(pages ? { pages: { before: pages.after, after: pages.before, bodies: pages.bodies } } : {}),
    ...(variants
      ? {
          variants: variants.map(({ from, to, old, new: now, ...v }) => ({
            ...v,
            from: to,
            to: from,
            old: now,
            new: old,
          })),
        }
      : {}),
    ...(files ? { files: flipped(files) } : {}),
    ...(flaws ? { flaws } : {}),
  };
}

function sidesOf(doc: Raw, page: string | undefined, langs: readonly string[]): Side[] {
  const layers: [Spot, (lang: string) => Json | undefined][] =
    page !== undefined
      ? [[{ page }, lang => (isRaw(doc[lang]) ? doc[lang].blocks : undefined)]]
      : [
          ["master", doc.master] as const,
          ...Object.entries(isRaw(doc.layouts) ? doc.layouts : {}),
        ].map(([name, layer], k) => [
          k ? { layout: name } : {},
          lang => (isRaw(layer) ? layer[lang] : undefined),
        ]);
  return layers.flatMap(([spot, blocksIn]) =>
    langs.flatMap(lang => {
      const blocks = blocksIn(lang);
      return Array.isArray(blocks) ? [{ spot, lang, blocks: blocks as Raw[] }] : [];
    }),
  );
}

function steady(was: readonly string[], now: readonly string[]): Set<string> {
  const shared = now.filter(id => was.includes(id)),
    at = shared.map(id => was.indexOf(id));
  const best: number[] = [],
    from: number[] = [];
  at.forEach((x, k) => {
    from[k] = -1;
    best[k] = 1;
    for (let j = 0; j < k; j++)
      if (at[j]! < x && best[j]! + 1 > best[k]!) [best[k], from[k]] = [best[j]! + 1, j];
  });
  const out = new Set<string>();
  for (let k = best.indexOf(Math.max(...best)); k >= 0; k = from[k]!) out.add(shared[k]!);
  return out;
}

const keyed = (lang: string, key: string, old: Json | undefined, now: Json | undefined): Step => ({
  lang,
  key,
  ...(old === undefined ? {} : { old }),
  ...(now === undefined ? {} : { new: now }),
});

function compare(
  spot: Spot,
  lang: string,
  was: readonly Raw[],
  now: readonly Raw[],
  parent: string | undefined,
  found: Found,
): void {
  const old = new Map(was.map(b => [b.id as string, b])),
    here = new Map(now.map(b => [b.id as string, b]));
  const kept = steady([...old.keys()], [...here.keys()]),
    inside = parent === undefined ? {} : { in: parent };
  for (const b of now) {
    const id = b.id as string,
      a = old.get(id);
    if (!a) continue;
    const nested = Array.isArray(a.group) && Array.isArray(b.group);
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (key === "group" && nested)
        compare(spot, lang, a.group as Raw[], b.group as Raw[], id, found);
      else if (!isDeepStrictEqual(a[key], b[key]))
        found.keys.push({ ...spot, block: id, step: keyed(lang, key, a[key], b[key]) });
    }
  }
  was.forEach((b, k) => {
    const id = b.id as string;
    if (!kept.has(id))
      found.outs.push({
        ...spot,
        block: id,
        step: { lang, at: k, ...neighbours(was, k), ...inside, old: here.get(id) ?? b },
      });
  });
  now.forEach((b, k) => {
    const id = b.id as string;
    if (!kept.has(id))
      found.ins.push({
        ...spot,
        block: id,
        step: { lang, at: k, ...neighbours(now, k), ...inside, new: b },
      });
  });
}

function trimmed(a: Raw, b: Raw): [Raw, Raw] {
  const was: Raw = {},
    now: Raw = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (isDeepStrictEqual(a[key], b[key])) continue;
    const [x, y] = isRaw(a[key]) && isRaw(b[key]) ? trimmed(a[key], b[key]) : [a[key], b[key]];
    if (x !== undefined) was[key] = x;
    if (y !== undefined) now[key] = y;
  }
  return [was, now];
}

function keySteps(spot: Spot, was: Raw, now: Raw): Touch[] {
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].map(key => ({
    ...spot,
    block: PAGE,
    step: keyed("", key, was[key], now[key]),
  }));
}

const sideKey = ({ spot, lang }: Side) => JSON.stringify([spot.layout ?? null, lang]);

export function wholeKeys(page: string | undefined, before: Raw, after: Raw): Touch[] {
  const changed = (a: Raw, b: Raw) =>
    Object.fromEntries(Object.entries(a).filter(([key, v]) => !isDeepStrictEqual(v, b[key])));
  return keySteps(
    page === undefined ? {} : { page },
    changed(before, after),
    changed(after, before),
  );
}

const hasId = (b: Json): boolean =>
  isRaw(b) &&
  typeof b.id === "string" &&
  b.id !== "" &&
  (!Array.isArray(b.group) || b.group.every(hasId));

export function touchesOf(
  page: string | undefined,
  before: Raw,
  after: Raw,
  langs: readonly string[],
): Touch[] {
  if ([before, after].some(doc => sidesOf(doc, page, langs).some(s => !s.blocks.every(hasId))))
    return wholeKeys(page, before, after);
  const [was, now] = [structuredClone(before), structuredClone(after)];
  const olds = new Map(sidesOf(was, page, langs).map(s => [sideKey(s), s]));
  const found: Found = { keys: [], outs: [], ins: [] };
  for (const side of sidesOf(now, page, langs)) {
    const old = olds.get(sideKey(side));
    if (!old) continue;
    compare(side.spot, side.lang, [...old.blocks], [...side.blocks], undefined, found);
    old.blocks.length = 0;
    side.blocks.length = 0;
  }
  return [
    ...keySteps(page === undefined ? {} : { page }, ...trimmed(was, now)),
    ...found.keys,
    ...found.outs,
    ...found.ins,
  ];
}
