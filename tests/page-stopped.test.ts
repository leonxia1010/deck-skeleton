import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import {
  cleanUp,
  EN,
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
  const listens = () =>
    run(
      `void (window.said = [], new MutationObserver(() => (t => t.classList.contains('open') && window.said.push(t.textContent))(document.getElementById('toast'))).observe(document.getElementById('toast'), { attributes: true, childList: true, characterData: true, subtree: true }))`,
    );
  const said = (what: string) =>
    until(`页面说过「${what}」`, async () =>
      ((await run(`window.said`)) as string[]).includes(what),
    );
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

  const changesListed = (): Promise<string> =>
    run(`document.querySelector('#rv .ed-replace + .rv-marks').innerText.trim()`);
  test("打开「历史」时服务停着：说没读到、服务停了，不当成还没有改动；服务起来再打开就列出来", async () => {
    await change();
    await open();
    await s.stop();
    await history();
    await says("没读到改动历史：本地服务停了", changesListed);
    await again();
    await press("批注", ".rv-tabs");
    await press("历史", ".rv-tabs");
    await until("改动列出来", async () => (await changesListed()).includes("改过的一条"));
    expect(await changesListed()).not.toContain("没读到");
  });

  test("改动记录写坏了：打开「历史」说的是真的原因，不说服务停了，也不是空白", async () => {
    await change();
    await open();
    deck.write("review/changes.json", "{");
    await history();
    await until("说一句", async () => (await changesListed()) !== "");
    expect(await changesListed()).toMatch(/^没读到改动历史：.*changes\.json/);
  });

  const mouse = (type: string, x: number, y: number) =>
    chrome.call(
      "Input.dispatchMouseEvent",
      { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 },
      session,
    );
  const dragBy = async (css: string, dx: number, dy: number) => {
    const [x, y] = await run(
      `(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector(${js(css)}).getBoundingClientRect())`,
    );
    await mouse("mousePressed", x, y);
    await mouse("mouseMoved", x + dx / 2, y + dy / 2);
    await mouse("mouseMoved", x + dx, y + dy);
    await mouse("mouseReleased", x + dx, y + dy);
  };
  const doubled = (css: string) =>
    run(
      `void document.querySelector(${js(css)}).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))`,
    );
  const tap = (key: string) =>
    run(
      `void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${js(key)}, bubbles: true, cancelable: true }))`,
    );
  const setting = (key: string) => JSON.parse(deck.read("deck.json"))[key] ?? {};
  const guide = () =>
    run(
      `Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--body-top')))`,
    );
  const withMaster = async () => {
    deck.write(
      "master.html",
      `<section lang="${ZH}"><p data-m="tag" style="position:absolute">母版的字</p></section>\n<section lang="${EN}"><p data-m="tag" style="position:absolute">Master</p></section>\n`,
    );
    deck.runOk("build");
    await s.get("/api/mtime");
  };
  const guideLine = async () => {
    const at = await run(
      `[...document.querySelectorAll('#guides .gh')].findIndex(g => g.textContent.startsWith('内容区上沿'))`,
    );
    await run(
      `void [...document.querySelectorAll('#guides .gh')][${at}].setAttribute('data-test', 'line')`,
    );
    return "[data-test=line]";
  };

  test("拖出血线时服务停着：说没存上、服务停了，线回到原处；服务起来再拖就存上", async () => {
    await open();
    await tap("g");
    const line = await guideLine(),
      was = await guide();
    await s.stop();
    await dragBy(line, 0, 40);
    await says("没存上：本地服务停了。线回到原来的位置了", toast);
    expect(await guide()).toBe(was);
    await again();
    await listens();
    await dragBy(line, 0, 40);
    await until("存进稿子", async () => "body-top" in setting("grid"));
    await said(`内容区上沿 ${setting("grid")["body-top"]}，已存进稿子`);
    expect(await guide()).toBe(setting("grid")["body-top"]);
    const now = await guide();
    expect(now).toBeGreaterThan(was);
    await s.stop();
    await doubled(line);
    await says("没恢复原值：本地服务停了", toast);
    expect(await guide()).toBe(now);
  });

  test("在母版里拖元素时服务停着：说没存上、服务停了，元素回到原处；服务起来再拖就存上", async () => {
    await withMaster();
    await open();
    await run(`document.getElementById('mb').click()`);
    const part = ".master-view.on [data-m]",
      name = await run(`document.querySelector(${js(part)}).getAttribute('data-m')`),
      place = () => run(`(n => [n.offsetLeft, n.offsetTop])(document.querySelector(${js(part)}))`);
    const was = await place();
    await s.stop();
    await dragBy(part, 60, 0);
    await says("没存上：本地服务停了。元素回到原来的位置了", toast);
    expect(await place()).toEqual(was);
    await again();
    await listens();
    await dragBy(part, 60, 0);
    await until("存进稿子", async () => name in setting("master"));
    await said(`${name} 的位置已存进稿子`);
    expect(await place()).toEqual([setting("master")[name].x, setting("master")[name].y]);
    expect(await place()).not.toEqual(was);
    const now = await place();
    await s.stop();
    await doubled(part);
    await says("没恢复原值：本地服务停了", toast);
    expect(await place()).toEqual(now);
  });

  test("直接打开的文件里拖出血线、拖母版：还是说只是预览、要用本地服务打开才能存，拖到哪停在哪", async () => {
    await withMaster();
    await s.stop();
    await mark();
    await chrome.call("Page.navigate", { url: asUri(deck.path("index.html")) }, session);
    await until("页面拼好", () =>
      run(`!window.before && document.readyState === 'complete' && !!window.DECK?.current`).catch(
        () => false,
      ),
    );
    const preview = "只是预览，存不下来：用 bun skeleton/cli.js serve 打开才能存";
    await tap("g");
    const line = await guideLine(),
      was = await guide();
    await dragBy(line, 0, 40);
    await says(preview, toast);
    expect(await guide()).toBeGreaterThan(was);
    await run(`document.getElementById('toast').classList.remove('open')`);
    await run(`document.getElementById('mb').click()`);
    await dragBy(".master-view.on [data-m]", 60, 0);
    await says(preview, toast);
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
