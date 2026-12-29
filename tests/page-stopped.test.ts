import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import {
  cleanUp,
  hasChrome,
  newDeck,
  tempDir,
  until,
  ZH,
  type Deck,
  type Server,
} from "./harness.ts";

const OLD_LINE = "不用图片或符号字符冒充项目符号";

describe.skipIf(!hasChrome())("本地服务停了以后在网页上点一下（真浏览器）", () => {
  let chrome: Chrome, session: string, deck: Deck, s: Server;
  const profile = tempDir("page-stopped-chrome-");
  const run = (js: string) => evaluate(chrome, session, js);
  const js = (value: unknown) => JSON.stringify(value);
  const buttons = (label: string, within = "body") =>
    `[...document.querySelectorAll(${js(`${within} button`)})].filter(b => b.offsetParent && b.textContent.startsWith(${js(label)}))`;
  const press = async (label: string, within?: string) => {
    await until(`「${label}」能点`, () =>
      run(`(b => !!b && !b.disabled)(${buttons(label, within)}[0])`),
    );
    await run(`${buttons(label, within)}[0].click()`);
  };
  const toast = (): Promise<string> =>
    run(
      `(t => t.classList.contains('open') ? t.textContent : '')(document.getElementById('toast'))`,
    );
  const tip = (): Promise<string> => run(`document.querySelector('.sh-tip').textContent`);
  const says = async (what: string, where: () => Promise<string>) => {
    const said = new Set<string>();
    await until(`说「${what}」`, async () => {
      const now = await where();
      said.add(now);
      return now === what;
    }).catch((e: Error) => {
      throw new Error(`${e.message}，说的是 ${js([...said])}`);
    });
  };
  const mark = () => run(`void (window.before = true)`);
  const reopened = () =>
    until("页面重开", () =>
      run(
        `!window.before && document.readyState === 'complete' && !!document.querySelector('#sh-top') && document.body.classList.contains('sh') && !!window.DECK?.newComment`,
      ).catch(() => false),
    );
  const again = async () => {
    s = await deck.serve({ port: s.port });
  };
  const change = async (html = "改过的一条") => {
    const at = await s.at("text", ZH, { text: OLD_LINE });
    await s.save([{ page: "text", lang: ZH, at, html }]);
  };
  const open = async () => {
    await mark();
    await chrome.call("Page.navigate", { url: `${s.url}/` }, session);
    await reopened();
  };
  const history = async () => {
    await run(`document.body.classList.contains('rv-open') || window.DECK.toggleReview?.()`);
    if (!(await run(`document.body.classList.contains('rv-open')`)))
      await run(`document.getElementById('rvb').click()`);
    await press("历史", ".rv-tabs");
  };
  const comment = async (text: string) => {
    await run(
      `['c', 'Enter'].forEach(key => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))`,
    );
    await until("能写批注", () => run(`!!document.querySelector('#rv-card.open textarea')`));
    await run(
      `(box => { box.value = ${js(text)}; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })(document.querySelector('#rv-card.open textarea'))`,
    );
  };
  const asked = () =>
    run(
      `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/mtime') && r.responseEnd)`,
    );
  const stored = (text: string) =>
    deck.has("review/comments.json") && deck.read("review/comments.json").includes(text);

  beforeAll(async () => {
    chrome = Chrome.open(join(profile));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });
  beforeEach(async () => {
    deck = newDeck();
    s = await deck.serve();
  });
  afterEach(async () => {
    await deck[Symbol.asyncDispose]();
  });

  test("整批撤掉：说没撤掉、服务停了；服务起来再点就撤掉", async () => {
    const done = await s.post("/api/replace", { find: OLD_LINE, to: "改过的一条", write: true });
    expect(done.status).toBe(200);
    await open();
    await history();
    await until("那一批列出来", () => run(`${buttons("整批撤掉")}.length === 1`));
    await s.stop();
    await press("整批撤掉");
    await says("没撤掉：本地服务停了", toast);
    expect(deck.page("text")).toContain("改过的一条");
    await again();
    await mark();
    await press("整批撤掉");
    await until("撤掉了", async () => deck.page("text").includes(OLD_LINE));
    await reopened();
  });

  test("全部替换：查找和换掉都说没做成、服务停了，不留着上一次查到的；服务起来再点就换掉", async () => {
    await open();
    await history();
    const fill = (find: string, to: string) =>
      run(
        `(([find, to]) => { find.value = ${js(find)}; to.value = ${js(to)}; })(document.querySelectorAll('.ed-replace > input'))`,
      );
    const listed = (): Promise<string> =>
      run(`document.querySelector('.ed-replace > .rv-marks').innerText`);
    await fill(OLD_LINE, "改过的一条");
    await press("查一下会改到哪");
    await until("查到一处", async () => (await listed()).includes("换掉这 1 处"));
    await s.stop();
    await press("换掉这 1 处");
    await says("没换掉：本地服务停了", toast);
    await press("查一下会改到哪");
    await says("没查到：本地服务停了", listed);
    await again();
    await press("查一下会改到哪");
    await until("又查到一处", async () => (await listed()).includes("换掉这 1 处"));
    await mark();
    await press("换掉这 1 处");
    await until("换掉了", async () => deck.page("text").includes("改过的一条"));
    await reopened();
  });

  test("存档的对比、退回、结束对比：各说哪件事没做成、服务停了；服务起来再点就做成", async () => {
    await change();
    await until(
      "留了第二份存档",
      async () => (await s.get("/api/archives")).body.timeline.length > 1,
    );
    await open();
    await history();
    await until("存档列出来", () => run(`${buttons("退回")}.length > 0`));
    await run(`document.querySelectorAll('.sh-fold').forEach(b => b.click())`);
    const last = (label: string) => run(`${buttons(label, "#rv")}.at(-1).click()`);
    const restore = async (label: string) => {
      await last("退回");
      await press(label, "#sh-menu.open");
      await press(`再点一次：${label}`, "#sh-menu.open");
    };
    await s.stop();
    await last("对比");
    await says("没开始对比：本地服务停了", tip);
    await restore("整份退回到这一份");
    await says("没退回：本地服务停了", tip);
    await run(`document.querySelector('.sh-tip').textContent = ''`);
    await restore("只退第 1 页");
    await says("没退回：本地服务停了", tip);
    await again();
    await mark();
    await last("对比");
    await reopened();
    await history();
    await until("正在对比", () => run(`${buttons("结束")}.length === 1`));
    await s.stop();
    await press("结束");
    await says("没结束对比：本地服务停了", tip);
    await again();
    await run(`document.querySelectorAll('.sh-fold').forEach(b => b.click())`);
    await mark();
    await restore("整份退回到这一份");
    await until("退回了", async () => deck.page("text").includes(OLD_LINE));
    await reopened();
  });

  test("放回删掉的页：说没退回、服务停了；服务起来再点就放回来", async () => {
    const file = deck.pageFile("text");
    deck.remove(file);
    await until("留了第二份存档", async () => {
      await s.get("/api/mtime");
      deck.runOk("build");
      return (await s.get("/api/archives")).body.timeline.length > 1;
    });
    await open();
    await history();
    await until("存档列出来", () => run(`${buttons("退回")}.length > 0`));
    await run(`document.querySelectorAll('.sh-fold').forEach(b => b.click())`);
    const pickGone = async () => {
      await run(`${buttons("退回", "#rv")}.at(-1).click()`);
      await press("删掉的页", "#sh-menu.open");
      await press("退回 text", "#sh-menu.open");
    };
    await pickGone();
    await s.stop();
    await press("再点一次：把 text", "#sh-menu.open");
    await says("没退回：本地服务停了", tip);
    await again();
    await pickGone();
    await mark();
    await press("再点一次：把 text", "#sh-menu.open");
    await until("放回来了", async () => deck.has(file));
    await reopened();
  });

  test("导出：没发出去、出到一半服务停了，都说出来，按钮还能点；服务起来再点就出好", async () => {
    await open();
    const said = (): Promise<string> => run(`document.querySelector('.sh-export').innerText`);
    const slow = `(real => { window.fetch = (path, how) => path === 'api/export' && how ? Promise.resolve(Response.json({ state: 'running', name: '稿子.html', seconds: 0 })) : real(path, how); window.mend = () => { window.fetch = real; }; })(window.fetch)`;
    await press("导出", "#sh-top");
    await run(slow);
    await s.stop();
    await press("导出", "#sh-dlg .sh-dfoot");
    await says("没出来：本地服务停了。重新开着，再导出一次", said);
    await run(`window.mend()`);
    await press("导出", "#sh-dlg .sh-dfoot");
    await says("导出没发出去，本地服务还开着吗", said);
    await again();
    await press("导出", "#sh-dlg .sh-dfoot");
    await until("出好了", async () => (await said()).includes("出好了：稿子.html"), 60);
  });

  test("批注没存上时服务重开、稿子也变了：先存上再重开页面，批注还在", async () => {
    await open();
    await until("页面问过一次稿子变没变", asked);
    await s.stop();
    await comment("这一页太满");
    await says("没存上：本地服务停了", toast);
    deck.swap("text", OLD_LINE, "改过的一条");
    deck.runOk("build");
    await mark();
    await again();
    await reopened();
    await until("批注存进文件", async () => stored("这一页太满"));
  });

  test("批注没存上，服务起来以后不用再写一条就存上", async () => {
    await open();
    await s.stop();
    await comment("这一页太满");
    await says("没存上：本地服务停了", toast);
    await again();
    await until("批注存进文件", async () => stored("这一页太满"));
  });

  test("服务没停、只是写不进文件：全部替换说的是真的原因，不说服务停了", async () => {
    await open();
    await history();
    await run(
      `(([find, to]) => { find.value = ${js(OLD_LINE)}; to.value = '改过的一条'; })(document.querySelectorAll('.ed-replace > input'))`,
    );
    await press("查一下会改到哪");
    await until("查到一处", () => run(`${buttons("换掉这 1 处")}.length === 1`));
    const pages = deck.path("pages"),
      file = deck.path(deck.pageFile("text"));
    chmodSync(file, 0o444);
    chmodSync(pages, 0o555);
    try {
      await press("换掉这 1 处");
      await until("说一句", async () => (await toast()) !== "");
      expect(await toast()).toMatch(/02-text\.html/);
    } finally {
      chmodSync(pages, 0o755);
      chmodSync(file, 0o644);
    }
  });

  test("字体变了、那一次没拿到：下一次接着拿，不一直用旧字体", async () => {
    await open();
    await until("页面问过一次稿子变没变", asked);
    await run(
      `(real => { let asked = 0; window.fetch = (path, how) => path === 'api/mtime' ? real(path, how).then(r => r.json()).then(j => Response.json({ ...j, fonts: 'new' })) : path !== 'api/fonts' ? real(path, how) : ++asked === 1 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(new Response('.new{}')); })(window.fetch)`,
    );
    await until("换上新字体", () =>
      run(`(document.getElementById('live-fonts') || {}).textContent === '.new{}'`),
    );
  });
});
