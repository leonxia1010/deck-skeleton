import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { Tab } from "./desk.ts";
import { block, blockIn, Hands, META, outside } from "./hands.ts";
import { ownRepo } from "./service.ts";

let hands: Hands;
const POLLS = 3200;
const says = (dir: string, page: string, id: string, words: string) =>
  outside(dir, page, raw => void (blockIn(raw.zh.blocks, id).tbox = words));
const still = async () => expect(await hands.reloaded()).toBe(false);
const wordsOn = (page: string, id: string): Promise<string> =>
  hands.run(
    `window.DECK.list().find(s => s.dataset.page === '${page}')?.querySelector('.b[data-id="${id}"]')?.textContent.replace(/[\\u200b\\n]/g, "") ?? ""`,
  );
const comes = (page: string, id: string, words: string) =>
  until(`${page} 换成「${words}」`, async () => (await wordsOn(page, id)) === words);
const banner = (): Promise<string | null> =>
  hands.run(`document.querySelector('#fe-banner.open .fe-said')?.textContent ?? null`);
const told = (words: string) =>
  until(words, async () => (await hands.ui.toast()).startsWith(words));
const fresh = (): Promise<string[]> =>
  hands.run(
    `[...document.querySelectorAll('#fe-ths .fe-th.fe-fresh')].filter(row => getComputedStyle(row.querySelector('.fe-bx'), '::after').content !== 'none').map(row => row.querySelector('.fe-fr .slide')?.dataset.page ?? row.querySelector('.fe-no b').textContent)`,
  );
const nudge = async (id: string) => {
  await hands.pick(id);
  await hands.key("ArrowRight");
  await until("挪了一下", async () => (await hands.unsaved()) === 1);
  await hands.settled();
};
const TORN = "第 2 页你改了还没保存，外面也改了";
const zoom = (): Promise<number> =>
  hands.run(`window.DECK.current().el.getBoundingClientRect().width`);

describe.skipIf(!hasChrome())("外面改了稿子，只换改过的页（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("外面改了正看着的这页里一段字：字换了，没有重新加载，选着的块还选着，面板还开着", () =>
    hands.withDeck(async dir => {
      await hands.go("stores");
      await hands.pick("title");
      await hands.ui.openPanel("format");
      says(dir, "03-stores", "sub", "外面改的一句");
      await comes("stores", "sub", "外面改的一句");
      await still();
      expect([await hands.here(), await hands.ui.picked(), await hands.ui.tabOn()]).toEqual([
        "stores",
        "title",
        "属性",
      ]);
      await told("外面改了第 3 页");
      expect(await fresh()).toEqual([]);
    }));

  test("第 2 页有没保存的，外面改了第 5 页和第 3 页：两页都换上，点一下跳到第 3 页；第 2 页挪的那一下还在，也存得进去", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      const was = block(dir, "02-summary", "c2-body").bbox;
      await nudge("c2-body");
      const at = await hands.at("c2-body");
      says(dir, "05-next", "title", "外面改的下一步");
      says(dir, "03-stores", "sub", "外面改的开店");
      await comes("next", "title", "外面改的下一步");
      await comes("stores", "sub", "外面改的开店");
      await still();
      expect([
        await hands.unsaved(),
        await hands.at("c2-body"),
        await hands.ui.picked(),
        await banner(),
      ]).toEqual([1, at, "c2-body", null]);
      await until("两页都有记号", async () => (await fresh()).join() === "stores,next");
      await told("外面改了第 3、5 页");
      await hands.ui.command("outside-jump");
      expect([await hands.here(), await fresh()]).toEqual(["stores", ["next"]]);
      await hands.go("next");
      expect(await fresh()).toEqual([]);
      await hands.key("s", META);
      await hands.saved();
      expect([
        block(dir, "02-summary", "c2-body").bbox[0] > was[0],
        block(dir, "03-stores", "sub").tbox,
        block(dir, "05-next", "title").tbox,
      ]).toEqual([true, "外面改的开店", "外面改的下一步"]);
    }));

  const torn = async (dir: string) => {
    await hands.go("summary");
    await nudge("c2-body");
    says(dir, "02-summary", "title", "外面改的标题");
    await until("说两边都改了", async () => (await banner()) === TORN);
    expect([await wordsOn("summary", "title"), await hands.unsaved()]).toEqual([
      "2027 年开 12 家店，重心放在华东",
      1,
    ]);
    await Bun.sleep(POLLS);
    expect([await banner(), await wordsOn("summary", "title"), await hands.unsaved()]).toEqual([
      TORN,
      "2027 年开 12 家店，重心放在华东",
      1,
    ]);
    await still();
  };
  test("同一页两边都改了：不替人选；选都留着，外面的字和我挪的都在，存得进去", () =>
    hands.withDeck(async dir => {
      const was = block(dir, "02-summary", "c2-body").bbox;
      await torn(dir);
      await hands.ui.command("both-choose");
      expect(await hands.ui.clashText()).toContain("外面改的标题");
      expect(await hands.ui.clashChoices()).toEqual([
        "用外面的，我改的不要",
        "都留着，撞上的保存时再问",
      ]);
      await hands.ui.command("both-keep");
      await comes("summary", "title", "外面改的标题");
      expect([await hands.unsaved(), await banner()]).toEqual([1, null]);
      await hands.settled();
      await hands.key("s", META);
      await hands.saved();
      expect([
        block(dir, "02-summary", "title").tbox,
        block(dir, "02-summary", "c2-body").bbox[0] > was[0],
      ]).toEqual(["外面改的标题", true]);
    }));

  test("同一页两边都改了，选用外面的：我挪的那一下没了，别的页没保存的还在", () =>
    hands.withDeck(async dir => {
      await hands.go("stores");
      await nudge("title");
      await hands.go("summary");
      await hands.pick("c2-body");
      await hands.key("ArrowRight");
      await until("两处没保存", async () => (await hands.unsaved()) === 2);
      const was = block(dir, "02-summary", "c2-body").bbox;
      says(dir, "02-summary", "title", "外面改的标题");
      await until("说两边都改了", async () => (await banner()) === TORN);
      await hands.ui.command("both-choose");
      await hands.ui.command("both-theirs");
      await comes("summary", "title", "外面改的标题");
      expect([await hands.unsaved(), await banner()]).toEqual([1, null]);
      await hands.key("s", META);
      await hands.saved();
      expect(block(dir, "02-summary", "c2-body").bbox).toEqual(was);
    }));

  test("同一页两边都改了，直接按保存：没撞上的两边都留，说一声外面改了哪页", () =>
    hands.withDeck(async dir => {
      const was = block(dir, "02-summary", "c2-body").bbox;
      await torn(dir);
      await hands.key("s", META);
      await hands.saved();
      await comes("summary", "title", "外面改的标题");
      expect([
        block(dir, "02-summary", "title").tbox,
        block(dir, "02-summary", "c2-body").bbox[0] > was[0],
      ]).toEqual(["外面改的标题", true]);
      await until("不再说两边都改了", async () => (await banner()) === null);
      await told("外面改了第 2 页");
    }));

  test("两边改了同一块字，选都留着：看见的是我打的字，保存时再问留哪份", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await hands.run(
        `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, '我打的标题'); window.DECK.ed.commit(); })()`,
      );
      expect(await hands.unsaved()).toBe(1);
      says(dir, "02-summary", "title", "外面改的标题");
      await until("说两边都改了", async () => (await banner()) === TORN);
      await hands.ui.command("both-choose");
      const both = await hands.ui.clashText();
      expect([both && both.includes("外面改的标题"), both && both.includes("我打的标题")]).toEqual([
        true,
        true,
      ]);
      await hands.ui.command("both-keep");
      await until("不再说两边都改了", async () => (await banner()) === null);
      await hands.settled();
      expect([await wordsOn("summary", "title"), await hands.unsaved()]).toEqual(["我打的标题", 1]);
      await hands.key("s", META);
      await until("问留哪份", () => hands.ui.clashShown());
      expect(block(dir, "02-summary", "title").tbox).toBe("外面改的标题");
      await hands.ui.command("clash-mine");
      await hands.saved();
      expect(block(dir, "02-summary", "title").tbox).toBe("我打的标题");
    }));

  test("字还没打完，外面改了同一块字，直接按保存：当场问留哪份，用我的就写进文件", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await hands.run(
        `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, '我打的标题'); })()`,
      );
      says(dir, "02-summary", "title", "外面改的标题");
      await hands.key("s", META);
      await until("问留哪份", () => hands.ui.clashShown());
      const both = await hands.ui.clashText();
      expect([both && both.includes("外面改的标题"), both && both.includes("我打的标题")]).toEqual([
        true,
        true,
      ]);
      await hands.ui.command("clash-mine");
      await hands.saved();
      expect(block(dir, "02-summary", "title").tbox).toBe("我打的标题");
    }));

  test("字存好了光标还在，外面又改了这块字，这时把字全删掉再离开：说字不能留空，页面上是外面改的那句", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await hands.run(
        `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, '我打的标题'); })()`,
      );
      await hands.key("s", META);
      await until("存好了", async () => block(dir, "02-summary", "title").tbox === "我打的标题");
      await hands.saved();
      await hands.run(
        `(getSelection().selectAllChildren(document.activeElement), document.execCommand('delete'))`,
      );
      says(dir, "02-summary", "title", "外面改的标题");
      await hands.key("Escape");
      await told("一段字不能留空");
      await comes("summary", "title", "外面改的标题");
      expect([await hands.unsaved(), await hands.ui.clashShown()]).toEqual([0, false]);
    }));

  test("我删了一页还没保存，外面改了那一页：问我，选用外面的，那一页带着新的字回来", () =>
    hands.withDeck(async dir => {
      await hands.go("stores");
      await hands.ui.command("page-delete");
      await until(
        "删掉了",
        async () => !(await hands.run(`window.DECK.list().some(s => s.dataset.page === 'stores')`)),
      );
      says(dir, "03-stores", "sub", "外面改的一句");
      await until(
        "说两边都改了",
        async () => (await banner()) === "你删掉的那一页你改了还没保存，外面也改了",
      );
      await hands.ui.command("both-choose");
      expect(await hands.ui.clashChoices()).toEqual(["用外面的，我改的不要", "还是删掉这一页"]);
      await hands.ui.command("both-theirs");
      await comes("stores", "sub", "外面改的一句");
      expect(await hands.unsaved()).toBe(0);
    }, ownRepo));

  test("开着两个窗口：另一个先问到外面的改动，这个窗口接着存了自己改的、过一会儿才问，照样换上；一个窗口存的，另一个也换上", () =>
    hands.withDeck(async (dir, base) => {
      const other = await Tab.open(hands.chrome),
        bare = (words: string) => words.replace(/[\u200b\n]/g, "");
      const otherShows = (words: string) =>
        until(
          `另一个窗口换成「${words}」`,
          async () => bare(await other.words("stores", "sub")) === words,
        );
      try {
        await other.visit(base);
        await other.settled();
        await other.run(`window.oldPage = true`);
        await hands.run(
          `(() => { const real = window.fetch; window.fetch = (url, how) => (url === "api/mtime" ? new Promise(() => {}) : real(url, how)); window.askAgain = () => (window.fetch = real); })()`,
        );
        says(dir, "03-stores", "sub", "外面改的一句");
        await otherShows("外面改的一句");
        await hands.go("summary");
        await nudge("title");
        await hands.key("s", META);
        await hands.saved();
        expect(await wordsOn("stores", "sub")).not.toBe("外面改的一句");
        await hands.run(`window.askAgain()`);
        await comes("stores", "sub", "外面改的一句");
        await other.retype("stores", "sub", "另一个窗口存的");
        await other.save();
        await other.saved();
        await comes("stores", "sub", "另一个窗口存的");
        await still();
        expect([block(dir, "03-stores", "sub").tbox, await other.run(`!!window.oldPage`)]).toEqual([
          "另一个窗口存的",
          true,
        ]);
      } finally {
        await other.run(`window.DECK.ed.discard()`);
      }
    }));

  test("放映时外面改了稿：屏幕上不换，回到编辑里才换", () =>
    hands.withDeck(async dir => {
      await hands.go("stores");
      await hands.run(`document.documentElement.requestFullscreen = () => Promise.resolve()`);
      await hands.ui.command("show-from-current");
      await until("在放映", async () => !(await hands.ui.editing()));
      const before = await wordsOn("stores", "sub");
      says(dir, "03-stores", "sub", "外面改的一句");
      await Bun.sleep(POLLS);
      expect([await hands.ui.editing(), await wordsOn("stores", "sub")]).toEqual([false, before]);
      await hands.key("Escape");
      await until("回到编辑", hands.ui.editing.bind(hands.ui));
      await comes("stores", "sub", "外面改的一句");
      await still();
    }));

  test("外面加一页、删一页、换顺序、改主题色：都换上，不重新加载，放大的比例不变", () =>
    hands.withDeck(async dir => {
      await hands.go("sales");
      await hands.ui.command("view-zoom-in");
      const wide = await zoom(),
        at = (page: string) => join(dir, "pages", page);
      copyFileSync(at("03-stores.forge"), at("00-hello.forge"));
      await until(
        "多了一页",
        async () =>
          (await hands.run(`window.DECK.list().map(s => s.dataset.page).join()`)) ===
          "hello,cover,summary,stores,sales,next",
      );
      await told("外面加了第 1 页");
      expect([await fresh(), await hands.here()]).toEqual([["hello"], "sales"]);
      rmSync(at("00-hello.forge"));
      renameSync(at("05-next.forge"), at("00-next.forge"));
      await until(
        "换了顺序",
        async () =>
          (await hands.run(`window.DECK.list().map(s => s.dataset.page).join()`)) ===
          "next,cover,summary,stores,sales",
      );
      await told("外面删了 1 页，调了页的顺序");
      const deck = join(dir, "deck.forge"),
        raw = JSON.parse(await Bun.file(deck).text());
      raw.theme.colors.accent1 = "#123456";
      writeFileSync(deck, JSON.stringify(raw, null, 2));
      await until(
        "换了颜色",
        async () =>
          (await hands.run(
            `getComputedStyle(window.DECK.current().el).getPropertyValue('--accent1').trim()`,
          )) === "#123456",
      );
      await told("外面改了整份稿共用的样式");
      expect([await hands.here(), await zoom()]).toEqual(["sales", wide]);
      await still();
    }));

  test("外面改了稿子名：有没保存的先不动，存完重新打开，标题是新的", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await nudge("c2-body");
      const deck = join(dir, "deck.json"),
        raw = JSON.parse(await Bun.file(deck).text());
      writeFileSync(deck, JSON.stringify({ ...raw, title: "换过的名字" }, null, 2));
      await Bun.sleep(POLLS);
      expect([await hands.reloaded(), await hands.unsaved()]).toEqual([false, 1]);
      await hands.key("s", META);
      await until("重新打开", hands.reloaded);
      expect(await hands.run("document.title")).toContain("换过的名字");
    }));

  test("自己存、复制一页、撤：不说外面改了，也没有记号", () =>
    hands.withDeck(async () => {
      await hands.run(
        `(() => { window.heard = []; new MutationObserver(() => window.heard.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }); })()`,
      );
      const sure = async () => {
        await hands.saved();
        await Bun.sleep(POLLS);
        expect([
          await hands.run(`window.heard.filter(said => said.startsWith('外面'))`),
          await fresh(),
          await banner(),
        ]).toEqual([[], [], null]);
      };
      await hands.go("summary");
      await nudge("c2-body");
      await hands.key("s", META);
      await sure();
      await hands.ui.command("page-duplicate");
      await until("多一页", async () => (await hands.run(`window.DECK.list().length`)) === 6);
      await hands.settled();
      await hands.key("s", META);
      await sure();
      await hands.ui.openPanel("history");
      await until("列出来", async () => (await hands.ui.historyTexts()).length === 2);
      await hands.ui.command("history-undo-one", 0);
      await until("撤掉了", async () => (await hands.run(`window.DECK.list().length`)) === 5);
      await sure();
      await still();
    }));

  test("左边那一列滚到了下面，外面改了一页：不跳回去", () =>
    hands
      .withDeck(async dir => {
        await hands.size(1280, 420);
        await hands.go("cover");
        const rail = "document.querySelector('#fe-ths')";
        await hands.run(`${rail}.scrollTop = 200`);
        const at = await hands.run(`${rail}.scrollTop`);
        expect(at).toBeGreaterThan(100);
        says(dir, "03-stores", "sub", "外面改的一句");
        await comes("stores", "sub", "外面改的一句");
        expect(await hands.run(`${rail}.scrollTop`)).toBe(at);
      })
      .finally(() => hands.size(1280, 900)));

  test("窗口在后面时外面改了稿：换上，等人回到这个窗口才说", () =>
    hands.withDeck(async dir => {
      const hide = (on: boolean) =>
        hands.run(
          `(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event('visibilitychange')); })()`,
        );
      await hands.go("stores");
      await hide(true);
      says(dir, "03-stores", "sub", "外面改的一句");
      says(dir, "05-next", "title", "外面改的下一步");
      await comes("stores", "sub", "外面改的一句");
      await comes("next", "title", "外面改的下一步");
      expect((await hands.ui.toast()).startsWith("外面")).toBe(false);
      await hide(false);
      await told("外面改了第 3、5 页");
      expect(await fresh()).toEqual(["next"]);
    }));

  const shares = (dir: string, touch: (raw: any) => void) => {
    const at = join(dir, "deck.forge"),
      raw = JSON.parse(readFileSync(at, "utf8"));
    touch(raw);
    writeFileSync(at, JSON.stringify(raw, null, 2) + "\n");
  };
  const foot = (page: string): Promise<string> =>
    hands.run(
      `window.DECK.list().find(s => s.dataset.page === '${page}').querySelector('.b[data-id="foot"]').textContent`,
    );
  test("第 2 页有没保存的，外面改了母版：每一页的页脚都换，我挪的还在", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await nudge("c2-body");
      const at = await hands.at("c2-body");
      shares(dir, raw => void (blockIn(raw.master.zh, "foot").tbox = "外面改的页脚"));
      await until(
        "页脚换了",
        async () =>
          (await foot("summary")).includes("外面改的页脚") &&
          (await foot("next")).includes("外面改的页脚"),
      );
      await hands.settled();
      expect([await hands.at("c2-body"), await hands.unsaved(), await banner()]).toEqual([
        at,
        1,
        null,
      ]);
      await still();
    }));

  test("母版我改了没保存，外面也改了母版：说两边都改了，选都留着两样都在", () =>
    hands.withDeck(async dir => {
      await hands.ui.command("master-enter");
      await until("进母版", () => hands.run(`!!window.DECK.current().el.dataset.layer`));
      await hands.run(`window.DECK.show(0)`);
      const was = blockIn(
        JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8")).master.zh,
        "foot",
      ).bbox;
      await nudge("foot");
      shares(
        dir,
        raw => void raw.master.zh.push({ id: "theirs", tbox: "外面加的", bbox: [10, 10, 80, 20] }),
      );
      await until(
        "说两边都改了",
        async () => (await banner()) === "母版和版式你改了还没保存，外面也改了",
      );
      await hands.ui.command("both-choose");
      await hands.ui.command("both-keep");
      await until("外面加的来了", () =>
        hands.run(`!!document.querySelector('#stage [data-layer="master"] .b[data-id="theirs"]')`),
      );
      await hands.settled();
      await hands.key("s", META);
      await hands.saved();
      const now = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
      expect([
        blockIn(now.master.zh, "foot").bbox[0] > was[0],
        blockIn(now.master.zh, "theirs").tbox,
      ]).toEqual([true, "外面加的"]);
    }));

  test("我改了一页还没保存，外面把那一页删了：我改的那一页还在屏幕上", () =>
    hands.withDeck(async dir => {
      await hands.go("sales");
      await nudge("title");
      rmSync(join(dir, "pages", "04-sales.forge"));
      await told("外面删了 1 页");
      expect([await hands.here(), await hands.unsaved()]).toEqual(["sales", 1]);
      await still();
    }));

  test("外面给一页起了节、改了节的名字、又去掉：缩略图栏的节跟着变，不重新加载", () =>
    hands.withDeck(async dir => {
      const heads = (): Promise<string[]> =>
        hands.run(
          `[...document.querySelectorAll('#fe-ths .fe-section b')].map(b => b.textContent)`,
        );
      const shows = (want: string[]) =>
        until(`节是 ${want.join("、") || "没有"}`, async () => Bun.deepEquals(await heads(), want));
      await hands.go("summary");
      expect(await heads()).toEqual([]);
      outside(dir, "03-stores", raw => void (raw.section = "门店"));
      await shows(["门店"]);
      outside(dir, "03-stores", raw => void (raw.section = "渠道"));
      await shows(["渠道"]);
      outside(dir, "03-stores", raw => void delete raw.section);
      await shows([]);
      await still();
      expect(await hands.here()).toBe("summary");
    }));
});
