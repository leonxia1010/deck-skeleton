import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const SUMMARY = "pages/02-summary.forge",
  STORES = "pages/03-stores.forge",
  SALES = "pages/04-sales.forge",
  EXTRA = "pages/06-extra.forge";
const THEN = "2027 年开 12 家店，重心放在华东",
  NOW = "先开 12 家店，一半在华东",
  SURE = "再点一次，现在的会先留一份";
const js = JSON.stringify;

let chrome: Chrome, session: string;
const run = (code: string) => evaluate(chrome, session, code);
const ui = new Ui(run);
const press = async (key: string, vk: number) => {
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key, code: key, windowsVirtualKeyCode: vk },
      session,
    );
};
const texts = (css: string) =>
  run(`[...document.querySelectorAll(${js(css)})].map(n => n.textContent)`) as Promise<string[]>;
const click = (css: string, label: string) =>
  run(
    `[...document.querySelectorAll(${js(css)})].find(n => n.textContent === ${js(label)}).click()`,
  );
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === ${js(page)}))`);
const titleSeen = () =>
  run(
    `(() => { const { left, top, width, height } = document.querySelector('#stage').getBoundingClientRect(); const slide = document.elementFromPoint(left + width / 2, top + height / 2).closest('.slide'); return slide.querySelector('.b[data-id="title"]').textContent.trim(); })()`,
  ) as Promise<string>;
const toast = async (text: string) =>
  void (await until(`说了「${text}」`, async () =>
    ((await ui.shownToast().catch(midReload)) || "").includes(text),
  ));
const bar = () =>
  run(`document.querySelector('#fe-banner.open .fe-said')?.textContent ?? ''`) as Promise<string>;

const kept = () =>
  run(
    `[...document.querySelectorAll('#rv .fe-changes > .fe-kept')].map(n => n.querySelector('.fe-words').textContent + '｜' + n.querySelector('.fe-at').textContent)`,
  ) as Promise<string[]>;
const timeline = () =>
  run(
    `[...document.querySelectorAll('#rv .fe-changes > *')].map(n => n.matches('.fe-kept') ? '存档' : n.querySelector('.fe-words')?.textContent)`,
  ) as Promise<string[]>;
const onKept = (row: number, label: string) =>
  run(
    `[...document.querySelectorAll('#rv .fe-changes > .fe-kept')].at(${row}).querySelectorAll('.fe-back').forEach(b => b.textContent === ${js(label)} && b.click())`,
  );
const openHistory = async () => {
  await ui.openPanel("history");
  await until("历史里有存档", async () => (await kept()).length > 0);
};
const menu = () =>
  run(`[...document.querySelectorAll('#fe-pop.open .fe-mi')].map(n => n.textContent)`) as Promise<
    string[]
  >;
const opened = (label: string) =>
  until(`菜单里有「${label}」`, async () => (await menu()).some(x => x.includes(label)));
const restores = async (label: string) => {
  await opened(label);
  await click("#fe-pop.open .fe-mi", label);
  await opened(SURE);
  await run(`window.oldPage = true`);
  await click("#fe-pop.open .fe-mi", SURE);
  await reloaded();
};
const reloaded = () =>
  until("页面重新开好", () =>
    run(
      `!window.oldPage && !!window.DECK?.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload),
  );
const compares = async () => {
  await openHistory();
  await onKept(-1, "对比");
  await until("对比条出来了", async () => (await bar()).includes("的存档对比"));
};
const differences = async () => {
  await run(
    `[...document.querySelectorAll('#fe-banner .fe-b')].find(b => b.textContent.endsWith('不一样')).click()`,
  );
  await opened("页");
  return menu();
};
const sideOn = () =>
  run(`document.querySelector('#fe-banner .fe-sides .on').textContent`) as Promise<string>;
const compared = () =>
  run(
    `[...document.querySelectorAll('#rv .fe-changes > .fe-kept')].map(n => n.classList.contains('on'))`,
  ) as Promise<boolean[]>;
const looksBack = () =>
  until("换成那时的了", () => run(`document.body.classList.contains('fe-then')`));

function sources(dir: string): Record<string, string> {
  const files = [
    "deck.forge",
    "deck.json",
    ...["pages", "assets"].flatMap(d => readdirSync(join(dir, d)).map(f => join(d, f))),
  ].sort();
  return Object.fromEntries(files.map(f => [f, readFileSync(join(dir, f)).toString("base64")]));
}
function retitle(dir: string, file: string, from: string, to: string): void {
  const raw = readFileSync(join(dir, file), "utf8");
  expect(raw).toContain(from);
  writeFileSync(join(dir, file), raw.replace(from, to));
}
const builds = (dir: string, minutesAgo: number) =>
  expect(
    spawn([process.execPath, CLI, "build", dir], dir, {
      ...process.env,
      GIT_COMMITTER_DATE: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    }).code,
  ).toBe(0);

async function withDeck(
  body: (dir: string, first: Record<string, string>) => Promise<void>,
  repo = true,
): Promise<void> {
  const dir = tempDir("forge-archive-ui-");
  copyDemo(dir);
  mkdirSync(join(dir, "assets"), { recursive: true });
  if (repo) expect(spawn(["git", "init", "-q"], dir).code).toBe(0);
  builds(dir, 60);
  const first = sources(dir);
  retitle(dir, SUMMARY, THEN, NOW);
  builds(dir, 33);
  copyFileSync(join(dir, "pages/04-sales.forge"), join(dir, EXTRA));
  rmSync(join(dir, STORES));
  builds(dir, 30);
  const service = new ForgeService(dir, async () => []);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  try {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
    await reloaded();
    await body(dir, first);
  } finally {
    await run(`window.DECK.ed.discard()`);
    void server.stop(true);
  }
}

describe.skipIf(!hasChrome())("改动历史里的存档（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-archive-ui-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("改动和存档按时间排在一起；十分钟里的几份折成一组，点开看得到", () =>
    withDeck(async () => {
      await go("summary");
      await run(
        `(() => { const title = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(title); getSelection().selectAllChildren(title); document.execCommand('insertText', false, '页面上改的'); window.DECK.ed.commit(); return window.DECK.ed.save(); })()`,
      );
      await until("存好了", async () => (await ui.saveState()) === "已保存");
      await openHistory();
      expect((await timeline()).map(x => x!.includes("页面上改的") || x)).toEqual([
        "存档",
        true,
        "存档",
        "存档",
      ]);
      expect(await kept()).toEqual([
        "改了第 2 页｜页面上保存时留的",
        "改了第 5 页、1 个现在没有的页｜拼装时留的",
        "第一份｜拼装时留的",
      ]);
      await click("#rv .fe-older", "这十分钟里还有 1 份");
      expect(await texts("#rv .fe-kept .fe-kept .fe-words")).toEqual(["改了第 2 页"]);
    }));

  test("和现在对比：列出哪几页不一样，点按钮和放映时按 Tab 都能换着看，翻页就回到现在", () =>
    withDeck(async () => {
      await compares();
      expect(await differences()).toEqual([
        "第 2 页",
        "那时的第 3 页，现在删了",
        "第 5 页，那时还没有",
      ]);
      await click("#fe-pop.open .fe-mi", "第 2 页");
      expect(await titleSeen()).toBe(NOW);
      await click("#fe-banner .fe-b", "那时的");
      await looksBack();
      expect(await titleSeen()).toBe(THEN);
      await click("#fe-banner .fe-b", "现在的");
      expect(await titleSeen()).toBe(NOW);
      await ui.setView("show");
      await press("Tab", 9);
      await looksBack();
      expect(await titleSeen()).toBe(THEN);
      await press("Tab", 9);
      expect(await titleSeen()).toBe(NOW);
      await press("Tab", 9);
      await looksBack();
      await press("ArrowRight", 39);
      expect(await run(`document.querySelectorAll('.slide.old').length`)).toBe(0);
    }));

  test("历史里蓝框框着正在比的那一份：点对比就框上，换一份跟着换，点叉就没有", () =>
    withDeck(async () => {
      await compares();
      expect(await compared()).toEqual([false, true]);
      await onKept(0, "对比");
      await until("框到另一份", async () => (await compared())[0] === true);
      expect(await compared()).toEqual([true, false]);
      await run(`document.querySelector('#fe-banner [title="不对比了"]').click()`);
      expect([await bar(), await compared()]).toEqual(["", [false, false]]);
    }));

  test("看那时的：小标签也是那时的；换一种版本看，画面和按钮还都是那时的", () =>
    withDeck(async () => {
      await go("summary");
      await run(
        `window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="c1-body"]'))`,
      );
      await ui.setReaders("只给对内看");
      await run(`window.DECK.ed.save()`);
      await until("存好了", async () => (await ui.saveState()) === "已保存");
      await run(`window.DECK.shell.select(null)`);
      await compares();
      expect(await ui.readerTags()).toEqual(["对内"]);
      await click("#fe-banner .fe-b", "那时的");
      await looksBack();
      expect([await titleSeen(), await ui.readerTags()]).toEqual([THEN, []]);
      await run(`window.DECK.setVersion('external')`);
      expect([await titleSeen(), await sideOn()]).toEqual([THEN, "那时的"]);
      await run(`window.DECK.setVersion('internal')`);
      expect([await titleSeen(), await sideOn()]).toEqual([THEN, "那时的"]);
      await click("#fe-banner .fe-b", "现在的");
      expect([await titleSeen(), await sideOn(), await ui.readerTags()]).toEqual([
        NOW,
        "现在的",
        ["对内"],
      ]);
    }));

  const box = (css: string) =>
    run(
      `(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.querySelector(${js(css)}).getBoundingClientRect())`,
    ) as Promise<Record<"left" | "top" | "right" | "bottom", number>>;
  const sized = async (width: number, body: () => Promise<void>) => {
    const size = (width: number) =>
      chrome.call(
        "Emulation.setDeviceMetricsOverride",
        { width, height: 900, deviceScaleFactor: 1, mobile: false },
        session,
      );
    await size(width);
    try {
      await body();
    } finally {
      await size(1440);
    }
  };

  test("窗口窄时点「整份退回」：换成的那句确认整句都在窗口里", () =>
    sized(1260, () =>
      withDeck(async () => {
        await go("summary");
        await openHistory();
        await onKept(-1, "退回");
        await opened("整份退回");
        await click("#fe-pop.open .fe-mi", "整份退回");
        await opened(SURE);
        expect((await box("#fe-pop")).right).toBeLessThanOrEqual(1252);
      }),
    ));

  for (const width of [1440, 1260, 1100])
    test(`窗口宽 ${width}，查找和对比同时开着：谁也不压谁，对比条的那句话看得全`, () =>
      sized(width, () =>
        withDeck(async () => {
          await compares();
          await run(`window.DECK.shell.select(null)`);
          await ui.command("find-open");
          await until("查找开了", () => run(`!!document.querySelector('#fe-find.open')`));
          const [strip, find] = [await box("#fe-banner"), await box("#fe-find")];
          expect(
            strip.bottom <= find.top || find.bottom <= strip.top || strip.right <= find.left,
          ).toBe(true);
          expect(
            await run(
              `(n => n.scrollWidth - n.clientWidth)(document.querySelector('#fe-banner .fe-said'))`,
            ),
          ).toBe(0);
          await ui.command("find-close");
        }),
      ));

  test("换着看看不出的差别，对比条说出来，还能点开那时的整份：讲稿、母版", () =>
    withDeck(async dir => {
      const NOTE = "先说结论：明年开 12 家，八家在华东。",
        QUIET = "只改了讲稿";
      const edit = (file: string, change: (raw: any) => void) => {
        const raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
        change(raw);
        writeFileSync(join(dir, file), JSON.stringify(raw, null, 2));
      };
      edit(SUMMARY, raw => void (raw.zh.notes[0].text = "先说开几家"));
      edit(SALES, raw => void (raw.zh.notes = [{ text: QUIET }]));
      edit("deck.forge", raw => void (raw.master.zh[0].name = "改过名的块"));
      await run(`window.oldPage = true, location.reload()`).catch(midReload);
      await reloaded();
      await compares();
      expect(await texts("#fe-banner .fe-b")).toEqual([
        "3 页、讲稿、母版不一样",
        "那时的",
        "现在的",
        "退回",
        "",
      ]);
      expect(await differences()).toEqual([
        "第 2 页，讲稿也不一样",
        "那时的第 3 页，现在删了",
        "第 3 页，只有讲稿不一样",
        "第 5 页，那时还没有",
        "母版",
        "看那时的整份稿子",
      ]);
      await click("#fe-pop.open .fe-mi", "第 3 页，只有讲稿不一样");
      await run(`window.asked = [], window.open = url => void window.asked.push(url)`);
      await click("#fe-banner .fe-b", "那时的");
      await toast("这一页只有讲稿不一样");
      await click("#toast .fe-way", "看那时的讲稿");
      await differences();
      await click("#fe-pop.open .fe-mi", "看那时的整份稿子");
      const [first, second] = await run(`window.asked`);
      expect(second).toBe(first);
      const whole = await run(`fetch(${js(first)}).then(r => r.text())`);
      expect([whole.includes(NOTE), whole.includes(QUIET)]).toEqual([true, false]);
    }));

  test("记着的那份存档不在这份稿子里：说一次就忘掉，再打开不再弹；服务停了不算找不到", () =>
    withDeck(async () => {
      const refresh = async () => {
        await run(`window.oldPage = true, location.reload()`).catch(midReload);
        await reloaded();
      };
      const MISSING = "没有这一份存档";
      await run(
        `sessionStorage.setItem('deck-forge-compare:' + location.pathname, ${js("0".repeat(40))})`,
      );
      await refresh();
      await toast(MISSING);
      await refresh();
      await Bun.sleep(800);
      expect([await bar(), (await ui.shownToast()) || ""]).toEqual(["", ""]);
      await compares();
      await refresh();
      await until("刷新后还在比那一份", async () => (await bar()).includes("的存档对比"));
      await run(
        `window.fetch = () => Promise.reject(new Error("停了")), document.dispatchEvent(new CustomEvent('deck:swap'))`,
      );
      await toast("本地服务停了");
      expect(await bar()).toContain("的存档对比");
    }));

  test("现在删掉的页也能看那时的，再放回原来的位置；别的页一个字节都没动", () =>
    withDeck(async (dir, first) => {
      const before = sources(dir);
      await compares();
      await differences();
      await click("#fe-pop.open .fe-mi", "那时的第 3 页，现在删了");
      await looksBack();
      expect(await titleSeen()).toContain("上海和深圳打头");
      await click("#fe-banner .fe-b", "退回");
      await restores("放回那时的第 3 页");
      await toast("放回了那时的第 3 页");
      const after = sources(dir);
      expect(Object.keys(after).filter(f => f.startsWith("pages/"))).toEqual(
        ["01-cover", "02-summary", "03-stores", "04-sales", "05-next", "06-extra"].map(
          f => `pages/${f}.forge`,
        ),
      );
      expect(after[STORES]).toBe(first[STORES]!);
      expect({ ...after, [STORES]: "" }).toEqual({ ...before, [STORES]: "" });
    }));

  test("页自己没变、它用的文件变了：对比里点出这一页，能只退它；别的页也在用的没动，说清是哪个", () =>
    withDeck(async dir => {
      const css = "assets/a.css",
        shared = "assets/all.js",
        page = SALES,
        index = (await run(`window.DECK.list().findIndex(s => s.dataset.page === 'sales')`)) + 1;
      const files = (color: string, script: string) =>
        [
          [css, `.b { color: ${color} }`],
          [shared, `page.when; // ${script}`],
        ].forEach(([file, body]) => writeFileSync(join(dir, file!), body!));
      const wear = (file: string, web: object) =>
        writeFileSync(
          join(dir, file),
          JSON.stringify({ ...JSON.parse(readFileSync(join(dir, file), "utf8")), web }),
        );
      files("red", "一");
      wear(page, { css, js: shared });
      wear(EXTRA, { js: shared });
      builds(dir, 15);
      const then = sources(dir);
      files("blue", "二");
      await run(
        `fetch('api/mtime').then(() => { window.oldPage = true; location.reload(); })`,
      ).catch(midReload);
      await reloaded();
      await go("sales");
      await openHistory();
      await until("这一份在历史里", async () => (await kept()).length > 3);
      await onKept(1, "对比");
      await until("对比条出来了", async () => (await bar()).includes("的存档对比"));
      expect(await differences()).toContain(`第 ${index} 页，它用的文件变了`);
      await click("#fe-banner .fe-b", "退回");
      await restores(`只退第 ${index} 页`);
      await toast(`${shared} 别的页也在用，没动`);
      expect(sources(dir)).toEqual({
        ...then,
        [shared]: Buffer.from("page.when; // 二").toString("base64"),
      });
    }));

  test("只退这一页，再在历史里撤掉，回到退之前", () =>
    withDeck(async (dir, first) => {
      const before = sources(dir);
      await go("summary");
      await openHistory();
      await onKept(-1, "退回");
      await restores("只退第 2 页");
      await toast("第 2 页退回到");
      expect(await titleSeen()).toBe(THEN);
      expect(sources(dir)).toEqual({ ...before, [SUMMARY]: first[SUMMARY]! });
      await openHistory();
      expect(await kept()).toContain("改了第 2 页｜退回之后留的");
      await run(`window.oldPage = true`);
      await click("#rv .fe-change .fe-back", "撤掉");
      await reloaded();
      await toast("撤掉了 1 处");
      expect(sources(dir)).toEqual(before);
      expect(await titleSeen()).toBe(NOW);
    }));

  test("整份退回和那一份逐字相同；再退到退之前那一份，又逐字回来", () =>
    withDeck(async (dir, first) => {
      const before = sources(dir);
      await openHistory();
      await onKept(-1, "退回");
      await restores("整份退回");
      await toast("的存档了");
      expect(sources(dir)).toEqual(first);
      await openHistory();
      await onKept(1, "退回");
      await restores("整份退回");
      expect(sources(dir)).toEqual(before);
    }));

  test("有没保存的改动时不让退，说先保存；刷新以后还在对比，点叉才走", () =>
    withDeck(async dir => {
      const before = sources(dir);
      await compares();
      await go("summary");
      await run(
        `(() => { const title = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(title); getSelection().selectAllChildren(title); document.execCommand('insertText', false, '没保存'); window.DECK.ed.commit(); })()`,
      );
      await onKept(-1, "退回");
      await toast("1 处没保存，先保存或放弃");
      expect(await menu()).toEqual([]);
      await run(`window.DECK.ed.discard()`);
      await run(`(window.oldPage = true, location.reload())`).catch(midReload);
      await reloaded();
      await until("还在对比", async () => (await bar()).includes("的存档对比"));
      await run(`document.querySelector('#fe-banner [title="不对比了"]').click()`);
      expect(await bar()).toBe("");
      expect(sources(dir)).toEqual(before);
    }));

  test("讲稿打到一半，从对比条点退回：和从历史里点一样不让退，字还在", () =>
    withDeck(async dir => {
      const before = sources(dir);
      await compares();
      await go("summary");
      await ui.openPanel("format");
      await run(`document.querySelector('#rv .fe-note-words').focus()`);
      await ui.selectNote();
      await chrome.call("Input.insertText", { text: "打到一半" }, session);
      await click("#fe-banner .fe-b", "退回");
      await toast("1 处没保存，先保存或放弃");
      expect([await menu(), (await ui.noteTexts())[0]]).toEqual([[], "打到一半"]);
      expect(sources(dir)).toEqual(before);
    }));

  test("稿子目录不是自己的 git 仓库时，历史里说清为什么没有存档", () =>
    withDeck(async dir => {
      expect(existsSync(join(dir, ".git"))).toBe(false);
      await ui.openPanel("history");
      await until("说了原因", async () =>
        (await texts("#rv .fe-changes .rv-hint")).join().includes("git"),
      );
      expect(await kept()).toEqual([]);
    }, false));
});
