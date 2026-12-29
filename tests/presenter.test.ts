import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { midReload } from "./forge/ui.ts";
import { cleanUp, type Deck, hasChrome, newDeck, tempDir, until, ZH } from "./harness.ts";

afterAll(cleanUp);

const js = JSON.stringify;
const FIRST = "第一段讲稿",
  SECOND = "第二段讲稿",
  NONE = "这一页没写讲稿";
const CMD = 4;

function deckWithNotes(): Deck {
  const deck = newDeck({ langs: ZH });
  deck.write(
    deck.pageFile("text"),
    deck
      .page("text")
      .replace(
        /<aside class="notes">[^]*?<\/aside>/,
        `<aside class="notes"><p>${FIRST}</p></aside>`,
      ),
  );
  deck.swap("table", "</section>", `<aside class="notes"><p>${SECOND}</p></aside></section>`);
  return deck;
}

describe.skipIf(!hasChrome())("旧版：从改稿页面开讲者视图（真浏览器）", () => {
  let chrome: Chrome, session: string;
  const main = (code: string) => evaluate(chrome, session, code);

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("deck-presenter-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  async function press(
    key: string,
    code: string,
    number: number,
    modifiers = 0,
    at = session,
  ): Promise<void> {
    const text = key.length === 1 && !modifiers ? { text: key } : {};
    for (const type of ["keyDown", "keyUp"])
      await chrome.call(
        "Input.dispatchKeyEvent",
        {
          type,
          key,
          code,
          windowsVirtualKeyCode: number,
          modifiers,
          ...(type === "keyDown" && text),
        },
        at,
      );
  }
  async function click(found: string, at = session): Promise<void> {
    const [x, y] = await evaluate(
      chrome,
      at,
      `(() => { const b = (${found}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`,
    );
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount: 1 },
        at,
      );
  }
  const named = (css: string, label: string) =>
    `[...document.querySelectorAll(${js(css)})].find(b => b.textContent === ${js(label)})`;
  const targets = async (): Promise<{ targetId: string }[]> =>
    (await chrome.call("Target.getTargets")).targetInfos;

  async function editing(deck: Deck, page: string): Promise<void> {
    deck.runOk("build");
    const server = await deck.serve();
    await chrome.call("Page.navigate", { url: `${server.url}/` }, session);
    await until(
      "进编辑视图",
      () =>
        main(`document.readyState === "complete" && document.body.classList.contains("sh")`).catch(
          () => false,
        ),
      40,
    );
    await main(`DECK.show(DECK.list().findIndex(s => s.dataset.page === ${js(page)}))`);
  }
  async function showing(): Promise<void> {
    await press("Enter", "Enter", 13, CMD);
    await until("进放映", () => main(`!document.body.classList.contains("sh")`));
  }
  const byKey = () => press("p", "KeyP", 80);

  class Presenter {
    constructor(
      readonly target: string,
      readonly session: string,
    ) {}
    run = (code: string) => evaluate(chrome, this.session, code);
    looks = () =>
      this.run(`(() => {
      const one = css => document.querySelector(css), text = css => one(css)?.textContent.trim();
      return { page: DECK.current().name, on: [...document.querySelectorAll("#stage .slide.on")].map(s => s.dataset.page), next: one(".pv-next .slide")?.dataset.page, note: text(".pv-notes"), at: text(".pv-n") };
    })()`);
    async shows(page: string, next: string, note: string, at: string): Promise<void> {
      const want = { main: page, page, on: [page], next, note, at };
      let got: unknown;
      await until("两个窗口都换过来", async () =>
        Bun.deepEquals(
          (got = {
            main: await main(`DECK.current().name`),
            ...(await this.looks().catch(midReload)),
          }),
          want,
        ),
      ).catch(() => {});
      expect(got).toEqual(want);
    }
    close = () => chrome.call("Target.closeTarget", { targetId: this.target });
  }

  async function opened(
    open: () => Promise<void>,
    body: (presenter: Presenter) => Promise<void>,
  ): Promise<void> {
    const before = new Set((await targets()).map(t => t.targetId));
    await open();
    const { targetId } = await until("第二个窗口打开", async () =>
      (await targets()).find(t => !before.has(t.targetId)),
    );
    const presenter = new Presenter(
      targetId,
      (await chrome.call("Target.attachToTarget", { targetId, flatten: true })).sessionId,
    );
    try {
      await until("第二个窗口载入完", () =>
        presenter
          .run(`document.readyState === "complete" && !!window.DECK?.current`)
          .catch(midReload),
      );
      await body(presenter);
    } finally {
      await presenter.close();
    }
  }

  const LAYOUT = `(() => {
    const box = css => document.querySelector(css).getBoundingClientRect(), stage = box("#stage"), side = box(".pv-side"), foot = box(".pv-foot");
    return { page: stage.width > 300 && stage.left >= 0 && stage.top >= 0, side: side.width > 200 && side.left >= stage.right - 1, foot: foot.height > 30 && foot.top >= stage.bottom - 1, bar: box("#bar").width };
  })()`;

  test.each([
    [
      "放映时按 P",
      async () => {
        await showing();
        await byKey();
      },
    ],
    [
      "编辑视图里点「讲者视图」",
      async () => {
        await click(named("#sh-top .sh-tabs button", "放映"));
        await click(named("#sh-top .sh-cmd", "讲者视图"));
      },
    ],
  ])(
    "%s：看得到这一页、下一页、讲稿和计时，在哪个窗口翻页另一个都跟着，没有脚本错误",
    async (_, open) => {
      await using deck = deckWithNotes();
      await editing(deck, "text");
      await opened(open, async presenter => {
        await presenter.shows("text", "table", FIRST, "2 / 5");
        expect(await presenter.run(LAYOUT)).toEqual({ page: true, side: true, foot: true, bar: 0 });
        expect(await presenter.run(`document.querySelector(".pv-clock").textContent`)).toMatch(
          /^\d\d:\d\d$/,
        );
        const time = () => presenter.run(`document.querySelector(".pv-time").textContent`),
          early = await time();
        expect(early).toMatch(/^\d\d:\d\d$/);
        await until("计时往前走", async () => (await time()) > early);

        await main(`DECK.go(1)`);
        await presenter.shows("table", "chart", SECOND, "3 / 5");
        await press("ArrowRight", "ArrowRight", 39, 0, presenter.session);
        await presenter.shows("chart", "group", NONE, "4 / 5");
        await click(named(".pv-foot button", "‹"), presenter.session);
        await presenter.shows("table", "chart", SECOND, "3 / 5");

        await chrome.call(
          "Page.addScriptToEvaluateOnNewDocument",
          {
            source: `window.wrong = []; addEventListener("error", e => wrong.push(e.message)); addEventListener("unhandledrejection", e => wrong.push(String(e.reason)));`,
          },
          presenter.session,
        );
        await chrome.call("Page.reload", {}, presenter.session);
        await until("讲者窗口重新载入完", () =>
          presenter
            .run(`document.readyState === "complete" && !!window.wrong && !!window.DECK?.current`)
            .catch(midReload),
        );
        await presenter.shows("table", "chart", SECOND, "3 / 5");
        expect(await presenter.run(`wrong`)).toEqual([]);
      });
    },
  );

  test("开着批注栏、出血线、母版时按 P：讲者窗口里没有批注气泡和编辑工具的提示，按 C、G、M 也不冒出来", async () => {
    await using deck = deckWithNotes();
    await editing(deck, "text");
    await showing();
    await main(`DECK.addMark("el", "", "", DECK.current().el.querySelector("h2"), "这句要改")`);
    await until("页面上有批注气泡", () =>
      main(`document.querySelectorAll("#rv-pins .rv-pin").length === 1`),
    );
    await until(
      "批注存好",
      async () =>
        deck.has("review/comments.json") && deck.read("review/comments.json").includes("这句要改"),
    );
    await main(
      `document.activeElement.blur(), document.getElementById("gdb").click(), document.getElementById("mb").click()`,
    );
    expect(
      await main(
        `["rv-open", "guides", "m-mode"].filter(name => document.body.classList.contains(name))`,
      ),
    ).toEqual(["rv-open", "guides", "m-mode"]);
    const extras = (presenter: Presenter) =>
      presenter.run(
        `[...document.querySelectorAll("#rv.open, #rv-pins .rv-pin, #rv-card.open, .rv-hover, #toast.open, #m-badge")].filter(n => n.getClientRects().length).map(n => n.id || n.className)`,
      );
    await opened(byKey, async presenter => {
      await presenter.shows("text", "table", FIRST, "2 / 5");
      await Bun.sleep(500);
      expect(await extras(presenter)).toEqual([]);
      for (const [key, code, number] of [
        ["c", "KeyC", 67],
        ["g", "KeyG", 71],
        ["g", "KeyG", 71],
        ["m", "KeyM", 77],
      ] as const)
        await press(key, code, number, 0, presenter.session);
      await click(`document.querySelector("#stage .slide.on .ttl")`, presenter.session);
      await Bun.sleep(300);
      expect(await extras(presenter)).toEqual([]);
      await presenter.shows("text", "table", FIRST, "2 / 5");
    });
  });

  test("开着讲者窗口时稿子变了：讲者窗口换上新的字和讲稿，计时接着走", async () => {
    await using deck = deckWithNotes();
    await editing(deck, "text");
    await showing();
    await opened(byKey, async presenter => {
      await presenter.shows("text", "table", FIRST, "2 / 5");
      await until("走过 3 秒", () =>
        presenter.run(`document.querySelector(".pv-time").textContent >= "00:03"`),
      );
      deck.swap("text", FIRST, "改过的讲稿");
      deck.runOk("build");
      await until("讲者窗口换上新讲稿", () =>
        presenter
          .run(`document.querySelector(".pv-notes")?.textContent === "改过的讲稿"`)
          .catch(midReload),
      );
      await presenter.shows("text", "table", "改过的讲稿", "2 / 5");
      expect(await presenter.run(`document.querySelector(".pv-time").textContent >= "00:03"`)).toBe(
        true,
      );
    });
  });
});
