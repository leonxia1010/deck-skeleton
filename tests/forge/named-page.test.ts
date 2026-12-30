import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { ownRepo } from "./service.ts";
import { midReload } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  FIRST = "给客户的第一版",
  LINE = "refs/deck-archive/main",
  NOW = "#rv .fe-name-now",
  ROW = "#rv .fe-changes > .fe-kept",
  js = JSON.stringify;

const git = (dir: string, args: string[], minutesAgo = 0) => {
  const date = new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    done = spawn(["git", "-c", "user.name=a", "-c", "user.email=a@b", ...args], dir, {
      ...process.env,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    });
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out.trim();
};
const builds = (dir: string, minutesAgo: number) =>
  expect(
    spawn([process.execPath, CLI, "build", dir], dir, {
      ...process.env,
      GIT_COMMITTER_DATE: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    }).code,
  ).toBe(0);

describe.skipIf(!hasChrome())("改动历史里给存档起名（真浏览器）", () => {
  const browser = process.env.CHROME;
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-named-chrome-"));
    tab = await Tab.open(chrome);
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });

  const opensHistory = async () => {
    await tab.ui.openPanel("history");
    await until("历史里有存档", async () => (await rows()).length > 0);
  };
  const withDeck = (
    body: (desk: Desk) => Promise<void>,
    prepare: (dir: string) => void = ownRepo,
  ) =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      try {
        await opensHistory();
        await body(desk);
      } finally {
        await tab.run(
          `window.DECK.ed.discard().then(() => (Object.keys(sessionStorage).filter(k => k.startsWith('deck-forge-name:')).forEach(k => sessionStorage.removeItem(k))))`,
        );
      }
    }, prepare);
  const older = (dir: string) => {
    ownRepo(dir);
    builds(dir, 60);
    for (const [k, minutesAgo] of [33, 31, 30].entries()) {
      const file = join(dir, "deck.json");
      writeFileSync(
        file,
        js({ ...JSON.parse(spawn(["cat", file], dir).out), title: `第 ${k} 次` }),
      );
      builds(dir, minutesAgo);
    }
  };

  const rows = () =>
    tab.run(
      `[...document.querySelectorAll(${js(ROW)})].map(n => [n.querySelector('.fe-called')?.innerText ?? '', n.querySelector(':scope > .fe-at').textContent])`,
    ) as Promise<[string, string][]>;
  const names = async () => (await rows()).map(([name]) => name);
  const lines = (css: string) =>
    tab.run(`[...document.querySelectorAll(${js(css)})].map(n => n.innerText)`) as Promise<
      string[]
    >;
  const typed = () => tab.run(`document.querySelector(${js(NOW)}).value`) as Promise<string>;
  const click = (row: number, label: string) =>
    tab.run(
      `[...[...document.querySelectorAll(${js(ROW)})].at(${row}).querySelectorAll('.fe-back')].find(n => n.textContent === ${js(label)}).click()`,
    );
  const insert = (text: string) =>
    chrome.call("Input.insertText", { text }, tab["session"]) as Promise<unknown>;
  const enter = () => tab.press("Enter");
  const writes = async (text: string) => {
    await tab.run(`(n => (n.focus(), n.select()))(document.querySelector(${js(NOW)}))`);
    await insert(text);
  };
  const says = (text: string) =>
    until(`说了「${text}」`, async () =>
      ((await tab.ui.shownToast().catch(midReload)) || "").includes(text),
    );
  const picks = () => tab.run(`document.querySelector('#rv .fe-only').click()`);
  const mouse = async (node: string) => {
    const [x, y] = (await tab.run(
      `(({ left, top, width, height }) => [left + width / 2, top + height / 2])((${node}).getBoundingClientRect())`,
    )) as [number, number];
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount: 1 },
        tab["session"],
      );
  };
  const only = () =>
    tab.run(
      `(n => [!n.hidden, n.getAttribute('aria-pressed') === 'true'])(document.querySelector('#rv .fe-only'))`,
    );
  const fields = () =>
    tab.run(`document.querySelectorAll('#rv .fe-changes input').length`) as Promise<number>;
  const wording = () =>
    tab.run(
      `[...document.querySelector('#rv').parentNode.querySelectorAll('*')].flatMap(n => [...[...n.childNodes].filter(c => c.nodeType === 3).map(c => c.data), n.placeholder, n.title, n.getAttribute('aria-label')]).filter(Boolean)`,
    ) as Promise<string[]>;
  const chinese = async () => (await wording()).filter(text => /\p{Script=Han}/u.test(text));
  const listed = async (desk: Desk): Promise<{ id: string; name?: string; kept_at: string }[]> =>
    (await (await fetch(`${desk.url}api/archives`)).json()).timeline;
  const named = async (desk: Desk) => (await listed(desk)).map(k => k.name ?? "");

  test("在输入框里写名字按回车：说记下了，那一份排在最上面、名字在上面，输入框空了", () =>
    withDeck(async desk => {
      await writes(FIRST);
      await enter();
      await says(`记下了：「${FIRST}」`);
      await until("名字在列表里", async () => (await names())[0] === FIRST);
      expect([await rows(), await typed(), await named(desk)]).toEqual([
        [[FIRST, "拼装时留的"]],
        "",
        [FIRST],
      ]);
    }));

  test("输入法还在选字时按回车：不起名，字还在", () =>
    withDeck(async desk => {
      await writes("gei ke hu");
      await tab.run(
        `document.querySelector(${js(NOW)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))`,
      );
      await Bun.sleep(500);
      expect([await typed(), await named(desk)]).toEqual(["gei ke hu", [""]]);
      await enter();
      await says("记下了：「gei ke hu」");
    }));

  test("有没保存的改动：先说保存，写的名字留着；点保存以后直接再按一次回车就起上了，里面有刚存的字", () =>
    withDeck(async desk => {
      await tab.retype("summary", "title", "刚改的标题");
      await writes(FIRST);
      await enter();
      await says("有 1 处没保存，先保存或放弃");
      expect([await typed(), await named(desk)]).toEqual([FIRST, [""]]);
      await mouse(`document.querySelector('#toast .fe-way')`);
      await tab.saved();
      expect(await typed()).toBe(FIRST);
      await enter();
      await says(`记下了：「${FIRST}」`);
      const [one] = await listed(desk);
      expect(one!.name).toBe(FIRST);
      expect(git(desk.dir, ["show", `${one!.id}:pages/02-summary.forge`])).toContain("刚改的标题");
    }));

  test("名字被占了：说清是哪一份，写的字还在；翻页、换面板、刷新以后也还在", () =>
    withDeck(async desk => {
      await desk.post("archive/name", { name: FIRST });
      desk.outsideWords("summary", "title", "别处改的");
      await until("页面换上了", async () => (await tab.words("summary", "title")) === "别处改的");
      await writes(FIRST);
      await enter();
      await says(`已经有一份叫「${FIRST}」的存档了`);
      expect(await typed()).toBe(FIRST);
      await tab.go("sales");
      expect(await typed()).toBe(FIRST);
      await tab.ui.openPanel("format");
      await opensHistory();
      expect(await typed()).toBe(FIRST);
      await tab.visit(desk.url);
      await opensHistory();
      expect(await typed()).toBe(FIRST);
    }));

  test("外面改了、页面还没换上时按回车：先换上，不起名；看过再按一次才起，起在换上的那一份", () =>
    withDeck(async desk => {
      await writes(FIRST);
      desk.outsideWords("summary", "title", "AI 改的标题");
      await until("说外面改过", async () =>
        ((await tab.ui.masterBanner()) ?? "").includes("外面改过这份稿，等你停手就更新"),
      );
      await enter();
      await says("外面刚改过这份稿，先看一眼，再按一次回车");
      expect([await tab.words("summary", "title"), await typed()]).toEqual(["AI 改的标题", FIRST]);
      expect((await named(desk)).filter(Boolean)).toEqual([]);
      await enter();
      await says(`记下了：「${FIRST}」`);
      const [one] = await listed(desk);
      expect(git(desk.dir, ["show", `${one!.id}:pages/02-summary.forge`])).toContain("AI 改的标题");
      expect(one!.name).toBe(FIRST);
    }));

  test("外面改了、画布上还有写到一半的批注：说先处理批注，不起名；关掉批注再按就先换上", () =>
    withDeck(async desk => {
      await tab.go("summary");
      await tab.pick("title");
      await tab.key("c");
      await insert("写到一半");
      desk.outsideWords("summary", "title", "AI 改的标题");
      await Bun.sleep(2500);
      expect(await tab.words("summary", "title")).not.toBe("AI 改的标题");
      await writes(FIRST);
      await enter();
      await says("先把写到一半的批注发出去或删掉");
      expect((await named(desk)).filter(Boolean)).toEqual([]);
      await tab.run(
        `(n => { n.value = ''; n.dispatchEvent(new Event('input')); })(document.querySelector('.fe-cbox textarea'))`,
      );
      await enter();
      await says("外面刚改过这份稿，先看一眼，再按一次回车");
      expect(await tab.words("summary", "title")).toBe("AI 改的标题");
    }));

  test("给以前的一份起名、改名：回车记下，焦点回到那一份的按钮上，这时按退格不删页", () =>
    withDeck(async desk => {
      const pages = desk.pages();
      await click(-1, "起名");
      await insert(FIRST);
      await enter();
      await says(`记下了：「${FIRST}」`);
      await until("名字在列表里", async () => (await names()).at(-1) === FIRST);
      await click(-1, "改名");
      await insert("终稿");
      await enter();
      await until("换成新名字", async () => (await names()).at(-1) === "终稿");
      expect(await tab.run(`document.activeElement.textContent`)).toBe("改名");
      await tab.key("Backspace");
      expect([await tab.unsaved(), await tab.ui.thumbCount()]).toEqual([0, pages.length]);
      expect((await named(desk)).at(-1)).toBe("终稿");
    }, older));

  test("改名时：按 Esc 不改；点别处就记下；清空了点别处不变，清空了按回车才拿掉名字", () =>
    withDeck(async desk => {
      const empties = () => tab.run(`document.execCommand('delete')`),
        leaves = () => tab.run(`document.querySelector(${js(NOW)}).focus()`);
      await desk.post("archive/name", { id: (await listed(desk)).at(-1)!.id, name: FIRST });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names()).at(-1) === FIRST);
      await click(-1, "改名");
      await insert("不要了");
      await tab.press("Escape");
      expect((await names()).at(-1)).toBe(FIRST);
      await click(-1, "改名");
      await empties();
      await leaves();
      await Bun.sleep(400);
      expect([(await names()).at(-1), (await named(desk)).at(-1)]).toEqual([FIRST, FIRST]);
      await click(-1, "改名");
      await insert("终稿");
      await leaves();
      await until("记下了", async () => (await names()).at(-1) === "终稿");
      await click(-1, "改名");
      await empties();
      await enter();
      await says("拿掉了名字「终稿」");
      await until("没有名字了", async () => !(await names()).join(""));
      expect((await named(desk)).join("")).toBe("");
    }, older));

  test("改名撞上别的名字：说清是哪一份，写的字还在框里，能接着改", () =>
    withDeck(async desk => {
      await desk.post("archive/name", { name: FIRST });
      await click(-1, "起名");
      await insert(FIRST);
      await enter();
      await says(`已经有一份叫「${FIRST}」的存档了`);
      await until("框又开着", () => tab.run(`document.activeElement.value === ${js(FIRST)}`));
      await insert("，改过");
      await enter();
      await says(`记下了：「${FIRST}，改过」`);
      expect((await named(desk)).at(-1)).toBe(`${FIRST}，改过`);
    }, older));

  test.each([
    ["点左边另一页", () => mouse(`document.querySelectorAll('#fe-rail .fe-th')[2]`)],
    ["直接跳到另一页", () => tab.go("sales")],
    ["换到属性", () => tab.ui.openPanel("format")],
    ["换到批注", () => tab.ui.openPanel("comments")],
    ["关上面板", () => mouse(`document.querySelector('.fe-side-head .fe-square')`)],
    ["进母版", () => tab.ui.command("master-enter")],
    ["放映", () => tab.ui.command("show-from-current")],
  ] as [string, () => Promise<unknown>][])(
    "改名改到一半，%s：跟点别处一样，写的记下了，框也关了",
    (_, leaves) =>
      withDeck(async desk => {
        await click(-1, "起名");
        await insert("一半");
        await leaves();
        await until("记下了", async () => (await named(desk)).at(-1) === "一半");
        expect([await fields(), (await named(desk)).filter(Boolean)]).toEqual([0, ["一半"]]);
      }, older),
  );

  test("改名改到一半，清空了再翻页：名字不变；左边的页照样能删，回来还能接着改名", () =>
    withDeck(async desk => {
      await desk.post("archive/name", { id: (await listed(desk)).at(-1)!.id, name: FIRST });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names()).at(-1) === FIRST);
      await click(-1, "改名");
      await tab.run(`document.execCommand('delete')`);
      await tab.go("summary");
      expect([await fields(), (await names()).at(-1)]).toEqual([0, FIRST]);
      await tab.ui.openPanel("format");
      await tab.ui.pressThumb(2);
      await tab.key("Backspace");
      expect(await tab.unsaved()).toBe(1);
      await tab.run(`window.DECK.ed.discard()`);
      await opensHistory();
      await click(-1, "改名");
      await insert("终稿");
      await enter();
      await until("记下了", async () => (await named(desk)).at(-1) === "终稿");
    }, older));

  test("刚起的名还没记完，又在另一份上写起来：记完了，正在写的框还开着，没有替他记下", () =>
    withDeck(async desk => {
      const open = desk.shut("/api/archive/name");
      await click(0, "起名");
      await insert("终稿");
      await enter();
      await click(-1, "起名");
      await insert("一半");
      open();
      await says("记下了：「终稿」");
      await Bun.sleep(400);
      expect(await tab.run(`document.activeElement.value`)).toBe("一半");
      expect((await named(desk)).filter(Boolean)).toEqual(["终稿"]);
    }, older));

  test("换语言：改动历史里的字全都跟着换，来回都跟，面板不用关；没写完的名字还在", () =>
    withDeck(async desk => {
      const mine = "#rv .fe-who input";
      await desk.post("archive/name", { id: (await listed(desk)).at(-1)!.id, name: "Final" });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names()).at(-1) === "Final");
      const before = await wording();
      expect(before).toEqual(
        expect.arrayContaining([
          "你的名字",
          "写在改动和批注里",
          "记在这台电脑的浏览器里",
          "给现在的样子起个名字",
          "只看起了名的",
          "起名",
          "给这一份起个名字",
        ]),
      );
      await tab.run(`(n => (n.focus(), n.select()))(document.querySelector(${js(mine)}))`);
      await insert("Zoe");
      await tab.ui.command("language", "EN");
      await until("标题换了", async () => (await wording()).includes("History"));
      expect(await chinese()).toEqual([]);
      expect(await tab.run(`document.querySelector(${js(mine)}).value`)).toBe("Zoe");
      await tab.ui.command("language", "中文");
      await until("标题换回来了", async () => (await wording()).includes("改动历史"));
      expect(await wording()).toEqual(before);
      await tab.run(`localStorage.removeItem('deck-editor-name')`);
    }, older));

  test("改名的框开着时换语言：写的记下了，那一行的字也都换了", () =>
    withDeck(async desk => {
      await click(-1, "起名");
      await insert("Final");
      await tab.ui.command("language", "EN");
      await until("记下了", async () => (await names()).at(-1) === "Final");
      expect([await fields(), await chinese()]).toEqual([0, []]);
      expect((await named(desk)).at(-1)).toBe("Final");
    }, older));

  test("改名的框开着时点「只看起了名的」：框里的字记下，列表马上只剩起了名的；再点一次都回来", () =>
    withDeck(async desk => {
      const toggle = () => mouse(`document.querySelector('#rv .fe-only')`);
      await desk.post("archive/name", { name: FIRST });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names())[0] === FIRST);
      const all = (await names()).length;
      await click(-1, "起名");
      await insert("最早的");
      await toggle();
      expect([await only(), await fields()]).toEqual([[true, true], 0]);
      expect((await names()).filter(name => !name)).toEqual([]);
      await until("两份都在", async () => (await names()).join() === [FIRST, "最早的"].join());
      expect((await named(desk)).at(-1)).toBe("最早的");
      await click(0, "改名");
      await tab.run(`document.execCommand('delete')`);
      await toggle();
      expect([await only(), await fields(), (await names()).length]).toEqual([
        [true, false],
        0,
        all,
      ]);
      await Bun.sleep(400);
      expect([(await names())[0], (await named(desk))[0]]).toEqual([FIRST, FIRST]);
    }, older));

  test("英文页面上起名、改名、拿掉名字、服务停了：说的话都是英文", () =>
    withDeck(async desk => {
      const heard = async (did: Promise<unknown>) => {
        await did;
        const said = await until("说了话", async () => {
          const now = await tab.ui.shownToast();
          return now && now !== last && now;
        });
        return (last = said);
      };
      let last = "";
      await tab.ui.command("language", "EN");
      await until("标题换了", async () => (await wording()).includes("History"));
      await click(-1, "Name");
      await insert("First");
      expect(await heard(enter())).toBe("Named “First”");
      await until("名字在列表里", async () => (await names()).at(-1) === "First");
      await click(-1, "Rename");
      await insert("Final");
      expect(await heard(enter())).toBe("Named “Final”");
      await until("换成新名字", async () => (await names()).at(-1) === "Final");
      await click(-1, "Rename");
      await tab.run(`document.execCommand('delete')`);
      expect(await heard(enter())).toBe("Removed the name “Final”");
      expect((await named(desk)).join("")).toBe("");
      await tab.run(
        `(real => void (window.fetch = (path, how) => (path === 'api/archive/name' ? Promise.reject(new TypeError('Failed to fetch')) : real(path, how))))(window.fetch)`,
      );
      await click(-1, "Name");
      await insert("Last");
      expect(await heard(enter())).toBe("Not named: the local server stopped");
    }, older));

  const SWAPPED = "这份存档刚被叫成「命令起的」了，名字没换。要换就再改一次";
  const face = () =>
    tab.run(
      `(row => [row.querySelector('.fe-called').textContent, row.querySelector('.fe-rename').textContent])(document.querySelector(${js(ROW)}))`,
    ) as Promise<[string, string]>;
  const inField = () => tab.run(`document.activeElement.value`);
  const unheard = async () => {
    await tab.run(
      `(real => void (window.fetch = (path, how) => (path.startsWith('api/mtime') ? new Promise(() => {}) : real(path, how))))(window.fetch)`,
    );
    await Bun.sleep(200);
  };

  test("命令刚给这一份起了名，网页的那一行还是「起名」：写了按回车，不换，说清现在叫什么；那一行换成现在的名字，再点「改名」写过的字还在，这回才换", () =>
    withDeck(async desk => {
      await unheard();
      await desk.post("archive/name", { name: "命令起的" });
      expect(await face()).toEqual(["", "起名"]);
      await click(0, "起名");
      await insert("网页接着起");
      await enter();
      await says(SWAPPED);
      await until("那一行换了", async () => (await face()).join() === "命令起的,改名");
      expect([await fields(), (await named(desk))[0]]).toEqual([0, "命令起的"]);
      await click(0, "改名");
      expect(await inField()).toBe("网页接着起");
      await enter();
      await says("记下了：「网页接着起」");
      expect((await named(desk))[0]).toBe("网页接着起");
      await until("那一行换了", async () => (await face())[0] === "网页接着起");
      await click(0, "改名");
      expect(await inField()).toBe("网页接着起");
    }, older));

  test("网页上的名字刚被别处换掉：清空了按回车也不拿掉，那一行换成现在的名字，点「改名」框里就是它", () =>
    withDeck(async desk => {
      await desk.post("archive/name", { name: FIRST });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names())[0] === FIRST);
      await unheard();
      await desk.post("archive/name", { id: (await listed(desk))[0]!.id, name: "命令起的" });
      await click(0, "改名");
      await tab.run(`document.execCommand('delete')`);
      await enter();
      await says(SWAPPED);
      await until("那一行换了", async () => (await face()).join() === "命令起的,改名");
      expect((await named(desk))[0]).toBe("命令起的");
      await click(0, "改名");
      expect(await inField()).toBe("命令起的");
    }, older));

  test("网页上的名字刚被别处拿掉：写了点别处，不起，说清楚；那一行换成「起名」，再点写过的字还在，按 Esc 就不要了", () =>
    withDeck(async desk => {
      await desk.post("archive/name", { name: FIRST });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names())[0] === FIRST);
      await unheard();
      await desk.post("archive/name", { id: (await listed(desk))[0]!.id, name: "" });
      await click(0, "改名");
      await insert("终稿");
      await tab.run(`document.querySelector(${js(NOW)}).focus()`);
      await says("这份存档的名字刚被拿掉了，名字没动。要起名就再点一次");
      await until("那一行换了", async () => (await face()).join() === ",起名");
      expect((await named(desk))[0]).toBe("");
      await click(0, "起名");
      expect(await inField()).toBe("终稿");
      await tab.press("Escape");
      await click(0, "起名");
      expect(await inField()).toBe("");
    }, older));

  const leaves = () => tab.run(`document.querySelector(${js(NOW)}).focus()`);
  const tries = (desk: Desk) => desk.times("/api/archive/name");
  const leavesAsIs = async (desk: Desk, wrote: string) => {
    const before = tries(desk);
    expect(await inField()).toBe(wrote);
    await leaves();
    await Bun.sleep(400);
    expect([await fields(), tries(desk) - before, (await tab.ui.shownToast()) || ""]).toEqual([
      0,
      0,
      expect.not.stringContaining("记下了"),
    ]);
  };

  test.each([
    ["起名", "", undefined],
    ["改名", FIRST, FIRST],
  ] as const)(
    "点「%s」写的名字被拒了，因为别处刚起了名：再点开，框里还是写过的字，一个字没动就点别处，不记也不说话，别处起的名还在；再点开按回车才换",
    (label, seen, given) =>
      withDeck(async desk => {
        const { id } = (await listed(desk))[0]!;
        if (given) {
          await desk.post("archive/name", { id, name: given });
          await tab.go("sales");
          await until("名字在列表里", async () => (await names())[0] === given);
        }
        await unheard();
        await desk.post("archive/name", { id, name: "命令起的" });
        expect(await face()).toEqual([seen, label]);
        await click(0, label);
        await insert("网页接着起");
        await leaves();
        await says(SWAPPED);
        await until("那一行换了", async () => (await face()).join() === "命令起的,改名");
        for (let twice = 0; twice < 2; twice++) {
          await click(0, "改名");
          await leavesAsIs(desk, "网页接着起");
          expect([await face(), (await named(desk))[0]]).toEqual([
            ["命令起的", "改名"],
            "命令起的",
          ]);
        }
        await click(0, "改名");
        await enter();
        await says("记下了：「网页接着起」");
        expect((await named(desk))[0]).toBe("网页接着起");
      }, older),
  );

  test("名字被占了，框自己又开着：一个字没动就点别处，不再问一次，也不再说一次；再点开写过的字还在，改了再点别处就记下", () =>
    withDeck(async desk => {
      await desk.post("archive/name", { name: FIRST });
      await click(-1, "起名");
      await insert(FIRST);
      await enter();
      await says(`已经有一份叫「${FIRST}」的存档了`);
      await until("框又开着", () => tab.run(`document.activeElement.value === ${js(FIRST)}`));
      await leavesAsIs(desk, FIRST);
      expect((await named(desk)).at(-1)).toBe("");
      await click(-1, "起名");
      expect(await inField()).toBe(FIRST);
      await insert("，改过");
      await leaves();
      await says(`记下了：「${FIRST}，改过」`);
      expect((await named(desk)).at(-1)).toBe(`${FIRST}，改过`);
    }, older));

  test("开着改动历史，在命令行里给现在的样子起名：列表自己换上，页面不用动", () =>
    withDeck(async desk => {
      expect(await names()).toEqual([""]);
      const done = spawn([process.execPath, CLI, "name", FIRST, desk.dir], desk.dir);
      expect([done.code, done.err]).toEqual([0, ""]);
      await until("名字在列表里", async () => (await names())[0] === FIRST, 5);
      expect(await rows()).toEqual([[FIRST, "拼装时留的"]]);
    }));

  test("开着改动历史，别的页面给以前的一份起名、改名、拿掉名字：列表每次都自己跟上", () =>
    withDeck(async desk => {
      const { id } = (await listed(desk)).at(-1)!;
      for (const name of [FIRST, "终稿", ""]) {
        await desk.post("archive/name", { id, name });
        await until(`变成「${name}」`, async () => (await names()).at(-1) === name, 5);
      }
      expect(await only()).toEqual([false, false]);
    }, older));

  test("改名的框开着时别处给另一份起了名：框和写的字都不动；一个字没改就点别处，关上以后列表跟上", () =>
    withDeck(async desk => {
      await click(-1, "起名");
      await insert("一半");
      await desk.post("archive/name", { name: FIRST });
      await Bun.sleep(2500);
      expect([await fields(), await inField(), (await names())[0]]).toEqual([1, "一半", ""]);
      await tab.run(`document.execCommand('delete')`);
      await tab.run(`document.execCommand('delete')`);
      await leaves();
      await until("名字在列表里", async () => (await names())[0] === FIRST, 5);
      expect([await fields(), (await named(desk)).filter(Boolean)]).toEqual([0, [FIRST]]);
    }, older));

  test("开着改动历史什么都不动：页面每秒只问一句有没有变；存档读不了时也一样，不一遍遍重取", () =>
    withDeck(async desk => {
      const asked = async () => {
        await tab.run(`performance.clearResourceTimings()`);
        await Bun.sleep(3200);
        return tab.run(
          `[...new Set(performance.getEntriesByType('resource').map(e => new URL(e.name).pathname))]`,
        );
      };
      expect(await asked()).toEqual(["/api/mtime"]);
      const ref = join(desk.dir, ".git", LINE),
        whole = readFileSync(ref);
      writeFileSync(ref, `${"1".repeat(40)}\n`);
      try {
        await tab.ui.openPanel("format");
        await tab.ui.openPanel("history");
        await until("说了存档读不了", async () => (await lines("#rv .rv-hint")).length > 0, 5);
        expect(await asked()).toEqual(["/api/mtime"]);
      } finally {
        writeFileSync(ref, whole);
      }
    }, older));

  test("只看起了名的：别的都不在，也不写改了什么；最后一个名字拿掉，自己关上", () =>
    withDeck(async desk => {
      await desk.post("edit", {
        file: "pages/02-summary.forge",
        rev: (await (await fetch(`${desk.url}api/edit`)).json()).revs["pages/02-summary.forge"],
        lang: "zh",
        op: "text",
        id: "title",
        value: "页面上改的",
      });
      expect(await only()).toEqual([false, false]);
      const old = (await listed(desk)).at(-1)!;
      await desk.post("archive/name", { id: old.id, name: FIRST });
      await desk.post("archive/name", { name: "现在" });
      await tab.go("sales");
      await until("两个名字都在", async () => (await names()).filter(Boolean).length === 2);
      expect((await lines("#rv .fe-change")).length).toBe(1);
      expect(await only()).toEqual([true, false]);
      await picks();
      expect(await names()).toEqual(["现在", FIRST]);
      expect([await lines("#rv .fe-change"), await lines("#rv .fe-words")]).toEqual([[], []]);
      await click(0, "改名");
      await tab.run(`document.execCommand('delete')`);
      await enter();
      await until("只剩一份", async () => (await names()).length === 1);
      expect(await only()).toEqual([true, true]);
      await click(0, "改名");
      await tab.run(`document.execCommand('delete')`);
      await enter();
      await until("都回来了", async () => (await lines("#rv .fe-change")).length === 1);
      expect(await only()).toEqual([false, false]);
      expect(await lines("#rv .fe-nothing")).toEqual([]);
    }, older));

  test("十分钟里的几份，中间那份起了名：自己占一行，别的还折在一起，数里不算它", () =>
    withDeck(async desk => {
      const [, middle] = await listed(desk);
      expect(await lines("#rv .fe-older")).toEqual(["这十分钟里还有 2 份"]);
      await desk.post("archive/name", { id: middle!.id, name: FIRST });
      await tab.go("sales");
      await until("名字在列表里", async () => (await names()).includes(FIRST));
      expect([await names(), await lines("#rv .fe-older")]).toEqual([
        ["", FIRST, ""],
        ["这十分钟里还有 1 份"],
      ]);
    }, older));

  test("起了名的那份再旧也找得到：前面有 230 份，只看起了名的就只有它", () =>
    withDeck(
      async desk => {
        await desk.post("archive/name", { id: (await listed(desk)).at(-1)!.id, name: FIRST });
        await tab.go("sales");
        await until("能只看起了名的", () =>
          tab.run(`!document.querySelector('#rv .fe-only').hidden`),
        );
        expect(await names()).not.toContain(FIRST);
        await picks();
        expect(await names()).toEqual([FIRST]);
      },
      dir => {
        ownRepo(dir);
        builds(dir, 60 * 24 * 5);
        let last = git(dir, ["rev-parse", LINE]);
        const trees = [`${last}^{tree}`, `${last}:pages`].map(t => git(dir, ["rev-parse", t]));
        for (let k = 0; k < 230; k++)
          last = git(
            dir,
            ["commit-tree", trees[k % 2]!, "-p", last, "-m", "build"],
            (230 - k) * 20,
          );
        git(dir, ["update-ref", LINE, last]);
      },
    ));

  test("名字里是标签也只当字显示", () =>
    withDeck(async desk => {
      const name = `<img src=x onerror=alert(1)>"`;
      await writes(name);
      await enter();
      await until("名字在列表里", async () => (await names())[0] === name);
      expect(await tab.run(`document.querySelectorAll('#rv .fe-kept img').length`)).toBe(0);
      expect(await named(desk)).toEqual([name]);
    }));

  test("留不了存档的稿子：没有起名的地方", () =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      await tab.ui.openPanel("history");
      await until("说了原因", async () => (await lines("#rv .rv-hint")).join().includes("git"));
      expect(
        await tab.run(
          `[${js(NOW)}, '#rv .fe-only'].map(css => document.querySelector(css).getBoundingClientRect().height)`,
        ),
      ).toEqual([0, 0]);
    }));

  test.each([1440, 1180])(
    "窗口宽 %d：三十个字的名字看得全，按钮都在行里，谁也不压谁，换成英文也一样；改名的框占满一行",
    width =>
      withDeck(async desk => {
        const long = "一二三四五六七八九十".repeat(3),
          size = (to: number) =>
            chrome.call(
              "Emulation.setDeviceMetricsOverride",
              { width: to, height: 900, deviceScaleFactor: 1, mobile: false },
              tab["session"],
            );
        await size(width);
        try {
          await desk.post("archive/name", { id: (await listed(desk))[0]!.id, name: long });
          await tab.go("sales");
          await until("名字在列表里", async () => (await names())[0] === long);
          const faults = async () => {
            await tab.run(
              `document.querySelectorAll('#rv .fe-kept .fe-by > span').forEach(n => (n.textContent = '2025-12-28 14:20'))`,
            );
            return tab.run(`[...document.querySelectorAll('#rv .fe-kept')].flatMap(row => {
            const box = row.getBoundingClientRect(), parts = [...row.querySelectorAll('.fe-called:not(:empty), .fe-by > b, .fe-by > span, .fe-back, .fe-words, .fe-at')].map(n => [n.textContent, n.getBoundingClientRect(), n]);
            const out = parts.filter(([, b, n]) => b.left < box.left || b.right > box.right || b.bottom > box.bottom || n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline').map(([t]) => t + ' 出了格');
            const over = parts.flatMap(([a, p], k) => parts.slice(k + 1).filter(([, q]) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1).map(([b]) => a + ' 压着 ' + b));
            return [...out, ...over];
          })`);
          };
          expect(await faults()).toEqual([]);
          await tab.ui.command("language", "EN");
          expect(await faults()).toEqual([]);
          await tab.ui.command("language", "中文");
          await click(0, "改名");
          const [field, row] = await tab.run(
            `(i => [i, i.closest('.fe-kept')].map(n => n.getBoundingClientRect().width))(document.activeElement)`,
          );
          expect(field).toBeGreaterThan(row - 24);
          await tab.press("Escape");
        } finally {
          await size(1440);
        }
      }, older),
  );

  test("窗口宽 1180，折在里面的行：五个按钮排在同一行", () =>
    withDeck(async () => {
      const size = (width: number) =>
        chrome.call(
          "Emulation.setDeviceMetricsOverride",
          { width, height: 900, deviceScaleFactor: 1, mobile: false },
          tab["session"],
        );
      await size(1180);
      try {
        await tab.run(`document.querySelector('#rv .fe-older').click()`);
        await until("展开了", async () => (await lines("#rv .fe-kids .fe-kept")).length === 2);
        expect(
          await tab.run(
            `(document.querySelectorAll('#rv .fe-kept .fe-by > span').forEach(n => (n.textContent = '2025-12-28 14:20')), [...document.querySelectorAll('#rv .fe-kids .fe-kept')].map(row => (tops => [tops.length, new Set(tops).size])([...row.querySelectorAll('.fe-back')].map(b => b.getBoundingClientRect().top))))`,
          ),
        ).toEqual([
          [5, 1],
          [5, 1],
        ]);
      } finally {
        await size(1440);
      }
    }, older));

  test.each([1280, 1440, 1920])(
    "窗口宽 %d：中文和英文，折着的行和外面的行，起过名的和没起名的，五个按钮都排在同一行，字不切断",
    width =>
      withDeck(async desk => {
        const size = (to: number) =>
          chrome.call(
            "Emulation.setDeviceMetricsOverride",
            { width: to, height: 900, deviceScaleFactor: 1, mobile: false },
            tab["session"],
          );
        await size(width);
        try {
          await desk.post("archive/name", { id: (await listed(desk))[0]!.id, name: "第一版" });
          await until("名字在列表里", async () => (await names())[0] === "第一版");
          await tab.run(`document.querySelector('#rv .fe-older').click()`);
          const rows = () =>
            tab.run(`[...document.querySelectorAll('#rv .fe-kept')].map(row => {
              const box = row.getBoundingClientRect(), all = [...row.querySelectorAll('.fe-back')].filter(b => b.closest('.fe-kept') === row), at = all.map(b => b.getBoundingClientRect());
              return { folded: !!row.closest('.fe-kids'), buttons: all.length, lines: new Set(at.map(b => b.top)).size, inside: at.every(b => b.width > 0 && b.left >= box.left && b.right <= box.right), cut: all.filter(b => b.scrollWidth > b.clientWidth).map(b => b.textContent) };
            })`) as Promise<{ folded: boolean }[]>;
          for (const lang of ["中文", "EN"]) {
            await tab.ui.command("language", lang);
            const rename = lang === "EN" ? "Rename" : "改名";
            await until("换了语言", () =>
              tab.run(
                `document.querySelector('#rv .fe-kept .fe-rename').textContent === '${rename}'`,
              ),
            );
            const now = await rows();
            expect([now.some(row => row.folded), now.some(row => !row.folded)]).toEqual([
              true,
              true,
            ]);
            expect({ lang, rows: now }).toEqual({
              lang,
              rows: now.map(({ folded }) => ({
                folded,
                buttons: 5,
                lines: 1,
                inside: true,
                cut: [],
              })),
            });
          }
          await tab.ui.command("language", "中文");
        } finally {
          await size(1440);
        }
      }, older),
  );
});
