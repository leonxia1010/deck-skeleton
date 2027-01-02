import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { truthy } from "../python.ts";
import { WORD_CHARS } from "./chars.ts";
import { DeckError } from "./error.ts";
import { asText, isObj, parse, type Json, type Obj } from "./json.ts";
import { textAt } from "./read.ts";

export type Num = number | bigint;
export type View = { audience: string; notes: string | false };
export type Version = View & { name: Obj };
export type Font = { file: string; family: string; weight: string; style: string };
export type MasterBox = { x: Num; y: Num; w: Num; h: Num | null };
export type PptxSettings = {
  template: string;
  layout: string | null;
  layouts: Map<string, string>;
  guides: { x: Num[]; y: Num[] } | null;
};
export type Config = {
  title: Map<string, string>;
  langs: string[];
  pageNumber: boolean;
  favicon: string;
  fonts: Font[];
  output: string;
  grid: Map<string, Num>;
  master: Map<string, MasterBox>;
  versions: Map<string, Version>;
  compare: string;
  keepCJK: string[];
  pptx: PptxSettings;
};

export const GRID_KEYS = [
  "bleed-x",
  "title-top",
  "title-bottom",
  "title2-bottom",
  "body-top",
  "body-bottom",
  "foot-top",
  "foot-bottom",
];
export const NAME = new RegExp(`^[${WORD_CHARS}-]+$`, "u");
export const FILE_NAME = /^(?!\.{1,2}$)[^/\\\p{Cc}]+$/u;
export const FONT_WORDS = /^[\p{L}\p{N}\s._%+-]*$/u;
export const FONT_LOOKS = {
  weight: { usual: "400", like: '"400"、"bold"，可变字体写范围，如 "400 700"' },
  style: { usual: "normal", like: '"normal"、"italic"、"oblique 10deg"' },
} as const;
export const DEFAULT_VERSIONS = {
  internal: { name: { zh: "对内", en: "Internal" }, audience: "internal", notes: "internal" },
  external: { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
  presenter: { name: { zh: "讲者", en: "Presenter" }, audience: "external", notes: "internal" },
} satisfies Obj;

const bad = (msg: string): never => {
  throw new DeckError(`deck.json ${msg}`);
};
const isNum = (v: Json | undefined): v is Num => typeof v === "number" || typeof v === "bigint";

function text(v: Json | undefined, where: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") bad(`的 ${where} 要写成文字`);
  return v as string;
}

function group(v: Json | undefined, where: string): Obj {
  if (!truthy(v)) return {};
  if (!isObj(v)) bad(`的 ${where} 要写成 {…}`);
  return v as Obj;
}

function list(v: Json | undefined, where: string): Json[] {
  if (!truthy(v)) return [];
  if (!Array.isArray(v)) bad(`的 ${where} 要写成 […]`);
  return v as Json[];
}

function numbers(v: Json | undefined, where: string): Num[] {
  const out = list(v, where);
  if (!out.every(isNum)) bad(`的 ${where} 里只能写数字`);
  return out as Num[];
}

export function readRaw(root: string): Obj {
  const path = join(root, "deck.json");
  if (!existsSync(path))
    throw new DeckError(
      `${root} 里没有 deck.json，这里不是稿子目录。到稿子目录里跑，或先用 new 新建一份`,
    );
  let raw: Json;
  try {
    raw = parse(textAt(path).replace(/\r\n?/g, "\n"));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new DeckError(`deck.json 写坏了，不是合法的 JSON（${e.message}）。改好再跑`);
  }
  if (!isObj(raw)) bad("最外层要是 {…}");
  return raw as Obj;
}

function langsIn(v: Json | undefined): string[] {
  const langs = list(v, "langs");
  if (!langs.length)
    bad('要写 langs：这份稿子有哪几种语言，第一种是默认语言，如 ["zh-Hans", "en"]');
  if (!langs.every(l => typeof l === "string" && NAME.test(l)))
    bad('的 langs 里每一项要是语言代号，如 "zh-Hans"、"en"');
  if (new Set(langs).size !== langs.length) bad("的 langs 里有重复的语言");
  return langs as string[];
}

function titleIn(v: Json | undefined, langs: string[], fallback: string): Map<string, string> {
  if (isObj(v)) {
    if (!Object.values(v).every(t => typeof t === "string"))
      bad('的 title 按语言写时，每种语言的标题要是文字，如 {"zh-Hans": "标题", "en": "Title"}');
    return new Map(langs.map(l => [l, (v[l] as string | undefined) ?? fallback]));
  }
  const one = text(v, "title") || fallback;
  return new Map(langs.map(l => [l, one]));
}

function fontsIn(v: Json | undefined): Font[] {
  return list(v, "fonts").map((raw, k) => {
    const where = `fonts 第 ${k + 1} 项`;
    const f = group(raw, where);
    const file = text(f.file, `${where}.file`),
      family = text(f.family, `${where}.family`);
    if (!file || !family) bad(`的 ${where} 要写 file（字体文件）和 family（字体名）`);
    const look = (key: keyof typeof FONT_LOOKS): string => {
      const { usual, like } = FONT_LOOKS[key],
        said = asText(key in f ? f[key] : usual);
      return FONT_WORDS.test(said)
        ? said
        : bad(`的 ${where}.${key} 不对，只用字母、数字、空格和 . _ % + -，如 ${like}`);
    };
    return { file, family, weight: look("weight"), style: look("style") };
  });
}

function gridIn(v: Json | undefined): Map<string, Num> {
  const grid = group(v, "grid");
  const unknown = Object.keys(grid).filter(k => !GRID_KEYS.includes(k));
  if (unknown.length)
    bad(`的 grid 里有不认识的键：${unknown.join("、")}（能用的：${GRID_KEYS.join("、")}）`);
  for (const [k, value] of Object.entries(grid))
    if (!isNum(value)) bad(`的 grid.${k} 要写数字（像素）`);
  return new Map(Object.entries(grid) as [string, Num][]);
}

function masterIn(v: Json | undefined): Map<string, MasterBox> {
  const out = new Map<string, MasterBox>();
  for (const [name, raw] of Object.entries(group(v, "master"))) {
    if (!NAME.test(name)) bad(`的 master 里名字不对：${name}`);
    const b = group(raw, `master.${name}`);
    const missing = ["x", "y", "w"].filter(k => !isNum(b[k]));
    if (missing.length)
      bad(
        `的 master.${name} 缺 ${missing.join("、")}：母版元素的位置要写 x、y、w（像素），h 可以不写`,
      );
    if ("h" in b && !isNum(b.h)) bad(`的 master.${name}.h 要写数字（像素）`);
    out.set(name, {
      x: b.x as Num,
      y: b.y as Num,
      w: b.w as Num,
      h: "h" in b ? (b.h as Num) : null,
    });
  }
  return out;
}

function versionsIn(v: Json | undefined): Map<string, Version> {
  const out = new Map<string, Version>();
  for (const [vid, entry] of Object.entries(truthy(v) ? group(v, "versions") : DEFAULT_VERSIONS)) {
    if (!NAME.test(vid))
      bad(`的 versions 里版本名不对：${vid}（只用字母、数字、横线，它会进文件名）`);
    const one = group(entry, `versions.${vid}`);
    const aud = one.audience,
      notes = "notes" in one ? one.notes! : false;
    if (!(typeof aud === "string" && NAME.test(aud)))
      bad(`的 versions.${vid}.audience 要写这一版给谁看，如 "internal"、"external"`);
    if (!(notes === false || (typeof notes === "string" && NAME.test(notes))))
      bad(`的 versions.${vid}.notes 写 false（不带讲稿），或写讲稿按谁筛，如 "internal"`);
    const name = truthy(one.name) ? one.name! : vid;
    out.set(vid, {
      name: isObj(name) ? name : { zh: name, en: name },
      audience: aud as string,
      notes: notes as string | false,
    });
  }
  return out;
}

function pptxIn(v: Json | undefined): PptxSettings {
  const px = group(v, "pptx");
  const layouts = group(px.layouts, "pptx.layouts");
  for (const [page, layout] of Object.entries(layouts)) text(layout, `pptx.layouts.${page}`);
  let guides: PptxSettings["guides"] = null;
  if (px.guides !== undefined && px.guides !== null) {
    const g = group(px.guides, "pptx.guides");
    guides = { x: numbers(g.x, "pptx.guides.x"), y: numbers(g.y, "pptx.guides.y") };
  }
  return {
    template: text(px.template, "pptx.template"),
    layout: text(px.layout, "pptx.layout") || null,
    layouts: new Map(Object.entries(layouts) as [string, string][]),
    guides,
  };
}

export function readConfig(root: string, raw: Obj = readRaw(root)): Config {
  const langs = langsIn(raw.langs);
  return {
    title: titleIn(raw.title, langs, basename(root)),
    langs,
    pageNumber: truthy(raw.pageNumber),
    favicon: text(raw.favicon, "favicon"),
    fonts: fontsIn(raw.fonts),
    output: text(raw.output, "output"),
    grid: gridIn(raw.grid),
    master: masterIn(raw.master),
    versions: versionsIn(raw.versions),
    compare: text(raw.compare, "compare"),
    keepCJK: list(raw.keepCJK, "keepCJK").map(k => text(k, "keepCJK")),
    pptx: pptxIn(raw.pptx),
  };
}

export function versionName(id: string, name: Obj): string {
  return truthy(name.zh) ? asText(name.zh) : id;
}

export function stemOf(root: string, cfg: Config, vid: string): string {
  if (cfg.output && !FILE_NAME.test(cfg.output))
    bad('的 output 要写成文件名，不带文件夹，如 "store-plan"。改好再导出');
  const base = cfg.output || basename(root) + ".html";
  const stem = base.endsWith(".html") ? base.slice(0, -5) : base;
  return stem + (vid === "external" ? "" : "-" + vid);
}

export const outputName = (root: string, cfg: Config, vid: string): string =>
  stemOf(root, cfg, vid) + ".html";

export function exportName(
  root: string,
  cfg: Config,
  vid: string,
  lang: string,
  ext: string,
): string {
  return (
    stemOf(root, cfg, "external") +
    (lang === cfg.langs[0] ? "" : "-" + lang) +
    (vid === "external" ? "" : "-" + vid) +
    ext
  );
}

export function isBuiltPage(root: string, cfg: Config, file: string): boolean {
  const page = file.normalize(),
    stem = stemOf(root, cfg, "external").normalize();
  return (
    page === "index.html" ||
    page === `${stem}.html` ||
    (page.startsWith(`${stem}-`) && page.endsWith(".html"))
  );
}
