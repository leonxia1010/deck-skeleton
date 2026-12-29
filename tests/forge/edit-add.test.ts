import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPptx } from "../pptx.ts";
import { cleanUp, REPO, spawn } from "../harness.ts";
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

const SHAPES = [
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
];
const EVERY = [
  ...["tbox", ...SHAPES, "line", "table"].map(kind => ({ kind })),
  { kind: "preset", name: "star5" },
  { kind: "image", src: "assets/logo.svg" },
];
const LOOK = { fill: "#accent1", st: "#bg1", alignment: "center", v_alignment: "center" };

describe("加一块", () => {
  test("每一种都能加，两种语言里是同一个 id、同一个样子，排在最上面；撤销一个字节不差，重做回来", () =>
    Service.use(async deck => {
      for (const value of EVERY) {
        const before = deck.text(SUMMARY);
        const done = await deck.change(SUMMARY, "add", { value });
        expect([value.kind, done.status, done.body.error]).toEqual([value.kind, 200, undefined]);
        const id = done.body.change.block,
          [zh, en] = LANGS.map(lang => deck.blocks(SUMMARY, lang).at(-1)!);
        expect(zh).toEqual({ ...zh, id });
        expect(value.kind in zh!).toBe(true);
        expect(en).toEqual(zh!);
        const after = deck.text(SUMMARY);
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(deck.text(SUMMARY)).toBe(before);
        expect((await deck.post("/api/redo")).status).toBe(200);
        expect(deck.text(SUMMARY)).toBe(after);
      }
      expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
    }));

  test("没写位置就放在页面正中；写了 bbox 就照写的放，表格的行高列宽跟着框分", () =>
    Service.use(async deck => {
      const add = async (value: object) => {
        const done = await deck.change(SUMMARY, "add", { value });
        const { id: _, ...block } = deck.block(SUMMARY, "en", done.body.change.block)!;
        return block;
      };
      expect(await add({ kind: "tbox" })).toEqual({ tbox: "", bbox: [330, 255, 300, 30] });
      expect(await add({ kind: "rect" })).toEqual({
        rect: "",
        bbox: [330, 220, 300, 100],
        ...LOOK,
      });
      expect(await add({ kind: "circle" })).toEqual({
        circle: "",
        bbox: [405, 195, 150, 150],
        ...LOOK,
      });
      expect(await add({ kind: "line" })).toEqual({
        line: "0,0->300,0",
        bbox: [330, 270, 300, 0],
        stroke: "#accent1",
        line_width: 2,
      });
      expect(await add({ kind: "table" })).toEqual({
        table: [
          { tr: ["", "", ""], fill: "#accent1", st: "bold, #bg1" },
          { tr: ["", "", ""] },
          { tr: ["", "", ""] },
        ],
        bbox: [240, 216, 480, 108],
        col_widths: [160, 160, 160],
        row_heights: [36, 36, 36],
        v_alignment: "center",
        bw_bottom: 0.75,
        stroke: "#40tx2",
      });
      expect(await add({ kind: "rect", corner_radius: 16, bbox: [10, 20, 80, 40] })).toEqual({
        rect: "",
        bbox: [10, 20, 80, 40],
        corner_radius: 16,
        ...LOOK,
      });
      expect(await add({ kind: "line", bbox: [10, 20, 80, 40] })).toMatchObject({
        line: "0,0->80,40",
        bbox: [10, 20, 80, 40],
      });
      expect(await add({ kind: "preset", name: "star5", bbox: [10, 20, 80, 40] })).toEqual({
        preset: "star5",
        bbox: [10, 20, 80, 40],
        ...LOOK,
        stroke: "#accent1",
        line_width: 1,
      });
      expect(await add({ kind: "preset", name: "leftBrace", bbox: [10, 20, 80, 40] })).toEqual({
        preset: "leftBrace",
        bbox: [10, 20, 80, 40],
        stroke: "#accent1",
        line_width: 2,
      });
      const table = await add({ kind: "table", rows: 2, cols: 4, bbox: [56, 100, 400, 60] });
      expect([
        table.table.map((r: { tr: string[] }) => r.tr.length),
        table.col_widths,
        table.row_heights,
      ]).toEqual([
        [4, 4],
        [100, 100, 100, 100],
        [30, 30],
      ]);
    }));

  test("连着加两块，第二块错开一点，不会正好盖住第一块", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "add", { value: { kind: "rect" } });
      await deck.change(SUMMARY, "add", { value: { kind: "rect" } });
      expect(
        deck
          .blocks(SUMMARY, "zh")
          .slice(-2)
          .map(b => b.bbox),
      ).toEqual([
        [330, 220, 300, 100],
        [342, 232, 300, 100],
      ]);
    }));

  test("图片按自己的宽高比放进 300 × 200 的框里；两种语言用同一张", () =>
    Service.use(async deck => {
      copyFileSync(
        join(REPO, "tests", "fixtures", "images", "alpha.webp"),
        join(deck.dir, "assets", "wide.webp"),
      );
      writeFileSync(
        join(deck.dir, "assets", "tall.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 100"/>',
      );
      const add = async (src: string) =>
        deck.block(
          SUMMARY,
          "en",
          (await deck.change(SUMMARY, "add", { value: { kind: "image", src } })).body.change.block,
        )!;
      expect(await add("assets/tall.svg")).toMatchObject({
        image: "assets/tall.svg",
        bbox: [430, 170, 100, 200],
      });
      expect((await add("assets/logo.svg")).bbox).toEqual([380, 170, 200, 200]);
      const [, , w, h] = (await add("assets/wide.webp")).bbox;
      expect(w === 300 || h === 200).toBe(true);
      expect(
        (await deck.change(SUMMARY, "add", { value: { kind: "image", src: "assets/none.png" } }))
          .status,
      ).toBe(409);
      expect(
        (await deck.change(SUMMARY, "add", { value: { kind: "image", src: "../deck.json" } }))
          .status,
      ).toBe(400);
    }));

  test("新块的编号整份稿子里不重：别的页、母版上有的，刚删掉的，都不会再出现；原有的块编号不变", () =>
    Service.use(
      async deck => {
        const add = async (file: string): Promise<string> =>
          (await deck.change(file, "add", { value: { kind: "rect" } })).body.change.block;
        const all = () =>
            [
              ...LANGS.flatMap(l => [SUMMARY, STORES].map(f => idsOf(deck.blocks(f, l)))),
              idsOf(deck.blocks(DECK, "zh")),
            ].flat(),
          had = all();
        const first = await add(SUMMARY);
        await deck.change(SUMMARY, "delete", { id: first });
        const made = [first, await add(SUMMARY), await add(STORES), await add(DECK)];
        for (const id of made) expect(id).toMatch(MADE);
        expect([new Set(made).size, made.filter(id => had.includes(id))]).toEqual([4, []]);
        expect(had.filter(id => !all().includes(id))).toEqual([]);
      },
      dir => {
        const block = (n: number) => ({ id: `b${n}`, rect: "", bbox: [0, 0, 9, 9] });
        rewrite(dir, DECK, raw => LANGS.forEach(l => raw.master[l].push(block(2))));
        rewrite(dir, STORES, raw => LANGS.forEach(l => raw[l].blocks.push(block(1))));
      },
    ));

  test("两页各加一块再一起存：两块编号不同", () =>
    Service.use(async deck => {
      const op = { op: "add", lang: "zh", value: { kind: "rect" } },
        ids: string[] = [];
      for (const file of [SUMMARY, STORES])
        ids.push((await deck.post("/api/preview", { file, ops: [op] })).body.added[0].id);
      for (const [k, file] of [SUMMARY, STORES].entries())
        expect((await deck.change(file, "add", { ...op, id: ids[k] })).status).toBe(200);
      expect(deck.blocks(SUMMARY, "zh").at(-1)!.id).not.toBe(deck.blocks(STORES, "zh").at(-1)!.id);
    }));

  test("两个标签页在同一页各加一块，先后存：两块都在文件里，编号不同", () =>
    Service.use(async deck => {
      const rev = await deck.rev(SUMMARY),
        tabs = [{ kind: "rect" }, { kind: "tbox" }].map(value => ({
          op: "add",
          lang: "zh",
          value,
        }));
      const ids: string[] = [];
      for (const op of tabs)
        ids.push((await deck.post("/api/preview", { file: SUMMARY, ops: [op] })).body.added[0].id);
      for (const [k, op] of tabs.entries())
        expect(
          (await deck.post("/api/edit", { file: SUMMARY, rev, ...op, id: ids[k] })).body.error,
        ).toBeUndefined();
      for (const lang of LANGS)
        expect(
          deck
            .blocks(SUMMARY, lang)
            .slice(-2)
            .map((b: Block) => [b.id, "rect" in b]),
        ).toEqual([
          [ids[0]!, true],
          [ids[1]!, false],
        ]);
      expect(ids[0]).not.toBe(ids[1]!);
    }));

  test("自己带 id 也行；页面、母版、版式里已经有的 id 不收，文件不动", () =>
    Service.use(async deck => {
      expect(
        (await deck.change(SUMMARY, "add", { id: "badge", value: { kind: "tbox" } })).body.change
          .block,
      ).toBe("badge");
      const now = deck.text(SUMMARY);
      for (const id of ["badge", "c1", "logo"]) {
        const done = await deck.change(SUMMARY, "add", { id, value: { kind: "tbox" } });
        expect(done.status).toBe(409);
        expect(done.body.error).toContain(id);
      }
      expect(deck.text(SUMMARY)).toBe(now);
      const onMaster = await deck.change(DECK, "add", { id: "c1", value: { kind: "tbox" } });
      expect(onMaster.status).toBe(409);
    }));

  test("母版和版式上也能加，两块编号不同；撤销一个字节不差", () =>
    Service.use(
      async deck => {
        const before = deck.text(DECK);
        const master = await deck.change(DECK, "add", { lang: "en", value: { kind: "rect" } });
        expect(master.body.change).toMatchObject({
          op: "add",
          file: DECK,
          lang: "en",
          block: expect.stringMatching(MADE),
        });
        const layout = await deck.change(DECK, "add", { layout: "空的", value: { kind: "tbox" } });
        expect(layout.body.change).toMatchObject({
          layout: "空的",
          block: expect.stringMatching(MADE),
        });
        const ids = [master, layout].map(done => done.body.change.block);
        expect(ids[0]).not.toBe(ids[1]);
        for (const lang of LANGS)
          expect([
            deck.blocks(DECK, lang).at(-1)!.id,
            deck.blocks(DECK, lang, "空的").map(b => b.id),
          ]).toEqual([ids[0], [ids[1]]]);
        await deck.post("/api/undo");
        await deck.post("/api/undo");
        expect(deck.text(DECK)).toBe(before);
      },
      dir => rewrite(dir, DECK, raw => (raw.layouts = { 空的: { zh: [], en: [] } })),
    ));

  test("隐藏的页缺一种语言：加在有的那种语言里，缺的那种不凭空补出来", () =>
    Service.use(
      async deck => {
        expect((await deck.change(SUMMARY, "add", { value: { kind: "rect" } })).status).toBe(200);
        expect(JSON.parse(deck.text(SUMMARY)).en).toBeUndefined();
        expect(
          (await deck.change(SUMMARY, "add", { lang: "en", value: { kind: "rect" } })).status,
        ).toBe(409);
      },
      dir =>
        rewrite(dir, SUMMARY, raw => {
          raw.hidden = true;
          delete raw.en;
        }),
    ));

  test("外面同时改了文件：改别的块，两边都留；也加了同一个 id，拒绝；加完又被改过，撤不了", () =>
    Service.use(async deck => {
      const rev = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (named(raw.zh.blocks, "c1-body").tbox = "外面改的"));
      const done = await deck.post("/api/edit", {
        file: SUMMARY,
        rev,
        lang: "zh",
        op: "add",
        id: "badge",
        value: { kind: "rect" },
      });
      expect(done.status).toBe(200);
      expect(deck.block(SUMMARY, "zh", "c1-body")!.tbox).toBe("外面改的");
      expect(deck.block(SUMMARY, "en", "badge")).toBeDefined();

      const later = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw =>
        raw.en.blocks.push({ id: "mine", tbox: "outside", bbox: [0, 0, 90, 20] }),
      );
      const clash = await deck.post("/api/edit", {
        file: SUMMARY,
        rev: later,
        lang: "zh",
        op: "add",
        id: "mine",
        value: { kind: "rect" },
      });
      expect(clash.status).toBe(409);
      expect(deck.block(SUMMARY, "zh", "mine")).toBeUndefined();
      expect(
        (
          await deck.post("/api/edit", {
            file: SUMMARY,
            rev: "000000000000",
            lang: "zh",
            op: "add",
            value: { kind: "rect" },
          })
        ).status,
      ).toBe(409);

      deck.outside(SUMMARY, raw => (named(raw.en.blocks, "badge").fill = "#accent2"));
      const now = deck.text(SUMMARY),
        undone = await deck.post("/api/undo");
      expect([undone.status, deck.text(SUMMARY)]).toEqual([409, now]);
      expect(undone.body.error).toContain("badge");
    }));

  test("改动历史里写着加了什么", () =>
    Service.use(async deck => {
      for (const value of [
        { kind: "tbox" },
        { kind: "circle" },
        { kind: "preset", name: "star5" },
        { kind: "line" },
        { kind: "table" },
        { kind: "image", src: "assets/logo.svg" },
      ])
        await deck.change(SUMMARY, "add", { value });
      const { body } = await deck.call("GET", "/api/changes"),
        ids = deck
          .blocks(SUMMARY, "zh")
          .slice(-6)
          .map(b => b.id);
      expect(body.changes.map((c: Record<string, unknown>) => [c.what, c.label, c.sync])).toEqual(
        ["加文字框", "加形状", "加形状", "加线", "加表格", "加图片"].map((what, k) => [
          what,
          `块 ${ids[k]}`,
          [],
        ]),
      );
      expect(body.gone).toEqual([]);
      expect(deck.text("review/changes.md")).toContain(`- [加文字框] zh 块 ${ids[0]}（编号 `);
    }));

  test("没保存时先预览：没写 id 的由服务起，回在 added 里；后面的改法接着用这个 id，文件不动", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      const first = await deck.post("/api/preview", {
        file: SUMMARY,
        ops: [
          { op: "layout", value: null },
          { op: "add", lang: "zh", value: { kind: "rect" } },
          { op: "add", lang: "zh", value: { kind: "tbox" } },
        ],
      });
      expect(first.body.added).toEqual([1, 2].map(at => ({ at, id: expect.stringMatching(MADE) })));
      const id = first.body.added[0].id;
      expect(first.body.added[1].id).not.toBe(id);
      const next = await deck.post("/api/preview", {
        file: SUMMARY,
        ops: [
          { op: "add", lang: "zh", id, value: { kind: "rect" } },
          { op: "bbox", lang: "zh", id, value: [10, 20, 30, 40] },
          { op: "text", lang: "zh", id, value: "只有中文" },
        ],
      });
      expect(next.body.failed).toBeNull();
      const [zh, en] = LANGS.map(lang => named(next.body.raw[lang].blocks, id));
      expect([zh!.bbox, en!.bbox, zh!.rect, en!.rect]).toEqual([
        [10, 20, 30, 40],
        [10, 20, 30, 40],
        "只有中文",
        "",
      ]);
      expect(next.body.secs[0]).toContain("只有中文");
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("写得不对的不收：没有的种类、多出来的键、不认识的预设形状、不成样子的框和行列数", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      const wrong = [
        null,
        "rect",
        { kind: "chart" },
        { kind: "group" },
        { kind: "tbox", corner_radius: 4 },
        { kind: "rect", corner_radius: -1 },
        { kind: "preset" },
        { kind: "preset", name: "star99" },
        { kind: "image" },
        { kind: "rect", bbox: [1, 2, 3] },
        { kind: "rect", bbox: [1, 2, -3, 4] },
        { kind: "table", rows: 0 },
        { kind: "table", cols: 2.5 },
        { kind: "table", rows: 1000 },
        { kind: "rect", rows: 2 },
      ];
      for (const value of wrong)
        expect([value, (await deck.change(SUMMARY, "add", { value })).status]).toEqual([
          value,
          400,
        ]);
      expect(
        (await deck.change(SUMMARY, "add", { lang: "fr", value: { kind: "rect" } })).status,
      ).toBe(400);
      expect(deck.text(SUMMARY)).toBe(before);
    }));
});

const CLI = join(REPO, "src", "forge", "cli.ts");

test("加完转成 PPTX：每一种都在，位置和形状对，没有「注意」", () =>
  Service.use(async deck => {
    const ids = new Map<string, string>();
    for (const value of EVERY)
      ids.set(value.kind, (await deck.change(SUMMARY, "add", { value })).body.change.block);
    await deck.change(SUMMARY, "text", { id: ids.get("tbox"), value: "新加的字" });
    for (const lang of LANGS) {
      const out = join(deck.dir, `${lang}.pptx`),
        done = spawn(
          [process.execPath, CLI, "pptx", deck.dir, "--lang", lang, "-o", out],
          deck.dir,
        );
      expect([done.code, done.err, done.out.includes("注意")]).toEqual([0, "", false]);
      const shapes = new Map(readPptx(out).slides[1]!.shapes.map(s => [s.name, s]));
      const of = (kind: string) => shapes.get(ids.get(kind)!)!;
      expect([...ids].filter(([, id]) => !shapes.has(id))).toEqual([]);
      expect(of("rect")).toMatchObject({
        kind: "sp",
        geom: "rect",
        x: 330,
        y: 220,
        w: 300,
        h: 100,
      });
      expect([of("circle").geom, of("preset").geom]).toEqual(["ellipse", "star5"]);
      expect(of("tbox").textbox).toBe(true);
      expect(of("tbox").text ?? "").toBe(lang === "zh" ? "新加的字" : "");
      expect([of("table").kind, of("image").kind, of("line").kind]).toEqual([
        "graphicFrame",
        "pic",
        "cxnSp",
      ]);
    }
  }));
