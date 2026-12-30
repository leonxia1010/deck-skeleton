import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const SUMMARY = "pages/02-summary.forge",
  TITLE = "2027 年开 12 家店，重心放在华东",
  NEW_TITLE = "2027 年开 12 家店，八家在华东";

type Thread = {
  id: string;
  to?: string;
  kind: string;
  resolved?: boolean;
  msgs: { text: string }[];
  at?: { e: string };
  blocks?: string[];
  area?: object;
};
type Desk = {
  readonly dir: string;
  readonly threads: () => Thread[];
  readonly asks: () => { id: string; thread: Thread }[];
  readonly review: () => string;
  readonly waits: (by: string) => { readonly out: () => string; readonly over: () => boolean };
  readonly answers: (id: string, text: string, ...more: string[]) => void;
  readonly rewrites: (from: string, to: string) => void;
  readonly stops: () => void;
};

let chrome: Chrome, session: string;
const running = new Set<Bun.Subprocess>();
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const js = JSON.stringify;
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
const press = async (key: string, code: string, vk: number, modifiers = 0) => {
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key, code, windowsVirtualKeyCode: vk, modifiers },
      session,
    );
};
const write = async (text: string) => {
  await chrome.call("Input.insertText", { text }, session);
  await press("Enter", "Enter", 13);
};
const at = async (type: string, x: number, y: number, buttons = 0) =>
  chrome.call(
    "Input.dispatchMouseEvent",
    { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: 1 },
    session,
  );
const click = async (x: number, y: number) => {
  await at("mouseMoved", x, y);
  await at("mousePressed", x, y, 1);
  await at("mouseReleased", x, y);
};
const middleOf = (id: string) =>
  run(
    `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="${id}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
  ) as Promise<[number, number]>;
const select = (...ids: string[]) =>
  run(
    `window.DECK.shell.select(${js(ids)}.map(id => window.DECK.current().el.querySelector('.b[data-id="' + id + '"]:not([data-master])')))`,
  );
const seen = (css: string) =>
  run(
    `[...document.querySelectorAll(${js(css)})].filter(n => n.getBoundingClientRect().width > 0).map(n => n.textContent)`,
  ) as Promise<string[]>;
const card = async () => (await seen("#rv .fe-cc")).join("\n");
const says = (what: string) =>
  until(`面板写着「${what}」`, async () => (await card()).includes(what));
const button = (label: string, where = "#rv") =>
  run(
    `[...document.querySelectorAll(${js(`${where} button`)})].find(b => b.textContent === ${js(label)} || b.title === ${js(label)}).click()`,
  );
const tab = (to: "ai" | "people") =>
  run(`document.querySelector('.fe-tab[data-tab=${to}]').click()`);
const titleOnPage = () =>
  run(
    `window.DECK?.current?.().el.querySelector('.b[data-id="title"]')?.textContent.trim() ?? null`,
  ).catch(midReload);

async function withDeck(
  body: (desk: Desk) => Promise<void>,
  { ip = "127.0.0.1", old = {} as Record<string, object[]>, found = [] as string[] } = {},
): Promise<void> {
  const dir = tempDir("forge-comment-ai-"),
    file = join(dir, "review", "comments.json"),
    asks = join(dir, "review", "ai", "asks");
  copyDemo(dir);
  mkdirSync(join(dir, "review"), { recursive: true });
  if (Object.keys(old).length)
    writeFileSync(
      file,
      js({
        v: 2,
        deck: "",
        all: [],
        choices: {},
        pages: Object.fromEntries(Object.entries(old).map(([page, marks]) => [page, { marks }])),
      }),
    );
  const service = new ForgeService(dir, async () => found);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, ip),
  });
  await run(`window.oldPage = true`);
  await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
  await until("页面开好", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && (${editing} || ${ip !== "127.0.0.1"})`,
    ).catch(midReload),
  );
  const here = new Set<Bun.Subprocess>();
  try {
    await body({
      dir,
      threads: () => {
        if (!existsSync(file)) return [];
        const { all, pages } = JSON.parse(readFileSync(file, "utf8")) as {
          all: Thread[];
          pages: Record<string, { marks: Thread[] }>;
        };
        return [...all, ...Object.values(pages).flatMap(page => page.marks)];
      },
      asks: () =>
        existsSync(asks)
          ? readdirSync(asks)
              .filter(name => name.endsWith(".json"))
              .map(name => JSON.parse(readFileSync(join(asks, name), "utf8")))
          : [],
      review: () =>
        existsSync(join(dir, "review", "review.md"))
          ? readFileSync(join(dir, "review", "review.md"), "utf8")
          : "",
      waits: by => {
        const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", by, dir], {
          cwd: dir,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        running.add(proc);
        here.add(proc);
        let out = "",
          over = false;
        void (async () => {
          for await (const chunk of proc.stdout) out += new TextDecoder().decode(chunk);
          over = true;
        })();
        return { out: () => out, over: () => over };
      },
      answers: (id, text, ...more) =>
        expect(spawn([process.execPath, CLI, "reply", id, text, ...more, dir], dir).code).toBe(0),
      rewrites: (from, to) => {
        const raw = readFileSync(join(dir, SUMMARY), "utf8");
        expect(raw).toContain(from);
        writeFileSync(join(dir, SUMMARY), raw.replace(from, to));
      },
      stops: () => here.forEach(proc => proc.kill("SIGKILL")),
    });
  } finally {
    await run(`window.DECK.ed.discard()`);
    void server.stop(true);
  }
}
const oneAsk = async (desk: Desk) => (await until("交出去了", async () => desk.asks()[0]))!;
const old = (id: string, text: string, more: object = {}) => ({
  id,
  kind: "el",
  lang: "zh",
  quote: TITLE,
  at: { e: "title", tag: "div", text: TITLE },
  msgs: [{ by: "小周", ts: "2026-01-01T09:00:00.000Z", text }],
  ...more,
});

describe.skipIf(!hasChrome())("网页上的批注和问 AI（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-comment-ai-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
  });
  afterEach(() => {
    running.forEach(proc => proc.kill("SIGKILL"));
    running.clear();
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("选中标题按 C 写一句，回车就交给 AI；没人在等时面板里有一句能复制到终端的话", () =>
    withDeck(async desk => {
      await go("summary");
      await select("title");
      await press("c", "KeyC", 67);
      await write("点明八家在华东");
      const ask = await oneAsk(desk);
      expect(ask.thread.msgs.map(said => said.text)).toEqual(["点明八家在华东"]);
      expect(desk.threads().map(({ to, at }) => [to, at?.e])).toEqual([["ai", "title"]]);
      await ui.command("comment-panel-toggle");
      await says("等 AI 处理");
      expect((await seen("#rv .fe-calls")).join()).toMatch(
        /没有 AI 在等.*bun skeleton\/cli\.js wait --by 你的名字/,
      );
      expect(desk.review()).toContain("点明八家在华东");
      expect(desk.review()).toMatch(/bun skeleton\/cli\.js reply \S+ /);
      expect(desk.review()).toContain("不要自己写时间");
    }));

  test("选中标题按 C，不写了按 Esc：小框关掉，标题还选着", () =>
    withDeck(async () => {
      await go("summary");
      await select("title");
      await press("c", "KeyC", 67);
      expect([(await seen(".fe-cbox textarea")).length, await ui.picked()]).toEqual([1, null]);
      await press("Escape", "Escape", 27);
      expect([(await seen(".fe-cbox textarea")).length, await ui.picked()]).toEqual([0, "title"]);
    }));

  test("有人在等：页面写着谁在等、接到了、改好了、改了什么；撤销这一处稿子就回到之前，再恢复又改回去", () =>
    withDeck(async desk => {
      const before = readFileSync(join(desk.dir, SUMMARY), "utf8"),
        waiter = desk.waits("小助手");
      await go("summary");
      await ui.command("comment-panel-toggle");
      await until(
        "页面写着谁在等",
        async () => (await seen("#rv .fe-calls")).join() === "小助手 在等",
      );
      await select("title");
      await press("c", "KeyC", 67);
      await write("点明八家在华东");
      const { id } = await oneAsk(desk);
      await says("小助手 接到了");
      expect((await seen("#rv .fe-calls")).join()).toBe("小助手 在改");
      await until("终端打印", async () => waiter.over());
      expect(waiter.out()).toContain("点明八家在华东");
      desk.rewrites(TITLE, NEW_TITLE);
      desk.answers(id, "标题点明了八家在华东");
      await says("小助手 改好了");
      const told = await card();
      for (const part of ["标题点明了八家在华东", TITLE, NEW_TITLE]) expect(told).toContain(part);
      await until("页面换成新标题", async () => (await titleOnPage()) === NEW_TITLE);
      await says("版面查过，没有问题");
      await button("看改了什么");
      expect(await run(`document.querySelectorAll('.fe-pins .fe-changed').length`)).toBe(1);
      await button("撤销这处");
      await says("已撤销");
      expect(readFileSync(join(desk.dir, SUMMARY), "utf8")).toBe(before);
      await until("页面回到旧标题", async () => (await titleOnPage()) === TITLE);
      expect(await run(`document.querySelectorAll('.fe-pins .fe-changed').length`)).toBe(0);
      await button("恢复这处");
      await until("又改回去", async () =>
        readFileSync(join(desk.dir, SUMMARY), "utf8").includes(NEW_TITLE),
      );
      await says("小助手 改好了");
    }));

  test("用户复制了 AI 改过的页又接着写：撤销以后底下的提示和这一条上都写着哪里还有 AI 的字，刷新以后这一条上还在；把那一块换成自己的字，这一句就没了", () =>
    withDeck(async desk => {
      const waiter = desk.waits("小助手");
      await go("summary");
      await ui.command("comment-panel-toggle");
      await until(
        "页面写着谁在等",
        async () => (await seen("#rv .fe-calls")).join() === "小助手 在等",
      );
      await select("title");
      await press("c", "KeyC", 67);
      await write("点明八家在华东");
      const { id } = await oneAsk(desk);
      await until("终端打印", async () => waiter.over());
      desk.rewrites(TITLE, NEW_TITLE);
      const base = (await run(`location.origin`)) as string,
        listed = async () =>
          (await (await fetch(`${base}/api/edit`)).json()) as {
            pages: string[];
            revs: Record<string, string>;
          },
        edits = async (file: string, more: object) => {
          const { pages, revs } = await listed(),
            done = await fetch(`${base}/api/edit`, {
              method: "POST",
              body: js({ file, rev: revs[file], pages, lang: "zh", ...more }),
            });
          expect(done.status).toBe(200);
        };
      await edits("pages/summary-2.forge", {
        op: "page-copy",
        of: SUMMARY,
        rev: (await listed()).revs[SUMMARY],
      });
      const twin = (await listed()).pages.find(file => file.endsWith("summary-2.forge"))!;
      await edits(twin, { op: "para-add", id: "title", at: 1, value: "我接着写的一段" });
      desk.answers(id, "标题点明了八家在华东");
      await says("小助手 改好了");
      await button("撤销这处");
      const line = "撤销没动你复制出来的 1 处，里面还有 小助手 改的：第 3 页 summary-2 的块 title";
      await until("底下的提示说了哪里还有", async () => (await ui.toast()).includes(line));
      await says("已撤销");
      await says(line);
      expect(
        await run(
          `(() => { const row = [...document.querySelectorAll('#rv .fe-cc .fe-state')].find(n => n.textContent.includes('撤销没动你复制出来的')), card = row.closest('.fe-cc').getBoundingClientRect(), box = row.getBoundingClientRect(); return box.height > 0 && row.scrollWidth <= row.clientWidth + 1 && box.left >= card.left && box.right <= card.right + 1; })()`,
        ),
      ).toBe(true);
      expect(readFileSync(join(desk.dir, SUMMARY), "utf8")).toContain(TITLE);
      expect(readFileSync(join(desk.dir, twin), "utf8")).toContain(NEW_TITLE);
      await run(`window.oldPage = true, location.reload()`).catch(midReload);
      await until("页面重新开好", () =>
        run(
          `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
        ).catch(midReload),
      );
      if (!(await seen("#rv .fe-cc")).length) await ui.command("comment-panel-toggle");
      await says(line);
      await edits(twin, { op: "text", id: "title", value: "我自己另写的标题" });
      await until("这一句没了", async () => !(await card()).includes("撤销没动你复制出来的"));
      expect(await card()).toContain("已撤销");
    }));

  test("只回了话、没动稿子，页面不用刷新就看得到；说做不了的写着出错了，能重新交", () =>
    withDeck(async desk => {
      desk.waits("小助手");
      await go("summary");
      await ui.command("comment-panel-toggle");
      await until("在等", async () => (await seen("#rv .fe-calls")).join() === "小助手 在等");
      await run(
        `(() => { window.samePage = true; const f = document.querySelector('#rv .fe-whole'); f.focus(); })()`,
      );
      await write("整份稿子的单位统一成万元");
      const { id } = await oneAsk(desk);
      expect(desk.threads()[0]!.kind).toBe("deck");
      await says("接到了");
      desk.answers(id, "单位有两种，先说清用哪一种", "--failed");
      await says("小助手 出错了");
      expect(await card()).toContain("单位有两种，先说清用哪一种");
      await button("重新交");
      await until("又交了一次", async () => desk.asks().length === 2);
      await says("等 AI 处理");
      expect(await run(`window.samePage`)).toBe(true);
    }));

  test("查版面查出来的、撤销退不回的文件都写在这一条下面；改过的地方后来又动过，不给「撤销这处」，写着后来又改过", () =>
    withDeck(
      async desk => {
        const waiter = desk.waits("小助手");
        await go("summary");
        await ui.command("comment-panel-toggle");
        await until("在等", async () => (await seen("#rv .fe-calls")).join() === "小助手 在等");
        await ui.command("ask-open");
        await write("标题和稿子名都换掉");
        const { id } = await oneAsk(desk);
        await until("接到", async () => waiter.over());
        desk.rewrites(TITLE, NEW_TITLE);
        const settings = join(desk.dir, "deck.json"),
          raw = JSON.parse(readFileSync(settings, "utf8"));
        writeFileSync(settings, js({ ...raw, title: "换过的稿子名" }));
        desk.answers(id, "都换了");
        await says("版面有 1 处要看");
        expect(await card()).toContain("块 title 的字超出自己的框");
        expect(await card()).toContain("deck.json 撤销时退不回，要自己改");
        expect(await card()).toContain("撤销这处");
        desk.rewrites(NEW_TITLE, "后来又改的标题");
        await until("页面换成后来的标题", async () => (await titleOnPage()) === "后来又改的标题");
        await says("后来又改过，撤不了这处");
        expect(await card()).not.toContain("撤销这处");
      },
      { found: ["第 2 页 summary（zh）：块 title 的字超出自己的框：比框高 20 pt"] },
    ));

  test("说做不了，可是改过的文件撤销退不回：收起、打开这一条都写着是哪几个文件，不给「撤销这处」；刷新以后还在", () =>
    withDeck(async desk => {
      const page = "pages/03-stores.forge",
        second = "pages/stores~2.forge",
        BACK = `${SUMMARY}、${page}、${second} 撤销时退不回，要自己改`,
        whole = readFileSync(join(desk.dir, page), "utf8");
      const notes = () => seen("#rv .fe-cc .fe-state");
      const shows = async () => {
        await says("说不清要改成什么");
        expect(await notes()).toEqual(["小助手 出错了", BACK]);
        expect((await card()).includes("撤销这处")).toBe(false);
      };
      writeFileSync(join(desk.dir, second), whole);
      const waiting = desk.waits("小助手");
      await go("summary");
      await select("title");
      await press("c", "KeyC", 67);
      await write("标题短一点");
      await until("接到了", async () => waiting.over());
      desk.rewrites(TITLE, NEW_TITLE);
      for (const file of [page, second])
        writeFileSync(join(desk.dir, file), whole.trimEnd().slice(0, -1));
      desk.answers(desk.asks()[0]!.id, "说不清要改成什么", "--failed");
      await ui.openPanel("comments");
      await shows();
      await run(`document.querySelector('#rv .fe-cc-main').click()`);
      await until("打开这一条", () => run(`!!document.querySelector('#rv .fe-cc.on')`));
      await shows();
      for (const file of [page, second]) writeFileSync(join(desk.dir, file), whole);
      await run(`(window.oldPage = true, location.reload())`);
      await until("刷新好", () =>
        run(`!window.oldPage && !!window.DECK && !!window.DECK.ed && ${editing}`).catch(midReload),
      );
      await ui.openPanel("comments");
      await shows();
    }));

  test("两个在等：先点一个再发，只交给点中的那个", () =>
    withDeck(async desk => {
      const first = desk.waits("甲"),
        second = desk.waits("乙");
      await go("summary");
      await ui.command("comment-panel-toggle");
      await until("两个都在等", async () =>
        /^(甲、乙|乙、甲) 在等$/.test((await seen("#rv .fe-calls")).join()),
      );
      await ui.command("ask-open");
      await write("把标题改短");
      expect((await ui.menuRows()).map(row => row.label).sort()).toEqual(["甲", "乙"].sort());
      expect(desk.asks()).toEqual([]);
      await run(
        `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => b.textContent === '乙').click()`,
      );
      await until("乙接到", async () => second.over());
      expect(second.out()).toContain("把标题改短");
      expect(first.over()).toBe(false);
    }));

  test("问 AI：选中两块再开，写着是哪两块；用箭头再点一块；发出去的一句带着这三块", () =>
    withDeck(async desk => {
      await go("summary");
      await select("title", "sub");
      await press("/", "Slash", 191);
      expect(await seen(".fe-ask .fe-ref")).toEqual([TITLE, "今天要定的三件事"]);
      await run(`document.querySelector('.fe-ask [data-cmd=ask-point]').click()`);
      expect(await ui.placingComment()).toBe(true);
      await click(...(await middleOf("c1-body")));
      expect((await seen(".fe-ask .fe-ref")).at(-1)).toBe("还有 1 样");
      await write("这几处说的是同一件事，合成一句");
      const ask = await oneAsk(desk);
      expect(ask.thread.msgs[0]!.text).toBe("这几处说的是同一件事，合成一句");
      expect(desk.threads()[0]!.blocks).toEqual(["title", "sub", "c1-body"]);
      expect(await seen(".fe-ask")).toEqual([]);
    }));

  test("留言：不勾「发给 AI」就只给人看，不进 review.md，也没人接；点「交给 AI」才算数", () =>
    withDeck(async desk => {
      await go("summary");
      await press("c", "KeyC", 67);
      await click(...(await middleOf("title")));
      await run(`document.querySelector('.fe-cbox input').click()`);
      await write("这一页先别动，等财务的数");
      await until("留言存好", async () => desk.threads().length === 1);
      expect(desk.threads()[0]!.to).toBe("people");
      expect(desk.asks()).toEqual([]);
      expect(desk.review()).not.toContain("等财务的数");
      await run(
        `Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } })`,
      );
      await ui.command("comment-copy-all");
      expect(await run(`window.copied`)).toContain("等财务的数");
      await ui.command("comment-panel-toggle");
      await tab("people");
      await run(`document.querySelector('#rv .fe-cc-main').click()`);
      await button("交给 AI", "#rv .fe-acts");
      await oneAsk(desk);
      await until("进了 review.md", async () => desk.review().includes("等财务的数"));
      expect(desk.threads()[0]!.to).toBe("ai");
    }));

  test("以前写的批注没说给谁，算交给 AI 的；解决、重开、回复、删掉、放回来都在", () =>
    withDeck(
      async desk => {
        await go("summary");
        await ui.command("comment-panel-toggle");
        expect(await seen(".fe-side-head .fe-tab.on")).toEqual(["交给 AI 的 1"]);
        await says("还没交给 AI");
        await run(`document.querySelector('#rv .fe-cc-main').click()`);
        await button("解决");
        await until("解决了", async () => desk.threads()[0]!.resolved === true);
        expect(await seen("#rv .fe-cc")).toEqual([]);
        await ui.command("comment-show-resolved");
        expect(await seen("#rv .fe-cc.fe-done")).toHaveLength(1);
        await run(`document.querySelector('#rv .fe-cc-main').click()`);
        await button("重新打开");
        await until("重开了", async () => !desk.threads()[0]!.resolved);
        await run(
          `document.querySelector('#rv .fe-cc.on textarea') || document.querySelector('#rv .fe-cc-main').click()`,
        );
        await run(`document.querySelector('#rv .fe-cc.on textarea').focus()`);
        await write("补一句：数字别改");
        expect((await oneAsk(desk)).thread.msgs.map(said => said.text)).toEqual([
          "标题太长",
          "补一句：数字别改",
        ]);
        await button("更多", "#rv .fe-acts");
        for (const label of ["删掉这一串", "再点一次就删掉"])
          await run(
            `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => b.textContent === ${js(label)}).click()`,
          );
        await until("删了", async () => desk.threads().length === 0);
        await button("放回来", "#toast");
        await until("放回来了", async () => desk.threads().length === 1);
        expect(await card()).toContain("标题太长");
        expect(desk.threads()[0]!.msgs).toHaveLength(2);
      },
      { old: { summary: [old("m1", "标题太长")] } },
    ));

  test("指着的那样东西没了：批注还在，写着找不到了；这一页和全部能切换", () =>
    withDeck(
      async () => {
        await go("summary");
        await ui.command("comment-panel-toggle");
        await tab("people");
        expect(await seen("#rv .fe-cc")).toHaveLength(2);
        expect((await seen("#rv .fe-cc")).find(text => text.includes("旧标志换掉"))).toContain(
          "找不到了",
        );
        await button("这一页");
        expect(await seen("#rv .fe-cc")).toHaveLength(1);
        await ui.command("comment-scope-all");
        expect(await seen("#rv .fe-cc")).toHaveLength(2);
      },
      {
        old: {
          summary: [
            old("m1", "旧标志换掉", {
              to: "people",
              quote: "没有这句",
              at: { e: "gone", tag: "div", text: "没有这句" },
            }),
          ],
          stores: [old("m2", "表头加粗", { to: "people" })],
        },
      },
    ));

  test("拖一个框写一句：记下框里的几块；写到一半点别处不丢，能接着写", () =>
    withDeck(async desk => {
      await go("summary");
      const [left, top] = await run(
        `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="title"]').getBoundingClientRect(); return [r.left - 6, r.top - 6]; })()`,
      );
      const [right, bottom] = await run(
        `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="sub"]').getBoundingClientRect(); return [r.right + 6, r.bottom + 6]; })()`,
      );
      await press("c", "KeyC", 67);
      await at("mousePressed", left, top, 1);
      await at("mouseMoved", (left + right) / 2, (top + bottom) / 2, 1);
      await at("mouseMoved", right, bottom, 1);
      await at("mouseReleased", right, bottom);
      await chrome.call("Input.insertText", { text: "这两行离得太近" }, session);
      await press("Escape", "Escape", 27);
      expect(await seen(".fe-cbox")).toEqual([]);
      await button("接着写", "#toast");
      expect(await run(`document.querySelector('.fe-cbox textarea').value`)).toBe("这两行离得太近");
      await press("Enter", "Enter", 13);
      await oneAsk(desk);
      expect(desk.threads()[0]!.blocks?.slice().sort()).toEqual(["sub", "title"]);
      expect(desk.threads()[0]!.area).toBeDefined();
      expect(desk.review()).toMatch(/一块区域（.*里面是块 (title、sub|sub、title)）/);
    }));

  test("别的电脑打开：看得到批注，能写留言，没有交给 AI 的入口", () =>
    withDeck(
      async desk => {
        await go("summary");
        await ui.command("show-bar-comments");
        await says("标题太长");
        await press("c", "KeyC", 67);
        await click(...(await middleOf("title")));
        expect(await seen(".fe-cbox .fe-check, .fe-cbox .fe-at")).toEqual([]);
        await write("我觉得挺好");
        await until("留言存好", async () => desk.threads().length === 2);
        expect(desk.threads().find(one => one.msgs[0]!.text === "我觉得挺好")!.to).toBe("people");
        for (const to of ["ai", "people"] as const) {
          await tab(to);
          await run(
            `document.querySelector('#rv .fe-cc.on') || document.querySelector('#rv .fe-cc-main').click()`,
          );
          expect(
            (await seen("#rv button")).filter(label =>
              /^(交给 AI|重新交|不交给 AI 了|撤销这处|复制这句)$/.test(label),
            ),
          ).toEqual([]);
        }
        expect(await seen(".fe-askb, .fe-ask, #rv .fe-calls")).toEqual([]);
        expect(desk.asks()).toEqual([]);
      },
      { ip: "192.168.1.20", old: { summary: [old("m1", "标题太长")] } },
    ));
});
