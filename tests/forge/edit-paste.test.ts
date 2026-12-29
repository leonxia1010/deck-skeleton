import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp } from "../harness.ts";
import {
  type Block,
  DECK,
  idsOf,
  LANGS,
  MADE,
  named,
  rewrite,
  Service,
  STORES,
  SUMMARY,
} from "./service.ts";

afterAll(cleanUp);

const CARD = {
  zh: {
    id: "card",
    group: [
      { id: "card-bg", rect: "", bbox: [100, 100, 200, 90], fill: "#bg2" },
      {
        id: "card-in",
        group: [{ id: "card-t", tbox: "卡片", bbox: [110, 110, 180, 20], st: "@body" }],
      },
    ],
  },
  en: {
    id: "card",
    group: [
      { id: "card-bg", rect: "", bbox: [100, 100, 200, 90], fill: "#bg2" },
      {
        id: "card-in",
        group: [{ id: "card-t", tbox: "Card", bbox: [110, 110, 180, 20], st: "@body" }],
      },
    ],
  },
};
const NOTE = { id: "note", tbox: "只有中文", bbox: [40, 60, 120, 20] };
const VALUE = { blocks: { zh: [CARD.zh, NOTE], en: [CARD.en, null] } };

const bare = (block: Block): Block => {
  const { id: _, group, ...rest } = block;
  return group ? { ...rest, group: group.map(bare) } : rest;
};

describe("粘贴做好的块", () => {
  test("组连着里面的一起进来，页面上没有的编号照原样留着，两种语言里一样，照给的先后排在最上面；只有一种语言有的那块，别的语言不补", () =>
    Service.use(async deck => {
      const done = await deck.change(SUMMARY, "paste", { value: VALUE });
      expect([done.status, done.body.error]).toEqual([200, undefined]);
      const [zh, en] = LANGS.map(lang => deck.blocks(SUMMARY, lang));
      expect(zh!.slice(-2).map(bare)).toEqual([bare(CARD.zh), bare(NOTE)]);
      expect(bare(en!.at(-1)!)).toEqual(bare(CARD.en));
      expect(idsOf([en!.at(-1)!])).toEqual(idsOf([zh!.at(-2)!]));
      for (const blocks of [zh!, en!])
        expect(new Set(idsOf(blocks)).size).toBe(idsOf(blocks).length);
      expect(idsOf(zh!.slice(-2))).toEqual(["card", "card-bg", "card-in", "card-t", "note"]);
      expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
    }));

  test("同一页再粘一份：每一块都换新编号，两种语言里一样，和整份稿子里的都不重", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "paste", { value: VALUE });
      const had = [SUMMARY, STORES].flatMap(f => LANGS.flatMap(l => idsOf(deck.blocks(f, l))));
      await deck.change(SUMMARY, "paste", { value: VALUE });
      const made = idsOf(deck.blocks(SUMMARY, "zh").slice(-2));
      for (const id of made) expect(id).toMatch(MADE);
      expect([made.length, new Set(made).size, made.filter(id => had.includes(id))]).toEqual([
        5,
        5,
        [],
      ]);
      expect(idsOf(deck.blocks(SUMMARY, "en").slice(-1))).toEqual(made.slice(0, 4));
    }));

  test("留不留编号，组和里面的每一块各看各的：页面上、它的版式上、母版上有的才换；这一页没用的版式不算", () =>
    Service.use(
      async deck => {
        await deck.change(SUMMARY, "paste", { value: VALUE });
        const [card, bg, inside, words, note] = idsOf(deck.blocks(SUMMARY, "zh").slice(-2));
        expect([card, note]).toEqual(["card", "note"]);
        for (const id of [bg, inside, words]) expect(id).toMatch(MADE);
        expect(idsOf(deck.blocks(SUMMARY, "en").slice(-1))).toEqual([card!, bg!, inside!, words!]);
      },
      dir => {
        const block = (id: string) => ({ id, rect: "", bbox: [0, 0, 9, 9] }),
          both = (id: string) => ({ zh: [block(id)], en: [block(id)] });
        rewrite(dir, DECK, raw => {
          LANGS.forEach(l => raw.master[l].push(block("card-bg")));
          raw.layouts = { 用的: both("card-in"), 不用的: both("note") };
        });
        rewrite(dir, SUMMARY, raw => {
          raw.layout = "用的";
          raw.en.blocks.push(block("card-t"));
        });
      },
    ));

  test("剪切以后粘到别的页、粘回同一页，编号都不变", () =>
    Service.use(async deck => {
      const cut = { ...deck.block(SUMMARY, "zh", "c1")! },
        value = { blocks: { zh: [cut], en: [deck.block(SUMMARY, "en", "c1")!] } };
      await deck.change(SUMMARY, "delete", { id: "c1" });
      for (const file of [STORES, SUMMARY]) {
        await deck.change(file, "paste", { value });
        expect(LANGS.map(l => deck.blocks(file, l).at(-1)!.id)).toEqual(["c1", "c1"]);
      }
    }));

  test("没编号的字在两页各粘一次再一起存：两块编号不同，也不是别的页上有的", () =>
    Service.use(
      async deck => {
        const op = {
            op: "paste",
            lang: "zh",
            value: {
              blocks: {
                zh: [
                  { tbox: "一", bbox: [0, 0, 90, 60] },
                  { tbox: "二", bbox: [0, 0, 90, 60] },
                ],
              },
            },
          },
          given: string[][] = [];
        for (const file of [SUMMARY, STORES])
          given.push((await deck.post("/api/preview", { file, ops: [op] })).body.added[0].ids);
        for (const [k, file] of [SUMMARY, STORES].entries())
          expect((await deck.change(file, "paste", { ...op, ids: given[k] })).status).toBe(200);
        const [made, more] = [SUMMARY, STORES].map(f => idsOf(deck.blocks(f, "zh").slice(-2)));
        expect(new Set([...made!, ...more!, "b1", "b2"]).size).toBe(6);
      },
      dir =>
        rewrite(dir, STORES, raw =>
          LANGS.forEach(l =>
            raw[l].blocks.push(
              { id: "b1", tbox: "a", bbox: [0, 0, 90, 60] },
              { id: "b2", tbox: "b", bbox: [0, 0, 90, 60] },
            ),
          ),
        ),
    ));

  test("两个标签页在同一页各粘一样，先后存：两块都在文件里，编号不同", () =>
    Service.use(async deck => {
      const rev = await deck.rev(SUMMARY),
        tabs = ["一", "二"].map(words => ({
          op: "paste",
          lang: "zh",
          value: { blocks: { zh: [{ tbox: words, bbox: [0, 0, 90, 60] }] } },
        }));
      const given: string[][] = [];
      for (const op of tabs)
        given.push(
          (await deck.post("/api/preview", { file: SUMMARY, ops: [op] })).body.added[0].ids,
        );
      for (const [k, op] of tabs.entries())
        expect(
          (await deck.post("/api/edit", { file: SUMMARY, rev, ...op, ids: given[k] })).body.error,
        ).toBeUndefined();
      const [one, two] = given.map(ids => ids[0]!);
      for (const lang of LANGS)
        expect(
          deck
            .blocks(SUMMARY, lang)
            .slice(-2)
            .map(b => [b.id, b.tbox]),
        ).toEqual([
          [one!, "一"],
          [two!, "二"],
        ]);
      expect(one).not.toBe(two!);
    }));

  test("组里的块没写编号：粘的时候就起好，两种语言里一样；撤销一个字节不差", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY),
        group = (words: string) => ({
          id: "kit",
          group: [
            { tbox: words, bbox: [0, 0, 90, 60] },
            { group: [{ rect: "", bbox: [0, 0, 9, 9] }] },
          ],
        });
      await deck.change(SUMMARY, "paste", {
        value: { blocks: { zh: [group("组里的")], en: [group("Inside")] } },
      });
      await deck.call("GET", "/api/mtime");
      const [zh, en] = LANGS.map(l => idsOf(deck.blocks(SUMMARY, l).slice(-1)));
      expect([zh, zh!.length, new Set(zh).size]).toEqual([en!, 4, 4]);
      const undone = await deck.post("/api/undo");
      expect([undone.body.error, deck.text(SUMMARY)]).toEqual([undefined, before]);
    }));

  test("改动历史里是一条，写着粘贴几样；撤销一个字节不差，重做回来；只写了这一页", () =>
    Service.use(async deck => {
      const [before, other] = [deck.text(SUMMARY), deck.text(STORES)];
      await deck.change(SUMMARY, "paste", { value: VALUE });
      const after = deck.text(SUMMARY),
        { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.map((c: Block) => [c.op, c.what])).toEqual([["paste", "粘贴 2 样"]]);
      for (const { id } of deck.blocks(SUMMARY, "zh").slice(-2))
        expect(changes[0].label).toContain(id);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(deck.text(SUMMARY)).toBe(before);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect([deck.text(SUMMARY), deck.text(STORES)]).toEqual([after, other]);
    }));

  test("粘完里面有一块又被改过，撤不了，文件不动", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "paste", { value: VALUE });
      const note = deck.blocks(SUMMARY, "zh").at(-1)!.id;
      deck.outside(SUMMARY, raw => (named(raw.zh.blocks, note).tbox = "外面改的"));
      const now = deck.text(SUMMARY),
        undone = await deck.post("/api/undo");
      expect([undone.status, deck.text(SUMMARY)]).toEqual([409, now]);
      expect((await deck.call("GET", "/api/changes")).body.gone).toHaveLength(1);
    }));

  test("写了 frames 就挪到那里：组里的跟着走，位置一样的一个字不改", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "paste", {
        value: {
          ...VALUE,
          frames: {
            zh: [
              [112, 112, 200, 90],
              [40, 60, 120, 20],
            ],
            en: [[112, 112, 200, 90], null],
          },
        },
      });
      const [card, note] = deck.blocks(SUMMARY, "zh").slice(-2);
      expect([card!.group[0].bbox, card!.group[1].group[0].bbox, note!.bbox]).toEqual([
        [112, 112, 200, 90],
        [122, 122, 180, 20],
        [40, 60, 120, 20],
      ]);
      expect(deck.blocks(SUMMARY, "en").at(-1)!.group[0].bbox).toEqual([112, 112, 200, 90]);
    }));

  test("少一种语言：用给的第一种补上；正看着的语言没有那一块，也补上", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "paste", { value: { blocks: { fr: [NOTE] } } });
      expect(LANGS.map(lang => bare(deck.blocks(SUMMARY, lang).at(-1)!))).toEqual([
        bare(NOTE),
        bare(NOTE),
      ]);
      await deck.change(STORES, "paste", {
        lang: "en",
        value: { blocks: { zh: [NOTE], en: [null] } },
      });
      expect(LANGS.map(lang => bare(deck.blocks(STORES, lang).at(-1)!))).toEqual([
        bare(NOTE),
        bare(NOTE),
      ]);
    }));

  test("母版和版式上也能粘；那里不做逐项出现，step 去掉；撤销一个字节不差", () =>
    Service.use(
      async deck => {
        const before = deck.text(DECK),
          value = { blocks: { zh: [{ ...NOTE, step: 2, enter: "fade" }], en: [NOTE] } };
        expect((await deck.change(DECK, "paste", { value })).status).toBe(200);
        expect((await deck.change(DECK, "paste", { layout: "空的", value })).status).toBe(200);
        for (const lang of LANGS)
          expect(
            [deck.blocks(DECK, lang).at(-1)!, deck.blocks(DECK, lang, "空的").at(-1)!].map(bare),
          ).toEqual([bare(NOTE), bare(NOTE)]);
        expect(deck.blocks(DECK, "zh").at(-1)!.id).not.toBe(
          deck.blocks(DECK, "zh", "空的").at(-1)!.id,
        );
        await deck.post("/api/undo");
        await deck.post("/api/undo");
        expect(deck.text(DECK)).toBe(before);
      },
      dir => rewrite(dir, DECK, raw => (raw.layouts = { 空的: { zh: [], en: [] } })),
    ));

  test("还没保存时先预览：编号由服务起，回在 added 里；带着这些编号保存，后面改里面一块的也对得上", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY),
        first = await deck.post("/api/preview", {
          file: SUMMARY,
          ops: [
            { op: "paste", lang: "zh", value: VALUE },
            { op: "paste", lang: "zh", value: VALUE },
          ],
        });
      expect(first.body.failed).toBeNull();
      const [one, two] = first.body.added.map((x: Block) => x.ids);
      expect(new Set([...one, ...two]).size).toBe(one.length + two.length);
      expect(first.body.raw.zh.blocks.slice(-4).map((b: Block) => b.id)).toEqual([
        ...one.slice(0, 2),
        ...two.slice(0, 2),
      ]);
      expect(deck.text(SUMMARY)).toBe(before);
      const inside = first.body.raw.zh.blocks.at(-4).group[1].group[0].id;
      await deck.change(SUMMARY, "paste", { ids: one, value: VALUE });
      expect((await deck.change(SUMMARY, "text", { id: inside, value: "改过的" })).status).toBe(
        200,
      );
      expect(deck.blocks(SUMMARY, "zh").at(-2)!.group[1].group[0].tbox).toBe("改过的");
      const again = await deck.change(SUMMARY, "paste", { ids: one, value: VALUE });
      expect([again.status, again.body.error]).toEqual([409, expect.stringContaining(one[0])]);
    }));

  test("用不了的不收，说清为什么，文件不动", () =>
    Service.use(
      async deck => {
        const box = [0, 0, 90, 90],
          texts = () => [SUMMARY, STORES, DECK].map(f => deck.text(f)),
          before = texts();
        const cases: [string, Block, string][] = [
          [SUMMARY, { image: "assets/none.png", bbox: box }, "assets/none.png"],
          [SUMMARY, { image: "../deck.json", bbox: box }, "../deck.json"],
          [SUMMARY, { group: [{ image: "assets/none.png", bbox: box }] }, "assets/none.png"],
          [SUMMARY, { html: "assets/none.html", bbox: box }, "assets/none.html"],
          [SUMMARY, { html: "assets/web/broken.html", bbox: box }, "gone.png"],
          [SUMMARY, { tbox: "字", bbox: box, st: "@nowhere" }, "@nowhere"],
          [SUMMARY, { keep: 3, bbox: box }, "原件"],
          [SUMMARY, { tbox: "字", bbox: box, for: "internal" }, "for"],
          [SUMMARY, { tbox: "字", bbox: box, for: ["nobody"] }, "哪个版本都看不到"],
          [STORES, { tbox: "字", bbox: box, for: ["internal"] }, "哪个版本都看不到"],
          [DECK, { tbox: "字", bbox: box, for: ["internal"] }, "母版里的东西不分版本"],
        ];
        for (const [file, block, why] of cases) {
          const done = await deck.change(file, "paste", { value: { blocks: { zh: [block] } } });
          expect([block, done.status, done.body.error]).toEqual([
            block,
            409,
            expect.stringContaining(why),
          ]);
          const seen = await deck.post("/api/preview", {
            file,
            ops: [{ op: "paste", lang: "zh", value: { blocks: { zh: [block] } } }],
          });
          const unnamed = (error: string) => error.replace(/ b[a-z0-9]{6}：/, "：");
          expect({ ...seen.body.failed, error: unnamed(seen.body.failed.error) }).toEqual({
            at: 0,
            error: unnamed(done.body.error),
          });
        }
        expect(texts()).toEqual(before);
      },
      dir => {
        mkdirSync(join(dir, "assets", "web"), { recursive: true });
        writeFileSync(
          join(dir, "assets", "web", "broken.html"),
          '<!doctype html><img src="gone.png">',
        );
        rewrite(dir, STORES, raw => (raw.for = ["external"]));
      },
    ));

  test("写得不成样子的不收", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      for (const value of [
        null,
        [],
        {},
        { blocks: [] },
        { blocks: {} },
        { blocks: { zh: [] } },
        { blocks: { zh: ["字"] } },
        { blocks: { zh: [NOTE], en: [] } },
        { blocks: { zh: [null], en: [null] } },
        { blocks: { zh: [NOTE] }, frames: { zh: [[1, 2, -3, 4]] } },
      ])
        expect([value, (await deck.change(SUMMARY, "paste", { value })).status]).toEqual([
          value,
          400,
        ]);
      for (const ids of ["b1", [], ["b1", "b2"], [""]])
        expect([
          ids,
          (await deck.change(SUMMARY, "paste", { ids, value: { blocks: { zh: [NOTE] } } })).status,
        ]).toEqual([ids, 400]);
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("隐藏的页缺一种语言：只粘在有的那种语言里", () =>
    Service.use(
      async deck => {
        expect((await deck.change(SUMMARY, "paste", { value: VALUE })).status).toBe(200);
        expect(JSON.parse(deck.text(SUMMARY)).en).toBeUndefined();
      },
      dir =>
        rewrite(dir, SUMMARY, raw => {
          raw.hidden = true;
          delete raw.en;
        }),
    ));
});
