import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, until } from "../harness.ts";
import { block, blockIn, Hands, outside } from "./hands.ts";

const PAGE = "02-summary",
  OTHER = "03-stores",
  TYPED = "我打的标题",
  THEIRS = "别处的标题",
  STOPPED = "本地服务停了，起来以后再点一次";

describe.skipIf(!hasChrome())("本地服务停了以后在网页上点一下（真浏览器）", () => {
  let hands: Hands;
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  const says = async (what: string) => {
    const said = new Set<string | false>();
    await until(`说「${what}」`, async () => {
      const now = await hands.ui.shownToast();
      said.add(now);
      return now === what;
    }).catch((e: Error) => {
      throw new Error(`${e.message}，说的是 ${JSON.stringify([...said])}`);
    });
  };
  const type = (words: string) =>
    hands.run(
      `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(words)}); window.DECK.ed.commit(); })()`,
    );
  const asked = () =>
    hands.run(
      `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/mtime') && r.responseEnd)`,
    );
  const drop = async () => {
    await hands.ui.command("save-discard");
    await hands.ui.command("save-discard");
  };
  const lost = (route: string) =>
    hands.run(
      `(real => { window.fetch = (path, how) => String(path).startsWith('${route}') ? Promise.reject(new TypeError('Failed to fetch')) : real(path, how); window.mend = () => { window.fetch = real; }; })(window.fetch)`,
    );
  const stored = (dir: string, text: string) => {
    const file = join(dir, "review", "comments.json");
    return existsSync(file) && readFileSync(file, "utf8").includes(text);
  };

  test("放弃改动：说没放弃、服务停了，改的字和「保存 1 处」都还在；服务起来再点就换回原样", () =>
    hands.withDeck(async (dir, _base, restart, stop) => {
      const was = block(dir, PAGE, "title").tbox;
      await hands.go("summary");
      await type(TYPED);
      await stop();
      await drop();
      await says("没放弃，本地服务停了。改的还在页面上");
      expect([
        await hands.words("title"),
        await hands.unsaved(),
        await hands.ui.saveButton(),
      ]).toEqual([TYPED, 1, "保存 1 处"]);
      await restart();
      await drop();
      await says("放弃了 1 处改动");
      await until("换回原样", async () => (await hands.words("title")) === was);
      expect([await hands.unsaved(), await hands.ui.saveButton()]).toEqual([0, null]);
    }));

  test("放弃改动时别的页文件写坏了：不放弃，说是哪个文件，改的字和「保存 1 处」都还在；改好再点就换回原样", () =>
    hands.withDeck(async dir => {
      const was = block(dir, PAGE, "title").tbox,
        mend = breaks(dir, OTHER);
      await hands.go("summary");
      await type(TYPED);
      await drop();
      await until("说没放弃", async () => String(await hands.ui.shownToast()).startsWith("没放弃"));
      expect(await hands.ui.shownToast()).toContain(`${OTHER}.forge`);
      expect([
        await hands.words("title"),
        await hands.unsaved(),
        await hands.ui.saveButton(),
      ]).toEqual([TYPED, 1, "保存 1 处"]);
      mend();
      await drop();
      await says("放弃了 1 处改动");
      expect([
        await hands.words("title"),
        await hands.unsaved(),
        await hands.ui.saveButton(),
      ]).toEqual([was, 0, null]);
    }));

  test("放弃改动时服务答了一句就停了，页读不回来：一处都不放弃，再点就换回原样", () =>
    hands.withDeck(async dir => {
      const was = block(dir, PAGE, "title").tbox;
      await hands.go("summary");
      await type(TYPED);
      await lost("api/page?");
      await drop();
      await says("没放弃，本地服务停了。改的还在页面上");
      expect([
        await hands.words("title"),
        await hands.unsaved(),
        await hands.ui.saveButton(),
      ]).toEqual([TYPED, 1, "保存 1 处"]);
      await hands.run(`window.mend()`);
      await drop();
      await says("放弃了 1 处改动");
      expect([await hands.words("title"), await hands.unsaved()]).toEqual([was, 0]);
    }));

  const clashing = async (dir: string, touch: (title: any) => void, more?: () => Promise<void>) => {
    await hands.go("summary");
    await type(TYPED);
    await more?.();
    outside(dir, PAGE, raw => touch(raw));
    await hands.run(`void window.DECK.ed.save()`);
    await until("撞车的对话框", () => hands.ui.clashShown());
  };
  const theirs = (raw: any) => (blockIn(raw.zh.blocks, "title").tbox = THEIRS);
  const gone = (raw: any) =>
    (raw.zh.blocks = raw.zh.blocks.filter((b: { id: string }) => b.id !== "title"));
  const titled = () =>
    hands.run(
      `(n => n && n.innerText.replace(/[\\u200b\\n]/g, ""))(window.DECK.current().el.querySelector('.b[data-id="title"]'))`,
    );
  const CHOICES = [
    ["用文件里的", "clash-theirs", theirs, "没换成文件里的", THEIRS],
    ["放弃这一处", "clash-drop", gone, "没放弃这一处", null],
    ["写成批注给 AI", "clash-note", theirs, "没写成批注", THEIRS],
  ] as const;

  test.each(CHOICES)(
    "别处也改了同一处，服务停了再点「%s」：说没做成、服务停了，改的字和对话框都还在；服务起来再点就做成",
    (_, choice, touch, failed, after) =>
      hands.withDeck(async (dir, _base, restart, stop) => {
        await clashing(dir, touch);
        const shown = await titled();
        await stop();
        await hands.ui.command(choice);
        await says(`${failed}：本地服务停了`);
        expect([await titled(), await hands.unsaved(), await hands.ui.clashShown()]).toEqual([
          shown,
          1,
          true,
        ]);
        await restart();
        await hands.ui.command(choice);
        await until("没有没保存的了", async () => (await hands.unsaved()) === 0);
        expect([await titled(), await hands.ui.clashShown()]).toEqual([after, false]);
        if (choice === "clash-note") await until("批注存进文件", async () => stored(dir, TYPED));
        expect(stored(dir, TYPED)).toBe(choice === "clash-note");
      }),
  );

  test("别处也改了同一处，再点「用文件里的」时别的页文件写坏了：说是哪个文件，改的字和对话框都还在；改好再点就换上", () =>
    hands.withDeck(async dir => {
      await clashing(dir, theirs);
      const mend = breaks(dir, OTHER);
      await hands.ui.command("clash-theirs");
      await until("说没换成", async () =>
        String(await hands.ui.shownToast()).startsWith("没换成文件里的："),
      );
      expect(await hands.ui.shownToast()).toContain(`${OTHER}.forge`);
      expect([await titled(), await hands.unsaved(), await hands.ui.clashShown()]).toEqual([
        TYPED,
        1,
        true,
      ]);
      mend();
      await hands.ui.command("clash-theirs");
      await until("换成文件里的", async () => (await titled()) === THEIRS);
      expect(await hands.unsaved()).toBe(0);
    }));

  test("撞上的那块字还有没保存的字号，点「用文件里的」时页读得到、画不出来：字和字号都不动；再点字换成文件里的，字号还是用户的", () =>
    hands.withDeck(async dir => {
      await clashing(dir, theirs, async () => {
        await hands.pick("title");
        await hands.ui.openPanel("format");
        await hands.ui.focusField("font_size");
        await hands.run(
          `(() => { document.activeElement.select(); document.execCommand('insertText', false, '33'); })()`,
        );
        await hands.key("Enter");
        await hands.settled();
      });
      expect(await hands.unsaved()).toBe(2);
      await lost("api/preview");
      await hands.ui.command("clash-theirs");
      await says("没换成文件里的：本地服务停了");
      expect([await titled(), await hands.unsaved(), await hands.ui.clashShown()]).toEqual([
        TYPED,
        2,
        true,
      ]);
      await hands.run(`window.mend()`);
      await hands.ui.command("clash-theirs");
      await until("换成文件里的", async () => (await titled()) === THEIRS);
      expect(await hands.unsaved()).toBe(1);
      await hands.run(`void window.DECK.ed.save()`);
      await hands.saved();
      expect(block(dir, PAGE, "title")).toMatchObject({
        tbox: THEIRS,
        st: expect.stringContaining("33pt"),
      });
    }));

  test("AI 改过的一处，服务停了再点「撤销这处」「恢复这处」：都说服务停了、起来再点；服务起来再点就做成", () =>
    hands.withDeck(async (dir, base, restart, stop) => {
      const was = block(dir, PAGE, "title").tbox;
      const button = (label: string) =>
        `[...document.querySelectorAll('#rv .fe-cc button')].find(b => b.textContent === ${JSON.stringify(label)})`;
      const offered = (label: string) =>
        until(`有「${label}」`, () => hands.run(`!!${button(label)}`));
      const press = (label: string) => hands.run(`${button(label)}.click()`);
      const file = (words: string) =>
        until(`文件里是「${words}」`, async () => block(dir, PAGE, "title").tbox === words);
      await hands.go("summary");
      await hands.ui.addComment("title", "标题短一点");
      const asks = join(dir, "review", "ai", "asks"),
        ask = await until("交出去了", async () =>
          existsSync(asks) ? readdirSync(asks).find(name => name.endsWith(".json")) : undefined,
        );
      const cli = (...args: string[]) =>
        expect(
          spawn([process.execPath, join(REPO, "src", "forge", "cli.ts"), ...args, dir], dir).code,
        ).toBe(0);
      cli("wait", "--by", "小助手");
      outside(dir, PAGE, theirs);
      cli("reply", String(ask).replace(".json", ""), "短了");
      await hands.ui.openPanel("comments");
      await offered("撤销这处");
      await stop();
      await press("撤销这处");
      await says(STOPPED);
      await restart();
      await press("撤销这处");
      await file(was);
      await until("撤销完了", async () => String(await hands.ui.shownToast()).startsWith("撤销了"));
      await hands.load(base);
      await hands.go("summary");
      await hands.ui.openPanel("comments");
      await offered("恢复这处");
      await stop();
      await press("恢复这处");
      await says(STOPPED);
      await restart();
      await press("恢复这处");
      await file(THEIRS);
    }));

  test("以前删不了页，原因已经排除，这时服务停了：说服务停了，不再报旧的原因；服务起来再点就删掉", () =>
    hands.withDeck(async (dir, _base, restart, stop) => {
      const there = () => hands.run(`window.DECK.list().some(s => s.dataset.page === 'stores')`);
      await hands.go("stores");
      await hands.ui.command("page-delete");
      await until("说删不了", async () =>
        /^没删：.*存档/.test(String(await hands.ui.shownToast())),
      );
      expect(spawn(["git", "init", "-q"], dir).code).toBe(0);
      await stop();
      await hands.ui.command("page-delete");
      await says("没删：本地服务停了");
      expect(await there()).toBe(true);
      await restart();
      await hands.ui.command("page-delete");
      await until("删掉了", async () => !(await there()));
    }));

  test.each([
    ["在改稿", "", (dir: string) => retitle(dir)],
    ["在放映", "?show=1", () => {}],
  ])("批注没存上时服务重开、网页要重新打开（%s）：先存上再重开，批注还在", (_, query, touch) =>
    hands.withDeck(async (dir, base, restart, stop) => {
      if (query) {
        await hands.run(`window.oldPage = true`);
        await hands.chrome.call("Page.navigate", { url: base + query }, hands.session);
        await until("放映页开好", () =>
          hands
            .run(`!window.oldPage && document.readyState === 'complete' && !!window.DECK?.ed`)
            .catch(() => false),
        );
        await hands.marked();
      }
      await hands.run(
        `window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === 'summary'))`,
      );
      await until("页面问过一次稿子变没变", asked);
      await stop();
      await hands.ui.addComment("title", "标题短一点");
      await says("没存上：本地服务停了");
      touch(dir);
      await restart();
      await until("网页重新打开", () =>
        hands
          .run(`!window.oldPage && document.readyState === 'complete' && !!window.DECK?.ed`)
          .catch(() => false),
      );
      await until("批注存进文件", async () => stored(dir, "标题短一点"));
    }),
  );

  test("批注没存上，服务起来以后不用再写一条就存上", () =>
    hands.withDeck(async (dir, _base, restart, stop) => {
      await hands.go("summary");
      await stop();
      await hands.ui.addComment("title", "标题短一点");
      await says("没存上：本地服务停了");
      await restart();
      await until("批注存进文件", async () => stored(dir, "标题短一点"));
    }));

  test("字体变了、那一次没拿到：下一次接着拿，不一直用旧字体", () =>
    hands.withDeck(async () => {
      await until("页面问过一次稿子变没变", asked);
      await hands.run(
        `(real => { let asked = 0; window.fetch = (path, how) => path === 'api/mtime' ? real(path, how).then(r => r.json()).then(j => Response.json({ ...j, fonts: 'new' })) : path !== 'api/fonts' ? real(path, how) : ++asked === 1 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(new Response('.new{}')); })(window.fetch)`,
      );
      await until("换上新字体", () =>
        hands.run(`(document.getElementById('live-fonts') || {}).textContent === '.new{}'`),
      );
    }));
});

function retitle(dir: string): void {
  const file = join(dir, "deck.json");
  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), title: "换了名字的稿子" }),
  );
}

function breaks(dir: string, page: string): () => void {
  const file = join(dir, "pages", `${page}.forge`),
    good = readFileSync(file, "utf8");
  writeFileSync(file, good.slice(0, -20));
  return () => writeFileSync(file, good);
}
