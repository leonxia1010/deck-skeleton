import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { type Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { fontFaces } from "../../src/deck/fonts.ts";
import { assemble, drawer, fileHtml, ownFront, type PageHtml } from "../../src/forge/build.ts";
import { loadDeck, pageFiles } from "../../src/forge/deck.ts";
import { failure } from "../../src/forge/export.ts";
import { cutOf } from "../../src/forge/flatten.ts";
import { variantFiles, variantIn } from "../../src/forge/variants.ts";
import { checkWeb } from "../../src/forge/webblock.ts";
import { REPO } from "../harness.ts";
import { rewrite } from "./service.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Raw = Record<string, any>;
export type Value = { file: string; at: (string | number)[]; kind: string };
export type Payload = { name: string; text: string };
export type Drawn = "working" | "final" | "sent";
export type Page = { html: string; css: string };
export type Case = { value: Value; payload: string; drawn: Drawn; found: string[] };
export type Tally = { values: number; tried: number; refused: number; odd: Case[]; bad: Case[] };

const FONT = "/System/Library/Fonts/Supplemental/Arial.ttf",
  EVERY = "pages/09-every.forge",
  OTHER = "pages/every~2.forge",
  LAYOUT = "内页";
const SHELL = readFileSync(join(REPO, "skill", "skeleton", "shell.html"), "utf8");
const SPELLED = [...new Set(SHELL.match(/\{\{\w+\}\}/g)!), "window.DECK.web={{WEB}};"];
const LOGO = "url(assets/logo.svg)",
  ESCAPED = "url(assets/../deck.json)";
const STARTS = "~hit~";
export const marked = (text: string) => `${STARTS}${text}~tih~`;

export const OPEN_TAG = `x" data-hit="1"><hit-el></hit-el><img src=x onerror=window.hit=1>`;
export const PAYLOADS: readonly Payload[] = [
  { name: "关属性", text: OPEN_TAG },
  { name: "关单引号属性", text: `x' data-hit='1'><hit-el></hit-el>` },
  { name: "关 style", text: `400}</style><hit-el></hit-el><style>x{` },
  { name: "关 title", text: `x</title><hit-el></hit-el>` },
  { name: "关 script", text: `x</script><hit-el></hit-el><script>` },
  { name: "script 里开注释", text: `<!--<script>` },
  { name: "关 CSS 单引号", text: `x'}.hit{--hit:1}@font-face{font-family:'y` },
  { name: "关 CSS 双引号", text: `x";--hit:1;y:"` },
  { name: "CSS 里换行", text: `x\n;--hit:1;}.hit{--hit:1}x{` },
  { name: "CSS 末尾反斜杠", text: `x\\` },
  { name: "CSS 开注释", text: `x/*` },
  { name: "CSS 开括号", text: `x(` },
  ...SPELLED.map(text => ({ name: `占位 ${text}`, text: marked(text) })),
  { name: "引稿子里的文件", text: marked(LOGO) },
  { name: "引稿子外的文件", text: marked(ESCAPED) },
];
const SPLIT = [...SPELLED, LOGO, ESCAPED];
export const FAST = new Set([
  "关属性",
  "关 style",
  "关 script",
  "script 里开注释",
  "关 CSS 单引号",
  "CSS 里换行",
  "CSS 末尾反斜杠",
  "占位 {{FONTS}}",
  "占位 {{CONFIG}}",
  "占位 window.DECK.web={{WEB}};",
  "引稿子外的文件",
]);
export const AT_ONCE: readonly Payload[] = [
  {
    name: "标签、占位和文件一起",
    text: `x'"></title></style></script><hit-el data-hit="1">${[SPELLED.at(-1)!, "{{FONTS}}", "{{CONFIG}}", ESCAPED].map(marked).join("")}<!--<script>`,
  },
  { name: "引号、换行和反斜杠一起", text: `x\n"'}.hit{--hit:1}x{\\` },
];
const FILE_KEYS = new Set(["image", "bg_image", "poster", "html", "css", "js", "favicon", "file"]);
const LEADS: Readonly<Record<string, readonly string[]>> = {
  st: ["", "ea:"],
  href: ["", "https://example.com/"],
  list: ["", "ul, ", "ol, 1@{}"],
  path: ["", "M0 0 L9 9 "],
  fill: ["", "#accent1,#accent2@"],
};

const BOX = [56, 60, 200, 60];
const table = [
  {
    tr: [
      {
        text: "城市",
        fill: "#accent1",
        st: "bold",
        alignment: "center",
        v_alignment: "center",
        stroke: "#accent2",
        bw_left: 1,
      },
      "新店",
    ],
    st: "bold",
    fill: "#bg2",
    stroke: "#tx1",
  },
  { tr: [{ runs: [{ text: "上海", st: "lt:Arial", href: "https://example.com/a" }] }, "4"] },
];
const chart = (type: string, more: Raw = {}) => ({
  type,
  series: [
    {
      value: "今年",
      fill: "#accent1",
      points: [{ index: 0, fill: "#accent4" }],
      labels: { position: "center", format: "0.0", st: "9pt, lt:Arial" },
      marker: { symbol: "diamond", size: 7, fill: "#bg1", stroke: "#accent1" },
    },
  ],
  legend: { show: true, position: "bottom", st: "10pt, ea:Songti SC" },
  axes: {
    x: { stroke: "#tx1", labels: { st: "10pt, #tx2" } },
    y: { stroke: "#tx1", grid: "#bg2", labels: { st: "10pt, lt:Arial" } },
  },
  data: {
    table: [{ tr: ["季度", "今年"] }, { tr: ["一季度", 8.2] }, { tr: ["二季度", 9.1] }],
    col_types: ["text", "number"],
  },
  ...more,
});
const every = (): Raw[] => [
  {
    id: "every-text",
    desc: "说明",
    name: "名字",
    tbox: [
      {
        text: "圆点",
        list: "ul, –",
        alignment: "center",
        line_spacing: "20pt",
        st: "ea:Songti SC",
      },
      { text: "编号", list: "ol, a@{})", list_indent: 24 },
      {
        runs: [
          { text: "链接 × 号", href: "https://example.com", st: "lt:Arial, 12pt" },
          { text: "2", baseline: 30 },
          { field: "page" },
        ],
      },
    ],
    bbox: BOX,
    st: "@body",
    alignment: "left",
    v_alignment: "center",
    line_spacing: "18pt",
    text_dir: "vert",
    columns: 2,
    column_gap: 9,
    for: ["internal", "external", "partner"],
    step: 1,
    enter: "fly left",
    build: "paragraph",
  },
  {
    id: "every-rect",
    rect: "框里的字",
    bbox: BOX,
    fill: "#accent1,#accent2@45",
    stroke: "#tx1",
    line_width: 1,
    dash: "dashed",
    corner_radius: 9,
    rcorners: ["lt", "rb"],
    flip: "h",
    shadow: { blur: 4, dist: 3, angle: 90, color: "#40000000" },
    st: "bold, #bg1",
  },
  { id: "every-arrow", arrow: "箭", bbox: BOX, direction: "left", fill: "#accent2" },
  { id: "every-preset", preset: "cloud", text: "云", bbox: BOX, fill: "#bg2" },
  {
    id: "every-line",
    line: "0,0->90,40",
    bbox: BOX,
    stroke: "#tx1,#accent1",
    dash: "dotted",
    line_ends: ["oval", "triangle"],
  },
  { id: "every-lines", lines: "0,0 40,30 80,0", bbox: BOX, stroke: "#tx1", fill: "#bg2" },
  {
    id: "every-path",
    path: "M0 0 L40 0 L40 30 Z",
    bbox: BOX,
    fill: "#accent3",
    stroke: "#tx1",
    text: "路径",
  },
  {
    id: "every-picture",
    image: "assets/logo.svg",
    desc: "一张图",
    bbox: BOX,
    stroke: "#tx1",
    fill: "#accent1",
    clip: { path: "M0 0 L40 0 L40 30 Z" },
  },
  {
    id: "every-photo",
    image: "assets/photo.png",
    desc: "一张照片",
    bbox: BOX,
    clip: { rect: "", corner_radius: 4, rcorners: ["lt"] },
  },
  { id: "every-photo-2", image: "assets/photo.png", bbox: BOX },
  {
    id: "every-table",
    table,
    bbox: BOX,
    col_widths: [100, 100],
    row_heights: [30, 30],
    st: "lt:Arial",
    stroke: "#tx1",
    bw_bottom: 1,
    table_style: {
      all: { fill: "#bg2", st: "#tx1", stroke: "#bg1", bw_inside_h: 1 },
      first_row: { fill: "#accent1", st: "bold" },
    },
  },
  { id: "every-bars", chart: chart("bar"), chart_engine: "mso", st: "lt:Arial", bbox: BOX },
  { id: "every-curve", chart: chart("line"), bbox: BOX },
  { id: "every-round", chart: chart("pie"), bbox: BOX },
  {
    id: "every-group",
    group: [{ id: "every-kid", tbox: "组里的字", bbox: BOX, st: "@small" }],
    bbox: BOX,
    for: ["internal", "external", "partner"],
  },
  {
    id: "every-live",
    html: "assets/web/payback.zh.html",
    poster: "assets/web/payback.zh.png",
    desc: "能拖的",
    bbox: BOX,
  },
  { id: "every-unknown", hologram: "没有的块", bbox: BOX },
];

export function everything(dir: string): void {
  cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
  copyFileSync(join(dir, "assets/web/payback.zh.png"), join(dir, "assets/photo.png"));
  copyFileSync(FONT, join(dir, "assets/own.ttf"));
  rewrite(
    dir,
    "deck.json",
    raw =>
      void Object.assign(raw, {
        favicon: "assets/logo.svg",
        fonts: [{ file: "assets/own.ttf", family: "Own Face", weight: "400", style: "normal" }],
        output: "plan",
        compare: "v1",
        keepCJK: ["云杉"],
        pageNumber: true,
        versions: {
          internal: {
            name: { zh: "对内", en: "Internal" },
            audience: "internal",
            notes: "internal",
          },
          external: { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
          partner: { name: "伙伴", audience: "partner", notes: "partner" },
        },
        pptx: { template: "assets/tpl/x.pptx", layout: "Blank", layouts: { cover: "Title" } },
      }),
  );
  const layer = (name: string) => [
    { id: `${name}-text`, tbox: "版式的字", bbox: [56, 20, 200, 20], st: "@small" },
    { id: `${name}-kept`, keep: 7, name: "原件", bbox: [300, 20, 40, 20] },
  ];
  rewrite(
    dir,
    "deck.forge",
    raw =>
      void Object.assign(raw, {
        layouts: {
          [LAYOUT]: {
            from: "Title Slide",
            bg_color: "#FFFFFF",
            bg_image: "assets/photo.png",
            zh: layer("zh"),
            en: layer("en"),
          },
        },
      }),
  );
  const page = {
    layout: LAYOUT,
    for: ["internal", "external", "partner"],
    section: "一节",
    transition: "fade",
    bg_color: "#bg2",
    web: { css: "assets/web/targets.css", js: "assets/web/targets.js" },
  };
  const side = () => ({
    title: "什么都有",
    blocks: every(),
    notes: [
      { text: "讲稿\n第二行" },
      { text: "只给自己人", for: ["internal", "external", "partner"] },
    ],
  });
  for (const [file, more] of [
    [EVERY, page],
    [OTHER, page],
  ] as const)
    writeFileSync(join(dir, file), JSON.stringify({ ...more, zh: side(), en: side() }));
  rewrite(dir, "pages/01-cover.forge", raw => void (raw.section = "开头"));
}

const sourcesIn = (dir: string) => [
  "deck.json",
  "deck.forge",
  ...pageFiles(dir).map(name => `pages/${name}`),
  ...variantFiles(dir),
];
export const readAll = (dir: string): Map<string, Raw> =>
  new Map(sourcesIn(dir).map(file => [file, JSON.parse(readFileSync(join(dir, file), "utf8"))]));

export function valuesOf(files: ReadonlyMap<string, Raw>): Value[] {
  const within = (file: string, node: Json, at: Value["at"], block: string): Value[] => {
    if (typeof node === "string")
      return [
        {
          file,
          at,
          kind: `${file.startsWith("pages/") ? (variantIn(file) ? "方案" : "页面") : file} ${block}${at
            .slice(-3)
            .map(k => (typeof k === "number" ? "[]" : k))
            .join(".")}`,
        },
      ];
    if (typeof node !== "object" || node === null) return [];
    const id =
      !Array.isArray(node) && typeof node.id === "string"
        ? `${Object.keys(node).find(key => !["id", "desc", "name", "bbox"].includes(key))} `
        : block;
    return Object.entries(node).flatMap(([key, v]) =>
      within(file, v, [...at, Array.isArray(node) ? Number(key) : key], id),
    );
  };
  return [
    ...[...files].flatMap(([file, raw]) => within(file, raw, [], "")),
    { file: "deck.forge", at: ["layouts", LAYOUT], kind: "deck.forge 版式的名字" },
  ];
}

export const oneOfEach = (values: readonly Value[]): Value[] => [
  ...new Map(values.map(value => [value.kind, value])).values(),
];

const isName = ({ at }: Value) => at.length === 2 && at[0] === "layouts";
const heldBy = (files: ReadonlyMap<string, Raw>, { file, at }: Value): [Raw, string | number] => [
  at.slice(0, -1).reduce<Raw>((node, key) => node[key], files.get(file)!),
  at.at(-1)!,
];

export function withText(
  files: ReadonlyMap<string, Raw>,
  value: Value,
  text: string,
): Map<string, Raw> {
  const given = new Map(files);
  if (isName(value)) {
    for (const [file, raw] of files)
      if (raw.layout === LAYOUT) given.set(file, { ...raw, layout: text });
    const deck = files.get("deck.forge")!;
    return given.set("deck.forge", { ...deck, layouts: { [text]: deck.layouts[LAYOUT] } });
  }
  given.set(value.file, structuredClone(files.get(value.file)!));
  const [node, key] = heldBy(given, value);
  node[key] = text;
  return given;
}

export function textsFor(
  dir: string,
  files: ReadonlyMap<string, Raw>,
  value: Value,
  payloads: readonly Payload[],
): Payload[] {
  const key = String(value.at.at(-1)),
    texts = payloads.flatMap(({ name, text }) =>
      (LEADS[key] ?? [""]).map(lead => ({ name, text: lead + text })),
    );
  if (!FILE_KEYS.has(key) || isName(value)) return texts;
  const [node] = heldBy(files, value),
    was = String(node[key]);
  const named = [
    `x"><hit-el data-hit="1">`,
    `x'}.hit{--hit:1}`,
    marked("{{FONTS}}"),
    "a&quot;b",
  ].map(name => `assets/odd/${name}${extname(was)}`);
  for (const path of named) {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    copyFileSync(join(dir, was), join(dir, path));
  }
  return [...texts, ...named.map(text => ({ name: "文件名", text }))];
}

export const wrapped = ({ secs, notes }: PageHtml, css: string): Page => ({
  html: `<!doctype html><html><head></head><body><div id="stage">${secs.join("")}</div>${Object.values(
    notes,
  )
    .flatMap(byLang => Object.values(byLang))
    .join("")}</body></html>`,
  css,
});

export async function draw(
  dir: string,
  given: ReadonlyMap<string, Raw>,
  file: string,
  drawn: Drawn,
): Promise<Page> {
  const { html, css } = await drawnAs(dir, given, file, drawn);
  return { html: slim(html), css: slim(css) };
}

async function drawnAs(
  dir: string,
  given: ReadonlyMap<string, Raw>,
  file: string,
  drawn: Drawn,
): Promise<Page> {
  if (variantIn(file)) return wrapped(fileHtml(dir, file, given, pageFiles(dir)), "");
  const deck = loadDeck(dir, {
    given,
    files: [basename(file.startsWith("pages/") ? file : EVERY)],
  });
  if (drawn === "sent") {
    const page = drawer(deck)("deck.forge");
    return wrapped(
      page,
      `x{${page.look}}\n${await fontFaces(dir, page.secs.join(""), deck.config.fonts)}`,
    );
  }
  const [html] = await assemble(
    deck,
    drawn === "final" ? cutOf(deck, { vid: "external", withNotes: true }) : null,
    true,
    checkWeb,
  );
  return { html, css: "" };
}

const AT_A_TIME = 10;
const LONG = /[A-Za-z0-9+/]{2000,}=*/g,
  own = await ownFront();
export const slim = (text: string) =>
  text.replace(own.js, "0").replace(own.css, "").replace(LONG, "AAAA");
export const swapped = (text: string): string[] =>
  text
    .split(STARTS)
    .slice(1)
    .every(rest => SPLIT.some(kept => (STARTS + rest).startsWith(marked(kept))))
    ? []
    : ["值里的一段被换掉了"];

function judging(): void {
  type Seen = {
    outside: string[];
    sections: number;
    tags: Set<string>;
    attributes: Set<string>;
    rules: string[];
    scripts: number;
    tail: string;
  };
  const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
  const rulesOf = (css: string) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return [...sheet.cssRules].map(rule =>
      rule instanceof CSSStyleRule
        ? rule.selectorText
        : rule instanceof CSSFontFaceRule
          ? `@font-face ${[...rule.style].join()}`
          : rule.constructor.name,
    );
  };
  const look = (doc: Document, css: string): Seen => {
    const stage = doc.getElementById("stage"),
      all = [...doc.querySelectorAll(":not(br)")],
      inside = all.filter(n => stage?.contains(n));
    const text = [...doc.querySelectorAll("script")].map(n => n.textContent ?? "");
    return {
      outside: all
        .filter(n => !stage?.contains(n))
        .map(n => `${n.localName} ${n.getAttributeNames().join()}`),
      sections: [...(stage?.children ?? [])].filter(n => n.localName !== "section").length,
      tags: new Set(inside.map(n => n.localName)),
      attributes: new Set(inside.flatMap(n => n.getAttributeNames())),
      rules: [...doc.querySelectorAll("style")]
        .flatMap(n => rulesOf(n.textContent ?? ""))
        .concat(rulesOf(css)),
      scripts: text.length,
      tail: text.at(-1)?.slice(-40) ?? "",
    };
  };
  const torn = (n: HTMLElement | SVGElement) => {
    const said = n.getAttribute("style") ?? "";
    return (
      [...n.style].some(name => name.startsWith("--hit")) ||
      ["font-family", "font-size", "line-height"].some(
        name => said.includes(`${name}:`) && !n.style.getPropertyValue(name),
      )
    );
  };
  const plain = new Map<string, Seen>();
  const get = async (url: string) =>
    (await (await fetch(url)).json()) as { html: string; css: string };
  const host = globalThis as unknown as Record<string, unknown>;
  host.know = async (url: string, key: string) => {
    const { html, css } = await get(url);
    plain.set(key, look(parse(html), css));
  };
  host.judge = async (url: string, key: string) => {
    const { html, css } = await get(url),
      doc = parse(html),
      now = look(doc, css),
      was = plain.get(key)!,
      found: string[] = [];
    if (doc.querySelector("hit-el,[data-hit],[onerror]")) found.push("多了元素或属性");
    if (now.sections || now.outside.join("\n") !== was.outside.join("\n"))
      found.push("页面外面的结构变了");
    if (
      [...now.tags].some(tag => !was.tags.has(tag)) ||
      [...now.attributes].some(name => !was.attributes.has(name))
    )
      found.push("页面里有没见过的元素或属性");
    if (now.rules.join("\n") !== was.rules.join("\n")) found.push("样式规则变了");
    if (
      [...doc.querySelectorAll<HTMLElement>("#stage [style]")].some(torn) ||
      [...doc.querySelectorAll("#stage [font-family]")].some(
        n => !CSS.supports("font-family", n.getAttribute("font-family")!),
      )
    )
      found.push("行内样式断了");
    if (now.scripts !== was.scripts || now.tail !== was.tail) found.push("脚本断了");
    for (const script of doc.querySelectorAll("script")) {
      try {
        new Function(script.textContent ?? "");
      } catch {
        found.push("脚本读不通");
      }
    }
    return [...new Set(found)];
  };
}

export class Bench {
  private readonly pages = new Map<string, Page>();
  private last = 0;
  private constructor(
    private readonly chrome: Chrome,
    private readonly session: string,
    private readonly server: { port?: number; stop: (now: boolean) => void },
  ) {}

  static async open(chrome: Chrome, port = 0): Promise<Bench> {
    const session = await openPage(chrome);
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch: req => {
          const page = bench.pages.get(basename(new URL(req.url).pathname));
          return page
            ? Response.json(page, { headers: { "Cache-Control": "no-store" } })
            : new Response("<!doctype html><title>x</title>", {
                headers: { "Content-Type": "text/html" },
              });
        },
      }),
      bench: Bench = new Bench(chrome, session, server);
    await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
    await chrome.wait("Page.loadEventFired", session);
    await evaluate(chrome, session, `(${judging.toString()})()`);
    return bench;
  }

  close(): void {
    this.server.stop(true);
  }

  private async ask<T>(
    verb: "know" | "judge",
    asked: readonly [key: string, page: Page][],
  ): Promise<T[]> {
    const calls = asked.map(([key, page]) => {
      const id = String(++this.last);
      this.pages.set(id, page);
      return [id, key];
    });
    const said = await evaluate(
      this.chrome,
      this.session,
      `(async () => { const out = []; for (const [id, key] of ${JSON.stringify(calls)}) out.push(await ${verb}("/" + id, key)); return out; })()`,
    );
    for (const [id] of calls) this.pages.delete(id!);
    return said as T[];
  }
  know = (key: string, page: Page) => this.ask("know", [[key, page]]);
  async judge(asked: readonly [key: string, page: Page][]): Promise<string[][]> {
    const said: string[][] = [];
    for (let k = 0; k < asked.length; k += AT_A_TIME)
      said.push(...(await this.ask<string[]>("judge", asked.slice(k, k + AT_A_TIME))));
    return said;
  }
}

export async function sweep(
  bench: Bench,
  dir: string,
  values: readonly Value[],
  payloads: readonly Payload[],
  say: (line: string) => void = () => {},
  wanted: readonly Drawn[] = ["working", "final", "sent"],
): Promise<Tally> {
  const files = readAll(dir),
    out: Tally = { values: values.length, tried: 0, refused: 0, odd: [], bad: [] },
    seen = new Map<string, string[]>();
  const keyOf = (file: string, drawn: Drawn) => `${file} ${drawn}`,
    sha = (key: string, { html, css }: Page) => Bun.hash(`${key}\n${html}\n${css}`).toString();
  const views = (file: string): Drawn[] => (variantIn(file) ? ["sent"] : [...wanted]);
  for (const file of new Set(values.map(value => value.file)))
    for (const drawn of views(file))
      await bench.know(keyOf(file, drawn), await draw(dir, files, file, drawn));
  type Held = { sha: string; key: string; page: Page; at: Omit<Case, "found"> };
  const settle = async (held: readonly Held[]) => {
    const fresh = [
        ...new Map(held.filter(one => !seen.has(one.sha)).map(one => [one.sha, one])).values(),
      ],
      said = await bench.judge(fresh.map(({ key, page }) => [key, page]));
    fresh.forEach(({ sha, page }, n) =>
      seen.set(sha, [...said[n]!, ...swapped(page.html + page.css)]),
    );
    for (const { sha, at } of held)
      if (seen.get(sha)!.length) out.bad.push({ ...at, found: seen.get(sha)! });
  };
  let judged: Promise<void> = Promise.resolve();
  for (const [k, value] of values.entries()) {
    const held: Held[] = [];
    for (const { name, text } of textsFor(dir, files, value, payloads))
      for (const drawn of views(value.file)) {
        const at = { value, payload: name, drawn },
          key = keyOf(value.file, drawn);
        out.tried++;
        try {
          const page = await draw(dir, withText(files, value, text), value.file, drawn);
          held.push({ sha: sha(key, page), key, page, at });
        } catch (e) {
          if (failure(e) === null) out.odd.push({ ...at, found: [String(e)] });
          else out.refused++;
        }
        await Bun.sleep(0);
      }
    await judged;
    judged = settle(held);
    if (k % 20 === 19) say(`${k + 1}/${values.length}`);
  }
  await judged;
  return out;
}
