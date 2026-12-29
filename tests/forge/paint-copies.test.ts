import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { BLACK_TO_WHITE, GREEN_TO_YELLOW, RED_TO_BLUE, shadeAt } from "../shade.ts";
import { DECK, ownRepo, rewrite } from "./service.ts";
import { Ui } from "./ui.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);

const PAGE = "pages/05-next.forge",
  OTHER = "pages/next~2.forge",
  BEFORE = "pages/04-sales.forge";
const SHADES = {
  zh: ["#FF0000", "#0000FF"],
  en: ["#00AA00", "#FFCC00"],
  other: ["#000000", "#FFFFFF"],
} as const;
const painted = ([from, to]: readonly [string, string]) => [
  { id: "g-lin", circle: "", bbox: [600, 280, 120, 120], fill: `${from},${to}@45` },
  { id: "g-rad", chevron: "", bbox: [740, 280, 140, 120], fill: `${to},${from}@c50,50` },
  {
    id: "g-arrow",
    line: "0,0->300,0",
    bbox: [56, 420, 300, 0],
    stroke: from,
    line_width: 3,
    line_ends: ["oval", "triangle"],
  },
];
const onLayout = ([from, to]: readonly [string, string]) => [
  { id: "g-corner", circle: "", bbox: [860, 20, 60, 60], fill: `${from},${to}@90` },
];

function paintedDeck(): string {
  const dir = tempDir("forge-paint-");
  copyDemo(dir);
  rewrite(dir, PAGE, raw => {
    raw.zh.blocks.push(...painted(SHADES.zh));
    raw.en.blocks.push(...painted(SHADES.en));
  });
  rewrite(dir, DECK, raw => {
    raw.layouts = { ...raw.layouts, 带渐变: { zh: onLayout(SHADES.zh), en: onLayout(SHADES.en) } };
  });
  return dir;
}

const sections = (html: string) =>
  html
    .split(/(?=<section )/)
    .slice(1)
    .map(text => text.slice(0, text.indexOf("</section>")));
const named = (section: string) => [...section.matchAll(/\sid="([^"]+)"/g)].map(found => found[1]!);
const pointedAt = (section: string) =>
  [...section.matchAll(/url\(#([^)]+)\)/g)].map(found => found[1]!);
const SECOND_LAYER = "02",
  AWKWARD = ["a-b", "a b", "a_b", "a_2d_b", "a)b", "a-0", "a\u02d0", "页", SECOND_LAYER];

function builtPages(dir: string) {
  for (const args of [["build"], ["build", "--final"]]) expect(cli(dir, ...args).code).toBe(0);
  const pages = readdirSync(dir)
    .filter(name => name.endsWith(".html"))
    .sort((a, b) => Number(b === "index.html") - Number(a === "index.html"));
  expect(pages.length).toBe(2);
  return pages.map(page => {
    const drawn = sections(readFileSync(join(dir, page), "utf8")),
      names = drawn.flatMap(named);
    return {
      names: names.length,
      twice: names.filter((name, k) => names.indexOf(name) !== k),
      astray: drawn.flatMap(section =>
        pointedAt(section).filter(name => !named(section).includes(name)),
      ),
      breaksUrl: names.filter(name => /[\s"'()\\]/.test(name)),
    };
  });
}

describe("forge 版：两种语言的同一页都有渐变和箭头", () => {
  test("拼出来的网页里，渐变和箭头的名字各只出现一次，每一页指的都是自己这一页里的", () => {
    expect(builtPages(paintedDeck())).toEqual([
      { names: 10, twice: [], astray: [], breaksUrl: [] },
      { names: 8, twice: [], astray: [], breaksUrl: [] },
    ]);
  });

  test("页名里带横线、空格、下划线、括号、中文，或者和第二层同名，也一样", () => {
    const dir = paintedDeck();
    AWKWARD.forEach((name, k) =>
      copyFileSync(
        join(dir, PAGE),
        join(dir, "pages", `${String(k + 6).padStart(2, "0")}-${name}.forge`),
      ),
    );
    const more = 8 * AWKWARD.length;
    expect(builtPages(dir)).toEqual([
      { names: 10 + more, twice: [], astray: [], breaksUrl: [] },
      { names: 8 + more, twice: [], astray: [], breaksUrl: [] },
    ]);
  });
});

const js = JSON.stringify;

describe.skipIf(!hasChrome())(
  "forge 版：同一页在网页里画了不止一处，每一处的渐变都画得出来（真浏览器）",
  () => {
    let chrome: Chrome, session: string;
    const run = (code: string) => evaluate(chrome, session, code);
    const ui = new Ui(run);
    const stops: (() => void)[] = [];

    beforeAll(async () => {
      chrome = Chrome.open(tempDir("forge-paint-chrome-"));
      session = await openPage(chrome);
    });
    afterAll(async () => {
      for (const stop of stops) stop();
      await chrome?.close();
    });

    async function shows(css: string, want: string): Promise<void> {
      let got = "";
      await until(css, async () => (got = await shadeAt(chrome, session, css)) === want, 8).catch(
        () => {},
      );
      expect([css, got]).toEqual([css, want]);
    }
    const circle = (within: string, id = "g-lin") => `${within} .b[data-id="${id}"]`;
    const go = (page: string) =>
      run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === ${js(page)}))`);
    const click = (css: string) => run(`document.querySelector(${js(css)}).click()`);
    async function opened(url: string, ready: string): Promise<void> {
      await chrome.call("Page.navigate", { url }, session);
      await until(
        "网页开好",
        () =>
          run(`document.readyState === 'complete' && !!window.DECK && ${ready}`).catch(() => false),
        40,
      );
    }
    async function served(dir: string): Promise<void> {
      ownRepo(dir);
      const service = new ForgeService(dir);
      await service.start();
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: req => service.handle(req, "127.0.0.1"),
      });
      stops.push(() => server.stop(true));
      await opened(
        `http://127.0.0.1:${server.port}/`,
        `!!document.querySelector('#fe-rail .fe-fr .slide')`,
      );
    }
    const STAGE = "#stage > section.slide.on",
      RAIL = `#fe-rail .fe-fr section[data-page="next"]`;
    async function saves(): Promise<void> {
      for (const type of ["rawKeyDown", "keyUp"])
        await chrome.call(
          "Input.dispatchKeyEvent",
          { type, key: "s", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: 4 },
          session,
        );
      await until("保存完", () => run(`!window.DECK.ed.waiting() && window.DECK.unsaved() === 0`));
    }

    test("对外版网页和带讲稿的网页：两种语言的这一页、总览里的小图、讲者视图里的下一页", async () => {
      const dir = paintedDeck();
      for (const args of [["build"], ["build", "--final"]]) expect(cli(dir, ...args).code).toBe(0);
      const sent = readdirSync(dir).find(name => name.endsWith(".html") && name !== "index.html")!;
      for (const [lang, want] of [
        ["zh", RED_TO_BLUE],
        ["en", GREEN_TO_YELLOW],
      ] as const) {
        await opened(`${asUri(join(dir, sent))}?${lang}#5/${lang}`, "true");
        expect(await run(`[window.DECK.current().name, window.DECK.current().lang]`)).toEqual([
          "next",
          lang,
        ]);
        await shows(circle(STAGE), want);
        await shows(circle(STAGE, "g-rad"), want);
        await go("cover");
        await click("#ovb");
        await shows(circle(`#ov .thumb section[data-page="next"]`), want);
        await run(`window.name = 'deck-pv:' + window.DECK.id`);
        await opened(
          `${asUri(join(dir, "index.html"))}?${lang}#4/${lang}`,
          "!!document.querySelector('.pv-next .slide')",
        );
        expect(await run(`document.querySelector('.pv-next .slide').dataset.page`)).toBe("next");
        await shows(circle(".pv-next .slide"), want);
        await run(`window.name = ''`);
      }
    }, 120_000);

    test("导出的 PDF：两种语言各一份，每一份里都有这一页的两个渐变", () => {
      const dir = paintedDeck();
      for (const lang of ["zh", "en"]) {
        const out = join(dir, `${lang}.pdf`);
        expect(cli(dir, "pdf", "--lang", lang, "-o", out).code).toBe(0);
        expect([lang, readFileSync(out, "latin1").split("/ShadingType").length - 1]).toEqual([
          lang,
          2,
        ]);
      }
    }, 120_000);

    test("编辑视图：换了语言的这一页（放映时也是）、不是当前页的缩略图、总览里的小图", async () => {
      await served(paintedDeck());
      await shows(circle(RAIL), RED_TO_BLUE);
      await ui.command("view-overview");
      await shows(circle(`#fe-over .fe-tile .fe-fr section[data-page="next"]`), RED_TO_BLUE);
      await ui.command("view-edit");
      await click("[data-cmd=lang-switch]");
      await shows(circle(RAIL), GREEN_TO_YELLOW);
      await go("next");
      await shows(circle(STAGE), GREEN_TO_YELLOW);
      await shows(circle(STAGE, "g-rad"), GREEN_TO_YELLOW);
      await ui.setView("show");
      await shows(circle(STAGE), GREEN_TO_YELLOW);
      await ui.setView("edit");
    }, 120_000);

    test("编辑视图：并排看的每个方案画自己的渐变，进去看的那个方案也是", async () => {
      const dir = paintedDeck();
      await served(dir);
      await go("next");
      expect(
        await run(
          `fetch('api/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${js(js({ file: PAGE, op: "variant-add", by: "AI" }))} }).then(r => r.status)`,
        ),
      ).toBe(200);
      await until("方案 2 建出来了", async () =>
        readdirSync(join(dir, "pages")).includes("next~2.forge"),
      );
      rewrite(dir, OTHER, raw => {
        for (const lang of ["zh", "en"])
          raw[lang].blocks.find((b: { id: string }) => b.id === "g-lin").fill =
            `${SHADES.other[0]},${SHADES.other[1]}@45`;
      });
      await until("缩略图上有方案的记号", () =>
        run(`!!document.querySelector('#fe-ths .fe-takes')`),
      );
      await click("#fe-ths .fe-takes");
      await shows(circle(`#fe-over .fe-take[data-n="1"]`), RED_TO_BLUE);
      await shows(circle(`#fe-over .fe-take[data-n="2"]`), BLACK_TO_WHITE);
      await click(`#fe-over .fe-take[data-n="2"] .fe-fr`);
      await shows(circle(STAGE), BLACK_TO_WHITE);
      await shows(circle(STAGE, "g-rad"), RED_TO_BLUE);
    }, 120_000);

    test("编辑视图：新建一页时，版式的小图，和垫着这个版式的样页小图", async () => {
      await served(paintedDeck());
      await go("sales");
      await ui.command("page-new-dialog");
      await shows(circle(`.fe-pic section[data-name="带渐变"]`, "g-corner"), RED_TO_BLUE);
      await ui.command("page-new-dialog-layout", "带渐变");
      await shows(circle(".fe-samples .fe-pic", "g-corner"), RED_TO_BLUE);
    }, 120_000);

    test("编辑视图：和存档对比，换到那时的这一页，画的是那时的渐变", async () => {
      const dir = paintedDeck(),
        builds = (minutesAgo: number) =>
          spawn([process.execPath, CLI, "build", dir], dir, {
            ...process.env,
            GIT_COMMITTER_DATE: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
          }).code;
      ownRepo(dir);
      expect(builds(60)).toBe(0);
      rewrite(dir, PAGE, raw => {
        raw.zh.blocks.find((b: { id: string }) => b.id === "g-lin").fill =
          `${SHADES.other[0]},${SHADES.other[1]}@45`;
      });
      expect(builds(30)).toBe(0);
      await served(dir);
      await go("next");
      await shows(circle(STAGE), BLACK_TO_WHITE);
      await ui.openPanel("history");
      await until("历史里有两份存档", () =>
        run(`document.querySelectorAll('#rv .fe-changes > .fe-kept').length === 2`),
      );
      await run(
        `[...document.querySelectorAll('#rv .fe-changes > .fe-kept')].at(-1).querySelectorAll('.fe-back').forEach(b => b.textContent === '对比' && b.click())`,
      );
      await until("对比条上有「那时的」", () =>
        run(
          `[...document.querySelectorAll('#fe-banner .fe-b')].some(b => b.textContent === '那时的' && !b.disabled)`,
        ),
      );
      await run(
        `[...document.querySelectorAll('#fe-banner .fe-b')].find(b => b.textContent === '那时的').click()`,
      );
      await until("换成那时的了", () => run(`document.body.classList.contains('fe-then')`));
      await shows(circle("#stage .slide.old"), RED_TO_BLUE);
    }, 120_000);

    test("编辑视图：复制一页、删掉前面的一页、再改后面的一页，每一页画的还是自己的渐变", async () => {
      const dir = paintedDeck();
      rewrite(dir, BEFORE, raw => {
        for (const lang of ["zh", "en"]) raw[lang].blocks.push(...painted(SHADES.other));
      });
      await served(dir);
      const pages = () => run(`window.DECK.pages.length`) as Promise<number>,
        count = await pages();
      await go("sales");
      await ui.command("page-duplicate");
      await until("复制了一页", async () => (await pages()) === count + 1);
      await go("next");
      await shows(circle(STAGE), RED_TO_BLUE);
      await saves();
      await go("stores");
      await ui.command("page-delete");
      await until("删了一页", async () => (await pages()) === count);
      await saves();
      await go("next");
      await run(
        `(() => { const words = window.DECK.current().el.querySelector('.b[data-id="title"] > .tb'); window.DECK.ed.start(words); getSelection().selectAllChildren(words); document.execCommand('insertText', false, '页面上改的'); window.DECK.ed.commit(); })()`,
      );
      await until("画完", () => run(`!window.DECK.ed.waiting()`));
      await saves();
      await shows(circle(STAGE), RED_TO_BLUE);
      for (const copy of ["sales-2", "sales"]) {
        await go(copy);
        await shows(circle(STAGE), BLACK_TO_WHITE);
      }
    }, 120_000);
  },
);
