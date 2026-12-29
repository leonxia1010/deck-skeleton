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
  STANDS = "你复制出来的有 1 处没动，里面还有 AI 改的：";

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
const copyPage = async (deck: Service) =>
  ok(
    deck.post("/api/edit", {
      rev: await deck.rev(STORES),
      pages: (await deck.call("GET", "/api/edit")).body.pages,
      op: "page-copy",
      file: "pages/stores-2.forge",
      of: STORES,
    }),
  );
const paste = async (deck: Service, typed?: string) => {
  await Bun.sleep(3);
  const moment = Date.now(),
    was = Object.fromEntries(LANGS.map(lang => [lang, at(deck, title, lang) ?? null])),
    shown = LANGS.map(lang => [
      lang,
      { ...was[lang]!, ...(typed && lang === "zh" ? { tbox: typed } : {}) } as Block,
    ]) as [string, Block][];
  await Bun.sleep(3);
  return change(deck, { file: NEXT, id: "" }, "paste", {
    ids: ["t1"],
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
      of: [{ at: moment, id: "title", was, file: STORES }],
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
    make: deck => ok(deck.change(DECK, "layout-copy", { layout: "旧版", value: "另一份" })),
  },
  {
    what: "粘出来的块",
    from: title,
    to: { file: NEXT, id: "t1" },
    called: "第 5 页 next 的块 t1",
    make: deck => paste(deck),
  },
];

describe("AI 改稿时用户复制了它改过的东西，再撤销 AI 的改动", () => {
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
              ask = await taken(deck),
              adds = () => change(deck, to, "para-add", { at: 1, value: "用户加的一段" });
            ai(deck, from, b => (b.tbox = "机器写的一句"));
            await make(deck);
            if (!late) await adds();
            reply(deck, ask);
            if (late) await adds();
            const { stays } = await undoAsk(deck, ask);
            expect([words(deck, from), words(deck, to), stays]).toEqual([
              old,
              [{ text: "机器写的一句" }, { text: "用户加的一段" }],
              `${STANDS}${called}「机器写的一句 用户加的一段」`,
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
        expect(stays).toBe(`${STANDS}第 5 页 next 的块 t1「机器写的一句，用户接着写」`);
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
        expect(stays).toBe(`${STANDS}第 6 页 idea-2`);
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
