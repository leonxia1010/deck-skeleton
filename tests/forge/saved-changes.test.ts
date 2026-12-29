import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { plainMessage } from "../../src/deck/error.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const SUMMARY = "pages/02-summary.forge",
  STORES = "pages/03-stores.forge",
  DECK = "deck.forge";
const META = 4,
  SHIFT = 8;
const KEYS: Record<string, [string, number, string?]> = {
  Escape: ["Escape", 27],
  Enter: ["Enter", 13, "\r"],
  Backspace: ["Backspace", 8],
};

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const settled = () => until("画完", () => run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
async function key(k: string, modifiers = 0): Promise<void> {
  const [code, vk, text] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  await chrome.call(
    "Input.dispatchKeyEvent",
    {
      type: text ? "keyDown" : "rawKeyDown",
      key: k,
      code,
      windowsVirtualKeyCode: vk,
      modifiers,
      ...(text ? { text } : {}),
    },
    session,
  );
  await chrome.call(
    "Input.dispatchKeyEvent",
    { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers },
    session,
  );
}
const type = (text: string) => chrome.call("Input.insertText", { text }, session);
const here = () => run(`window.DECK.current().name`) as Promise<string>;
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
const words = (id: string) =>
  `window.DECK.current().el.querySelector('.b[data-id="${id}"]:not([data-master]) > .tb')`;
const shown = (id: string) => run(`${words(id)}.textContent`) as Promise<string>;
async function startTyping(page: string, id: string, text: string): Promise<void> {
  await go(page);
  await run(
    `(() => { const u = ${words(id)}; window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`,
  );
}
async function retype(page: string, id: string, text: string): Promise<void> {
  await startTyping(page, id, text);
  await run(`window.DECK.ed.commit()`);
}
const save = () => key("s", META);
const allSaved = () =>
  until(
    "都存好了",
    async () => (await ui.saveButton()) === null && (await run(`!window.DECK.busy()`)),
  );
async function search(find: string): Promise<string[]> {
  await key("f", META);
  await type(find);
  return until("出结果", async () => {
    const hits = await ui.findHits();
    return hits.length > 0 && hits.every(hit => hit.includes(find)) && hits;
  });
}
async function openHistory(): Promise<void> {
  await ui.command("history-open");
  await until("历史列出来", async () => (await ui.historyUndoable()) || (await ui.historyEmpty()));
}

const raw = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
const tbox = (dir: string, file: string, id: string, lang = "zh") =>
  raw(dir, file)[lang].blocks.find((b: { id: string }) => b.id === id).tbox;
const files = (dir: string) =>
  Object.fromEntries(
    [DECK, ...readdirSync(join(dir, "pages")).map(name => `pages/${name}`)].map(file => [
      file,
      readFileSync(join(dir, file), "utf8"),
    ]),
  );
function outside(
  dir: string,
  file: string,
  touch: (blocks: { id: string; tbox: unknown }[]) => void,
): void {
  const body = raw(dir, file);
  touch(body.zh.blocks);
  writeFileSync(join(dir, file), JSON.stringify(body, null, 1));
}
const rewrite = (id: string, text: unknown) => (blocks: { id: string; tbox: unknown }[]) =>
  void (blocks.find(b => b.id === id)!.tbox = text);

async function fresh(load: () => unknown): Promise<void> {
  await run(`window.oldPage = true`);
  await load();
  await until("页面开好", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload),
  );
}
async function withDeck(
  body: (dir: string, base: string) => Promise<void>,
  prep: (dir: string) => void = () => {},
): Promise<void> {
  const dir = tempDir("forge-saved-");
  copyDemo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
    error: e => new Response(plainMessage(e) ?? "出错了", { status: 500 }),
  });
  const base = `http://127.0.0.1:${server.port}/`;
  await fresh(() => chrome.call("Page.navigate", { url: base }, session));
  try {
    await body(dir, base);
  } finally {
    await run(`window.DECK.ed.discard()`);
    void server.stop(true);
  }
}

describe.skipIf(!hasChrome())("forge 版的改动历史、查找替换、撞车和存不上（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-saved-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("⌘F 打字就出结果，没保存的改动也查得到；回车一处一处看；没有就说没找到；Esc 关掉", () =>
    withDeck(async dir => {
      const before = files(dir);
      await retype("summary", "sub", "先去成都看看");
      await go("cover");
      expect(await search("成都")).toEqual(["第 2 页　先去成都看看"]);
      await key("Enter");
      expect([await here(), await ui.picked()]).toEqual(["summary", "sub"]);
      await key("f", META);
      await type("城市");
      await until("换了词就换结果", async () => (await ui.findHits()).length === 2);
      await key("Enter");
      expect([await here(), await ui.picked()]).toEqual(["stores", "sub"]);
      await key("Enter");
      expect(await ui.picked()).toBe("stores");
      await key("Enter", SHIFT);
      expect(await ui.picked()).toBe("sub");
      await type("没有这样的字");
      expect(await until("说没找到", () => ui.findSaid())).toBe("没找到");
      await key("Escape");
      expect([await ui.findShown(), files(dir)]).toEqual([false, before]);
    }));

  test("只查现在的语言；勾上「所有语言」两种都列；母版里的字也查得到", () =>
    withDeck(async () => {
      const zh = await search("12");
      await ui.findEverywhere();
      const both = await until("两种语言", async () => {
        const hits = await ui.findHits();
        return hits.length > zh.length && hits;
      });
      const english = (hits: string[]) => hits.filter(hit => /[a-z]{4}/.test(hit)).length;
      expect([english(zh), english(both) > 0]).toEqual([0, true]);
      await ui.findEverywhere();
      await until("又只剩一种", async () => (await ui.findHits()).length === zh.length);
      await ui.fillFind("云杉", "");
      expect(
        await until("母版", async () => (await ui.findHits()).find(hit => hit.startsWith("母版"))),
      ).toContain("云杉");
    }));

  test("全部换掉算没保存的改动：文件不动，按一次 ⌘Z 全回来，换之前手改的那处还在；存了以后历史里是一批，整批撤掉", () =>
    withDeck(async dir => {
      const before = files(dir);
      await retype("summary", "sub", "上海先开，上海再开");
      const hits = await search("上海");
      await ui.focusReplacement();
      await type("沪");
      expect(await ui.replaceAllLabel()).toBe(`换掉这 ${hits.length} 处`);
      await ui.command("find-replace-all");
      await until("页面上换好", async () => (await shown("sub")) === "沪先开，沪再开");
      await settled();
      expect([await ui.toast(), await ui.saveButton(), files(dir)]).toEqual([
        `换了 ${hits.length} 处撤销`,
        "保存 9 处",
        before,
      ]);
      await key("z", META);
      await until(
        "一次全回来",
        async () =>
          (await ui.saveButton()) === "保存 1 处" && (await shown("sub")) === "上海先开，上海再开",
      );
      expect(
        await until("结果跟着回来", async () => (await ui.findHits()).length === hits.length),
      ).toBe(true);
      await key("z", META | SHIFT);
      await until("重做", async () => (await shown("sub")) === "沪先开，沪再开");
      await settled();
      await save();
      await allSaved();
      expect([
        tbox(dir, SUMMARY, "sub"),
        tbox(dir, SUMMARY, "c1-body"),
        raw(dir, STORES).zh.blocks.find((b: { id: string }) => b.id === "stores").table[1].tr[0],
      ]).toEqual(["沪先开，沪再开", "华东 8 家，华南 4 家。上半年先开沪和深圳。", "沪"]);
      await openHistory();
      expect(await ui.historyBatch()).toBe("把「上海」换成「沪」，8 处");
      expect(await ui.historyInBatch()).toBe(0);
      await ui.command("history-batch-group");
      await until("点开一批", async () => (await ui.historyInBatch()) === 8);
      await ui.command("history-undo-batch");
      await until("整批撤掉", async () => (await ui.historyBatch()) === null);
      expect(tbox(dir, SUMMARY, "sub")).toBe("上海先开，上海再开");
      await until("页面跟着回来", async () => (await shown("sub")) === "上海先开，上海再开");
      expect({ ...files(dir), [SUMMARY]: "" }).toEqual({ ...before, [SUMMARY]: "" });
    }));

  test("换这一处：同一块里有好几处时只换选中的那处，一段里分开写的样子留着", () => {
    const runs = [
      { text: "先上", st: "bold" },
      { text: "海，再上海", st: "italic" },
    ];
    return withDeck(
      async dir => {
        await search("上海");
        await ui.focusReplacement();
        await type("沪");
        expect((await ui.findHits()).slice(0, 2)).toEqual([
          "第 2 页　先上海，再上海",
          "第 2 页　先上海，再上海",
        ]);
        await ui.command("find-replace-one");
        await until(
          "换了前一处",
          async () =>
            (await run(`window.DECK.list()[1].querySelector('.b[data-id="sub"]').textContent`)) ===
            "先沪，再上海",
        );
        await settled();
        await save();
        await allSaved();
        expect(tbox(dir, SUMMARY, "sub")).toEqual({
          runs: [
            { text: "先沪", st: "bold" },
            { text: "，再上海", st: "italic" },
          ],
        });
      },
      dir => outside(dir, SUMMARY, rewrite("sub", { runs })),
    );
  });

  test("撞车：两边的字都看得到，别的照样存好；用我的、用文件里的、写成批注，三条路各走一次；先关掉也还在", () =>
    withDeck(async dir => {
      const clash = async (mine: string, theirs: string) => {
        await retype("summary", "sub", mine);
        await retype("summary", "title", `标题 ${mine}`);
        outside(dir, SUMMARY, rewrite("sub", theirs));
        await save();
        const said = await until("撞车", () => ui.clashText());
        expect(said).toContain(`第 2 页文件里的${theirs}你改的${mine}另外 1 处已经存好了`);
        expect([
          tbox(dir, SUMMARY, "title"),
          tbox(dir, SUMMARY, "sub"),
          await ui.saveButton(),
        ]).toEqual([`标题 ${mine}`, theirs, "1 处没存上"]);
        expect(await ui.clashChoices()).toEqual(["写成批注给 AI", "用文件里的", "用我的"]);
      };
      await clash("我的一", "他的一");
      await key("Escape");
      expect([await ui.clashShown(), await shown("sub")]).toEqual([false, "我的一"]);
      await save();
      await until("再存又问一次", () => ui.clashShown());
      await ui.command("clash-mine");
      await allSaved();
      expect(tbox(dir, SUMMARY, "sub")).toBe("我的一");
      await clash("我的二", "他的二");
      await ui.command("clash-theirs");
      await allSaved();
      await until("页面上是文件里的字", async () => (await shown("sub")) === "他的二");
      expect(tbox(dir, SUMMARY, "sub")).toBe("他的二");
      await clash("我的三", "他的三");
      await ui.command("clash-note");
      await allSaved();
      await ui.openPanel("comments");
      expect([
        await run(`document.querySelector("#rv").textContent`),
        tbox(dir, SUMMARY, "sub"),
      ]).toEqual([expect.stringContaining("我的三"), "他的三"]);
    }));

  test("替换的字撞了车也一样问，不会再存一次就盖掉别处改的", () =>
    withDeck(async dir => {
      await search("华东");
      await ui.focusReplacement();
      await type("东部");
      await ui.command("find-replace-all");
      await until("换好", async () =>
        (await run(`window.DECK.list()[1].textContent`)).includes("东部 8 家"),
      );
      await settled();
      outside(dir, SUMMARY, rewrite("c1-body", "华东的事另说"));
      await save();
      expect(await until("撞车", () => ui.clashText())).toContain(
        "文件里的华东的事另说你改的东部 8 家",
      );
      expect([tbox(dir, SUMMARY, "title"), tbox(dir, SUMMARY, "c1-body")]).toEqual([
        "2027 年开 12 家店，重心放在东部",
        "华东的事另说",
      ]);
      await ui.command("clash-mine");
      await allSaved();
      expect(tbox(dir, SUMMARY, "c1-body")).toContain("东部 8 家");
      await openHistory();
      expect(await ui.historyBatch()).toBe("把「华东」换成「东部」，3 处");
    }));

  test("存不上：横条说原因，按钮写几处没存上，改的还在；修好以后「再存一次」就存上", () =>
    withDeck(async dir => {
      const before = files(dir),
        pages = join(dir, "pages");
      await retype("summary", "sub", "存不进去的字");
      chmodSync(pages, 0o555);
      await save();
      const said = await until("横条", () => ui.warning()).finally(() => chmodSync(pages, 0o755));
      expect(said).toStartWith("没存上，改的还在页面上。");
      expect(said).toContain("没有权限读写");
      expect([await ui.saveButton(), await shown("sub"), files(dir)]).toEqual([
        "1 处没存上",
        "存不进去的字",
        before,
      ]);
      await key("f", META);
      for (const width of [1100, 1280]) {
        await chrome.call(
          "Emulation.setDeviceMetricsOverride",
          { width, height: 900, deviceScaleFactor: 1, mobile: false },
          session,
        );
        expect(
          await run(
            `(() => { const [a, b] = ['#fe-banner', '#fe-find'].map(css => document.querySelector(css).getBoundingClientRect()); return a.width > 0 && b.width > 0 && (a.right <= b.left || a.top >= b.bottom); })()`,
          ),
        ).toBe(true);
      }
      await key("Escape");
      await ui.command("save-again");
      await allSaved();
      expect([await ui.warning(), tbox(dir, SUMMARY, "sub")]).toEqual([null, "存不进去的字"]);
    }));

  test("正在打字就算一处没保存；都撤完了再撤，说存过的去改动历史里撤", () =>
    withDeck(async () => {
      expect(await ui.saveButton()).toBe(null);
      await startTyping("summary", "sub", "还没打完");
      expect([await ui.saveButton(), await run(`window.DECK.unsaved()`)]).toEqual(["保存 1 处", 1]);
      await key("Escape");
      await key("z", META);
      expect(await ui.saveButton()).toBe(null);
      await key("z", META);
      expect(await ui.toast()).toBe("没有可以撤销的了");
      await retype("summary", "sub", "存一次");
      await save();
      await allSaved();
      await key("z", META);
      expect(await ui.toast()).toBe("没保存的都撤完了，存过的在改动历史里撤改动历史");
    }));

  test("改动历史：没存过时写一句；点一条翻到那一页；说清等同步、同步好了、后来又改过；有没保存的先不让撤", () =>
    withDeck(async dir => {
      await run(
        `(() => { const real = window.fetch; window.fetch = async (...asked) => (asked[0] === 'api/changes' && (await new Promise(done => setTimeout(done, 200))), real(...asked)); })()`,
      );
      await ui.command("history-open");
      await ui.openPanel("history");
      expect(await until("回话慢、中间又重画过，也列得出来", () => ui.historyEmpty())).toBe(
        "还没有存过改动",
      );
      await retype("summary", "sub", "第一次改");
      await save();
      await allSaved();
      await retype("stores", "title", "别的页也改");
      await save();
      await allSaved();
      await until(
        "两条都等同步",
        async () =>
          (await ui.historyStates()).join() ===
          ["只改了中文，等着同步", "只改了中文，等着同步"].join(),
      );
      expect(await ui.historyTexts()).toEqual([
        "「上半年先开 7 家，上海和深圳打头」→「别的页也改」",
        "「今天要定的三件事」→「第一次改」",
      ]);
      expect(await ui.historyPlace()).toStartWith("第 3 页，中文");
      await go("cover");
      await ui.command("history-jump", 1);
      expect(await here()).toBe("summary");
      const { applied } = raw(dir, "review/changes.json");
      writeFileSync(join(dir, "review", "done.json"), JSON.stringify([applied[1].id]));
      outside(dir, SUMMARY, rewrite("sub", "别处又改"));
      await until("换上别处改的", async () => (await shown("sub")) === "别处又改");
      await openHistory();
      await until(
        "同步好了、后来又改过",
        async () => (await ui.historyStates()).join() === ["AI 同步好了", "后来又改过"].join(),
      );
      await retype("sales", "title", "没保存");
      await ui.command("history-undo-one", 0);
      expect([await ui.toast(), raw(dir, "review/changes.json").applied.length]).toEqual([
        "有 1 处没保存，先保存或放弃保存",
        2,
      ]);
    }));

  test("撤掉 AI 改的，历史里写着谁撤的、撤的是哪一句", () =>
    withDeck(async (dir, base) => {
      const call = async (path: string, method = "GET", body?: unknown) =>
        (
          await fetch(base + path, {
            method,
            ...(body
              ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
              : {}),
          })
        ).json();
      const waiting = Bun.spawn([process.execPath, CLI, "wait", "--by", "帮手", dir], {
        cwd: dir,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      await until("有人在等", async () => (await call("api/review")).ai.waiting.length > 0);
      const msgs = [{ by: "周宁", ts: new Date().toISOString(), text: "副标题写短一点" }];
      const marks = [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs }],
        { rev } = await call("api/review");
      await call("api/review", "PUT", {
        state: { v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } },
        md: "# 批注\n",
        rev,
      });
      const { ask } = await call("api/ask", "POST", { id: "m1", msgs });
      await waiting.exited;
      await go("summary");
      outside(dir, SUMMARY, rewrite("sub", "三件事"));
      await until("换上 AI 改的", async () => (await shown("sub")) === "三件事");
      const replied = Bun.spawnSync([process.execPath, CLI, "reply", ask.id, "改短了", dir], {
        cwd: dir,
      });
      expect(replied.exitCode).toBe(0);
      await call("api/undo", "POST", { ask: ask.id, by: "林可" });
      await until("换上撤回来的", async () => (await shown("sub")) === "今天要定的三件事");
      await openHistory();
      expect([await ui.historyBy(), await ui.historyTexts()]).toEqual([
        ["林可"],
        ["撤销 帮手 的改动　「副标题写短一点」"],
      ]);
      expect(tbox(dir, SUMMARY, "sub")).toBe("今天要定的三件事");
    }));
});
