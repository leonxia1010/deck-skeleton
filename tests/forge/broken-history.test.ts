import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { replaceAll } from "./replacing.ts";
import { editing, Ui } from "./ui.ts";

afterAll(cleanUp);

const SUMMARY = "pages/02-summary.forge";
const HISTORY = "review/changes.json";
type Entry = Record<string, any>;
type History = { applied: Entry[]; undone: Entry[] };

let dir: string,
  base: string,
  stop: () => void,
  call: (
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number; body: Record<string, any> }>;
let sources: Map<string, string>, good: History;

const read = (file: string) => readFileSync(join(dir, file), "utf8");
const snapshot = () =>
  new Map(
    ["deck.forge", ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)].map(f => [
      f,
      read(f),
    ]),
  );

async function change(body: Record<string, unknown>) {
  const { revs } = (await call("GET", "/api/edit")).body;
  const file = (body.file as string | undefined) ?? SUMMARY;
  return call("POST", "/api/edit", { file, rev: revs[file], lang: "zh", ...body });
}

beforeAll(async () => {
  dir = tempDir("forge-history-");
  copyDemo(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
    error: () => Response.json({ error: "出错了" }, { status: 500 }),
  });
  stop = () => void server.stop(true);
  base = `http://127.0.0.1:${server.port}`;
  call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  await change({ id: "c1-body", op: "text", value: "改过的" });
  await change({ id: "c2", op: "delete" });
  await change({ file: "deck.forge", op: "layout-add", value: "新的" });
  await change({ file: "deck.forge", op: "rename", layout: "新的", value: "改名的" });
  sources = snapshot();
  good = JSON.parse(read(HISTORY));
  expect(good.applied.map(c => c.op)).toEqual(["text", "delete", "layout-add", "rename"]);
});
beforeEach(() => sources.forEach((text, file) => writeFileSync(join(dir, file), text)));
afterAll(() => stop());

async function everyAction(): Promise<Record<string, { status: number; error: unknown }>> {
  const asks = {
    打开页面: () => call("GET", "/api/edit"),
    看历史: () => call("GET", "/api/changes"),
    撤销: () => call("POST", "/api/undo"),
    重做: () => call("POST", "/api/redo"),
    再改一处: async () =>
      call("POST", "/api/edit", {
        file: SUMMARY,
        rev: (await call("GET", `/api/page?file=${SUMMARY}`)).body.rev,
        lang: "zh",
        id: "c1",
        op: "fill",
        value: "#accent2",
      }),
    全部替换: () => replaceAll({ call }, { find: "改过的", to: "换掉的" }),
  };
  const out: Record<string, { status: number; error: unknown }> = {};
  for (const [name, ask] of Object.entries(asks)) {
    const { status, body } = await ask();
    out[name] = { status, error: body.error };
  }
  return out;
}

const spoiled = (list: "applied" | "undone", at: number, spoil: (c: Entry) => unknown): History => {
  const history: History = structuredClone(
    list === "applied" ? good : { applied: [], undone: good.applied },
  );
  const kept = spoil(history[list][at]!);
  if (kept !== undefined) history[list][at] = kept as Entry;
  return history;
};
const holder = (c: Entry, path: (string | number)[]) =>
  path.slice(0, -1).reduce((o: any, k) => o[k], c);
const drop =
  (...path: (string | number)[]) =>
  (c: Entry) => {
    delete holder(c, path)[path.at(-1)!];
  };
const put =
  (value: unknown, ...path: (string | number)[]) =>
  (c: Entry) => {
    holder(c, path)[path.at(-1)!] = value;
  };

describe("改动历史文件被改坏", () => {
  test.each([
    ["缺 steps", 0, drop("steps"), "第 1 条的 steps 没写，要写成列表 […]"],
    ["steps 写成一串字", 1, put("x", "steps"), "第 2 条的 steps 不对，要写成列表 […]"],
    ["多包了一层 […]", 1, (c: Entry) => [c], "第 2 条不对，要写成 {…}"],
    ["整条是 null", 3, () => null, "第 4 条不对，要写成 {…}"],
    ["缺编号", 1, drop("id"), "第 2 条的 id 没写，要写成一串字"],
    [
      "file 指到稿子外面",
      0,
      put("../别处.forge", "file"),
      "第 1 条的 file 不对，要写成 deck.forge 或 pages/某页.forge",
    ],
    ["op 拼错", 1, put("delte", "op"), "第 2 条的 op 不对，要写成 text、bbox、"],
    [
      "步骤里缺 lang",
      1,
      drop("steps", 0, "lang"),
      "第 2 条的 steps 第 1 项的 lang 没写，要写成一串字",
    ],
    [
      "步骤里 at 是字",
      1,
      put("3", "steps", 0, "at"),
      "第 2 条的 steps 第 1 项的 at 不对，要写成一个数",
    ],
    [
      "删掉的块变成一串字",
      1,
      put("x", "steps", 0, "old"),
      "第 2 条的 steps 第 1 项的 old 不对，没写 key 时要写成整块 {…}",
    ],
    [
      "删掉的块没了",
      1,
      drop("steps", 0, "old"),
      "第 2 条的 steps 第 1 项的 key 没写，要写成一串字",
    ],
    ["新建版式缺 sheet", 2, drop("sheet"), "第 3 条的 sheet 没写，要写成 {…}"],
    ["新建版式的 sheet 缺 cut", 2, drop("sheet", "cut"), "第 3 条的 sheet 的 cut 没写，要写成 {…}"],
    [
      "新建版式的内容是 null",
      2,
      put(null, "sheet", "body"),
      "第 3 条的 sheet 的 body 不对，要写成 {…}",
    ],
    ["版式改名缺原来的名字", 3, drop("rename"), "第 4 条的 rename 没写，要写成 {…}"],
    ["版式改名缺现在的名字", 3, drop("layout"), "第 4 条的 layout 没写，要写成一串字"],
    [
      "改字那条多了 rename",
      0,
      put({ was: "x" }, "rename"),
      "第 1 条的 rename 多了，op 是 rename 时才写",
    ],
  ])(
    "%s：每种操作都说清是第几条、哪里不对、怎么办，稿子和历史都不动",
    async (_name, at, spoil, says) => {
      for (const [list, back] of [
        ["applied", "撤销"],
        ["undone", "重做"],
      ] as const) {
        const text =
          JSON.stringify(spoiled(list, at, spoil as (c: Entry) => unknown), null, 2) + "\n";
        writeFileSync(join(dir, HISTORY), text);
        for (const [action, { status, error }] of Object.entries(await everyAction())) {
          expect({ action, status }).toEqual({ action, status: 409 });
          expect(error).toStartWith(`${HISTORY} 写坏了：${list} 里${says}`);
          expect(error).toEndWith(
            `把这一条改好再试；改不好就删掉这一条，那处改动以后不能${back}，稿子不变`,
          );
        }
        expect(read(HISTORY)).toBe(text);
        expect(snapshot()).toEqual(sources);
      }
    },
  );

  test("好的历史读得进来：以前的版本多写的、不认识的内容照留，再改一处后原来几条一个字没变", async () => {
    const history = structuredClone(good);
    drop("steps", 0, "prev")(history.applied[1]!);
    drop("steps", 0, "next")(history.applied[1]!);
    put("以后的版本写的", "extra")(history.applied[0]!);
    writeFileSync(join(dir, HISTORY), JSON.stringify(history));
    expect((await change({ id: "c1", op: "fill", value: "#accent2" })).status).toBe(200);
    expect(JSON.stringify(JSON.parse(read(HISTORY)).applied.slice(0, -1))).toBe(
      JSON.stringify(history.applied),
    );
    expect((await call("GET", "/api/changes")).body.changes).toHaveLength(5);
    for (const _ of [...good.applied, 0])
      expect((await call("POST", "/api/undo")).status).toBe(200);
    expect(read(SUMMARY)).toBe(
      readFileSync(join(REPO, "skill-forge", "template", SUMMARY), "utf8"),
    );
  });
});

describe.skipIf(!hasChrome())("改动历史文件被改坏时的审稿页（真浏览器）", () => {
  test("打开页面就说清是哪一条坏了，稿子照样能看；改好再刷新，编辑回来", async () => {
    const chrome = Chrome.open(tempDir("forge-history-chrome-"));
    try {
      const session = await openPage(chrome);
      const run = (js: string) => evaluate(chrome, session, js);
      const ui = new Ui(run);
      writeFileSync(join(dir, HISTORY), JSON.stringify(spoiled("applied", 1, drop("steps"))));
      await chrome.call("Page.navigate", { url: base + "/" }, session);
      expect(await until("页面上说历史坏了", () => ui.warning())).toStartWith(
        `改稿打不开，${HISTORY} 写坏了：applied 里第 2 条的 steps 没写`,
      );
      expect(await run(`!!window.DECK.current().el.offsetParent`)).toBe(true);
      writeFileSync(join(dir, HISTORY), JSON.stringify(good));
      await chrome.call("Page.reload", {}, session);
      await until("编辑视图回来", () => run(`!!window.DECK && ${editing}`));
      expect(await ui.warning()).toBe(null);
    } finally {
      await chrome.close();
    }
  });
});
