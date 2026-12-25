import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp } from "../harness.ts";
import { type Block, DECK, LANGS, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CARD = {
  zh: { id: "card", group: [{ id: "card-bg", rect: "", bbox: [100, 100, 200, 90], fill: "#bg2" }, { id: "card-in", group: [{ id: "card-t", tbox: "卡片", bbox: [110, 110, 180, 20], st: "@body" }] }] },
  en: { id: "card", group: [{ id: "card-bg", rect: "", bbox: [100, 100, 200, 90], fill: "#bg2" }, { id: "card-in", group: [{ id: "card-t", tbox: "Card", bbox: [110, 110, 180, 20], st: "@body" }] }] },
};
const NOTE = { id: "note", tbox: "只有中文", bbox: [40, 60, 120, 20] };
const VALUE = { blocks: { zh: [CARD.zh, NOTE], en: [CARD.en, null] } };

const idsOf = (blocks: Block[]): string[] => blocks.flatMap(b => [b.id, ...idsOf(b.group ?? [])]);
const bare = (block: Block): Block => {
  const { id: _, group, ...rest } = block;
  return group ? { ...rest, group: group.map(bare) } : rest;
};

describe("粘贴做好的块", () => {
  test("组连着里面的一起进来，两种语言里编号一样、和页面上原有的都不重，照给的先后排在最上面；只有一种语言有的那块，别的语言不补", () =>
    Service.use(async deck => {
      const done = await deck.change(SUMMARY, "paste", { value: VALUE });
      expect([done.status, done.body.error]).toEqual([200, undefined]);
      const [zh, en] = LANGS.map(lang => deck.blocks(SUMMARY, lang));
      expect(zh!.slice(-2).map(bare)).toEqual([bare(CARD.zh), bare(NOTE)]);
      expect(bare(en!.at(-1)!)).toEqual(bare(CARD.en));
      expect(idsOf([en!.at(-1)!])).toEqual(idsOf([zh!.at(-2)!]));
      for (const blocks of [zh!, en!]) expect(new Set(idsOf(blocks)).size).toBe(idsOf(blocks).length);
      expect(idsOf(zh!.slice(-2)).filter(id => ["card", "card-bg", "card-in", "card-t", "note"].includes(id))).toEqual([]);
      expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
    }));

  test("改动历史里是一条，写着粘贴几样；撤销一个字节不差，重做回来；只写了这一页", () =>
    Service.use(async deck => {
      const [before, other] = [deck.text(SUMMARY), deck.text(STORES)];
      await deck.change(SUMMARY, "paste", { value: VALUE });
      const after = deck.text(SUMMARY), { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.map((c: Block) => [c.op, c.what])).toEqual([["paste", "粘贴 2 样"]]);
      for (const { id } of deck.blocks(SUMMARY, "zh").slice(-2)) expect(changes[0].label).toContain(id);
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
      const now = deck.text(SUMMARY), undone = await deck.post("/api/undo");
      expect([undone.status, deck.text(SUMMARY)]).toEqual([409, now]);
      expect((await deck.call("GET", "/api/changes")).body.gone).toHaveLength(1);
    }));

  test("写了 frames 就挪到那里：组里的跟着走，位置一样的一个字不改", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "paste", { value: { ...VALUE, frames: { zh: [[112, 112, 200, 90], [40, 60, 120, 20]], en: [[112, 112, 200, 90], null] } } });
      const [card, note] = deck.blocks(SUMMARY, "zh").slice(-2);
      expect([card!.group[0].bbox, card!.group[1].group[0].bbox, note!.bbox]).toEqual([[112, 112, 200, 90], [122, 122, 180, 20], [40, 60, 120, 20]]);
      expect(deck.blocks(SUMMARY, "en").at(-1)!.group[0].bbox).toEqual([112, 112, 200, 90]);
    }));

  test("少一种语言：用给的第一种补上；正看着的语言没有那一块，也补上", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "paste", { value: { blocks: { fr: [NOTE] } } });
      expect(LANGS.map(lang => bare(deck.blocks(SUMMARY, lang).at(-1)!))).toEqual([bare(NOTE), bare(NOTE)]);
      await deck.change(STORES, "paste", { lang: "en", value: { blocks: { zh: [NOTE], en: [null] } } });
      expect(LANGS.map(lang => bare(deck.blocks(STORES, lang).at(-1)!))).toEqual([bare(NOTE), bare(NOTE)]);
    }));

  test("母版和版式上也能粘；那里不做逐项出现，step 去掉；撤销一个字节不差", () =>
    Service.use(
      async deck => {
        const before = deck.text(DECK), value = { blocks: { zh: [{ ...NOTE, step: 2, enter: "fade" }], en: [NOTE] } };
        expect((await deck.change(DECK, "paste", { value })).status).toBe(200);
        expect((await deck.change(DECK, "paste", { layout: "空的", value })).status).toBe(200);
        for (const lang of LANGS) expect([deck.blocks(DECK, lang).at(-1)!, deck.blocks(DECK, lang, "空的").at(-1)!].map(bare)).toEqual([bare(NOTE), bare(NOTE)]);
        expect(deck.blocks(DECK, "zh").at(-1)!.id).not.toBe(deck.blocks(DECK, "zh", "空的").at(-1)!.id);
        await deck.post("/api/undo");
        await deck.post("/api/undo");
        expect(deck.text(DECK)).toBe(before);
      },
      dir => rewrite(dir, DECK, raw => (raw.layouts = { 空的: { zh: [], en: [] } })),
    ));

  test("还没保存时先预览：编号由服务起，回在 added 里；带着这些编号保存，后面改里面一块的也对得上", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY), first = await deck.post("/api/preview", { file: SUMMARY, ops: [{ op: "paste", lang: "zh", value: VALUE }, { op: "paste", lang: "zh", value: VALUE }] });
      expect(first.body.failed).toBeNull();
      const [one, two] = first.body.added.map((x: Block) => x.ids);
      expect(new Set([...one, ...two]).size).toBe(one.length + two.length);
      expect(first.body.raw.zh.blocks.slice(-4).map((b: Block) => b.id)).toEqual([...one.slice(0, 2), ...two.slice(0, 2)]);
      expect(deck.text(SUMMARY)).toBe(before);
      const inside = first.body.raw.zh.blocks.at(-4).group[1].group[0].id;
      await deck.change(SUMMARY, "paste", { ids: one, value: VALUE });
      expect((await deck.change(SUMMARY, "text", { id: inside, value: "改过的" })).status).toBe(200);
      expect(deck.blocks(SUMMARY, "zh").at(-2)!.group[1].group[0].tbox).toBe("改过的");
      const again = await deck.change(SUMMARY, "paste", { ids: one, value: VALUE });
      expect([again.status, again.body.error]).toEqual([409, expect.stringContaining(one[0])]);
    }));

  test("用不了的不收，说清为什么，文件不动", () =>
    Service.use(
      async deck => {
        const box = [0, 0, 90, 90], texts = () => [SUMMARY, STORES, DECK].map(f => deck.text(f)), before = texts();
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
          expect([block, done.status, done.body.error]).toEqual([block, 409, expect.stringContaining(why)]);
          const seen = await deck.post("/api/preview", { file, ops: [{ op: "paste", lang: "zh", value: { blocks: { zh: [block] } } }] });
          expect(seen.body.failed).toEqual({ at: 0, error: done.body.error });
        }
        expect(texts()).toEqual(before);
      },
      dir => {
        mkdirSync(join(dir, "assets", "web"), { recursive: true });
        writeFileSync(join(dir, "assets", "web", "broken.html"), '<!doctype html><img src="gone.png">');
        rewrite(dir, STORES, raw => (raw.for = ["external"]));
      },
    ));

  test("写得不成样子的不收", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      for (const value of [null, [], {}, { blocks: [] }, { blocks: {} }, { blocks: { zh: [] } }, { blocks: { zh: ["字"] } }, { blocks: { zh: [NOTE], en: [] } }, { blocks: { zh: [null], en: [null] } }, { blocks: { zh: [NOTE] }, frames: { zh: [[1, 2, -3, 4]] } }])
        expect([value, (await deck.change(SUMMARY, "paste", { value })).status]).toEqual([value, 400]);
      for (const ids of ["b1", [], ["b1", "b2"], [""]]) expect([ids, (await deck.change(SUMMARY, "paste", { ids, value: { blocks: { zh: [NOTE] } } })).status]).toEqual([ids, 400]);
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("隐藏的页缺一种语言：只粘在有的那种语言里", () =>
    Service.use(
      async deck => {
        expect((await deck.change(SUMMARY, "paste", { value: VALUE })).status).toBe(200);
        expect(JSON.parse(deck.text(SUMMARY)).en).toBeUndefined();
      },
      dir => rewrite(dir, SUMMARY, raw => {
        raw.hidden = true;
        delete raw.en;
      }),
    ));
});
