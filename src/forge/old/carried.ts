import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { loadMaster, onlyFor, type Page as OldPage } from "../../deck/build.ts";
import { DEFAULT_VERSIONS, type Version } from "../../deck/config.ts";
import { strays } from "../../deck/assets.ts";
import { resolveMarks } from "../../deck/edit.ts";
import { BrokenFile } from "../../deck/error.ts";
import { dump, type Obj } from "../../deck/json.ts";
import { readText } from "../../deck/read.ts";
import { reviewFile } from "../../deck/store.ts";
import { noteText } from "../../deck/topptx.ts";
import { truthy } from "../../python.ts";
import { isRaw, type Json, type Raw } from "../deck.ts";
import { reseat } from "../review.ts";
import { isOld } from "../threads.ts";
import type { Keep } from "./keep.ts";
import type { Readers, Source } from "./source.ts";

type Say = (line: string) => void;
export type Lists = ReadonlyMap<string, readonly Raw[]>;
export type Spot = (page: string, lang: string, element: string) => string | null;

const QUOTED = 24,
  SHOWN_NAMES = 5;

function merged(lists: Lists): { one: Raw; who: string[] }[] {
  let out: { one: Raw; key: string; who: string[] }[] = [];
  for (const [name, list] of lists) {
    const keys = list.map(one => JSON.stringify(one)),
      common = Array.from({ length: out.length + 1 }, () => new Uint32Array(keys.length + 1));
    for (let i = out.length - 1; i >= 0; i--)
      for (let j = keys.length - 1; j >= 0; j--)
        common[i]![j] =
          out[i]!.key === keys[j]
            ? common[i + 1]![j + 1]! + 1
            : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    const next: typeof out = [];
    let i = 0,
      j = 0;
    while (i < out.length || j < keys.length) {
      const had = out[i];
      if (had && had.key === keys[j]) {
        next.push({ ...had, who: [...had.who, name] });
        i++;
        j++;
      } else if (had && (j === keys.length || common[i + 1]![j]! >= common[i]![j + 1]!)) {
        next.push(had);
        i++;
      } else {
        next.push({ one: list[j]!, key: keys[j]!, who: [name] });
        j++;
      }
    }
    out = next;
  }
  return out.map(({ one, who }) => ({ one, who }));
}

export function marked(lists: Lists, { of }: Readers): Raw[] {
  return merged(lists).map(({ one, who }) =>
    who.length < lists.size ? { ...one, for: who.flatMap(of) } : one,
  );
}

export function notesOf(page: OldPage, lang: string, readers: Readers): Raw[] {
  const text = page.notes.get(lang);
  if (text === undefined) return [];
  const heard = (who: string) =>
    noteText(onlyFor(text, who, `${page.file} 的讲者备注`))
      .split("\n")
      .filter(Boolean)
      .map(line => ({ text: line.replaceAll("\v", "\n") }));
  return marked(new Map(readers.each.map(who => [who, heard(who)])), readers);
}

const FORGE_VERSIONS: Readonly<Record<string, Version>> = {
  internal: DEFAULT_VERSIONS.internal,
  external: DEFAULT_VERSIONS.external,
};
const called = ({ name }: Version, id: string): string => String(name.zh ?? name.en ?? id);
export function versionFor({ cfg }: Pick<Source, "cfg">, who: string): string {
  const mine = [...cfg.versions].filter(([, { audience }]) => audience === who),
    [id, version] = mine.find(([, { notes }]) => notes === false) ?? mine[0] ?? [who];
  return version ? called(version, id) : who;
}
const alike = (a: Version, b: Version | undefined): boolean =>
  !!b &&
  a.audience === b.audience &&
  a.notes === b.notes &&
  a.name.zh === b.name.zh &&
  a.name.en === b.name.en;

function versionsFor({ raw, cfg }: Pick<Source, "raw" | "cfg">, say: Say): Obj | null {
  const chosen = new Map<string, string>();
  for (const [id, { audience, notes }] of cfg.versions) {
    const had = chosen.get(audience);
    if (had === undefined || (notes === false && cfg.versions.get(had)!.notes !== false))
      chosen.set(audience, id);
  }
  const kept = [...cfg.versions].filter(([id, { audience }]) => chosen.get(audience) === id);
  for (const [id, version] of cfg.versions) {
    const twin = chosen.get(version.audience)!;
    if (twin === id) continue;
    const base = called(cfg.versions.get(twin)!, twin);
    say(
      `版本「${called(version, id)}」没搬：forge 里带讲稿不另算一种版本。要页面和「${base}」一样、带讲稿的，导出「${base}」时勾「带讲稿」`,
    );
  }
  if (kept.length === 2 && kept.every(([id, version]) => alike(version, FORGE_VERSIONS[id])))
    return null;
  const written = truthy(raw.versions) ? (raw.versions as Obj) : (DEFAULT_VERSIONS as Obj);
  return Object.fromEntries(kept.map(([id]) => [id, written[id]!]));
}

export function configFor(
  { root, raw, cfg }: Source,
  title: string | undefined,
  keep: Keep,
  say: Say,
): Obj {
  const fonts = (truthy(raw.fonts) ? (raw.fonts as Obj[]) : []).flatMap(font => {
    const file = keep.file(resolve(root, font.file as string), "assets/fonts");
    if (file === null) say(`字体文件找不到，没搬：${font.file as string}`);
    return file === null ? [] : [{ ...font, file }];
  });
  let { favicon } = cfg;
  if (favicon && !/^[a-z][a-z0-9+.-]*:/i.test(favicon)) {
    favicon = keep.file(resolve(root, favicon)) ?? "";
    if (!favicon) say(`浏览器标签上的小图标找不到，没搬：${cfg.favicon}`);
  }
  if (cfg.compare) say(`deck.json 的 compare（和 ${cfg.compare} 比）没搬：它指的是老稿子的历史`);
  const { template, layout, layouts } = cfg.pptx,
    versions = versionsFor({ raw, cfg }, say);
  return {
    title: title ?? (truthy(raw.title) ? raw.title! : basename(root)),
    ...(favicon ? { favicon } : {}),
    ...(fonts.length ? { fonts } : {}),
    ...(cfg.output ? { output: cfg.output } : {}),
    ...(versions ? { versions } : {}),
    ...(cfg.keepCJK.length ? { keepCJK: cfg.keepCJK } : {}),
    ...(template && (layout || layouts.size)
      ? {
          pptx: {
            ...(layout ? { layout } : {}),
            ...(layouts.size ? { layouts: Object.fromEntries(layouts) } : {}),
          },
        }
      : {}),
  };
}

export function carryTemplate({ root, cfg }: Source, deck: string, say: Say): void {
  const { template } = cfg.pptx;
  if (!template) return;
  const from = resolve(root, template),
    to = `assets/tpl/${basename(template)}`;
  if (!existsSync(from)) return say(`底版文件找不到，没搬：${template}`);
  if (strays(root, from)) return say(`底版文件 ${template} 在老稿子的文件夹外面，没搬`);
  mkdirSync(dirname(join(deck, to)), { recursive: true });
  copyFileSync(from, join(deck, to));
  say(
    `底版放在了 ${to}，还没用上。要用它的母版和版式，在新稿子里跑 bun skeleton/cli.js import-template ${to}`,
  );
}

const plain = (read: Obj): Raw => JSON.parse(dump(read)) as Raw;

const quoted = (thread: Obj): string => {
  const first = (thread.msgs as Obj[] | undefined)?.[0]?.text,
    said = typeof first === "string" ? first.replace(/\s+/g, " ").trim() : "";
  return said.length > QUOTED ? `${said.slice(0, QUOTED)}…` : said;
};

export function carryComments(
  { root, cfg, pages }: Source,
  deck: string,
  spot: Spot,
  say: Say,
): void {
  let state: Obj, replies: Obj, done: string[];
  try {
    state = reviewFile(root, "comments.json") as Obj;
    replies = reviewFile(root, "replies.json") as Obj;
    done = reviewFile(root, "done.json") as string[];
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return say(`批注没搬：${e.message}`);
  }
  if (isOld(plain(state)))
    return say(
      "批注没搬：是旧格式。在老稿子里跑一次 bun skeleton/cli.js serve，在网页上打开，批注会换成新格式，再转一次",
    );
  const marks = Object.entries(isRaw(state.pages as Json) ? (state.pages as Obj) : {}).flatMap(
      ([name, page]) =>
        (((page as Obj).marks as Obj[] | undefined) ?? []).map(one => ({ name, one })),
    ),
    whole = Array.isArray(state.all) ? (state.all as Obj[]) : [],
    choices = Object.keys(truthy(state.choices) ? (state.choices as Obj) : {});
  if (choices.length)
    say(`${choices.join("、")} 选过用新版还是旧版，新稿子里没有旧版可比，这几个选择没搬`);
  if (!marks.length && !whole.length) return;
  const elements = resolveMarks(root, cfg, state),
    held = new Map<string, Obj[]>(),
    ids = new Set(whole.map(one => one.id as string));
  let loose = 0;
  for (const { name, one } of marks) {
    if (!pages.some(p => p.name === name)) {
      say(`批注「${quoted(one)}」没搬：它在 ${name} 这一页上，老稿子里已经没有这一页`);
      continue;
    }
    const { at, selector: _, pin, area, ...rest } = one,
      element = elements.get(one.id as string) ?? null,
      id = element === null ? null : spot(name, one.lang as string, String(element));
    if (id === null && one.kind === "el") loose++;
    const kept: Obj =
      one.kind === "area"
        ? { area: area! }
        : one.kind === "el"
          ? id === null
            ? { kind: "page" }
            : { at: { e: id, text: (at as Obj).text ?? "" } }
          : pin === undefined
            ? {}
            : { pin };
    ids.add(one.id as string);
    held.set(name, [...(held.get(name) ?? []), { ...rest, ...kept }]);
  }
  const reviews = join(deck, "review");
  mkdirSync(reviews, { recursive: true });
  const only = Object.fromEntries(Object.entries(replies).filter(([id]) => ids.has(id))),
    closed = done.filter(id => ids.has(id));
  if (Object.keys(only).length)
    writeFileSync(join(reviews, "replies.json"), dump(only, { indent: 2 }) + "\n");
  if (closed.length) writeFileSync(join(reviews, "done.json"), dump(closed, { indent: 2 }) + "\n");
  const next = {
    v: 2,
    deck: "",
    pages: Object.fromEntries([...held].map(([name, threads]) => [name, { marks: threads }])),
    all: whole,
    choices: {},
  };
  reseat(deck, () => plain(next));
  say(
    `批注搬了 ${ids.size} 条${loose ? `，其中 ${loose} 条找不到原来指的那一处，挂在了整页上` : ""}`,
  );
}

const count = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length;

function leftIn(sections: Iterable<string>): string[] {
  const text = [...sections].join("\n").replace(/<!--[\s\S]*?-->/g, ""),
    links = [
      ...text.matchAll(/<a\b[^>]*?\shref\s*=\s*["']?(?!https?:|mailto:|tel:|#)([^"'\s>]+)/gi),
    ],
    skipped = count(text, /\sdata-ppt\s*=\s*["']?skip\b/gi);
  return [
    ...(skipped
      ? [`${skipped} 处标了 data-ppt="skip"（老稿子转 PPT 时跳过），新稿子转 PPT 时会带上`]
      : []),
    ...(links.length
      ? [`${links.length} 处链接不是网址（如 ${links[0]![1]}），链接没搬，字还在`]
      : []),
  ];
}

export const leftOnPage = (page: OldPage): string[] => leftIn(page.secs.values());

export function leftInDeck({ root, cfg, sheets }: Source, keep: Keep): string[] {
  const css = readText(join(root, "theme.css")).replace(/\/\*[\s\S]*?\*\//g, ""),
    left = keep.unused().filter(file => !sheets.has(file)),
    faces = [...css.matchAll(/@font-face\s*\{[^}]*?font-family\s*:\s*["']?([^;"'}]+)/g)]
      .map(m => m[1]!.trim())
      .filter(family => !cfg.fonts.some(f => f.family === family));
  return [
    ...leftIn(loadMaster(root, cfg.langs).values()).map(line => `母版里 ${line}`),
    ...(faces.length
      ? [
          `theme.css 里用 @font-face 引的字体（${[...new Set(faces)].join("、")}）没搬到普通的字上。要带上，写进 deck.json 的 fonts`,
        ]
      : []),
    ...(left.length
      ? [
          `assets/ 里有 ${left.length} 个文件页面上没有直接用到，没搬：${left.slice(0, SHOWN_NAMES).join("、")}${left.length > SHOWN_NAMES ? " 等" : ""}`,
        ]
      : []),
  ];
}
