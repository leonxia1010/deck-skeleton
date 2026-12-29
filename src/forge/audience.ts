import type { Json, Raw } from "./deck.ts";
import { recorded, SAID } from "./recorded.ts";

export type Readers = readonly string[] | null;
export type Version = {
  readonly id: string;
  readonly name: { readonly zh?: string };
  readonly audience: string;
  readonly notes: string | false;
};
export type Held = {
  readonly marked: readonly string[];
  readonly undrawn: readonly string[];
  readonly parked: boolean;
  readonly hidden: boolean;
};
type Spot = { readonly id: string; readonly within: Readers; readonly own: Readers };

const isRaw = (v: Json | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const meet = (a: Readers, b: Readers): Readers =>
  a === null ? b : b === null ? a : a.filter(x => b.includes(x));

export const readersOf = (v: Json | undefined): Readers =>
  Array.isArray(v) && v.length ? (v as string[]) : null;
export const ONLY_OURS = "只给自己人。发给客户的用不带讲稿的对外版";
export const carriesNotes = (file: string): string => `${file} 里带着讲稿，${ONLY_OURS}`;
export const READER_SEES = "对方按 N 就能看到。不想让对方看讲稿，就用不带讲稿的";
export const readerSeesNotes = (file: string): string => `${file} 里带着讲稿，${READER_SEES}`;
export const audiences = (versions: readonly Version[]): string[] => [
  ...new Set(versions.map(v => v.audience)),
];
export const noteAudiences = (versions: readonly Version[]): string[] => [
  ...new Set(versions.flatMap(v => (v.notes === false ? [] : [v.notes]))),
];
type Kinds = ReadonlyMap<
  string,
  { readonly name: object; readonly audience: string; readonly notes: string | false }
>;
export const CLIENT = "external";
export const heldToo = (a: Held, b: Held): Held => ({
  marked: [...a.marked, ...b.marked],
  undrawn: [...a.undrawn, ...b.undrawn],
  parked: a.parked || b.parked,
  hidden: a.hidden || b.hidden,
});
export const everyLayer = (held: Held): Held => ({
  ...held,
  marked: [...held.marked, ...held.undrawn],
});
export const versionList = (versions: Kinds): Version[] =>
  [...versions].map(([id, v]) => ({
    id,
    name: v.name as Version["name"],
    audience: v.audience,
    notes: v.notes,
  }));
export function oursInside(versions: Kinds, { marked, parked, hidden }: Held): string | null {
  const what = [
    marked.length
      ? `只给${readerNames(versionList(versions), [...new Set(marked)].sort())}看的内容`
      : "",
    parked ? "放在页面外面的东西" : "",
    hidden ? "隐藏的页" : "",
  ].filter(Boolean);
  return what.length
    ? `这一份带着${what.join("、")}，不要发给${versions.has(CLIENT) ? "客户" : "别人"}`
    : null;
}
export const readerNames = (versions: readonly Version[], who: readonly string[]): string =>
  who
    .flatMap(a => {
      const names = versions.filter(v => v.audience === a).map(v => v.name.zh || v.id);
      return names.length ? names : [a];
    })
    .join("、");
export const readerWords = (versions: readonly Version[], who: Readers): string =>
  who ? recorded(SAID.only, { readers: readerNames(versions, who) }) : recorded(SAID.everyone);

function spots(list: Json | undefined, within: Readers): Spot[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap(b => {
    if (!isRaw(b)) return [];
    const own = readersOf(b.for),
      both = meet(within, own);
    return [{ id: b.id as string, within, own }, ...spots(b.group, both?.length ? both : own)];
  });
}
const spotsIn = (page: Raw, lang: string): Spot[] =>
  spots(isRaw(page[lang]) ? page[lang].blocks : undefined, readersOf(page.for));
const buried = ({ within, own }: Spot): boolean => own !== null && meet(within, own)!.length === 0;

const unseen = (page: Raw, langs: readonly string[]): Set<string> =>
  new Set(
    langs.flatMap(lang =>
      spotsIn(page, lang)
        .filter(buried)
        .map(spot => JSON.stringify([lang, spot.id])),
    ),
  );

export function seenByNone(
  page: Raw,
  langs: readonly string[],
  audiences: readonly string[],
): [lang: string, id: string][] {
  const left = (node: Raw, who: readonly string[]) =>
    who.filter(a => readersOf(node.for)?.includes(a) ?? true);
  const hidden = (list: Json | undefined, who: readonly string[]): string[] =>
    Array.isArray(list)
      ? list.filter(isRaw).flatMap(b => {
          const rest = left(b, who);
          return [...(rest.length ? [] : [b.id as string]), ...hidden(b.group, rest)];
        })
      : [];
  const who = left(page, audiences);
  return langs.flatMap(lang =>
    isRaw(page[lang])
      ? hidden(page[lang].blocks, who).map((id): [string, string] => [lang, id])
      : [],
  );
}

function putReaders(node: Raw, who: Readers): void {
  if (who) node.for = [...who];
  else delete node.for;
}
export function eachBlock(list: Json | undefined, id: string, run: (block: Raw) => void): void {
  if (Array.isArray(list))
    for (const b of list)
      if (isRaw(b)) {
        if (b.id === id) run(b);
        else eachBlock(b.group, id, run);
      }
}

type Ask = {
  readonly page: Raw;
  readonly langs: readonly string[];
  readonly id: string | null;
  readonly who: Readers;
  readonly versions: readonly Version[];
  readonly place: string;
  readonly langName: (lang: string) => string;
};
export function whyNotFor({ page, langs, id, who, versions, place, langName }: Ask): string | null {
  const there = langs.filter(lang => isRaw(page[lang]));
  const missing =
    id === null ? undefined : there.find(lang => !spotsIn(page, lang).some(spot => spot.id === id));
  if (missing !== undefined)
    return `${langName(missing)}页对不上这一块，两种语言要一起标，写一条批注让 AI 标`;
  const after = structuredClone(page),
    before = unseen(page, there);
  if (id === null) putReaders(after, who);
  else
    for (const lang of there)
      eachBlock((after[lang] as Raw).blocks, id, block => putReaders(block, who));
  const lost = there.flatMap(lang =>
    spotsIn(after, lang).filter(
      spot => buried(spot) && !before.has(JSON.stringify([lang, spot.id])),
    ),
  );
  const mine = lost.find(spot => spot.id === id);
  if (mine)
    return `外面一层已经${readerWords(versions, mine.within)}，里面不能再标给另一类人，标了哪个版本都看不到`;
  if (!lost.length) return null;
  return `${id === null ? `${place}里面` : "里面"}已经有只给别的类人看的内容，${id === null ? "整页" : "外面"}不能再只给${readerNames(versions, who!)}，标了那段内容哪个版本都看不到`;
}
