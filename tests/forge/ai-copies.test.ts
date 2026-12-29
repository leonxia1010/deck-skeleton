import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, REPO, spawn } from "../harness.ts";
import { DECK, ownRepo, Service, STORES } from "./service.ts";

afterAll(cleanUp);

type Block = Record<string, any>;
type Where = { file: string; id: string; layout?: string };
type Copy = {
  what: string;
  from: Where;
  to: Where;
  called: string;
  make: (deck: Service) => Promise<unknown>;
};

const CLI = join(REPO, "src", "forge", "cli.ts"),
  ENV = { ...process.env, CHROME: join(REPO, "tests", "fake-browser.ts") },
  LONG = 60_000,
  TWIN = "pages/04-stores-2.forge",
  SECOND = "pages/stores~2.forge",
  NEXT = "pages/05-next.forge",
  LANGS = ["zh", "en"],
  WROTE = "机器写的一句",
  MIXED = "机器写的一句 用户加的一段";

const stands = (...places: string[]) =>
  `撤销没动你复制出来的 ${places.length} 处，里面还有 AI 改的：${places.join("、")}`;
const layer = (id: string, words: string) => ({
  zh: [{ id, tbox: words, bbox: [40, 40, 300, 40], st: "14pt, #tx1" }],
  en: [],
});
const deckWith = (dir: string) => {
  ownRepo(dir);
  const write = (file: string, change: (raw: Block) => void) => {
    const raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    change(raw);
    writeFileSync(join(dir, file), JSON.stringify(raw, null, 2) + "\n");
  };
  write(DECK, raw => (raw.layouts = { 旧版: layer("tip", "原来的字"), 新的: layer("top", "上") }));
  write(STORES, raw => (raw.layout = "旧版"));
};

async function ok(reply: Promise<{ status: number; body: Block }>): Promise<Block> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
async function taken(deck: Service, page = "stores", by = "AI"): Promise<string> {
  const id = `m-${page}`,
    msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "改一下" }],
    { state, rev } = (await deck.call("GET", "/api/review")).body;
  const pages = {
    ...state?.pages,
    [page]: { marks: [{ id, kind: "page", lang: "zh", quote: "", msgs }] },
  };
  await ok(
    deck.call("PUT", "/api/review", {
      state: { v: 2, deck: "", all: [], choices: {}, pages },
      md: "# 批注\n",
      rev,
    }),
  );
  const { ask } = await ok(deck.post("/api/ask", { id, msgs }));
  const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", by, deck.dir], {
    cwd: deck.dir,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: ENV,
  });
  expect(await new Response(proc.stdout).text()).toContain(ask.id);
  expect(await proc.exited).toBe(0);
  return ask.id;
}
function reply(deck: Service, ask: string): string[] {
  const run = spawn([process.execPath, CLI, "reply", ask, "改好了", deck.dir], deck.dir, ENV);
  expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: "" });
  return run.out
    .split("\n")
    .filter(line => line.startsWith("  - "))
    .map(line => line.slice(4));
}
const listed = async (deck: Service, page: string) => {
  const { body } = await deck.call("GET", "/api/edit");
  return (body.pages as string[]).find(f => f.endsWith(`-${page}.forge`))!;
};
const undoAsk = (deck: Service, ask: string) => ok(deck.post("/api/undo", { ask }));
const at = (deck: Service, { file, id, layout }: Where, lang = "zh") =>
  deck.block(file, lang, id, layout);
const words = (deck: Service, where: Where) => at(deck, where)?.tbox;
const change = (deck: Service, { file, ...where }: Where, op: string, more: Block) =>
  ok(deck.change(file, op, { ...where, ...more }));
const ai = (deck: Service, { file, id, layout }: Where, edit: (block: Block) => void) =>
  deck.outside(file, raw =>
    edit(
      (layout === undefined ? raw.zh.blocks : raw.layouts[layout].zh).find(
        (b: Block) => b.id === id,
      ),
    ),
  );
const everything = (deck: Service) =>
  Object.fromEntries(
    [DECK, ...readdirSync(join(deck.dir, "pages")).map(f => `pages/${f}`)].map(f => [
      f,
      JSON.parse(deck.text(f)),
    ]),
  );
const doneAt = (deck: Service, ask: string) =>
  join(deck.dir, "review", "ai", "done", `${ask}.json`);
const redone = (deck: Service, ask: string, edit: (done: Block) => void) => {
  const done = JSON.parse(readFileSync(doneAt(deck, ask), "utf8"));
  edit(done);
  writeFileSync(doneAt(deck, ask), JSON.stringify(done));
};

const title = { file: STORES, id: "title" },
  tip = { file: DECK, id: "tip", layout: "旧版" };
const onList = async (deck: Service, op: string, file: string, of?: string) =>
  ok(
    deck.post("/api/edit", {
      rev: await deck.rev(of ?? file),
      pages: (await deck.call("GET", "/api/edit")).body.pages,
      op,
      file,
      of,
    }),
  );
const copyPage = (deck: Service, of = STORES, to = "stores-2") =>
  onList(deck, "page-copy", `pages/${to}.forge`, of);
const copyLayout = (deck: Service, layout: string, value: string) =>
  ok(deck.change(DECK, "layout-copy", { layout, value }));
const paste = async (deck: Service, typed?: string, from = title, to = NEXT, id = "t1") => {
  await Bun.sleep(3);
  const moment = Date.now(),
    was = Object.fromEntries(LANGS.map(lang => [lang, at(deck, from, lang) ?? null])),
    shown = LANGS.filter(lang => was[lang]).map(lang => [
      lang,
      { ...was[lang]!, ...(typed && lang === "zh" ? { tbox: typed } : {}) } as Block,
    ]) as [string, Block][];
  await Bun.sleep(3);
  return change(deck, { file: to, id: "" }, "paste", {
    ids: [id],
    value: {
      blocks: Object.fromEntries(shown.map(([lang, block]) => [lang, [block]])),
      frames: Object.fromEntries(
        shown.map(
          ([
            lang,
            {
              bbox: [x, y, w, h],
            },
          ]) => [lang, [[x + 10, y + 10, w, h]]],
        ),
      ),
      of: [{ at: moment, id: from.id, was, file: from.file }],
    },
  });
};
const COPIES: Copy[] = [
  {
    what: "复制出来的页",
    from: title,
    to: { file: TWIN, id: "title" },
    called: "第 4 页 stores-2 的块 title",
    make: copyPage,
  },
  {
    what: "加的方案",
    from: title,
    to: { file: SECOND, id: "title" },
    called: "第 3 页 stores 的方案 2 的块 title",
    make: deck => ok(deck.post("/api/edit", { file: STORES, op: "variant-add" })),
  },
  {
    what: "复制出来的版式",
    from: tip,
    to: { file: DECK, id: "tip_2", layout: "另一份" },
    called: "版式「另一份」 的块 tip_2",
    make: deck => copyLayout(deck, "旧版", "另一份"),
  },
  {
    what: "粘出来的块",
    from: title,
    to: { file: NEXT, id: "t1" },
    called: "第 5 页 next 的块 t1",
    make: deck => paste(deck),
  },
];

const adds = (deck: Service, to: Where) =>
  change(deck, to, "para-add", { at: 1, value: "用户加的一段" });
const retypes = (deck: Service, to: Where) => change(deck, to, "text", { value: "用户自己写的" });
const onPage = async (deck: Service, page: string, id = "title") => ({
  file: await listed(deck, page),
  id,
});
const cardOf = async (deck: Service, ask: string): Promise<Block> =>
  (await deck.call("GET", "/api/review")).body.ai.asks.find((a: Block) => a.id === ask);
const inOneSecond = (deck: Service, ask: string) => {
  const history = JSON.parse(deck.text("review/changes.json")),
    { ts } = history.applied.at(-1);
  for (const c of history.applied) c.ts = ts;
  writeFileSync(join(deck.dir, "review", "changes.json"), JSON.stringify(history));
  redone(deck, ask, done => (done.ts = ts.replace("Z", ".999Z")));
};
const CHAINS: {
  what: string;
  from?: Where;
  make: (deck: Service) => Promise<unknown>;
  called: string[];
}[] = [
  {
    what: "改过的那页又复制一页",
    make: async deck => {
      await copyPage(deck);
      await adds(deck, { file: TWIN, id: "title" });
      await copyPage(deck, TWIN, "stores-3");
    },
    called: ["第 4 页 stores-2 的块 title", "第 5 页 stores-3 的块 title"],
  },
  {
    what: "改过的那页又复制一页，再从第二份复制第三份",
    make: async deck => {
      await copyPage(deck);
      await adds(deck, { file: TWIN, id: "title" });
      await copyPage(deck, TWIN, "stores-3");
      await copyPage(deck, await listed(deck, "stores-3"), "stores-4");
    },
    called: [
      "第 4 页 stores-2 的块 title",
      "第 5 页 stores-3 的块 title",
      "第 6 页 stores-4 的块 title",
    ],
  },
  {
    what: "改过的那页又复制一页，再把头一份删了",
    make: async deck => {
      await copyPage(deck);
      await adds(deck, { file: TWIN, id: "title" });
      await copyPage(deck, TWIN, "stores-3");
      await onList(deck, "page-del", TWIN);
    },
    called: ["第 4 页 stores-3 的块 title"],
  },
  {
    what: "改过的那页又复制一页，再把头一份的字全换成自己的",
    make: async deck => {
      await copyPage(deck);
      await adds(deck, { file: TWIN, id: "title" });
      await copyPage(deck, TWIN, "stores-3");
      await retypes(deck, { file: TWIN, id: "title" });
    },
    called: ["第 5 页 stores-3 的块 title"],
  },
  {
    what: "粘出来的块改过，又从它粘到第三页",
    make: async deck => {
      await paste(deck);
      await adds(deck, { file: NEXT, id: "t1" });
      await paste(deck, undefined, { file: NEXT, id: "t1" }, await listed(deck, "sales"), "t2");
    },
    called: ["第 5 页 next 的块 t1", "第 4 页 sales 的块 t2"],
  },
  {
    what: "粘出来的块改过，把那一页复制一份，再把粘出来的字全换成自己的",
    make: async deck => {
      await paste(deck);
      await adds(deck, { file: NEXT, id: "t1" });
      await copyPage(deck, NEXT, "next-2");
      await retypes(deck, { file: NEXT, id: "t1" });
    },
    called: ["第 6 页 next-2 的块 t1"],
  },
  {
    what: "加的方案改过，又从它加了一个方案",
    make: async deck => {
      await ok(deck.post("/api/edit", { file: STORES, op: "variant-add" }));
      await adds(deck, { file: SECOND, id: "title" });
      await ok(deck.post("/api/edit", { file: STORES, op: "variant-add", n: 2 }));
    },
    called: ["第 3 页 stores 的方案 2 的块 title", "第 3 页 stores 的方案 3 的块 title"],
  },
  {
    what: "复制出来的版式改过，又复制一份",
    from: tip,
    make: async deck => {
      await copyLayout(deck, "旧版", "另一份");
      await adds(deck, { file: DECK, id: "tip_2", layout: "另一份" });
      await copyLayout(deck, "另一份", "第三份");
    },
    called: ["版式「另一份」 的块 tip_2", "版式「第三份」 的块 tip_2_2"],
  },
];

describe("AI 改稿时用户复制了它改过的东西，再撤销 AI 的改动", () => {
  for (const { what, from = title, make, called } of CHAINS)
    for (const late of [false, true])
      test(
        `${late ? "AI 回完话" : "AI 回话以前"}，用户把${what}：撤销以后还有 AI 的字的每一块都点名，没有的不点`,
        () =>
          Service.use(async deck => {
            const old = words(deck, from),
              ask = await taken(deck);
            ai(deck, from, b => (b.tbox = WROTE));
            if (!late) await make(deck);
            reply(deck, ask);
            if (late) await make(deck);
            const { stays } = await undoAsk(deck, ask);
            expect([words(deck, from), stays]).toEqual([
              old,
              stands(...called.map(place => `${place}「${MIXED}」`)),
            ]);
          }, deckWith),
        LONG,
      );

  test(
    "用户把 AI 加的一块粘到别的页，又复制那一页：撤销以后两处都留着，都点名；字全换掉的不点",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        deck.outside(STORES, raw =>
          raw.zh.blocks.push({ id: "note", tbox: WROTE, bbox: [60, 480, 200, 20], st: "@body" }),
        );
        await paste(deck, undefined, { file: STORES, id: "note" });
        await copyPage(deck, NEXT, "next-2");
        await copyPage(deck, NEXT, "next-3");
        for (const lang of LANGS)
          await change(deck, await onPage(deck, "next-3", "t1"), "text", {
            lang,
            value: "自己写的",
          });
        reply(deck, ask);
        const { stays } = await undoAsk(deck, ask);
        expect(stays).toBe(
          stands(`第 5 页 next 的块 t1「${WROTE}」`, `第 7 页 next-2 的块 t1「${WROTE}」`),
        );
      }, deckWith),
    LONG,
  );

  for (const { what, from, to, called, make } of COPIES)
    test(
      `AI 回完话用户才有的${what}：撤销不动它，点名；字换成用户自己的就不点`,
      () =>
        Service.use(async deck => {
          const old = words(deck, from),
            ask = await taken(deck);
          ai(deck, from, b => (b.tbox = WROTE));
          reply(deck, ask);
          await make(deck);
          const { stays } = await undoAsk(deck, ask);
          expect([words(deck, from), words(deck, to), stays]).toEqual([
            old,
            WROTE,
            stands(`${called}「${WROTE}」`),
          ]);
          expect((await cardOf(deck, ask)).stays).toBe(stays);
          await retypes(deck, to);
          expect((await cardOf(deck, ask)).stays).toBeNull();
        }, deckWith),
      LONG,
    );

  test(
    "撤销以后卡片上一直写着哪里还有 AI 的字：又复制一份就多一处，删掉就少一处，恢复以后没有这一句",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        ai(deck, title, b => (b.tbox = WROTE));
        await copyPage(deck);
        await adds(deck, { file: TWIN, id: "title" });
        reply(deck, ask);
        expect((await cardOf(deck, ask)).stays).toBeNull();
        const { stays, change: made } = await undoAsk(deck, ask),
          [second, third] = [
            `第 4 页 stores-2 的块 title「${MIXED}」`,
            `第 5 页 stores-3 的块 title「${MIXED}」`,
          ];
        expect([stays, (await cardOf(deck, ask)).stays]).toEqual([stands(second), stands(second)]);
        await copyPage(deck, TWIN, "stores-3");
        expect((await cardOf(deck, ask)).stays).toBe(stands(second, third));
        await change(deck, await onPage(deck, "stores-3"), "delete", {});
        expect((await cardOf(deck, ask)).stays).toBe(stands(second));
        await ok(deck.post("/api/undo"));
        await onList(deck, "page-del", await listed(deck, "stores-3"));
        await ok(deck.post("/api/undo", { id: made.id }));
        const { undone, stays: after } = await cardOf(deck, ask);
        expect([undone, after]).toEqual([false, null]);
      }, deckWith),
    LONG,
  );

  test(
    "AI 改了两块，回完话用户只改了复制那页上的一块：撤销留下这一块，另一块照样回到 AI 之前",
    () =>
      Service.use(async deck => {
        const sub = { file: STORES, id: "sub" },
          old = [words(deck, title), words(deck, sub)],
          ask = await taken(deck);
        ai(deck, title, b => (b.tbox = WROTE));
        ai(deck, sub, b => (b.tbox = "机器写的副标题"));
        await copyPage(deck);
        reply(deck, ask);
        await retypes(deck, { file: TWIN, id: "title" });
        const { stays } = await undoAsk(deck, ask),
          twins = ["title", "sub"].map(id => words(deck, { file: TWIN, id }));
        expect([words(deck, title), words(deck, sub), ...twins, stays]).toEqual([
          ...old,
          "用户自己写的",
          old[1],
          undefined,
        ]);
      }, deckWith),
    LONG,
  );

  for (const first of ["甲", "乙"])
    for (const { what, to, called, make } of COPIES.filter(c => c.what !== "复制出来的版式"))
      test(
        `甲改了标题，用户在${what}上接着写，乙只改了别的页，${first}先回话：撤销乙不提甲的字，撤销甲点名`,
        () =>
          Service.use(async deck => {
            const asks: Record<string, string> = {
                甲: await taken(deck, "stores", "甲"),
                乙: await taken(deck, "sales", "乙"),
              },
              was = words(deck, await onPage(deck, "sales"));
            ai(deck, title, b => (b.tbox = WROTE));
            await make(deck);
            await adds(deck, to);
            ai(deck, await onPage(deck, "sales"), b => (b.tbox = "乙写的另一行"));
            for (const by of first === "甲" ? ["甲", "乙"] : ["乙", "甲"]) reply(deck, asks[by]!);
            const [theirs, own] = [await undoAsk(deck, asks.乙!), await undoAsk(deck, asks.甲!)];
            expect([words(deck, await onPage(deck, "sales")), theirs.stays, own.stays]).toEqual([
              was,
              undefined,
              stands(`${called}「${MIXED}」`).replace("AI 改的", "甲 改的"),
            ]);
          }, deckWith),
        LONG,
      );

  test(
    "甲还在干活，用户复制了它改过的页，乙先回话：复制那页上的字算甲的，乙的回话不列它",
    () =>
      Service.use(async deck => {
        const old = words(deck, title),
          one = await taken(deck, "stores", "甲"),
          other = await taken(deck, "sales", "乙"),
          sales = await onPage(deck, "sales"),
          was = words(deck, sales);
        ai(deck, title, b => (b.tbox = WROTE));
        await copyPage(deck);
        ai(deck, await onPage(deck, "sales"), b => (b.tbox = "乙写的另一行"));
        expect([reply(deck, other), reply(deck, one)]).toEqual([
          [`sales zh 块 title 改字：「${was}」→「乙写的另一行」`],
          [
            `stores zh 块 title 改字：「${old}」→「${WROTE}」`,
            `stores-2 zh 块 title 改字：「${old}」→「${WROTE}」`,
          ],
        ]);
        const twin = { file: TWIN, id: "title" };
        await undoAsk(deck, other);
        expect(words(deck, twin)).toBe(WROTE);
        await undoAsk(deck, one);
        expect([words(deck, title), words(deck, twin)]).toEqual([old, old]);
      }, deckWith),
    LONG,
  );

  for (const late of [false, true])
    test(
      `用户复制这页，再复制复制出来的那页，然后在改动历史里撤掉头一次复制（${late ? "AI 回话以后" : "AI 回话以前"}）：撤销 AI 时点名剩下的那一页`,
      () =>
        Service.use(async deck => {
          const ask = await taken(deck),
            twice = async () => {
              const { change: first } = await copyPage(deck, STORES, "x1");
              await copyPage(deck, (await onPage(deck, "x1")).file, "x2");
              await ok(deck.post("/api/undo", { id: first.id }));
            };
          ai(deck, title, b => (b.tbox = WROTE));
          if (!late) await twice();
          reply(deck, ask);
          if (late) await twice();
          const { stays } = await undoAsk(deck, ask);
          expect(stays).toBe(stands(`第 4 页 x2 的块 title「${WROTE}」`));
          expect(await cardOf(deck, ask)).toMatchObject({ stays });
        }, deckWith),
      LONG,
    );

  test(
    "用户给版式改名，复制一份，再从复制的那份复制一份，然后撤掉头一次复制和改名：撤销 AI 时点名剩下的那一份",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        ai(deck, tip, b => (b.tbox = WROTE));
        const { change: named } = await ok(
            deck.change(DECK, "rename", { layout: "旧版", value: "改名" }),
          ),
          { change: first } = await copyLayout(deck, "改名", "一");
        await copyLayout(deck, "一", "二");
        for (const { id } of [first, named]) await ok(deck.post("/api/undo", { id }));
        reply(deck, ask);
        const { stays } = await undoAsk(deck, ask);
        expect(words(deck, tip)).toBe("原来的字");
        expect(stays).toBe(stands(`版式「二」 的块 tip_2_2「${WROTE}」`));
      }, deckWith),
    LONG,
  );

  for (const gone of ["在改动历史里撤掉这次复制", "把复制出来的那页删掉"])
    test(
      `甲乙一起改稿，用户复制乙改过的页，乙回话以后${gone}：甲的回话只列甲改的，两个都撤得掉`,
      () =>
        Service.use(async deck => {
          const one = await taken(deck, "stores", "甲"),
            other = await taken(deck, "sales", "乙"),
            sales = await onPage(deck, "sales"),
            [old, was] = [words(deck, title), words(deck, sales)];
          ai(deck, title, b => (b.tbox = "甲写的一句"));
          ai(deck, sales, b => (b.tbox = "乙写的另一行"));
          const { change: made } = await copyPage(deck, sales.file, "x1");
          reply(deck, other);
          if (gone.startsWith("在")) await ok(deck.post("/api/undo", { id: made.id }));
          else await onList(deck, "page-del", (await onPage(deck, "x1")).file);
          expect(reply(deck, one)).toEqual([`stores zh 块 title 改字：「${old}」→「甲写的一句」`]);
          await undoAsk(deck, other);
          await undoAsk(deck, one);
          expect([words(deck, title), words(deck, sales)]).toEqual([old, was]);
        }, deckWith),
      LONG,
    );

  test(
    "用户拖过的块甲又挪了，甲回话以后用户接着拖，记成一条：乙的回话只列乙改的，撤销乙不动甲写的字",
    () =>
      Service.use(async deck => {
        const one = await taken(deck, "stores", "甲"),
          other = await taken(deck, "sales", "乙"),
          sub = { file: STORES, id: "sub" },
          sales = await onPage(deck, "sales"),
          was = words(deck, sales),
          { change: first } = await change(deck, title, "bbox", { value: [100, 110, 400, 30] });
        ai(deck, title, b => (b.bbox = [200, 210, 400, 30]));
        ai(deck, sub, b => (b.tbox = "甲写的副标题"));
        ai(deck, sales, b => (b.tbox = "乙写的另一行"));
        reply(deck, one);
        const { change: joined } = await change(deck, title, "bbox", {
          value: [300, 310, 400, 30],
          join: first.id,
        });
        expect(joined.id).toBe(first.id);
        expect(reply(deck, other)).toEqual([`sales zh 块 title 改字：「${was}」→「乙写的另一行」`]);
        await undoAsk(deck, other);
        expect([words(deck, sub), words(deck, sales), at(deck, title)!.bbox]).toEqual([
          "甲写的副标题",
          was,
          [300, 310, 400, 30],
        ]);
      }, deckWith),
    LONG,
  );

  for (const drafts of [false, true])
    test(
      `用户把甲写的${drafts ? "头一稿粘到乙正在改的页，甲又改了一稿" : "字粘到乙正在改的页"}，甲先回话：粘出来的算甲的，乙的回话不列它，撤销甲才退`,
      () =>
        Service.use(async deck => {
          const old = words(deck, title),
            one = await taken(deck, "stores", "甲"),
            other = await taken(deck, "sales", "乙"),
            sales = await onPage(deck, "sales"),
            was = words(deck, sales),
            pasted = { ...sales, id: "t1" };
          ai(deck, title, b => (b.tbox = WROTE));
          await paste(deck, undefined, title, sales.file);
          if (drafts) ai(deck, title, b => (b.tbox = "后来重写的标题"));
          ai(deck, sales, b => (b.tbox = "乙写的另一行"));
          expect(reply(deck, one)).toEqual([
            `stores zh 块 title 改字：「${old}」→「${drafts ? "后来重写的标题" : WROTE}」`,
            `sales zh 块 t1 改字：「${old}」→「${WROTE}」`,
          ]);
          expect(reply(deck, other)).toEqual([
            `sales zh 块 title 改字：「${was}」→「乙写的另一行」`,
          ]);
          await undoAsk(deck, other);
          expect([words(deck, sales), words(deck, pasted)]).toEqual([was, WROTE]);
          await undoAsk(deck, one);
          expect([words(deck, title), words(deck, pasted)]).toEqual([old, old]);
        }, deckWith),
      LONG,
    );

  test(
    "AI 给一页换了版式，用户在它回话以前的同一秒里把两个版式的名字对调：撤得掉，那一页用回原来那个版式",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck),
          calls = (layout: string, value: string) =>
            ok(deck.change(DECK, "rename", { layout, value }));
        deck.outside(STORES, raw => (raw.layout = "新的"));
        await calls("旧版", "旧二");
        await calls("新的", "旧版");
        reply(deck, ask);
        inOneSecond(deck, ask);
        await undoAsk(deck, ask);
        expect(JSON.parse(deck.text(STORES)).layout).toBe("旧二");
      }, deckWith),
    LONG,
  );

  test(
    "用户接连拖粘出来的块，记成一条，头一个 AI 的回话夹在中间：后一个的回话里只有它自己改的，两个都撤得掉",
    () =>
      Service.use(async deck => {
        const [one, other] = [await taken(deck), await taken(deck, "sales", "另一个 AI")],
          pasted = { file: NEXT, id: "t1" },
          sales = await onPage(deck, "sales"),
          old = [at(deck, title, "en")!.bbox, words(deck, sales)];
        deck.outside(STORES, raw => (raw.en.blocks[0].bbox = [56, 300, 800, 36]));
        await paste(deck);
        const { change: first } = await change(deck, pasted, "bbox", {
          value: at(deck, pasted, "en")!.bbox,
        });
        expect(reply(deck, one)).toEqual(["stores en 块 title 挪位置", "next en 块 t1 挪位置"]);
        const { change: joined } = await change(deck, pasted, "bbox", {
          value: [100, 400, 500, 30],
          join: first.id,
        });
        expect(joined.id).toBe(first.id);
        inOneSecond(deck, one);
        ai(deck, sales, b => (b.tbox = "另一个 AI 写的"));
        expect(reply(deck, other)).toEqual([
          `sales zh 块 title 改字：「${old[1]}」→「另一个 AI 写的」`,
        ]);
        await undoAsk(deck, other);
        await undoAsk(deck, one);
        expect([
          at(deck, title, "en")!.bbox,
          words(deck, sales),
          ...LANGS.map(lang => at(deck, pasted, lang)!.bbox),
        ]).toEqual([...old, [100, 400, 500, 30], [100, 400, 500, 30]]);
      }, deckWith),
    LONG,
  );

  test(
    "AI 加了一个用别的版式的方案，用户复制这页、给版式改名、把复制那页换成用它：撤得掉，复制的那页照用户的",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck),
          raw = JSON.parse(deck.text(STORES));
        raw.layout = "新的";
        writeFileSync(join(deck.dir, SECOND), JSON.stringify(raw, null, 2) + "\n");
        await copyPage(deck);
        await ok(deck.change(DECK, "rename", { layout: "新的", value: "改了名的" }));
        await ok(deck.post("/api/edit", { file: TWIN, op: "variant-use", n: 2 }));
        expect(reply(deck, ask)).toEqual(["stores 加了方案 2"]);
        const { stays } = await undoAsk(deck, ask);
        expect([
          JSON.parse(deck.text(TWIN)).layout,
          readdirSync(join(deck.dir, "pages")).filter(f => f.startsWith("stores~")),
          stays,
        ]).toEqual(["改了名的", [], stands("第 4 页 stores-2 的方案 2")]);
      }, deckWith),
    LONG,
  );

  for (const { what, from, to, called, make } of COPIES) {
    test(
      `AI 回完话，用户改了${what}上的字：撤得掉，原来那块回到 AI 之前，这一块留着用户的字，不点名`,
      () =>
        Service.use(async deck => {
          const old = words(deck, from),
            ask = await taken(deck);
          ai(deck, from, b => (b.tbox = "机器写的一句"));
          await make(deck);
          reply(deck, ask);
          await change(deck, to, "text", { value: "用户自己写的" });
          const { stays } = await undoAsk(deck, ask);
          expect([words(deck, from), words(deck, to), stays]).toEqual([
            old,
            "用户自己写的",
            undefined,
          ]);
        }, deckWith),
      LONG,
    );
    test(
      `AI 回完话，用户删了${what}上的那一块：撤得掉，原来那块回到 AI 之前，删了的不回来`,
      () =>
        Service.use(async deck => {
          const old = words(deck, from),
            ask = await taken(deck);
          ai(deck, from, b => (b.tbox = "机器写的一句"));
          await make(deck);
          reply(deck, ask);
          await change(deck, to, "delete", {});
          await undoAsk(deck, ask);
          expect([words(deck, from), at(deck, to)]).toEqual([old, undefined]);
        }, deckWith),
      LONG,
    );
    for (const late of [false, true])
      test(
        `${late ? "AI 回完话" : "AI 回话以前"}，用户在${what}上接着 AI 的字加了一段：撤销以后这一块不动，说出是哪一页哪一块还有 AI 的字`,
        () =>
          Service.use(async deck => {
            const old = words(deck, from),
              ask = await taken(deck);
            ai(deck, from, b => (b.tbox = "机器写的一句"));
            await make(deck);
            if (!late) await adds(deck, to);
            reply(deck, ask);
            if (late) await adds(deck, to);
            const { stays } = await undoAsk(deck, ask);
            expect([words(deck, from), words(deck, to), stays]).toEqual([
              old,
              [{ text: "机器写的一句" }, { text: "用户加的一段" }],
              stands(`${called}「${MIXED}」`),
            ]);
          }, deckWith),
        LONG,
      );
    test(
      `用户没动${what}：撤销以后它也回到 AI 之前，不点名；撤销和重做都回得去`,
      () =>
        Service.use(async deck => {
          const old = words(deck, from),
            ask = await taken(deck);
          ai(deck, from, b => (b.tbox = "机器写的一句"));
          await make(deck);
          expect(reply(deck, ask)).toHaveLength(2);
          const before = everything(deck),
            { stays } = await undoAsk(deck, ask);
          expect([words(deck, from), words(deck, to), stays]).toEqual([old, old, undefined]);
          await ok(deck.post("/api/undo"));
          expect(everything(deck)).toEqual(before);
        }, deckWith),
      LONG,
    );
  }

  test(
    "用户在 AI 的字后面接着打，没存就复制粘贴：撤销以后粘出来的留着，说出里面还有 AI 的字",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        ai(deck, title, b => (b.tbox = "机器写的一句"));
        await paste(deck, "机器写的一句，用户接着写");
        reply(deck, ask);
        const { stays } = await undoAsk(deck, ask);
        expect(stays).toBe(stands("第 5 页 next 的块 t1「机器写的一句，用户接着写」"));
      }, deckWith),
    LONG,
  );

  test(
    "用户复制了 AI 加的一整页：撤销以后复制的那页留着，说出它还是 AI 的",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck),
          raw = JSON.parse(deck.text(STORES));
        writeFileSync(join(deck.dir, "pages/06-idea.forge"), JSON.stringify(raw, null, 2) + "\n");
        await ok(
          deck.post("/api/edit", {
            rev: await deck.rev("pages/06-idea.forge"),
            pages: (await deck.call("GET", "/api/edit")).body.pages,
            op: "page-copy",
            file: "pages/idea-2.forge",
            of: "pages/06-idea.forge",
          }),
        );
        expect(reply(deck, ask)).toEqual(["idea 加了一页"]);
        const { stays } = await undoAsk(deck, ask);
        expect(stays).toBe(stands("第 6 页 idea-2"));
        expect(await listed(deck, "idea")).toBeUndefined();
      }, deckWith),
    LONG,
  );

  test(
    "AI 回完话，用户又改了原来那一块：照旧撤不了，说出是哪一块",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        ai(deck, title, b => (b.tbox = "机器写的一句"));
        await copyPage(deck);
        reply(deck, ask);
        await change(deck, title, "text", { value: "用户自己写的" });
        const before = everything(deck),
          { status, body } = await deck.post("/api/undo", { ask });
        expect([status, body.error]).toEqual([
          409,
          `${STORES} 的 zh 里的块 title 在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条`,
        ]);
        expect(everything(deck)).toEqual(before);
      }, deckWith),
    LONG,
  );

  for (const { what, from, to, make } of COPIES.filter(c => c.from === title))
    for (const late of [false, true])
      test(
        `AI 只挪了中文那块，用户${late ? "在 AI 回完话以后" : ""}拖了${what}：撤销以后中文留在拖到的地方，没拖到的英文在原处`,
        () =>
          Service.use(async deck => {
            const places = (where: Where) => LANGS.map(lang => at(deck, where, lang)!.bbox),
              old = places(from),
              ask = await taken(deck),
              drags = () => change(deck, to, "bbox", { value: [300, 310, 420, 25] });
            ai(deck, from, b => (b.bbox = [56, 152, 800, 36]));
            await make(deck);
            const english = places(to)[1];
            if (!late) await drags();
            reply(deck, ask);
            if (late) await drags();
            await undoAsk(deck, ask);
            expect([places(from), places(to)]).toEqual([old, [[300, 310, 420, 25], english]]);
          }, deckWith),
        LONG,
      );

  for (const late of [false, true])
    test(
      `AI 给一页换了版式，用户复制这页、给版式改名、把复制那页的版式去掉（${late ? "AI 回话以后" : "AI 回话以前"}）：撤得掉，原页用回以前的版式，复制的那页照用户的，改的名字留着`,
      () =>
        Service.use(async deck => {
          const ask = await taken(deck),
            layoutOf = (file: string) => JSON.parse(deck.text(file)).layout,
            mine = async () => {
              await ok(deck.change(DECK, "rename", { layout: "新的", value: "改了名的" }));
              await ok(deck.change(TWIN, "layout", { value: null }));
            };
          deck.outside(STORES, raw => (raw.layout = "新的"));
          await copyPage(deck);
          if (!late) await mine();
          expect(reply(deck, ask)).toEqual(
            late
              ? ["stores 换版式：「旧版」→「新的」", "stores-2 换版式：「旧版」→「新的」"]
              : ["stores 换版式：「旧版」→「改了名的」"],
          );
          if (late) await mine();
          await undoAsk(deck, ask);
          expect([
            layoutOf(STORES),
            layoutOf(TWIN),
            Object.keys(JSON.parse(deck.text(DECK)).layouts),
          ]).toEqual(["旧版", undefined, ["旧版", "改了名的"]]);
        }, deckWith),
      LONG,
    );

  test(
    "两个 AI 同时干活，头一个回话和用户改粘出来的块落在同一秒里：后一个的回话里只有它自己改的",
    () =>
      Service.use(async deck => {
        const [one, other] = [await taken(deck), await taken(deck, "sales", "另一个 AI")],
          sales = { file: await listed(deck, "sales"), id: "title" },
          old = words(deck, sales);
        ai(deck, title, b => (b.tbox = "机器写的一句"));
        await paste(deck);
        reply(deck, one);
        await change(deck, { file: NEXT, id: "t1" }, "text", { value: "用户自己写的" });
        const { applied } = JSON.parse(deck.text("review/changes.json"));
        redone(deck, one, done => (done.ts = applied.at(-1).ts.replace("Z", ".999Z")));
        ai(deck, sales, b => (b.tbox = "另一个 AI 写的"));
        expect(reply(deck, other)).toEqual([
          `sales zh 块 title 改字：「${old}」→「另一个 AI 写的」`,
        ]);
        await undoAsk(deck, other);
        expect([words(deck, sales), words(deck, { file: NEXT, id: "t1" })]).toEqual([
          old,
          "用户自己写的",
        ]);
      }, deckWith),
    LONG,
  );

  test(
    "以前的版本记下的一次改动，没写哪些是复制出来的：照样撤得掉，复制的那页也回去",
    () =>
      Service.use(async deck => {
        const old = words(deck, title),
          ask = await taken(deck);
        ai(deck, title, b => (b.tbox = "机器写的一句"));
        await copyPage(deck);
        reply(deck, ask);
        redone(deck, ask, done => {
          delete done.seen;
          delete done.taken;
          for (const touch of done.patch.touches) delete touch.copy;
        });
        await undoAsk(deck, ask);
        expect([words(deck, title), words(deck, { file: TWIN, id: "title" })]).toEqual([old, old]);
      }, deckWith),
    LONG,
  );
});
