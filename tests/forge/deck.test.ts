import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadDeck, saveIds } from "../../src/forge/deck.ts";
import { cutOf, flatten } from "../../src/forge/flatten.ts";
import { tempDir } from "../harness.ts";

type Files = Record<string, unknown>;
type Panel = {
  title?: string;
  blocks: { id: string; st?: string; group?: { id: string }[]; [key: string]: unknown }[];
  memo?: string;
  layout?: string;
  bg_color?: string;
  master?: boolean;
};

const DECK = {
  schema: "deck.v1",
  width: 960,
  height: 540,
  langs: ["zh", "en"],
  styles: { title: "22pt, bold, #tx1", small: "9pt, #tx2" },
};
const page = (zh: unknown[], en: unknown[] = zh, extra: Files = {}) => ({
  ...extra,
  zh: { blocks: zh },
  en: { blocks: en },
});

function write(files: Files): string {
  const dir = tempDir("forge-");
  const all: Files = { "deck.json": { title: "试稿" }, "deck.forge": DECK, ...files };
  for (const [name, body] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), typeof body === "string" ? body : JSON.stringify(body));
  }
  return dir;
}

const read = (dir: string, name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
function flat(dir: string, lang: string, vid: string, withNotes = false) {
  const deck = loadDeck(dir);
  return flatten(deck, lang, cutOf(deck, { vid, withNotes }));
}
const panels = (dir: string, lang = "zh", vid = "external", withNotes = false) =>
  flat(dir, lang, vid, withNotes).doc.panels as Panel[];
const ids = (blocks: Panel["blocks"]): string[] =>
  blocks.flatMap(b => [b.id, ...ids((b.group ?? []) as Panel["blocks"])]);
const problem = (dir: string) => {
  try {
    loadDeck(dir);
  } catch (e) {
    return (e as Error).message;
  }
  return "";
};

describe("块的 id", () => {
  test("没写 id 的块补上新 id，写回文件；再读一次不再改", () => {
    const dir = write({
      "pages/01-plan.forge": page(
        [
          { tbox: "甲", bbox: [0, 0, 100, 20] },
          { id: "t", tbox: "乙", bbox: [0, 30, 100, 20] },
          { group: [{ rect: "", bbox: [0, 0, 10, 10] }], bbox: [0, 60, 10, 10] },
        ],
        [
          { id: "t", tbox: "B", bbox: [0, 30, 100, 20] },
          { tbox: "A", bbox: [0, 0, 100, 20] },
        ],
      ),
    });
    const deck = loadDeck(dir);
    expect(saveIds(deck)).toEqual(["pages/01-plan.forge"]);
    const zh = ids(read(dir, "pages/01-plan.forge").zh.blocks);
    const en = ids(read(dir, "pages/01-plan.forge").en.blocks);
    expect(zh[1]).toBe("t");
    expect(en[0]).toBe("t");
    expect(new Set([...zh, ...en]).size).toBe(zh.length + en.length - 1);
    expect(Object.keys(read(dir, "pages/01-plan.forge").zh.blocks[0])[0]).toBe("id");
    const again = loadDeck(dir);
    expect(again.stamped).toEqual([]);
    expect(ids(panels(dir)[0]!.blocks)).toEqual(zh);
    expect(ids(panels(dir, "en")[0]!.blocks)).toEqual(en);
  });

  test("同一种语言里 id 重复，后面那块换新 id；两种语言用同一个 id 不算重复", () => {
    const dir = write({
      "pages/01-plan.forge": page(
        [
          { id: "a", rect: "" },
          { id: "a", rect: "" },
        ],
        [{ id: "a", rect: "" }],
      ),
    });
    saveIds(loadDeck(dir));
    const zh = ids(read(dir, "pages/01-plan.forge").zh.blocks);
    expect(zh[0]).toBe("a");
    expect(zh[1]).not.toBe("a");
    expect(ids(read(dir, "pages/01-plan.forge").en.blocks)).toEqual(["a"]);
  });

  test("母版里的块也补 id，写回 deck.forge", () => {
    const dir = write({
      "deck.forge": { ...DECK, master: { zh: [{ rect: "" }], en: [{ rect: "" }] } },
      "pages/01-plan.forge": page([]),
    });
    expect(saveIds(loadDeck(dir))).toEqual(["deck.forge"]);
    const master = read(dir, "deck.forge").master;
    expect(typeof master.zh[0].id).toBe("string");
    expect(master.en[0].id).not.toBe(master.zh[0].id);
  });
});

describe("样式名", () => {
  test("@名字换成样式的值，写在后面的盖前面的", () => {
    const runs = { tbox: [{ runs: [{ text: "字", st: "@small, bold" }] }] };
    const dir = write({
      "pages/01-plan.forge": page([
        { id: "a", tbox: "甲", st: "@title" },
        { id: "b", tbox: "乙", st: "@title, 30pt" },
        { id: "c", tbox: "丙", st: "30pt, @title" },
        { id: "d", ...runs },
        { id: "e", tbox: "丁", st: "12pt, #accent1" },
      ]),
    });
    const [p] = panels(dir);
    expect(p!.blocks.map(b => b.st ?? null)).toEqual([
      "22pt, bold, #tx1",
      "22pt, bold, #tx1, 30pt",
      "30pt, 22pt, bold, #tx1",
      null,
      "12pt, #accent1",
    ]);
    expect(p!.blocks[3]!.tbox).toEqual([{ runs: [{ text: "字", st: "9pt, #tx2, bold" }] }]);
  });

  test("用了没定义的样式名，报错说出是哪一页哪一块", () => {
    const dir = write({
      "pages/01-plan.forge": page([{ id: "t", tbox: "甲", st: "@titel" }], [], {
        for: ["internal"],
      }),
    });
    const msg = problem(dir);
    expect(msg).toContain("pages/01-plan.forge");
    expect(msg).toContain("zh");
    expect(msg).toContain("块 t");
    expect(msg).toContain("@titel");
  });

  test("样式里再写 @名字，报错", () => {
    const dir = write({
      "deck.forge": { ...DECK, styles: { a: "@b", b: "9pt" } },
      "pages/01-plan.forge": page([]),
    });
    expect(problem(dir)).toContain("styles.a");
  });
});

describe("版本", () => {
  const dir = () =>
    write({
      "pages/01-open.forge": {
        zh: {
          title: "开场",
          blocks: [
            { id: "all", rect: "" },
            { id: "own", rect: "", for: ["internal"] },
            {
              id: "g",
              group: [
                { id: "in", rect: "", for: ["internal"] },
                { id: "out", rect: "" },
              ],
            },
          ],
          notes: [{ text: "人人能看的讲稿" }, { text: "只给自己人", for: ["internal"] }],
        },
        en: { blocks: [] },
      },
      "pages/02-inside.forge": {
        for: ["internal"],
        zh: { blocks: [{ id: "x", rect: "" }] },
        en: { blocks: [] },
      },
    });

  test("对外版：只给自己人的页、块不进 PPT，也没有讲稿", () => {
    const out = panels(dir(), "zh", "external");
    expect(out.length).toBe(1);
    expect(ids(out[0]!.blocks)).toEqual(["all", "g", "out"]);
    expect(out[0]!.memo).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('"for"');
  });

  test("对内版：全部的页和块，讲稿按 internal 筛", () => {
    const out = panels(dir(), "zh", "internal");
    expect(out.length).toBe(2);
    expect(ids(out[0]!.blocks)).toEqual(["all", "own", "g", "in", "out"]);
    expect(out[0]!.memo).toBe("人人能看的讲稿\n只给自己人");
  });

  test("对外版带讲稿：页和块一样，加上讲稿，只给自己人的那条不带", () => {
    const [bare, noted] = [false, true].map(withNotes =>
      panels(dir(), "zh", "external", withNotes),
    );
    expect(noted!.map(({ memo }) => memo)).toEqual(["人人能看的讲稿"]);
    expect(noted!.map(({ memo: _, ...page }) => page)).toEqual(bare!);
  });

  test("对内版本来就带讲稿，再说一次带讲稿，结果一样", () => {
    const deck = loadDeck(dir());
    expect(cutOf(deck, { vid: "internal", withNotes: true })).toEqual(
      cutOf(deck, { vid: "internal" }),
    );
  });

  test("deck.json 自己写了讲者版的，照它写的来", () => {
    const own = dir();
    writeFileSync(
      join(own, "deck.json"),
      JSON.stringify({
        versions: {
          external: { audience: "external", notes: false },
          presenter: { name: "讲者", audience: "external", notes: "internal" },
        },
      }),
    );
    expect([...loadDeck(own).config.versions.keys()]).toEqual(["external", "presenter"]);
    expect(panels(own, "zh", "presenter")[0]!.memo).toBe("人人能看的讲稿\n只给自己人");
  });

  test("没有的版本报错，列出有哪些", () => {
    expect(() => panels(dir(), "zh", "client")).toThrow("有的是：internal、external");
  });
});

describe("母版", () => {
  const files = (extra: Files = {}) => ({
    "deck.forge": {
      ...DECK,
      master: {
        zh: [
          { id: "logo", rect: "", st: "@small" },
          { id: "draft", rect: "", for: ["internal"] },
        ],
        en: [],
      },
    },
    "pages/01-a.forge": page([{ id: "t", rect: "" }]),
    "pages/02-b.forge": page([{ id: "t", rect: "" }], [], { master: false }),
    ...extra,
  });

  test("母版的块单独给出，不拼进每页；页上写 master: false 的那页标出来", () => {
    const { doc } = flat(write(files()), "zh", "external");
    const [a, b] = doc.panels as Panel[];
    const master = (doc.master as { blocks: Panel["blocks"] }).blocks;
    expect(ids(master)).toEqual(["logo"]);
    expect(master[0]!.st).toBe("9pt, #tx2");
    expect([ids(a!.blocks), a!.master]).toEqual([["t"], undefined]);
    expect([ids(b!.blocks), b!.master]).toEqual([["t"], false]);
  });

  test("母版的块也按版本筛", () => {
    expect(
      ids(
        (flat(write(files()), "zh", "internal").doc.master as { blocks: Panel["blocks"] }).blocks,
      ),
    ).toEqual(["logo", "draft"]);
  });

  test("版式单独给出，页面写了 layout 的带上版式名；deck.json 写了模板也一样", () => {
    const layouts = {
      内页: { bg_color: "#F7F7F7", zh: [{ id: "band", rect: "" }], en: [] },
      封面: { master: false, zh: [], en: [] },
    };
    const dir = write({
      ...files(),
      "deck.forge": { ...DECK, master: { zh: [{ id: "logo", rect: "" }], en: [] }, layouts },
      "pages/01-a.forge": page([{ id: "t", rect: "" }], [], { layout: "内页" }),
      "deck.json": { title: "试稿", pptx: { template: "base.pptx" } },
    });
    const { doc } = flat(dir, "zh", "external");
    const [a, b] = doc.panels as Panel[];
    expect([a!.layout, b!.layout]).toEqual(["内页", undefined]);
    expect(ids((doc.master as { blocks: Panel["blocks"] }).blocks)).toEqual(["logo"]);
    expect(doc.layouts).toEqual({
      内页: { bg_color: "#F7F7F7", blocks: [{ id: "band", rect: "" }] },
      封面: { master: false, blocks: [] },
    });
    expect(doc.template).toBeUndefined();
  });
});

describe("整份", () => {
  test("文档带上标题、语言、主题、参考线、默认字样", () => {
    const dir = write({
      "deck.forge": {
        ...DECK,
        theme: { colors: { accent1: "#216E3B" } },
        st: "@small",
        guides: [{ orient: "v", pos: 56 }],
      },
      "pages/01-a.forge": page([{ id: "t", rect: "" }], [], { bg_color: "#FAFAFA" }),
    });
    const { doc } = flat(dir, "en", "external");
    expect(doc).toMatchObject({
      schema_version: "forge.v1",
      unit: "pt",
      width: 960,
      height: 540,
      title: "试稿",
      lang: "en-US",
      theme: { colors: { accent1: "#216E3B" } },
      st: "9pt, #tx2",
      guides: [{ orient: "v", pos: 56 }],
    });
    expect((doc.panels as Panel[])[0]!.bg_color).toBe("#FAFAFA");
  });

  test("deck.json 里的 langs 和 deck.forge 的对不上，报错", () => {
    expect(
      problem(
        write({ "deck.json": { title: "试稿", langs: ["zh"] }, "pages/01-a.forge": page([]) }),
      ),
    ).toContain("langs");
  });
});

describe("隐藏页和缺语言", () => {
  test("隐藏页哪一版都不进 PPT，缺语言也不报错", () => {
    const dir = write({
      "pages/01-a.forge": page([{ id: "t", rect: "" }]),
      "pages/02-b.forge": { hidden: true, zh: { blocks: [] } },
    });
    for (const vid of ["external", "internal"]) expect(panels(dir, "en", vid).length).toBe(1);
  });

  test("没隐藏的页缺一种语言，报错说出哪一页缺哪种", () => {
    const msg = problem(write({ "pages/01-a.forge": { zh: { blocks: [] } } }));
    expect(msg).toContain("pages/01-a.forge");
    expect(msg).toContain("缺 en");
  });
});
