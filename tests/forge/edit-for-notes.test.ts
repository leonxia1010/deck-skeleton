import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatForge } from "../../src/forge/format.ts";
import { cleanUp } from "../harness.ts";
import { type Block, DECK, LANGS, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const COVER = "pages/01-cover.forge";
const SALES = "pages/04-sales.forge";
const NEXT = "pages/05-next.forge";
const notes = (deck: Service, file: string, lang: string): Block[] | undefined =>
  JSON.parse(deck.text(file))[lang].notes;
const fors = (deck: Service, file: string, id: string) =>
  LANGS.map(lang => deck.block(file, lang, id)?.for);
const pageFor = (deck: Service, file: string) => JSON.parse(deck.text(file)).for;
const changes = async (deck: Service) =>
  (await deck.call("GET", "/api/changes")).body.changes as Block[];
const page = async (deck: Service, file: string) =>
  (await deck.call("GET", `/api/page?file=${file}`)).body;
const alone = (dir: string, files: string[], who: string[]) =>
  files.forEach(file => rewrite(dir, file, raw => (raw.for = who)));
const grouped = (dir: string) =>
  rewrite(dir, SUMMARY, raw =>
    LANGS.forEach(lang => {
      const { blocks } = raw[lang],
        inside = (b: Block) => b.id.startsWith("c1");
      raw[lang].blocks = [
        ...blocks.filter((b: Block) => !inside(b)),
        { id: "card", group: blocks.filter(inside) },
      ];
    }),
  );

describe("标给谁看", () => {
  test("标一样东西：两种语言一起标，标「都能看」和单独撤掉都一个字节不差地回到标之前", () =>
    Service.use(async deck => {
      const before = deck.text(SUMMARY);
      const done = await deck.change(SUMMARY, "for", { id: "c1", value: ["internal"] });
      expect([done.status, done.body.error, fors(deck, SUMMARY, "c1")]).toEqual([
        200,
        undefined,
        [["internal"], ["internal"]],
      ]);
      expect(
        (await page(deck, SUMMARY)).secs.every((html: string) =>
          /data-id="c1"[^>]*data-for="internal"|data-for="internal"[^>]*data-id="c1"/.test(html),
        ),
      ).toBe(true);
      expect(await changes(deck)).toMatchObject([{ what: "只给对内看", label: "块 c1", sync: [] }]);
      expect((await deck.post("/api/undo", { id: done.body.change.id })).status).toBe(200);
      expect(deck.text(SUMMARY)).toBe(before);
      await deck.change(SUMMARY, "for", { id: "c1", value: ["external"] });
      await deck.change(SUMMARY, "for", { id: "c1", value: null });
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("标整页：写在页上，撤销重做、标「都能看」都回得去", () =>
    Service.use(async deck => {
      const before = deck.text(STORES);
      expect((await deck.change(STORES, "page-for", { value: ["external"] })).status).toBe(200);
      expect(pageFor(deck, STORES)).toEqual(["external"]);
      expect(
        (await page(deck, STORES)).secs.every((html: string) =>
          html.includes('data-page-for="external"'),
        ),
      ).toBe(true);
      expect(await changes(deck)).toMatchObject([{ what: "只给对外看", label: "整页", sync: [] }]);
      await deck.post("/api/undo");
      expect(deck.text(STORES)).toBe(before);
      await deck.post("/api/redo");
      expect(pageFor(deck, STORES)).toEqual(["external"]);
      await deck.change(STORES, "page-for", { value: null });
      expect(deck.text(STORES)).toBe(before);
    }));

  test("里外标成两类人，两个方向都不让，文件没动；讲稿标的不算", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "for", { id: "c1-body", value: ["internal"] });
      const inner = deck.text(SUMMARY);
      const outside = await deck.change(SUMMARY, "for", { id: "card", value: ["external"] }),
        whole = await deck.change(SUMMARY, "page-for", { value: ["external"] });
      expect([outside.status, outside.body.error]).toEqual([
        409,
        "里面已经有只给别的类人看的内容，外面不能再只给对外，标了那段内容哪个版本都看不到",
      ]);
      expect([whole.status, whole.body.error]).toEqual([
        409,
        "summary 这一页里面已经有只给别的类人看的内容，整页不能再只给对外，标了那段内容哪个版本都看不到",
      ]);
      expect(deck.text(SUMMARY)).toBe(inner);
      expect((await deck.change(SUMMARY, "page-for", { value: ["internal"] })).status).toBe(200);
      const inside = await deck.change(SUMMARY, "for", { id: "title", value: ["external"] });
      expect([inside.status, inside.body.error]).toEqual([
        409,
        "外面一层已经只给对内看，里面不能再标给另一类人，标了哪个版本都看不到",
      ]);
      await deck.change(STORES, "notes", {
        value: [{ text: "只有自己人知道", for: ["internal"] }],
      });
      expect((await deck.change(STORES, "page-for", { value: ["external"] })).status).toBe(200);
    }, grouped));

  test("单独撤掉一条，撤完里外对不上的不让撤", () =>
    Service.use(async deck => {
      const marked = (await deck.change(SUMMARY, "for", { id: "c1", value: ["internal"] })).body
        .change.id;
      const cleared = (await deck.change(SUMMARY, "for", { id: "c1", value: null, join: marked }))
        .body.change;
      expect(cleared.steps).toEqual([]);
      await deck.change(SUMMARY, "for", { id: "c1", value: ["internal"] });
      const freed = (await deck.change(SUMMARY, "for", { id: "c1", value: null })).body.change.id;
      await deck.change(SUMMARY, "page-for", { value: ["external"] });
      const now = deck.text(SUMMARY),
        back = await deck.post("/api/undo", { id: freed });
      expect([back.status, back.body.error, deck.text(SUMMARY)]).toEqual([
        409,
        "撤销以后有的内容哪个版本都看不到，没撤销。先把里面或外面标的那一处改掉",
        now,
      ]);
    }));

  test("把某一种版本的页全标没，不让；单独撤掉「取消隐藏」会让它一页不剩，也不让", () =>
    Service.use(
      async deck => {
        const shown = (await deck.change(COVER, "page-show", {})).body.change.id;
        expect((await deck.change(SUMMARY, "page-for", { value: ["internal"] })).status).toBe(200);
        const last = await deck.change(COVER, "page-for", { value: ["internal"] }),
          back = await deck.post("/api/undo", { id: shown });
        const said = "这样「对外」就一页都不剩了，没做";
        expect([last.status, last.body.error, back.status, back.body.error]).toEqual([
          409,
          said,
          409,
          said,
        ]);
      },
      dir => {
        alone(dir, [STORES, SALES, NEXT], ["internal"]);
        rewrite(dir, COVER, raw => (raw.hidden = true));
      },
    ));

  test("母版的东西、另一种语言里没有的东西、不认识的一类人都不让标，说了原因", () =>
    Service.use(
      async deck => {
        const why = async (file: string, op: string, more: Record<string, unknown>) => {
          const { status, body } = await deck.change(file, op, more);
          return [status, body.error];
        };
        expect(await why(DECK, "for", { id: "foot", value: ["internal"] })).toEqual([
          409,
          "母版里的东西不分版本，每一版都一样",
        ]);
        expect(await why(SUMMARY, "for", { id: "c1", value: ["internal"] })).toEqual([
          409,
          "英文页对不上这一块，两种语言要一起标，写一条批注让 AI 标",
        ]);
        expect(await why(SUMMARY, "for", { id: "title", value: ["partner"] })).toEqual([
          409,
          "不认识这一类人，按 deck.json 里的版本写",
        ]);
        expect((await why(SUMMARY, "for", { id: "title", value: [] }))[0]).toBe(400);
        expect(fors(deck, SUMMARY, "c1")).toEqual([undefined, undefined]);
      },
      dir =>
        rewrite(
          dir,
          SUMMARY,
          raw => (raw.en.blocks = raw.en.blocks.filter((b: Block) => b.id !== "c1")),
        ),
    ));

  test("自己加的第三类人也能标，名字用那一版的名字", () =>
    Service.use(
      async deck => {
        await deck.change(SUMMARY, "for", { id: "c1", value: ["partner"] });
        expect([fors(deck, SUMMARY, "c1")[0], (await changes(deck))[0]!.what]).toEqual([
          ["partner"],
          "只给合作方看",
        ]);
      },
      dir => {
        const path = join(dir, "deck.json"),
          config = JSON.parse(readFileSync(path, "utf8"));
        config.versions = {
          internal: { name: { zh: "对内" }, audience: "internal", notes: "internal" },
          external: { name: { zh: "对外" }, audience: "external", notes: false },
          partner: { name: { zh: "合作方" }, audience: "partner", notes: false },
        };
        writeFileSync(path, JSON.stringify(config));
      },
    ));

  test("几个版本是同一类人，叫法把这几个版本都写上，不看谁写在前面", () =>
    Service.use(
      async deck => {
        expect(
          (await deck.change(SUMMARY, "for", { id: "c1", value: ["external"] })).body.change.what,
        ).toBe("只给讲者、对外看");
        expect(
          (await deck.change(STORES, "page-for", { value: ["external"] })).body.change.what,
        ).toBe("只给讲者、对外看");
        expect(
          (await deck.change(SUMMARY, "for", { id: "c1", value: ["internal"] })).body.change.what,
        ).toBe("只给对内看");
      },
      dir => {
        const path = join(dir, "deck.json"),
          config = JSON.parse(readFileSync(path, "utf8"));
        config.versions = {
          internal: { name: { zh: "对内" }, audience: "internal", notes: "internal" },
          presenter: { name: { zh: "讲者" }, audience: "external", notes: "internal" },
          external: { name: { zh: "对外" }, audience: "external", notes: false },
        };
        writeFileSync(path, JSON.stringify(config));
      },
    ));

  test("AI 同时改了同一页的别处，标上去的和 AI 改的都在；AI 改了整页给谁看，不盖掉", () =>
    Service.use(async deck => {
      const rev = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (named(raw.zh.blocks, "title").tbox = "AI 改的标题"));
      expect(
        (
          await deck.post("/api/edit", {
            file: SUMMARY,
            rev,
            lang: "zh",
            id: "c1",
            op: "for",
            value: ["internal"],
          })
        ).status,
      ).toBe(200);
      expect([fors(deck, SUMMARY, "c1")[0], deck.block(SUMMARY, "zh", "title")!.tbox]).toEqual([
        ["internal"],
        "AI 改的标题",
      ]);
      const then = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (raw.for = ["internal"]));
      const late = await deck.post("/api/edit", {
        file: SUMMARY,
        rev: then,
        op: "page-for",
        value: null,
      });
      expect([late.status, late.body.error, pageFor(deck, SUMMARY)]).toEqual([
        409,
        `${SUMMARY} 的「给谁看」在外面改过了，没写。等页面换上新内容再改`,
        ["internal"],
      ]);
    }));
});

describe("撤回来逐字相同", () => {
  const reordered = (raw: Block, turn: (raw: Block) => Block) => {
    const next = turn({ ...raw });
    for (const key of Object.keys(raw)) delete raw[key];
    Object.assign(raw, next);
  };
  const cases: [string, (raw: Block) => void, (deck: Service) => Promise<unknown>][] = [
    [
      "页的 for 写在中间，改成都能看",
      raw => reordered(raw, ({ zh, ...rest }) => ({ ...rest, for: ["internal"], zh })),
      deck => deck.change(SUMMARY, "page-for", { value: null }),
    ],
    [
      "页的 hidden 写在中间，取消隐藏",
      raw => reordered(raw, ({ zh, ...rest }) => ({ ...rest, hidden: true, zh })),
      deck => deck.change(SUMMARY, "page-show", {}),
    ],
    [
      "页的 layout 写在最后，改成不用版式",
      raw => reordered(raw, rest => ({ ...rest, layout: "封底" })),
      deck => deck.change(SUMMARY, "layout", { value: null }),
    ],
    [
      "块的 for 写在 id 后面，改成都能看",
      raw =>
        LANGS.forEach(lang =>
          reordered(raw[lang].blocks[0], ({ id, ...rest }) => ({ id, for: ["internal"], ...rest })),
        ),
      deck => deck.change(SUMMARY, "for", { id: "title", value: null }),
    ],
    [
      "讲稿写在 blocks 前面，删光",
      raw => reordered(raw.zh, ({ title, blocks }) => ({ title, notes: [{ text: "甲" }], blocks })),
      deck => deck.change(SUMMARY, "notes", { value: [] }),
    ],
  ];
  test.each(cases)("%s", (_, prepare, turn) =>
    Service.use(
      async deck => {
        const before = deck.text(SUMMARY);
        await turn(deck);
        expect(deck.text(SUMMARY)).not.toBe(before);
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(deck.text(SUMMARY)).toBe(before);
      },
      dir => {
        rewrite(dir, DECK, raw => void (raw.layouts = { 封底: { zh: [], en: [] } }));
        const path = join(dir, SUMMARY),
          raw = JSON.parse(readFileSync(path, "utf8"));
        prepare(raw);
        writeFileSync(path, formatForge(raw));
      },
    ),
  );

  test("全程在页面上点：隐藏、标整页、取消隐藏、再改成都能看和换一类人（合成一步），一步步撤，每一步都逐字相同", () =>
    Service.use(async deck => {
      const past: string[] = [],
        step = async (op: string, more: object = {}) => {
          past.push(deck.text(SUMMARY));
          return (await deck.change(SUMMARY, op, { ...more })).body.change.id as string;
        };
      await step("page-hide");
      await step("page-for", { value: ["internal"] });
      await step("page-show");
      await step("page-hide");
      const join = await step("page-for", { value: null });
      await deck.change(SUMMARY, "page-for", { value: ["external"], join });
      while (past.length) {
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(deck.text(SUMMARY)).toBe(past.pop()!);
      }
    }));
});

describe("改讲稿", () => {
  test("改一条、从没有到有、清空，三种都对，只动讲稿，撤销一个字节不差", () =>
    Service.use(async deck => {
      const cases: [string, string, { text: string; for?: string[] }[]][] = [
        [SUMMARY, "zh", [{ text: "第一条" }, { text: "只给自己人的一条", for: ["internal"] }]],
        [
          SUMMARY,
          "zh",
          [{ text: "第一条改过了" }, { text: "只给自己人的一条", for: ["internal"] }],
        ],
        [SUMMARY, "zh", []],
        [STORES, "en", [{ text: "From nothing" }]],
      ];
      rewrite(deck.dir, STORES, raw => void delete raw.en.notes);
      for (const [file, lang, value] of cases) {
        const before = deck.text(file),
          { [lang]: was, ...rest } = JSON.parse(before);
        const done = await deck.change(file, "notes", { lang, value });
        expect([done.status, done.body.error]).toEqual([200, undefined]);
        const { [lang]: now, ...others } = JSON.parse(deck.text(file));
        expect([others, { ...now, notes: undefined }]).toEqual([
          rest,
          { ...was, notes: undefined },
        ]);
        expect(notes(deck, file, lang)).toEqual(value.length ? value : undefined);
        const after = deck.text(file);
        await deck.post("/api/undo");
        expect(deck.text(file)).toBe(before);
        await deck.post("/api/redo");
        expect(deck.text(file)).toBe(after);
      }
    }));

  test("改动历史只列改到的那一条，记着等另一种语言同步；AI 读的清单里也有", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "notes", {
        value: [{ text: "甲" }, { text: "乙" }, { text: "丙" }],
      });
      await deck.change(SUMMARY, "notes", {
        value: [{ text: "甲" }, { text: "乙二" }, { text: "丙" }],
      });
      await deck.change(SUMMARY, "notes", {
        value: [{ text: "甲" }, { text: "乙二", for: ["internal"] }, { text: "丙" }],
      });
      const [, words, mark] = await changes(deck);
      expect(words).toMatchObject({
        what: "改讲稿",
        old: "乙",
        new: "乙二",
        label: "",
        lang: "zh",
        sync: ["en"],
      });
      expect(mark).toMatchObject({ what: "只给对内看", label: "讲稿「乙二」", sync: ["en"] });
      const list = readFileSync(join(deck.dir, "review", "changes.md"), "utf8");
      expect(list).toContain("[改讲稿] zh「乙」→「乙二」（待同步：en，");
    }));

  test("单独撤一条讲稿的标记，按内容认出是哪一条：前面插过、后面删过，去掉的还是它的；字又改过就认不出，不撤，说原因", () =>
    Service.use(async deck => {
      const mine = { for: ["internal"] },
        write = async (...value: Block[]) =>
          (await deck.change(SUMMARY, "notes", { value })).body.change.id as string;
      await write({ text: "甲" }, { text: "乙" });
      const marked = await write({ text: "甲", ...mine }, { text: "乙" });
      await write({ text: "底价三百万", ...mine }, { text: "甲", ...mine });
      expect((await deck.post("/api/undo", { id: marked })).status).toBe(200);
      expect(notes(deck, SUMMARY, "zh")).toEqual([{ text: "底价三百万", ...mine }, { text: "甲" }]);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect(notes(deck, SUMMARY, "zh")).toEqual([
        { text: "底价三百万", ...mine },
        { text: "甲", ...mine },
      ]);
      await write({ text: "甲换了说法", ...mine }, { text: "底价三百万", ...mine });
      const now = deck.text(SUMMARY),
        back = await deck.post("/api/undo", { id: marked });
      expect([back.status, back.body.error, deck.text(SUMMARY)]).toEqual([
        409,
        `${SUMMARY} 的讲稿 在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条`,
        now,
      ]);
    }));

  test("AI 同时改了页上的块，两边都在；AI 同时改了讲稿，不盖掉，说了原因", () =>
    Service.use(async deck => {
      const rev = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (named(raw.zh.blocks, "title").tbox = "AI 改的标题"));
      expect(
        (
          await deck.post("/api/edit", {
            file: SUMMARY,
            rev,
            lang: "zh",
            op: "notes",
            value: [{ text: "我写的" }],
          })
        ).status,
      ).toBe(200);
      expect([notes(deck, SUMMARY, "zh"), deck.block(SUMMARY, "zh", "title")!.tbox]).toEqual([
        [{ text: "我写的" }],
        "AI 改的标题",
      ]);
      const then = await deck.rev(SUMMARY);
      deck.outside(SUMMARY, raw => (raw.zh.notes = [{ text: "AI 写的" }]));
      const late = await deck.post("/api/edit", {
        file: SUMMARY,
        rev: then,
        lang: "zh",
        op: "notes",
        value: [{ text: "我又写的" }],
      });
      expect([late.status, late.body.error, notes(deck, SUMMARY, "zh")]).toEqual([
        409,
        `${SUMMARY} 的讲稿在外面改过了，没写。等页面换上新内容再改`,
        [{ text: "AI 写的" }],
      ]);
    }));

  test("讲稿标给没有版本带着看的一类人，不让；文件里本来就有的这种标记，改别的条时原样留着", () =>
    Service.use(
      async deck => {
        const kept = { text: "写给客户的", for: ["external"] };
        const refused = await deck.change(STORES, "notes", {
          value: [{ text: "一条", for: ["external"] }],
        });
        expect([refused.status, refused.body.error]).toEqual([
          409,
          "没有哪个版本带着只给对外看的讲稿，标了哪个版本都看不到",
        ]);
        expect(
          (await deck.change(SUMMARY, "notes", { value: [{ text: "改过" }, kept] })).status,
        ).toBe(200);
        expect(notes(deck, SUMMARY, "zh")).toEqual([{ text: "改过" }, kept]);
        expect((await deck.change(SUMMARY, "notes", { value: [{ text: "  " }] })).status).toBe(400);
      },
      dir =>
        rewrite(
          dir,
          SUMMARY,
          raw => (raw.zh.notes = [{ text: "原来" }, { text: "写给客户的", for: ["external"] }]),
        ),
    ));
});
