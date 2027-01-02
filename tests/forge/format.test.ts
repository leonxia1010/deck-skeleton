import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Raw } from "../../src/forge/deck.ts";
import { formatForge, patchForge } from "../../src/forge/format.ts";
import { REPO, spawn, tempDir } from "../harness.ts";
import { MADE } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");

const DECK: Raw = {
  schema: "deck.v1",
  width: 960,
  height: 540,
  langs: ["zh", "en"],
  theme: {
    colors: { accent1: "#216E3B", tx1: "#111827" },
    fonts: { minor: { latin: "Arial", ea: "Noto Sans SC" } },
  },
  styles: { title: "22pt, bold, #tx1", body: "11pt, #tx2" },
  guides: [{ orient: "v", pos: 56 }],
  master: {
    zh: [{ id: "pg", tbox: { runs: [{ field: "page" }] }, bbox: [880, 510, 40, 16] }],
    en: [],
  },
};

const PAGE: Raw = {
  hidden: false,
  zh: {
    title: "计划",
    blocks: [
      { bbox: [56, 52, 848, 36], tbox: "今天定三件事", id: "t", st: "@title" },
      {
        id: "g",
        group: [
          { id: "a", rect: "", bbox: [0, 0, 10, 10] },
          { id: "b", rect: "", bbox: [20, 0, 10, 10] },
        ],
        bbox: [56, 120, 30, 10],
      },
    ],
    notes: [{ text: "先说结论。" }, { text: "只给自己人", for: ["internal"] }],
  },
  en: { blocks: [{ id: "t", tbox: "Three things today", bbox: [56, 52, 848, 36], st: "@title" }] },
};

const PAGE_TEXT = `{
  "hidden": false,
  "zh": {
    "title": "计划",
    "blocks": [
      {"bbox": [56, 52, 848, 36], "tbox": "今天定三件事", "id": "t", "st": "@title"},
      {"id": "g", "group": [
        {"id": "a", "rect": "", "bbox": [0, 0, 10, 10]},
        {"id": "b", "rect": "", "bbox": [20, 0, 10, 10]}
      ], "bbox": [56, 120, 30, 10]}
    ],
    "notes": [
      {"text": "先说结论。"},
      {"text": "只给自己人", "for": ["internal"]}
    ]
  },
  "en": {
    "blocks": [
      {"id": "t", "tbox": "Three things today", "bbox": [56, 52, 848, 36], "st": "@title"}
    ]
  }
}
`;

const DECK_TEXT = `{
  "schema": "deck.v1",
  "width": 960,
  "height": 540,
  "langs": ["zh", "en"],
  "theme": {
    "colors": {
      "accent1": "#216E3B",
      "tx1": "#111827"
    },
    "fonts": {
      "minor": {"latin": "Arial", "ea": "Noto Sans SC"}
    }
  },
  "styles": {
    "title": "22pt, bold, #tx1",
    "body": "11pt, #tx2"
  },
  "guides": [{"orient": "v", "pos": 56}],
  "master": {
    "zh": [
      {"id": "pg", "tbox": {"runs": [{"field": "page"}]}, "bbox": [880, 510, 40, 16]}
    ],
    "en": []
  }
}
`;

function deck(page: unknown = PAGE): string {
  const dir = tempDir("forge-fmt-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "试稿" }));
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(DECK, null, 2));
  writeFileSync(join(dir, "pages", "01-plan.forge"), JSON.stringify(page, null, 2));
  return dir;
}

test("照着原文写回：排过的文件改完和重新排一样；没排过的文件只动改了的地方", () => {
  const edits: ((p: Record<string, any>) => void)[] = [
    p => {
      p.zh.blocks[0].tbox = "改过的标题";
    },
    p => {
      p.zh.blocks[0].fill = "#accent1";
    },
    p => {
      delete p.zh.blocks[0].st;
    },
    p => {
      p.zh.blocks.splice(0, 1);
    },
    p => {
      p.zh.blocks[1].group.splice(1, 1);
    },
    p => {
      p.zh.blocks[1].group = [];
    },
    p => {
      p.en.blocks = [];
    },
    p => {
      p.zh.blocks[0].tbox = [{ text: "一" }, { text: "二" }];
    },
  ];
  for (const change of edits) {
    const next = JSON.parse(PAGE_TEXT);
    change(next);
    expect(patchForge(PAGE_TEXT, next)).toBe(formatForge(next));
    expect(patchForge(formatForge(next), PAGE)).toBe(PAGE_TEXT);
  }
  const hand =
    '{"zh":{"blocks":[\n\t{"id":"t","tbox":"旧的","bbox":[1.0,2,3,4]},\n\t{"id": "x", "rect": "", "bbox": [ 0.50, 0, 1, 1 ]}\n]},\n"en": {"blocks": []}}';
  const next = JSON.parse(hand);
  next.zh.blocks[0].tbox = "新的";
  expect(patchForge(hand, next)).toBe(hand.replace('"旧的"', '"新的"'));
  next.zh.blocks.splice(0, 1);
  expect(patchForge(hand, next)).toBe(
    '{"zh":{"blocks":[\n\t{"id": "x", "rect": "", "bbox": [ 0.50, 0, 1, 1 ]}\n]},\n"en": {"blocks": []}}',
  );
  expect(patchForge(hand, JSON.parse(hand))).toBe(hand);
});

const fmt = (dir: string) => spawn([process.execPath, CLI, "fmt", dir], dir);
const text = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");

test("一块一行，顶层的键一行一个，讲稿一条一行，group 里的块一行一个，键的顺序照原样", () => {
  expect(formatForge(PAGE)).toBe(PAGE_TEXT);
  expect(formatForge(DECK)).toBe(DECK_TEXT);
});

test("整理过的再整理一次，一个字不变", () => {
  for (const raw of [PAGE, DECK]) {
    const once = formatForge(raw);
    expect(formatForge(JSON.parse(once))).toBe(once);
  }
});

test("fmt 整理整份稿子，说出改了哪些文件；再跑一次不碰任何文件", () => {
  const dir = deck();
  const first = fmt(dir);
  expect(first.code).toBe(0);
  expect(first.out).toContain("deck.forge");
  expect(first.out).toContain("pages/01-plan.forge");
  expect(text(dir, "deck.forge")).toBe(DECK_TEXT);
  expect(text(dir, "pages/01-plan.forge")).toBe(PAGE_TEXT);
  const old = new Date(2000, 0, 1);
  for (const f of ["deck.forge", "pages/01-plan.forge"]) utimesSync(join(dir, f), old, old);
  const second = fmt(dir);
  expect(second.code).toBe(0);
  expect(second.out).not.toContain(".forge");
  for (const f of ["deck.forge", "pages/01-plan.forge"])
    expect(statSync(join(dir, f)).mtime.getTime()).toBe(old.getTime());
});

test("只改了一页，fmt 只写那一页", () => {
  const dir = deck();
  fmt(dir);
  writeFileSync(
    join(dir, "pages", "02-more.forge"),
    JSON.stringify({ zh: { blocks: [{ id: "x", rect: "" }] }, en: { blocks: [] } }),
  );
  const done = fmt(dir);
  expect(done.out.trim().split("\n")).toEqual(["整理好了：pages/02-more.forge"]);
});

test("fmt 给几页补 id：每一页补的都不同，也不和别的页、母版上原有的重；写好的 id 不动", () => {
  const dir = deck(),
    bare = () => [{ rect: "" }, { group: [{ rect: "" }] }];
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({ ...DECK, master: { zh: [{ id: "b1", rect: "" }], en: [] } }),
  );
  writeFileSync(
    join(dir, "pages", "02-more.forge"),
    JSON.stringify({ zh: { blocks: bare() }, en: { blocks: bare() } }),
  );
  writeFileSync(
    join(dir, "pages", "03-last.forge"),
    JSON.stringify({ zh: { blocks: [{ id: "b2", rect: "" }, ...bare()] }, en: { blocks: [] } }),
  );
  expect(fmt(dir).code).toBe(0);
  const pages = ["02-more", "03-last"].map(name => JSON.parse(text(dir, `pages/${name}.forge`)));
  const ids = pages
    .flatMap(p => [...p.zh.blocks, ...p.en.blocks])
    .flatMap(b => [b.id, ...(b.group ?? []).map((m: { id: string }) => m.id)]);
  const made = ids.filter(id => id !== "b2");
  for (const id of made) expect(id).toMatch(MADE);
  expect([
    made.length,
    new Set(made).size,
    pages[1].zh.blocks[0].id,
    JSON.parse(text(dir, "deck.forge")).master.zh[0].id,
  ]).toEqual([9, 9, "b2", "b1"]);
});

test("转 PPTX 时补上的 id 照这个排法写回，没缺 id 的文件不动", () => {
  const dir = deck();
  fmt(dir);
  const page = JSON.parse(PAGE_TEXT);
  page.zh.blocks.unshift({ tbox: "新加的一块", bbox: [56, 100, 100, 20] });
  writeFileSync(join(dir, "pages", "01-plan.forge"), formatForge(page));
  const old = new Date(2000, 0, 1);
  utimesSync(join(dir, "deck.forge"), old, old);
  const done = spawn(
    [process.execPath, CLI, "pptx", dir, "--lang", "zh", "-o", join(dir, "out.pptx")],
    dir,
  );
  expect(done.code).toBe(0);
  expect(done.out).toContain("补上了块的 id：pages/01-plan.forge");
  const id = JSON.parse(text(dir, "pages/01-plan.forge")).zh.blocks[0].id,
    line = `      {"id": "${id}", "tbox": "新加的一块", "bbox": [56, 100, 100, 20]},\n`;
  expect(id).toMatch(MADE);
  expect(text(dir, "pages/01-plan.forge")).toBe(
    PAGE_TEXT.replace('"blocks": [\n', `"blocks": [\n${line}`),
  );
  expect(statSync(join(dir, "deck.forge")).mtime.getTime()).toBe(old.getTime());
});

test("改动记录里记的排法有一段是残的：撤销照样做完，不卡住", () => {
  const hints = ["{", "[1", '{"a":"', "[}", '{ "a":1 }'],
    done = spawn(
      [process.execPath, join(REPO, "tests", "forge", "cut-hint.ts"), ...hints],
      REPO,
      process.env,
      60_000,
    ),
    told: { hint: string; status: number; layouts: string[] }[] = JSON.parse(done.out);
  expect(told.map(t => [t.hint, t.status, t.layouts.includes("新的")])).toEqual(
    hints.map(hint => [hint, 200, true]),
  );
  expect(told.every(t => !t.layouts.includes("改名的"))).toBe(true);
});
