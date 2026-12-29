import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readPptx } from "../pptx.ts";
import { cleanUp, REPO, spawn } from "../harness.ts";
import { type Block, DECK, LANGS, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const COVER = "pages/01-cover.forge";
const NEXT = "pages/05-next.forge";
const put = (dir: string, id: string, touch: (b: Block, lang: string) => void) =>
  rewrite(dir, SUMMARY, raw => LANGS.forEach(lang => touch(named(raw[lang].blocks, id), lang)));

const CASES: [key: string, value: unknown, file: string, id: string, expected: Block][] = [
  ["font_size", 30, SUMMARY, "title", { st: "@title, 30pt" }],
  ["font_size", 10.5, STORES, "stores", { st: "@body, 10.5pt" }],
  ["alignment", "center", SUMMARY, "title", { alignment: "center" }],
  ["alignment", "right", STORES, "stores", { alignment: "right" }],
  ["line_spacing", 1.5, SUMMARY, "c1-body", { line_spacing: 1.5 }],
  ["line_spacing", "20pt", SUMMARY, "title", { line_spacing: "20pt" }],
  ["corner_radius", 16, SUMMARY, "c1", { corner_radius: 16 }],
  ["corner_radius", 8, COVER, "mark", { clip: { rect: "", corner_radius: 8 } }],
  ["opacity", 0.4, SUMMARY, "c1", { opacity: 0.4 }],
  ["opacity", 0.4, COVER, "mark", { opacity: 0.4 }],
  ["stroke", "#accent2", SUMMARY, "c1", { stroke: "#accent2" }],
  ["stroke", "#80accent2", SUMMARY, "title", { stroke: "#80accent2" }],
  ["line_width", 1.5, SUMMARY, "c1", { line_width: 1.5 }],
  ["dash", "dashed", SUMMARY, "c1", { dash: "dashed" }],
];

describe("改样式", () => {
  test("名单里的每一项：两种语言一起改，别的都不动；撤销一个字节不差，重做回来", () =>
    Service.use(async deck => {
      for (const [key, value, file, id, expected] of CASES) {
        const before = deck.text(file),
          was = LANGS.map(lang => deck.block(file, lang, id)!);
        const done = await deck.change(file, "set", { id, key, value });
        expect([key, id, done.status, done.body.error]).toEqual([key, id, 200, undefined]);
        LANGS.forEach((lang, k) =>
          expect(deck.block(file, lang, id)).toEqual({ ...was[k], ...expected }),
        );
        const after = deck.text(file);
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(deck.text(file)).toBe(before);
        expect((await deck.post("/api/redo")).status).toBe(200);
        expect(deck.text(file)).toBe(after);
      }
      expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
    }));

  test("母版上也能改", () =>
    Service.use(async deck => {
      expect(
        (await deck.change(DECK, "set", { id: "foot", key: "font_size", value: 8 })).status,
      ).toBe(200);
      for (const lang of LANGS) expect(deck.block(DECK, lang, "foot")!.st).toBe("@small, 8pt");
    }));

  test("两种语言原来不一样的，只改这一种", () =>
    Service.use(
      async deck => {
        await deck.change(SUMMARY, "set", { id: "c1", key: "opacity", value: 0.8 });
        expect(LANGS.map(l => deck.block(SUMMARY, l, "c1")!.opacity)).toEqual([0.8, 0.5]);
        await deck.change(SUMMARY, "set", { id: "c2", key: "opacity", value: 0.8 });
        expect(LANGS.map(l => deck.block(SUMMARY, l, "c2")!.opacity)).toEqual([0.8, 0.8]);
        await deck.change(SUMMARY, "set", { id: "title", key: "font_size", value: 30 });
        expect(LANGS.map(l => deck.block(SUMMARY, l, "title")!.st)).toEqual([
          "@title, 30pt",
          "@title, 20pt",
        ]);
        await deck.change(SUMMARY, "set", { id: "sub", key: "font_size", value: 30 });
        expect(LANGS.map(l => deck.block(SUMMARY, l, "sub")!.st)).toEqual([
          "@subtitle, 30pt",
          "30pt, #accent1",
        ]);
      },
      dir => {
        put(dir, "c1", (b, lang) => lang === "en" && (b.opacity = 0.5));
        put(dir, "c2", (b, lang) => lang === "en" && (b.opacity = 1));
        put(dir, "title", (b, lang) => lang === "en" && (b.st = "@title, 20pt"));
        put(dir, "sub", (b, lang) => lang === "en" && (b.st = "14pt, #accent1"));
      },
    ));

  test("字号只换 st 里字号那一段：样式名、颜色、粗细、字体都留着，换完一定是新字号管用", () =>
    Service.use(async deck => {
      const cases: [string | undefined, string][] = [
        [undefined, "30pt"],
        ["@title", "@title, 30pt"],
        ["@title, 36pt, #bg1", "@title, 30pt, #bg1"],
        ["36pt, @title", "@title, 30pt"],
        ["18pt, bold, #tx1", "30pt, bold, #tx1"],
        ["#accent1, lt:Arial, ea:Noto Sans SC", "30pt, #accent1, lt:Arial, ea:Noto Sans SC"],
      ];
      for (const [st, expected] of cases) {
        put(deck.dir, "title", b => (st === undefined ? delete b.st : (b.st = st)));
        expect(
          (await deck.change(SUMMARY, "set", { id: "title", key: "font_size", value: 30 })).status,
        ).toBe(200);
        expect([st, deck.block(SUMMARY, "zh", "title")!.st]).toEqual([st, expected]);
      }
      const same = await deck.change(SUMMARY, "set", { id: "sub", key: "font_size", value: 14 });
      expect([same.status, same.body.change]).toEqual([200, null]);
    }));

  test("一块里有几种字号：整块都变成新字号，每段字自己的颜色、粗细、样式留着；对齐和行距也是整块", () =>
    Service.use(
      async deck => {
        const before = deck.text(SUMMARY);
        await deck.change(SUMMARY, "set", { id: "c1-body", key: "font_size", value: 30 });
        await deck.change(SUMMARY, "set", { id: "c1-body", key: "alignment", value: "left" });
        await deck.change(SUMMARY, "set", { id: "c1-body", key: "line_spacing", value: 1 });
        for (const lang of LANGS)
          expect(deck.block(SUMMARY, lang, "c1-body")).toMatchObject({
            st: "@body, 30pt",
            alignment: "left",
            line_spacing: 1,
            tbox: [
              {
                runs: [
                  { text: "一", st: "@label, 30pt" },
                  { text: "二", st: "bold, #accent2" },
                  { text: "三" },
                ],
              },
              { text: "四", st: "#tx2", list: "ul" },
            ],
          });
        expect(deck.block(SUMMARY, "zh", "c1-body")!.tbox[1]).toEqual({
          text: "四",
          st: "#tx2",
          list: "ul",
        });
        const out = join(deck.dir, "out.pptx");
        expect(
          spawn(
            [
              process.execPath,
              join(REPO, "src", "forge", "cli.ts"),
              "pptx",
              deck.dir,
              "--lang",
              "zh",
              "-o",
              out,
            ],
            deck.dir,
          ).code,
        ).toBe(0);
        const drawn = readPptx(out).slides[1]!.shapes.find(s => s.name === "c1-body")!;
        expect(drawn.paras!.flatMap(p => p.runs.map(r => r.sz))).toEqual([
          "3000",
          "3000",
          "3000",
          "3000",
        ]);
        for (let k = 0; k < 3; k++) expect((await deck.post("/api/undo")).status).toBe(200);
        expect(deck.text(SUMMARY)).toBe(before);
      },
      dir =>
        put(
          dir,
          "c1-body",
          b =>
            (b.tbox = [
              {
                runs: [
                  { text: "一", st: "@label" },
                  { text: "二", st: "20pt, bold, #accent2" },
                  { text: "三", st: "8pt" },
                ],
                alignment: "right",
              },
              { text: "四", st: "9pt, #tx2", list: "ul", line_spacing: 2 },
            ]),
        ),
    ));

  test("表格改字号：表头那一行自己的写法留着，每一格都是新字号", () =>
    Service.use(
      async deck => {
        await deck.change(STORES, "set", { id: "stores", key: "font_size", value: 16 });
        const { st, table } = deck.block(STORES, "en", "stores")!;
        expect([st, table[0].st, table[0].tr[1]]).toEqual([
          "@body, 16pt",
          "bold, #bg1",
          { text: "New stores", st: "@small, 16pt" },
        ]);
      },
      dir =>
        rewrite(dir, STORES, raw =>
          LANGS.forEach(
            l =>
              (named(raw[l].blocks, "stores").table[0].tr[1] = {
                text: "New stores",
                st: "@small",
              }),
          ),
        ),
    ));

  test("边线写 null 是不要边线，虚实写 solid 是实线；本来就没有的不记一条空改动", () =>
    Service.use(async deck => {
      for (const [key, value] of [
        ["stroke", null],
        ["dash", "solid"],
        ["opacity", 1],
        ["corner_radius", 0],
      ])
        expect([
          key,
          (await deck.change(SUMMARY, "set", { id: "c1", key, value })).body.change,
        ]).toEqual([key, null]);
      await deck.change(SUMMARY, "set", { id: "c1", key: "stroke", value: "#accent2" });
      await deck.change(SUMMARY, "set", { id: "c1", key: "dash", value: "dotted" });
      await deck.change(SUMMARY, "set", { id: "c1", key: "stroke", value: null });
      await deck.change(SUMMARY, "set", { id: "c1", key: "dash", value: "solid" });
      expect(deck.block(SUMMARY, "en", "c1")).toMatchObject({ stroke: "none", dash: "solid" });
    }));

  test("转成 PPTX：圆角、透明度、边线颜色粗细虚实都在；去掉的就没有", () =>
    Service.use(async deck => {
      for (const [key, value] of [
        ["corner_radius", 30],
        ["opacity", 0.5],
        ["stroke", "#FF0000"],
        ["line_width", 3],
        ["dash", "dashed"],
      ])
        await deck.change(SUMMARY, "set", { id: "c1", key, value });
      for (const [key, value] of [
        ["stroke", "#FF0000"],
        ["stroke", null],
      ])
        await deck.change(SUMMARY, "set", { id: "c2", key, value });
      const out = join(deck.dir, "out.pptx"),
        done = spawn(
          [
            process.execPath,
            join(REPO, "src", "forge", "cli.ts"),
            "pptx",
            deck.dir,
            "--lang",
            "en",
            "-o",
            out,
          ],
          deck.dir,
        );
      expect([done.code, done.err, done.out.includes("注意")]).toEqual([0, "", false]);
      const { shapes } = readPptx(out).slides[1]!,
        [c1, c2] = ["c1", "c2"].map(id => shapes.find(s => s.name === id)!);
      expect(c1).toMatchObject({ geom: "roundRect", adj: { adj: 11029 } });
      expect(c1!.line![0]).toBe(3);
      expect(JSON.stringify([c1!.fill, c1!.line![1]])).toContain("FF0000");
      expect(c2!.line).toEqual([null, null]);
      const { body } = await deck.post("/api/preview", { file: SUMMARY, ops: [] });
      expect(/data-id="c1"[^]*?<\/svg>/.exec(body.secs[1])![0]).toMatch(
        /rgba\(255,\s*0,\s*0,\s*0\.5\)[^>]*stroke-dasharray/,
      );
    }));

  test("外面同时改了这一块：拒绝，外面的留着；改完又被改过，撤不了", () =>
    Service.use(async deck => {
      const rev = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (named(raw.en.blocks, "c1").opacity = 0.3));
      const now = deck.text(SUMMARY);
      const done = await deck.post("/api/edit", {
        file: SUMMARY,
        rev,
        lang: "zh",
        id: "c1",
        op: "set",
        key: "opacity",
        value: 0.9,
      });
      expect(done.status).toBe(409);
      expect(done.body.error).toBe(
        `${SUMMARY} 的 en 里的块 c1 在外面改过了，没写。等页面换上新内容再改`,
      );
      expect(deck.text(SUMMARY)).toBe(now);
      expect(
        (
          await deck.post("/api/edit", {
            file: SUMMARY,
            rev,
            lang: "zh",
            id: "c2",
            op: "set",
            key: "opacity",
            value: 0.9,
          })
        ).status,
      ).toBe(200);
      expect(deck.block(SUMMARY, "en", "c1")!.opacity).toBe(0.3);
      deck.outside(SUMMARY, raw => (named(raw.en.blocks, "c2").opacity = 0.1));
      const later = deck.text(SUMMARY);
      expect((await deck.post("/api/undo")).status).toBe(409);
      expect(deck.text(SUMMARY)).toBe(later);
    }));

  test("改动历史写着改了哪一项；同一项接着改并成一条，换一项另记一条", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      const first = await deck.change(SUMMARY, "set", { id: "title", key: "font_size", value: 30 });
      const second = await deck.change(SUMMARY, "set", {
        id: "title",
        key: "font_size",
        value: 31,
        join: first.body.change.id,
      });
      expect(second.body.change.id).toBe(first.body.change.id);
      await deck.change(SUMMARY, "set", {
        id: "title",
        key: "alignment",
        value: "center",
        join: second.body.change.id,
      });
      for (const [key, value] of [
        ["corner_radius", 4],
        ["opacity", 0.4],
        ["stroke", "#accent2"],
        ["line_width", 2],
        ["dash", "dotted"],
      ])
        await deck.change(SUMMARY, "set", { id: "c1", key, value });
      await deck.change(SUMMARY, "set", { id: "c1-body", key: "line_spacing", value: 2 });
      const { body } = await deck.call("GET", "/api/changes");
      expect(body.changes.map((c: Record<string, unknown>) => c.what)).toEqual([
        "改字号",
        "改对齐",
        "改圆角",
        "改透明度",
        "改边线颜色",
        "改边线粗细",
        "改虚实",
        "改行距",
      ]);
      expect(body.changes[0]).toMatchObject({ label: "块 title", sync: [] });
      for (let k = 0; k < 8; k++) await deck.post("/api/undo");
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("这种块没有的样式不收（409），名单外的项和不成样子的值不收（400），文件不动", () =>
    Service.use(async deck => {
      const before = [SUMMARY, STORES, COVER, NEXT].map(f => deck.text(f));
      const status = async (file: string, id: string, key: unknown, value: unknown) => [
        id,
        key,
        value,
        (await deck.change(file, "set", { id, key, value })).status,
      ];
      for (const [file, id, key, value] of [
        [SUMMARY, "title", "corner_radius", 4],
        [STORES, "stores", "opacity", 0.5],
        [STORES, "stores", "line_width", 1],
        [COVER, "mark", "font_size", 12],
        [COVER, "mark", "stroke", "#accent1"],
      ] as const) {
        expect(await status(file, id, key, value)).toEqual([id, key, value, 409]);
      }
      const wrong: [unknown, unknown][] = [
        ["fill", "#accent1"],
        ["st", "36pt"],
        [undefined, 1],
        ["toString", 1],
        ["font_size", 0],
        ["font_size", "30"],
        ["font_size", null],
        ["alignment", "middle"],
        ["opacity", 1.2],
        ["opacity", null],
        ["corner_radius", -1],
        ["stroke", "red"],
        ["stroke", "none"],
        ["stroke", ""],
        ["line_width", 0],
        ["dash", "wavy"],
        ["line_spacing", 0],
        ["line_spacing", "20px"],
      ];
      for (const [key, value] of wrong)
        expect(await status(SUMMARY, "c1", key, value)).toEqual(["c1", key, value, 400]);
      expect([SUMMARY, STORES, COVER, NEXT].map(f => deck.text(f))).toEqual(before);
    }));

  test("线能改颜色、粗细、虚实；没有颜色的线谁也看不见，不收", () =>
    Service.use(async deck => {
      const id = (await deck.change(SUMMARY, "add", { value: { kind: "line" } })).body.change.block;
      for (const [key, value] of [
        ["stroke", "#accent2"],
        ["line_width", 4],
        ["dash", "dotted"],
        ["opacity", 0.5],
      ])
        expect((await deck.change(SUMMARY, "set", { id, key, value })).status).toBe(200);
      expect(deck.block(SUMMARY, "en", id)).toMatchObject({
        stroke: "#accent2",
        line_width: 4,
        dash: "dotted",
        opacity: 0.5,
      });
      expect((await deck.change(SUMMARY, "set", { id, key: "stroke", value: null })).status).toBe(
        409,
      );
    }));

  test("图片已经裁成圆的，不能再改圆角；裁过一块的，圆角加在裁的那块上", () =>
    Service.use(
      async deck => {
        expect(
          (await deck.change(COVER, "set", { id: "mark", key: "corner_radius", value: 8 })).status,
        ).toBe(409);
        rewrite(deck.dir, COVER, raw =>
          LANGS.forEach(
            l => (named(raw[l].blocks, "mark").clip = { rect: "", bbox: [60, 70, 40, 40] }),
          ),
        );
        expect(
          (await deck.change(COVER, "set", { id: "mark", key: "corner_radius", value: 8 })).status,
        ).toBe(200);
        expect(deck.block(COVER, "en", "mark")!.clip).toEqual({
          rect: "",
          bbox: [60, 70, 40, 40],
          corner_radius: 8,
        });
      },
      dir =>
        rewrite(dir, COVER, raw =>
          LANGS.forEach(l => (named(raw[l].blocks, "mark").clip = { circle: "" })),
        ),
    ));
});
