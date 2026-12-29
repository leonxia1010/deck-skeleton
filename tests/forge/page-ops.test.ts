import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, REPO, spawn, tempDir } from "../harness.ts";
import { ownRepo } from "./service.ts";

afterAll(cleanUp);

const FORGE = join(REPO, "src", "forge", "cli.ts");
const [COVER, SUMMARY, STORES, SALES, NEXT] = [
  "01-cover",
  "02-summary",
  "03-stores",
  "04-sales",
  "05-next",
].map(n => `pages/${n}.forge`) as [string, string, string, string, string];
const LAYOUTS = {
  内页: {
    zh: [{ id: "band", rect: "", bbox: [0, 60, 20, 420] }],
    en: [{ id: "band", rect: "", bbox: [0, 60, 20, 420] }],
  },
  封面: { zh: [], en: [] },
};

type Reply = { status: number; body: Record<string, any> };
type Deck = {
  dir: string;
  get: (path: string) => Promise<Reply>;
  post: (path: string, body?: unknown) => Promise<Reply>;
};

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const put = (dir: string, file: string, value: unknown) =>
  writeFileSync(join(dir, file), JSON.stringify(value, null, 2) + "\n");
const pages = (dir: string) =>
  readdirSync(join(dir, "pages"))
    .sort()
    .map(f => `pages/${f}`);
const names = (dir: string) => pages(dir).map(f => f.replace(/^pages\/|\.forge$/g, ""));
const files = (dir: string) =>
  Object.fromEntries(["deck.forge", ...pages(dir)].map(f => [f, text(dir, f)]));
const log = (dir: string) => text(dir, "review/changes.md");
const by = (list: string[], name: string) => list.find(f => f.endsWith(`-${name}.forge`))!;

async function withDeck(
  run: (deck: Deck) => Promise<void>,
  prep: (dir: string) => void = () => {},
): Promise<void> {
  const dir = tempDir("forge-pages-");
  copyDemo(dir);
  put(dir, "deck.forge", { ...raw(dir, "deck.forge"), layouts: LAYOUTS });
  ownRepo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  try {
    await run({
      dir,
      get: path => call("GET", path),
      post: (path, body) => call("POST", path, body),
    });
  } finally {
    void server.stop(true);
  }
}

async function change(deck: Deck, body: Record<string, unknown>): Promise<Reply> {
  const { revs } = (await deck.get("/api/edit")).body;
  return deck.post("/api/edit", {
    rev: revs[(body.of ?? body.file) as string] ?? "",
    pages: pages(deck.dir),
    ...body,
  });
}

async function did(deck: Deck, body: Record<string, unknown>): Promise<Record<string, any>> {
  const done = await change(deck, body);
  expect([done.status, done.body.error]).toEqual([200, undefined]);
  return done.body;
}

async function moved(deck: Deck, from: number[], to: number): Promise<Record<string, any>> {
  const list = pages(deck.dir),
    picked = from.map(k => list[k]!),
    rest = list.filter(f => !picked.includes(f));
  return did(deck, {
    op: "page-order",
    file: picked[0],
    moved: picked,
    value: [...rest.slice(0, to), ...picked, ...rest.slice(to)],
  });
}

const undoLast = async (deck: Deck, op: string) => {
  const { changes } = (await deck.get("/api/changes")).body;
  return deck.post("/api/undo", {
    id: changes.filter((c: { op: string }) => c.op === op).at(-1).id,
  });
};
const kinds = async (deck: Deck) =>
  (await deck.get("/api/changes")).body.changes.map((c: Record<string, string>) => [
    c.what,
    c.label,
  ]);

describe("forge 版管页面，写进稿子文件", () => {
  test("新建页：放在选中那页后面，每种语言一份空的，带着挑的版式；后面的文件只改开头的数字；撤销逐字节回去，重做又有", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const done = await did(deck, {
        op: "page-add",
        file: "pages/00-page.forge",
        after: SUMMARY,
        value: "内页",
      });
      expect(names(deck.dir)).toEqual([
        "01-cover",
        "02-summary",
        "03-page",
        "04-stores",
        "05-sales",
        "06-next",
      ]);
      expect(raw(deck.dir, "pages/03-page.forge")).toEqual({
        layout: "内页",
        zh: { blocks: [] },
        en: { blocks: [] },
      });
      expect(text(deck.dir, "pages/04-stores.forge")).toBe(before[STORES]!);
      expect([
        done.file,
        done.pages,
        done.moves[STORES],
        done.moves["pages/00-page.forge"],
      ]).toEqual([
        "pages/03-page.forge",
        pages(deck.dir),
        "pages/04-stores.forge",
        "pages/03-page.forge",
      ]);
      expect(log(deck.dir)).toContain(
        "### 第 3 页 page（pages/03-page.forge）\n\n- [新建页] 新建空白页",
      );
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect(names(deck.dir)[2]).toBe("03-page");
    }));

  test("不用版式的新页不写 layout；拼、查、转 PPTX 都过", () =>
    withDeck(async deck => {
      await did(deck, { op: "page-add", file: "pages/00-page.forge", after: NEXT, value: null });
      expect(raw(deck.dir, "pages/06-page.forge")).toEqual({
        zh: { blocks: [] },
        en: { blocks: [] },
      });
      const checked = spawn([process.execPath, FORGE, "check"], deck.dir);
      expect([checked.code, checked.out]).toEqual([0, expect.stringContaining("版面查完")]);
    }));

  test("复制页：文件内容一字不差，隐藏的副本也隐藏，用原文件的分隔符；撤销后没了", () =>
    withDeck(
      async deck => {
        const before = files(deck.dir);
        await did(deck, {
          op: "page-copy",
          file: "pages/00-stores-2.forge",
          of: "pages/03_stores.forge",
        });
        expect(names(deck.dir)).toEqual([
          "01-cover",
          "02-summary",
          "03_stores",
          "04_stores-2",
          "05-sales",
          "06-next",
        ]);
        expect(text(deck.dir, "pages/04_stores-2.forge")).toBe(before["pages/03_stores.forge"]!);
        expect(raw(deck.dir, "pages/04_stores-2.forge").hidden).toBe(true);
        expect(await kinds(deck)).toEqual([["复制页", "照 stores 复制"]]);
        expect((await undoLast(deck, "page-copy")).status).toBe(200);
        expect(files(deck.dir)).toEqual(before);
      },
      dir => {
        renameSync(join(dir, STORES), join(dir, "pages/03_stores.forge"));
        put(dir, "pages/03_stores.forge", { hidden: true, ...raw(dir, "pages/03_stores.forge") });
      },
    ));

  test("删除页：文件没了，后面的数字补上；撤销后文件名和内容逐字节回来，名字不规整的也一样", () =>
    withDeck(
      async deck => {
        const before = files(deck.dir);
        const done = await did(deck, { op: "page-del", file: "pages/07_sales.forge" });
        expect(names(deck.dir)).toEqual(["01-cover", "02-summary", "03-stores", "04-next"]);
        expect(done.moves).toEqual({ "pages/09-next.forge": "pages/04-next.forge" });
        expect(log(deck.dir)).toContain("- [删页] 删掉这一页");
        const back = await undoLast(deck, "page-del");
        expect([back.status, back.body.files, back.body.file]).toEqual([
          200,
          ["pages/07_sales.forge"],
          "pages/07_sales.forge",
        ]);
        expect(files(deck.dir)).toEqual(before);
      },
      dir => {
        renameSync(join(dir, SALES), join(dir, "pages/07_sales.forge"));
        renameSync(join(dir, NEXT), join(dir, "pages/09-next.forge"));
      },
    ));

  test("删掉以后又调过顺序，撤销删页放回原来前面那页的后面，内容不差", () =>
    withDeck(async deck => {
      const stores = text(deck.dir, STORES);
      await did(deck, { op: "page-del", file: STORES });
      await moved(deck, [1], 0);
      expect(names(deck.dir)).toEqual(["01-summary", "02-cover", "03-sales", "04-next"]);
      expect((await undoLast(deck, "page-del")).status).toBe(200);
      expect(names(deck.dir)).toEqual([
        "01-summary",
        "02-stores",
        "03-cover",
        "04-sales",
        "05-next",
      ]);
      expect(text(deck.dir, "pages/02-stores.forge")).toBe(stores);
    }));

  test("最后一页不能删；全隐藏了的版本一页不剩，不让隐藏也不让删", () =>
    withDeck(async deck => {
      const empty = "这样「对内」「对外」就一页都不剩了，没做";
      for (const file of [COVER, SUMMARY, STORES, SALES])
        await did(deck, { op: "page-hide", file });
      const hide = await change(deck, { op: "page-hide", file: NEXT }),
        drop = await change(deck, { op: "page-del", file: NEXT });
      expect([hide.status, hide.body.error, drop.status, drop.body.error]).toEqual([
        409,
        empty,
        409,
        empty,
      ]);
      for (const name of ["cover", "summary", "stores", "sales"])
        await did(deck, { op: "page-del", file: by(pages(deck.dir), name) });
      const last = await change(deck, { op: "page-del", file: "pages/01-next.forge" });
      expect([last.status, last.body.error]).toEqual([409, "至少要留一页，最后一页不能删"]);
      expect(names(deck.dir)).toEqual(["01-next"]);
    }));

  test("稿子留不了存档：不让删页，说怎么办，文件一个字没动，隐藏照做；跑过 git init 就能删", () =>
    withDeck(
      async deck => {
        const before = files(deck.dir),
          drop = await change(deck, { op: "page-del", file: STORES });
        expect([drop.status, drop.body.error]).toEqual([
          409,
          "没删：稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了。删掉的页要靠存档找回，现在先用隐藏",
        ]);
        expect(files(deck.dir)).toEqual(before);
        await did(deck, { op: "page-hide", file: STORES });
        ownRepo(deck.dir);
        await did(deck, { op: "page-del", file: STORES });
        expect(names(deck.dir)).toEqual(["01-cover", "02-summary", "03-sales", "04-next"]);
      },
      dir => rmSync(join(dir, ".git"), { recursive: true }),
    ));

  test("稿子留不了存档：删页时写明是哪一条改动加的这一页，就能删；没写、写成别的页的、不存在的都不让删", () =>
    withDeck(
      async deck => {
        const before = files(deck.dir),
          add = async (name: string, after: string) => {
            const { file, change } = await did(deck, {
              op: "page-add",
              file: `pages/00-${name}.forge`,
              after,
              value: null,
            });
            return { file, added: change.id as string };
          };
        const first = await add("one", COVER),
          refused = async (more: object) =>
            (await change(deck, { op: "page-del", ...more })).status;
        const second = await add("two", first.file);
        expect([
          await refused({ file: second.file }),
          await refused({ file: second.file, added: first.added }),
          await refused({ file: second.file, added: "没有这一条" }),
          await refused({ file: by(pages(deck.dir), "stores"), added: second.added }),
        ]).toEqual([409, 409, 409, 409]);
        await did(deck, { op: "page-del", ...second });
        await did(deck, { op: "page-del", ...first });
        expect(files(deck.dir)).toEqual(before);
      },
      dir => rmSync(join(dir, ".git"), { recursive: true }),
    ));

  test("隐藏写成 hidden: true，取消隐藏拿掉这一行；撤销逐字节回去", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SALES);
      await did(deck, { op: "page-hide", file: SALES });
      expect(text(deck.dir, SALES)).toBe(before.replace("{\n", '{\n  "hidden": true,\n'));
      await did(deck, { op: "page-show", file: SALES });
      expect(text(deck.dir, SALES)).toBe(before);
      expect(await kinds(deck)).toEqual([
        ["隐藏", "隐藏这一页"],
        ["取消隐藏", "取消隐藏"],
      ]);
      await deck.post("/api/undo");
      expect(raw(deck.dir, SALES).hidden).toBe(true);
      await deck.post("/api/undo");
      expect(text(deck.dir, SALES)).toBe(before);
    }));

  test("页的切换：写成 transition，跟整份稿就拿掉这一行，别的一字不动；撤销逐字节回去，记录里写中文名", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await did(deck, { op: "transition", file: SALES, value: "morph" });
      const morph = before[SALES]!.replace("{\n", '{\n  "transition": "morph",\n');
      expect(files(deck.dir)).toEqual({ ...before, [SALES]: morph });
      expect(
        (await did(deck, { op: "transition", file: SALES, value: "morph" })).change,
      ).toBeNull();
      await did(deck, { op: "transition", file: SALES, value: "none" });
      expect(raw(deck.dir, SALES).transition).toBe("none");
      await did(deck, { op: "transition", file: SALES, value: null });
      expect(files(deck.dir)).toEqual(before);
      expect(await kinds(deck)).toEqual([
        ["改切换", "「跟整份稿」→「平滑」"],
        ["改切换", "「平滑」→「无」"],
        ["改切换", "「无」→「跟整份稿」"],
      ]);
      await deck.post("/api/undo");
      await deck.post("/api/undo");
      expect(text(deck.dir, SALES)).toBe(morph);
      await deck.post("/api/undo");
      expect(files(deck.dir)).toEqual(before);
      await deck.post("/api/redo");
      expect(text(deck.dir, SALES)).toBe(morph);
    }));

  test("transition 写在中间的页改成跟整份稿，撤销放回原来那一行", () =>
    withDeck(
      async deck => {
        const before = text(deck.dir, SALES);
        await did(deck, { op: "transition", file: SALES, value: null });
        expect(raw(deck.dir, SALES)).not.toHaveProperty("transition");
        await deck.post("/api/undo");
        expect(text(deck.dir, SALES)).toBe(before);
      },
      dir => {
        const { zh, en } = raw(dir, SALES);
        put(dir, SALES, { zh, transition: "push", en });
      },
    ));

  test("外面同时改了那一页的切换：不写，说清楚；从历史里撤，文件在外面改过的不盖掉", () =>
    withDeck(async deck => {
      const { revs } = (await deck.get("/api/edit")).body;
      await did(deck, { op: "transition", file: SALES, value: "morph" });
      put(deck.dir, SALES, { ...raw(deck.dir, SALES), transition: "push" });
      const late = await deck.post("/api/edit", {
        op: "transition",
        file: SALES,
        value: "fade",
        rev: revs[SALES],
      });
      expect([late.status, late.body.error]).toEqual([
        409,
        `${SALES} 的切换在外面改过了，没写。等页面换上新内容再改`,
      ]);
      expect((await undoLast(deck, "transition")).status).toBe(409);
      expect(raw(deck.dir, SALES).transition).toBe("push");
    }));

  test("缺一种语言的隐藏页不能取消隐藏", () =>
    withDeck(
      async deck => {
        const done = await change(deck, { op: "page-show", file: SALES });
        expect([done.status, done.body.error]).toEqual([
          409,
          "这一页没有英文，取消隐藏以后整份稿子拼不出来，先让 AI 补上",
        ]);
      },
      dir => {
        const { en: _, ...rest } = raw(dir, SALES);
        put(dir, SALES, { hidden: true, ...rest });
      },
    ));

  test("调顺序：只改文件名开头的数字，内容和名字不动；撤销按原来的文件名回去", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const done = await moved(deck, [3, 4], 1);
      expect(names(deck.dir)).toEqual([
        "01-cover",
        "02-sales",
        "03-next",
        "04-summary",
        "05-stores",
      ]);
      expect(text(deck.dir, "pages/02-sales.forge")).toBe(before[SALES]!);
      expect(done.moves).toEqual({
        [SALES]: "pages/02-sales.forge",
        [NEXT]: "pages/03-next.forge",
        [SUMMARY]: "pages/04-summary.forge",
        [STORES]: "pages/05-stores.forge",
      });
      expect(log(deck.dir)).toContain("- [调顺序] 调了顺序：挪了 sales、next");
      expect((await undoLast(deck, "page-order")).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("调顺序以后，先前改过字的记录还认得那一页，照样能撤", () =>
    withDeck(async deck => {
      const before = text(deck.dir, NEXT);
      await did(deck, { op: "text", file: NEXT, lang: "zh", id: "title", value: "改过的标题" });
      await moved(deck, [4], 0);
      expect(log(deck.dir)).toContain(
        "### 第 1 页 next（pages/01-next.forge）\n\n- [改字] zh 块 title",
      );
      expect((await undoLast(deck, "text")).status).toBe(200);
      expect(text(deck.dir, "pages/01-next.forge")).toBe(before);
    }));

  test("改过字的页删掉再撤回来，改字的记录跟着回来，还能撤", () =>
    withDeck(async deck => {
      const before = text(deck.dir, STORES);
      await did(deck, { op: "text", file: STORES, lang: "zh", id: "title", value: "改过的标题" });
      await did(deck, { op: "page-del", file: STORES });
      await moved(deck, [3], 0);
      expect((await undoLast(deck, "page-del")).status).toBe(200);
      const at = by(pages(deck.dir), "stores");
      expect([at, raw(deck.dir, at).zh.blocks[0].tbox]).toEqual([
        "pages/04-stores.forge",
        "改过的标题",
      ]);
      expect((await undoLast(deck, "text")).status).toBe(200);
      expect(text(deck.dir, at)).toBe(before);
    }));

  test("别的程序加了一页、删了一页或调了顺序：页面操作不做，说清变了什么", () =>
    withDeck(async deck => {
      const known = pages(deck.dir);
      cpSync(join(deck.dir, SALES), join(deck.dir, "pages/09-extra.forge"));
      renameSync(join(deck.dir, STORES), join(deck.dir, "pages/03-shops.forge"));
      const now = files(deck.dir);
      const done = await change(deck, {
        op: "page-add",
        file: "pages/00-page.forge",
        after: COVER,
        value: null,
        pages: known,
      });
      expect([done.status, done.body.error]).toEqual([
        409,
        "稿子的页在这期间变了（多了 shops、extra，少了 stores），页面操作没存。等页面换上新内容再改",
      ]);
      expect(files(deck.dir)).toEqual(now);
      renameSync(join(deck.dir, "pages/09-extra.forge"), join(deck.dir, "pages/00-extra.forge"));
      const swapped = await change(deck, {
        op: "page-del",
        file: SALES,
        pages: names(deck.dir)
          .slice(1)
          .map(n => `pages/${n}.forge`)
          .concat("pages/00-extra.forge"),
      });
      expect(swapped.body.error).toContain("（顺序变了）");
    }));

  test("别的程序改了那一页：不删、不复制，原样留着", () =>
    withDeck(async deck => {
      const { revs } = (await deck.get("/api/edit")).body;
      writeFileSync(
        join(deck.dir, SALES),
        text(deck.dir, SALES).replace('"id": "title"', '"id": "headline"'),
      );
      const now = files(deck.dir);
      const drop = await deck.post("/api/edit", {
        op: "page-del",
        file: SALES,
        rev: revs[SALES],
        pages: pages(deck.dir),
      });
      const twin = await deck.post("/api/edit", {
        op: "page-copy",
        file: "pages/00-sales-2.forge",
        of: SALES,
        rev: revs[SALES],
        pages: pages(deck.dir),
      });
      expect([drop.status, drop.body.error]).toEqual([
        409,
        `${SALES} 在外面改过了，没删。等页面换上新内容再改`,
      ]);
      expect([twin.status, twin.body.error]).toEqual([
        409,
        `${SALES} 在外面改过了，没复制。等页面换上新内容再改`,
      ]);
      expect(files(deck.dir)).toEqual(now);
    }));

  test("从历史里撤，文件在外面改过的说清楚、不盖掉：新页写了东西、隐藏被改掉、顺序又变了、名字被占了", () =>
    withDeck(async deck => {
      await did(deck, { op: "page-add", file: "pages/00-page.forge", after: COVER, value: null });
      put(deck.dir, "pages/02-page.forge", {
        zh: { blocks: [{ id: "a", tbox: "外面写的", bbox: [0, 0, 100, 20] }] },
        en: { blocks: [] },
      });
      const added = await undoLast(deck, "page-add");
      expect([added.status, added.body.error]).toEqual([
        409,
        "page 这一页在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条",
      ]);
      expect(raw(deck.dir, "pages/02-page.forge").zh.blocks).toHaveLength(1);

      const sales = by(pages(deck.dir), "sales");
      await did(deck, { op: "page-hide", file: sales });
      writeFileSync(
        join(deck.dir, sales),
        text(deck.dir, sales).replace('"hidden": true', '"hidden": false'),
      );
      const hidden = await undoLast(deck, "page-hide");
      expect([hidden.status, hidden.body.error]).toEqual([
        409,
        `${sales} 的隐藏 在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条`,
      ]);

      await moved(deck, [5], 0);
      renameSync(join(deck.dir, "pages/01-next.forge"), join(deck.dir, "pages/08-next.forge"));
      const order = await undoLast(deck, "page-order");
      expect([order.status, order.body.error]).toEqual([
        409,
        "页的顺序在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条",
      ]);
      expect((await deck.get("/api/changes")).body.gone).toHaveLength(3);

      await did(deck, { op: "page-del", file: by(pages(deck.dir), "stores") });
      put(deck.dir, "pages/09-stores.forge", { zh: { blocks: [] }, en: { blocks: [] } });
      const twin = await undoLast(deck, "page-del");
      expect([twin.status, twin.body.error]).toEqual([
        409,
        "现在有一页也叫 stores，撤销不了。先改掉那一页的名字或删掉它",
      ]);
      expect(raw(deck.dir, "pages/09-stores.forge").zh.blocks).toEqual([]);
    }));

  test("用过的名字不能再用：删掉的页、批注里写过的页都算；网页拿得到用过的名字", () =>
    withDeck(
      async deck => {
        await did(deck, { op: "page-del", file: STORES });
        expect((await deck.get("/api/edit")).body.taken).toEqual(
          expect.arrayContaining(["cover", "stores", "old"]),
        );
        for (const name of ["stores", "old", "cover"]) {
          const done = await change(deck, {
            op: "page-add",
            file: `pages/00-${name}.forge`,
            after: COVER,
            value: null,
          });
          expect([done.status, done.body.error]).toEqual([
            409,
            `新页的名字 ${name} 已经用过了，换一个名字`,
          ]);
        }
      },
      dir => {
        copyDemo(dir);
        put(dir, "deck.forge", { ...raw(dir, "deck.forge"), layouts: LAYOUTS });
        Bun.spawnSync(["mkdir", "-p", join(dir, "review")]);
        put(dir, "review/comments.json", { pages: { old: { marks: [] } } });
      },
    ));

  test("两页同名时先改掉一个名字，页面操作不做", () =>
    withDeck(
      async deck => {
        const done = await change(deck, { op: "page-hide", file: COVER });
        expect([done.status, done.body.error]).toEqual([
          409,
          "第 3 页和第 6 页都叫 stores，先改掉一个名字",
        ]);
      },
      dir => put(dir, "pages/07-stores.forge", { hidden: true, ...raw(dir, STORES) }),
    ));

  test("新页用的版式删不掉、说的页号对；给版式改名，新页和删掉的页一起跟着，撤回来还拼得出", () =>
    withDeck(async deck => {
      await did(deck, { op: "page-add", file: "pages/00-page.forge", after: COVER, value: "内页" });
      const used = await change(deck, { op: "layout-del", file: "deck.forge", layout: "内页" });
      expect([used.status, used.body.error]).toEqual([
        409,
        "第 2 页在用「内页」，删不了。先给它换版式",
      ]);
      await did(deck, { op: "page-del", file: "pages/02-page.forge" });
      await did(deck, { op: "rename", file: "deck.forge", layout: "内页", value: "正文页" });
      expect((await undoLast(deck, "page-del")).status).toBe(200);
      expect(raw(deck.dir, "pages/02-page.forge").layout).toBe("正文页");
      await did(deck, { op: "page-del", file: "pages/02-page.forge" });
      await did(deck, { op: "layout-del", file: "deck.forge", layout: "正文页" });
      const back = await undoLast(deck, "page-del");
      expect([back.status, back.body.error]).toEqual([
        409,
        "deck.forge 里没有叫「正文页」的版式。有的是：封面",
      ]);
    }));

  test("存完页面操作，拿改完的版本来问外面改了什么：一页都没有", () =>
    withDeck(async deck => {
      const outside = async (pages: string[]) => {
        const { revs } = (await deck.get("/api/edit")).body,
          { changed, drawn } = (await deck.post("/api/since", { revs, files: {}, web: {} })).body;
        expect([changed, drawn.pages]).toEqual([[], pages]);
      };
      for (const body of [
        { op: "page-del", file: SALES },
        { op: "page-add", file: "pages/00-page.forge", after: COVER, value: null },
      ])
        await outside((await did(deck, body)).pages);
      await outside((await deck.post("/api/undo")).body.pages);
    }));

  test("外面同时改了那一页的字：隐藏照做，外面的字留着；外面把它藏了，就不再写一遍", () =>
    withDeck(async deck => {
      const { revs } = (await deck.get("/api/edit")).body;
      writeFileSync(
        join(deck.dir, SALES),
        text(deck.dir, SALES).replace('"id": "title"', '"id": "headline"'),
      );
      expect(
        (await deck.post("/api/edit", { op: "page-hide", file: SALES, rev: revs[SALES] })).status,
      ).toBe(200);
      expect([raw(deck.dir, SALES).hidden, raw(deck.dir, SALES).zh.blocks[0].id]).toEqual([
        true,
        "headline",
      ]);
      const late = await deck.post("/api/edit", { op: "page-hide", file: SALES, rev: revs[SALES] });
      expect([late.status, late.body.error]).toEqual([
        409,
        `${SALES} 的隐藏在外面改过了，没写。等页面换上新内容再改`,
      ]);
    }));

  test("写法不对的请求是 400，稿子不动", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      for (const body of [
        { op: "page-add", file: "pages/00-page.forge", after: COVER, value: 3 },
        { op: "page-add", file: "deck.forge", after: COVER, value: null },
        { op: "page-add", file: "pages/00-page.forge", value: null },
        { op: "page-copy", file: "pages/00-page.forge" },
        { op: "page-order", file: COVER, moved: [COVER], value: [COVER] },
        { op: "page-order", file: COVER, value: pages(deck.dir) },
        { op: "page-del", file: COVER, pages: "x" },
        { op: "transition", file: COVER, value: "wipe" },
        { op: "transition", file: COVER },
        { op: "transition", file: "deck.forge", value: "morph" },
      ])
        expect([body, (await change(deck, body)).status]).toEqual([body, 400]);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("历史文件里页面操作那一条被改坏：说清第几条、哪里不对", () =>
    withDeck(async deck => {
      await did(deck, { op: "page-del", file: STORES });
      const history = raw(deck.dir, "review/changes.json");
      delete history.applied[0].pages.body;
      put(deck.dir, "review/changes.json", history);
      const done = await deck.get("/api/changes");
      expect([done.status, done.body.error]).toEqual([
        409,
        expect.stringContaining(
          "review/changes.json 写坏了：applied 里第 1 条的 pages 的 body 没写，要写成一串字",
        ),
      ]);
    }));
});

describe("还没保存的页面操作，预览认得", () => {
  const seen = async (deck: Deck, file: string, ops: unknown[]) =>
    (await deck.post("/api/preview", { file, ops })).body;
  const heads = (secs: string[]) =>
    secs
      .filter(s => s.includes('lang="zh"') && s.includes("data-page="))
      .map(s => /data-file="([^"]*)"/.exec(s)![1]);

  test("新建、复制、删、隐藏、调顺序连着做：每一页都画得出，新页有版式上的东西，稿子文件不动", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const ops = [
        { op: "page-add", file: "pages/00-page.forge", after: COVER, value: "内页" },
        { op: "text", file: STORES, lang: "zh", id: "title", value: "没保存的标题" },
        { op: "page-copy", file: "pages/00-stores-2.forge", of: STORES, after: STORES },
        { op: "page-del", file: SALES },
        { op: "page-hide", file: SUMMARY },
        {
          op: "page-order",
          file: NEXT,
          moved: [NEXT],
          value: [NEXT, COVER, "pages/00-page.forge", SUMMARY, STORES, "pages/00-stores-2.forge"],
        },
      ];
      const whole = await seen(deck, "deck.forge", ops);
      expect(whole.failed).toBeNull();
      expect(heads(whole.secs)).toEqual([
        NEXT,
        COVER,
        "pages/00-page.forge",
        SUMMARY,
        STORES,
        "pages/00-stores-2.forge",
      ]);
      expect(whole.secs.find((s: string) => s.includes(`data-file="${SUMMARY}"`))).toContain(
        "data-hidden",
      );
      const added = await seen(deck, "pages/00-page.forge", ops);
      expect([added.secs.length, added.raw]).toEqual([
        2,
        { layout: "内页", zh: { blocks: [] }, en: { blocks: [] } },
      ]);
      expect(added.secs[0]).toContain('data-id="band"');
      const twin = await seen(deck, "pages/00-stores-2.forge", ops);
      expect([twin.secs[0].includes("没保存的标题"), Object.keys(twin.notes["stores-2"])]).toEqual([
        true,
        ["zh", "en"],
      ]);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("没保存的新页用着的版式删不掉、页号按调过的顺序；删掉页以后就能删；刚改名的版式给得了新页", () =>
    withDeck(async deck => {
      const add = { op: "page-add", file: "pages/00-page.forge", after: COVER, value: "内页" };
      const first = {
        op: "page-order",
        file: add.file,
        moved: [add.file],
        value: [add.file, COVER, SUMMARY, STORES, SALES, NEXT],
      };
      const drop = { op: "layout-del", file: "deck.forge", layout: "内页" };
      expect((await seen(deck, "deck.forge", [add, first, drop])).failed).toEqual({
        at: 2,
        error: "第 1 页在用「内页」，删不了。先给它换版式",
      });
      expect(
        (await seen(deck, "deck.forge", [add, first, { op: "page-del", file: add.file }, drop]))
          .failed,
      ).toBeNull();
      const named = await seen(deck, add.file, [
        { op: "rename", file: "deck.forge", layout: "内页", value: "正文页" },
        { ...add, value: "正文页" },
      ]);
      expect([named.failed, named.raw.layout]).toEqual([null, "正文页"]);
    }));

  test("画不出的那一条说第几条、为什么", () =>
    withDeck(async deck => {
      const add = {
        op: "page-add",
        file: "pages/00-page.forge",
        after: COVER,
        value: "没有的版式",
      };
      expect((await seen(deck, add.file, [add])).failed).toEqual({
        at: 0,
        error: "deck.forge 里没有叫「没有的版式」的版式。有的是：内页、封面",
      });
    }));
});
