import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanUp } from "../harness.ts";
import { type Block, DECK, LANGS, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

type Hit = {
  file: string;
  layout?: string;
  page: string;
  lang: string;
  id: string;
  cell: [number, number] | null;
  note: number | null;
  old: string;
  new: string;
  value: unknown;
};
type Note = { text: string; for?: string[] };
const pageOf = (deck: Service, file: string): Record<string, any> => JSON.parse(deck.text(file));
type Found = { hits: Hit[]; batch: string; what: string };

const find = async (deck: Service, body: Record<string, unknown>): Promise<Found> =>
  (await deck.post("/api/find", body)).body as Found;
const brief = (hits: Hit[]) => hits.map(h => [h.page, h.lang, h.id, h.cell, h.old, h.new]);

async function save(deck: Service, { hits, batch, what }: Found): Promise<number[]> {
  const out: number[] = [];
  for (const { file, layout, lang, id, cell, note, value } of hits) {
    if (note !== null) {
      const list = (pageOf(deck, file)[lang].notes as Note[]).map((old, k) =>
        k === note ? (value as Note) : old,
      );
      out.push((await deck.change(file, "notes", { lang, value: list, batch, what })).status);
      continue;
    }
    out.push(
      (
        await deck.change(file, "text", {
          lang,
          id,
          value,
          batch,
          what,
          ...(layout === undefined ? {} : { layout }),
          ...(cell ? { cell } : {}),
        })
      ).status,
    );
  }
  return out;
}

describe("查找替换先算成没保存的改动", () => {
  test("每一处带回换完的值，能直接当改字存；文件不动，也不记历史", () =>
    Service.use(async deck => {
      const before = [SUMMARY, STORES].map(f => deck.text(f));
      const { hits, what } = await find(deck, { find: "上海", to: "沪", langs: ["zh"] });
      expect(brief(hits.filter(h => h.file === SUMMARY || h.file === STORES))).toEqual([
        [
          "summary",
          "zh",
          "c1-body",
          null,
          "华东 8 家，华南 4 家。上半年先开上海和深圳。",
          "华东 8 家，华南 4 家。上半年先开沪和深圳。",
        ],
        [
          "stores",
          "zh",
          "title",
          null,
          expect.stringContaining("上海"),
          expect.stringContaining("沪"),
        ],
        ["stores", "zh", "stores", [1, 0], "上海", "沪"],
        [
          "stores",
          "zh",
          "",
          null,
          "重点讲上海四家，三月第一家开业。",
          "重点讲沪四家，三月第一家开业。",
        ],
      ]);
      expect(hits.find(h => h.cell)!.value).toBe("沪");
      expect(what).toBe("全部替换：上海 → 沪");
      expect([SUMMARY, STORES].map(f => deck.text(f))).toEqual(before);
      expect(existsSync(join(deck.dir, "review", "changes.json"))).toBe(false);
    }));

  test("页面上没保存的都算进去：改过的字按改后的查，删掉的不出来，新加的块、新建的页查得到", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      const { hits } = await find(deck, {
        find: "上海",
        to: "沪",
        langs: ["zh"],
        ops: [
          { file: STORES, lang: "zh", id: "title", op: "delete" },
          { file: "pages/01-cover.forge", op: "layout", value: null },
          { file: SUMMARY, lang: "zh", id: "b1", op: "add", value: { kind: "rect" } },
          { file: "pages/06-page.forge", op: "page-add", after: SUMMARY, value: null },
          { file: "pages/06-page.forge", lang: "zh", id: "b1", op: "add", value: { kind: "tbox" } },
        ],
        texts: [
          { file: SUMMARY, lang: "zh", id: "c1-body", op: "text", value: "没提那座城" },
          {
            file: SUMMARY,
            lang: "zh",
            id: "c2-body",
            op: "text",
            value: { runs: [{ text: "上", st: "bold" }, { text: "海先开" }] },
          },
          { file: SUMMARY, lang: "zh", id: "b1", op: "text", value: "上海" },
          { file: STORES, lang: "zh", id: "stores", cell: [2, 0], op: "text", value: "上海浦东" },
          { file: "pages/06-page.forge", lang: "zh", id: "b1", op: "text", value: "去上海" },
        ],
      });
      const mine = hits.filter(h => ["summary", "stores", "page"].includes(h.page));
      expect(brief(mine)).toEqual([
        ["summary", "zh", "c2-body", null, "上海先开", "沪先开"],
        ["summary", "zh", "b1", null, "上海", "沪"],
        ["page", "zh", "b1", null, "去上海", "去沪"],
        ["stores", "zh", "stores", [1, 0], "上海", "沪"],
        ["stores", "zh", "stores", [2, 0], "上海浦东", "沪浦东"],
        [
          "stores",
          "zh",
          "",
          null,
          "重点讲上海四家，三月第一家开业。",
          "重点讲沪四家，三月第一家开业。",
        ],
      ]);
      expect(mine[0]!.value).toEqual({ runs: [{ text: "沪", st: "bold" }, { text: "先开" }] });
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("母版和版式里的也查得到，带着版式的名字；langs 不写是所有语言", () =>
    Service.use(
      async deck => {
        const { hits } = await find(deck, { find: "2027", to: "2028" });
        const layers = hits.filter(h => h.file === DECK).map(h => [h.page, h.layout, h.lang, h.id]);
        expect(layers).toEqual([
          ["母版", undefined, "zh", "foot"],
          ["母版", undefined, "en", "foot"],
          ["版式 内页", "内页", "zh", "hint"],
        ]);
        expect(
          await save(deck, {
            hits: hits.filter(h => h.file === DECK),
            batch: "b-1",
            what: "全部替换",
          }),
        ).toEqual([200, 200, 200]);
        expect(deck.block(DECK, "zh", "hint", "内页")!.tbox).toBe("2028");
      },
      dir =>
        rewrite(
          dir,
          DECK,
          raw =>
            (raw.layouts = {
              内页: { zh: [{ id: "hint", tbox: "2027", bbox: [0, 0, 90, 20] }], en: [] },
            }),
        ),
    ));

  test("要查的字是空的、换成的只有空白、有一步改动做不成：说清楚，不给结果", () =>
    Service.use(async deck => {
      expect((await deck.post("/api/find", { find: "" })).status).toBe(409);
      expect((await deck.post("/api/find", { find: "上海", to: "  " })).status).toBe(409);
      const failed = await deck.post("/api/find", {
        find: "上海",
        ops: [{ file: SUMMARY, lang: "zh", id: "nope", op: "delete" }],
      });
      expect([failed.status, failed.body.error]).toEqual([409, expect.stringContaining("nope")]);
      expect(
        (
          await deck.post("/api/find", {
            find: "上海",
            texts: [{ file: SUMMARY, lang: "zh", id: "title", op: "delete" }],
          })
        ).status,
      ).toBe(400);
      expect((await deck.post("/api/find", { find: "上海", ops: "x" })).status).toBe(400);
    }));

  test("别的电脑连进来回 403", () =>
    Service.use(
      async deck => expect((await deck.post("/api/find", { find: "上海" })).status).toBe(403),
      undefined,
      "192.168.1.20",
    ));
});

describe("一批改字存成一批", () => {
  test("照查到的值一处处存，写出来的文件和直接全部替换的一样；历史里是一批，整批撤一个字节不差", async () => {
    const all = (deck: Service) =>
      [
        DECK,
        ...readdirSync(join(deck.dir, "pages"))
          .sort()
          .map(f => `pages/${f}`),
      ].map(f => deck.text(f));
    let direct: string[] = [];
    await Service.use(async deck => {
      await deck.post("/api/replace", { find: "华东", to: "东部", write: true });
      direct = all(deck);
    });
    await Service.use(async deck => {
      const before = all(deck),
        found = await find(deck, { find: "华东", to: "东部" });
      expect(found.hits.length).toBeGreaterThan(1);
      expect(new Set(await save(deck, found))).toEqual(new Set([200]));
      expect(all(deck)).toEqual(direct);
      const { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.map((c: { batch: string; what: string }) => [c.batch, c.what])).toEqual(
        found.hits.map(() => [found.batch, "全部替换：华东 → 东部"]),
      );
      const undone = await deck.post("/api/undo", { batch: found.batch });
      expect([undone.status, undone.body.undone, undone.body.left]).toEqual([
        200,
        found.hits.length,
        0,
      ]);
      expect(all(deck)).toEqual(before);
    });
  });

  test("同一块先手改、再替换：两条分开存，整批撤只撤替换，手改的留着", () =>
    Service.use(async deck => {
      const typed = "华东和华东";
      const { hits, batch, what } = await find(deck, {
        find: "华东",
        to: "东部",
        langs: ["zh"],
        texts: [{ file: SUMMARY, lang: "zh", id: "sub", op: "text", value: typed }],
      });
      await deck.change(SUMMARY, "text", { id: "sub", value: typed });
      await save(deck, { hits: hits.filter(h => h.file === SUMMARY), batch, what });
      expect(deck.block(SUMMARY, "zh", "sub")!.tbox).toBe("东部和东部");
      await deck.post("/api/undo", { batch });
      expect(deck.block(SUMMARY, "zh", "sub")!.tbox).toBe(typed);
    }));

  test("其中一处在外面改过了：那一处拒绝，外面的留着；存上的照样整批撤", () =>
    Service.use(async deck => {
      const found = await find(deck, { find: "上海", to: "沪", langs: ["zh"] }),
        before = deck.text(STORES),
        rev = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (named(raw.zh.blocks, "c1-body").tbox = "外面改的上海"));
      const hit = found.hits.find(h => h.id === "c1-body")!;
      const clash = await deck.post("/api/edit", {
        file: SUMMARY,
        rev,
        lang: "zh",
        id: hit.id,
        op: "text",
        value: hit.value,
        batch: found.batch,
        what: found.what,
      });
      expect(clash.status).toBe(409);
      expect(deck.block(SUMMARY, "zh", "c1-body")!.tbox).toBe("外面改的上海");
      await save(deck, { ...found, hits: found.hits.filter(h => h.file === STORES) });
      expect(deck.text(STORES)).not.toBe(before);
      expect((await deck.post("/api/undo", { batch: found.batch })).body.left).toBe(0);
      expect(deck.text(STORES)).toBe(before);
    }));

  test("两种语言一起换的不算待同步；batch 和 what 只在改字、改讲稿时写", () =>
    Service.use(async deck => {
      const both: Found = {
        batch: "b-both",
        what: "全部替换：a → b",
        hits: LANGS.map((lang): Hit => ({
          file: SUMMARY,
          page: "summary",
          lang,
          id: "sub",
          cell: null,
          note: null,
          old: "",
          new: "",
          value: `${lang} b`,
        })),
      };
      await save(deck, both);
      const { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.map((c: Block) => c.sync)).toEqual([[], []]);
      expect(
        (await deck.change(SUMMARY, "fill", { id: "c1", value: "#accent2", batch: "b1" })).status,
      ).toBe(400);
      expect(
        (await deck.change(SUMMARY, "text", { id: "sub", value: "x", batch: "" })).status,
      ).toBe(400);
      expect((await deck.change(SUMMARY, "text", { id: "sub", value: "x", what: 3 })).status).toBe(
        400,
      );
    }));
});

describe("讲稿也查得到、换得掉", () => {
  const NEXT = "pages/05-next.forge";
  const notes = (deck: Service, file: string, lang = "zh"): Note[] =>
    pageOf(deck, file)[lang].notes ?? [];
  const inNotes = (hits: Hit[]) =>
    hits.filter(h => h.note !== null).map(h => [h.page, h.lang, h.note, h.old, h.new, h.value]);

  test("一条讲稿算一处，说是第几条；给谁看的标记留着；只查要的语言；没保存的讲稿按改后的查", () =>
    Service.use(async deck => {
      const { hits } = await find(deck, { find: "上海", to: "沪", langs: ["zh"] });
      expect(inNotes(hits)).toEqual([
        [
          "stores",
          "zh",
          0,
          "重点讲上海四家，三月第一家开业。",
          "重点讲沪四家，三月第一家开业。",
          { text: "重点讲沪四家，三月第一家开业。" },
        ],
        [
          "next",
          "zh",
          1,
          "如果预算定不下，退一步先批上海四家。",
          "如果预算定不下，退一步先批沪四家。",
          { text: "如果预算定不下，退一步先批沪四家。", for: ["internal"] },
        ],
      ]);
      expect(inNotes((await find(deck, { find: "Shanghai", langs: ["zh"] })).hits)).toEqual([]);
      expect(
        inNotes((await find(deck, { find: "Shanghai" })).hits).map(([page, lang]) => [page, lang]),
      ).toEqual([
        ["stores", "en"],
        ["next", "en"],
      ]);
      const typed = await find(deck, {
        find: "上海",
        to: "沪",
        langs: ["zh"],
        ops: [
          {
            file: STORES,
            lang: "zh",
            op: "notes",
            value: [{ text: "先说深圳" }, { text: "再说上海" }],
          },
        ],
      });
      expect(inNotes(typed.hits.filter(h => h.file === STORES))).toEqual([
        ["stores", "zh", 1, "再说上海", "再说沪", { text: "再说沪" }],
      ]);
    }));

  test("直接全部替换：页面上的字和讲稿一批换，改动记录里说是讲稿，整批撤一个字节不差", () =>
    Service.use(async deck => {
      const before = [STORES, NEXT].map(f => deck.text(f));
      const dry = (await deck.post("/api/replace", { find: "上海", to: "沪" })).body.hits as Hit[];
      expect(dry.filter(h => h.note !== null).map(h => [h.page, h.note])).toEqual([
        ["stores", 0],
        ["next", 1],
      ]);
      expect([STORES, NEXT].map(f => deck.text(f))).toEqual(before);
      const { batch } = (await deck.post("/api/replace", { find: "上海", to: "沪", write: true }))
        .body;
      expect([notes(deck, STORES), notes(deck, NEXT)[1]]).toEqual([
        [{ text: "重点讲沪四家，三月第一家开业。" }],
        { text: "如果预算定不下，退一步先批沪四家。", for: ["internal"] },
      ]);
      const { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(
        changes
          .filter((c: Block) => c.op === "notes")
          .map((c: Block) => [c.page, c.batch, c.old, c.new, c.sync]),
      ).toEqual([
        [
          "stores",
          batch,
          "重点讲上海四家，三月第一家开业。",
          "重点讲沪四家，三月第一家开业。",
          ["en"],
        ],
        [
          "next",
          batch,
          "如果预算定不下，退一步先批上海四家。",
          "如果预算定不下，退一步先批沪四家。",
          ["en"],
        ],
      ]);
      expect(deck.text("review/changes.md")).toContain(
        "- [全部替换：上海 → 沪] zh 讲稿「重点讲上海四家，三月第一家开业。」→「重点讲沪四家，三月第一家开业。」（待同步：en，",
      );
      await deck.post("/api/undo", { batch });
      expect([STORES, NEXT].map(f => deck.text(f))).toEqual(before);
    }));

  test("整条都换没了的讲稿删掉这一条；一条都不剩，讲稿这一栏也不留", () =>
    Service.use(async deck => {
      await deck.post("/api/replace", {
        find: "如果预算定不下，退一步先批上海四家。",
        to: "",
        write: true,
      });
      expect(notes(deck, NEXT)).toEqual([{ text: "最后请大家今天就定下预算。" }]);
      await deck.post("/api/replace", {
        find: "重点讲上海四家，三月第一家开业。",
        to: "",
        write: true,
      });
      expect("notes" in pageOf(deck, STORES).zh).toBe(false);
    }));
});
