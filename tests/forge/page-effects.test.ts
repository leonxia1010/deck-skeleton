import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { rewrite, Service, SUMMARY } from "./service.ts";
import { midReload, overviewSlides, presenterNextSlide, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
type Raw = Record<string, unknown>;
const CSS = "assets/web/show.css",
  JS = "assets/web/show.js";
const WEB = { css: CSS, js: JS };
const FILES: Record<string, string | Uint8Array> = {
  [CSS]: `[data-id="card"] { animation: drift 1s infinite alternate; background: url(dot.png) } [data-id="card"]:hover { rotate: 5deg } @keyframes drift { to { scale: 1.5 } } :scope { outline: 3px solid rgb(1, 2, 3) }`,
  [JS]: `
    (window.log ??= []).push("run");
    page.when("n", el => {
      const [number] = page.runs("n");
      let k = 0;
      number.textContent = "0";
      el.append(document.createElement("canvas"));
      setInterval(() => { number.textContent = String(++k); log.push("tick"); }, 40);
      el.addEventListener("click", () => log.push("click"));
      log.push("in");
      return () => log.push("out");
    });`,
  "assets/web/dot.png": Buffer.from(PNG_BASE64, "base64"),
};
const card = (extra: Raw = {}): Raw => ({
  id: "card",
  rect: "",
  bbox: [100, 100, 200, 100],
  fill: "#accent1",
  ...extra,
});
const count = (extra: Raw = {}): Raw => ({
  id: "n",
  tbox: "1,280 家",
  bbox: [100, 300, 300, 60],
  st: "30pt",
  ...extra,
});
const page = (extra: Raw = {}, ...more: Raw[]): Raw => ({
  ...extra,
  zh: { blocks: [card(), count(), ...more] },
});

afterAll(cleanUp);

function put(dir: string, files: Record<string, string | Uint8Array>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}
function deck(pages: Raw[], files = FILES, extra: Raw = {}): string {
  const dir = tempDir("forge-fx-");
  put(dir, {
    "deck.json": JSON.stringify({ title: "页面效果" }),
    "deck.forge": JSON.stringify({
      schema: "deck.v1",
      width: 960,
      height: 540,
      langs: ["zh"],
      ...extra,
    }),
    ...files,
  });
  pages.forEach((p, k) => put(dir, { [`pages/0${k + 1}-p${k + 1}.forge`]: JSON.stringify(p) }));
  return dir;
}
function said(dir: string, ...args: string[]): string {
  const done = cli(dir, ...args);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}
function built(dir: string, ...args: string[]): string {
  return join(dir, /已拼好 (\S+)：/.exec(said(dir, "build", dir, ...args))![1]!);
}
const without = (pages: Raw[]) => pages.map(({ web: _, ...rest }) => rest);
const sourcesIn = (html: string): Record<string, string> =>
  JSON.parse(/window\.DECK\.web=(\{.*\});$/m.exec(html)?.[1] ?? "{}");

describe("转成 PPTX", () => {
  test("和没写 web 的时候逐字节一样", () => {
    const pages = [page({ web: WEB }), page({ web: WEB, transition: "morph" })];
    const parts = [pages, without(pages)].map(list => {
      const dir = deck(list),
        out = join(dir, "out.pptx");
      said(dir, "pptx", dir, "-o", out);
      return Object.entries(unzipSync(readFileSync(out)))
        .filter(([name]) => name !== "docProps/core.xml")
        .map(([name, body]) => [name, strFromU8(body, true)]);
    });
    expect(parts[0]).toEqual(parts[1]!);
  });

  test("示范稿那页：三张卡片、数字都还是能改的字，数字是滚完的", () => {
    const dir = tempDir("forge-fx-demo-");
    cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
    const out = join(dir, "out.pptx");
    said(dir, "pptx", dir, "--lang", "zh", "-o", out);
    const xml = strFromU8(unzipSync(readFileSync(out))["ppt/slides/slide8.xml"]!);
    expect([...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1])).toEqual(
      expect.arrayContaining(["12", "29%", "900"]),
    );
    expect(xml).not.toContain("<p:pic>");
  });
});

describe("拼进网页", () => {
  test("样式引的图也装进去；两页用同一份只装一份；没有哪页写 web 就什么都不加", () => {
    const pages = [page({ web: WEB }), page({ web: { css: CSS } }), page()];
    const web = sourcesIn(readFileSync(built(deck(pages)), "utf8"));
    expect(Object.keys(web).sort()).toEqual([CSS, JS]);
    expect(web[CSS]).toContain(`url(data:image/png;base64,${PNG_BASE64})`);
    const plain = readFileSync(built(deck(without(pages))), "utf8");
    expect(sourcesIn(plain)).toEqual({});
    expect(plain).not.toContain("sourceURL=");
  });

  test("Windows 记事本存的样式开头有 BOM：装进去的没有它，第一条规则才有效", () => {
    expect(
      sourcesIn(
        readFileSync(
          built(
            deck([page({ web: { css: CSS } })], { ...FILES, [CSS]: "\ufeff.b { color: red }" }),
          ),
          "utf8",
        ),
      ),
    ).toEqual({ [CSS]: ".b { color: red }" });
  });

  test("注释和字里提到的文件、@import、花括号都不算", () => {
    const css = `/* url(old.png) @import "old.css"; { */ .b::after { content: "url(old.png) }" }`;
    expect(
      sourcesIn(
        readFileSync(built(deck([page({ web: { css: CSS } })], { ...FILES, [CSS]: css })), "utf8"),
      ),
    ).toEqual({ [CSS]: css });
  });

  test("文件名里有单引号，效果照样在", () => {
    const css = "assets/web/it's.css",
      js = "assets/web/it's.js";
    expect(
      Object.keys(
        sourcesIn(
          readFileSync(
            built(
              deck([page({ web: { css, js } })], {
                ...FILES,
                [css]: ".b { color: red }",
                [js]: "page.when",
              }),
            ),
            "utf8",
          ),
        ),
      ).sort(),
    ).toEqual([css, js]);
  });

  test("只给自己人看的页，它的效果不进对外版", () => {
    const html = readFileSync(
      built(deck([page(), page({ web: WEB, for: ["internal"] })]), "--final"),
      "utf8",
    );
    expect(html).not.toContain("show.css");
    expect(html).not.toContain("log.push");
  });

  test.each([["--final"], ["--version", "internal"], []])(
    "只有没在用的方案写了效果，拼装（%s）：拼出来的网页里没有那两个文件",
    (...args) => {
      const dir = deck([page(), page()]);
      put(dir, { "pages/p1~2.forge": JSON.stringify(page({ web: WEB })) });
      const html = readFileSync(built(dir, ...args), "utf8");
      expect(sourcesIn(html)).toEqual({});
      for (const held of ["show.css", "show.js", "drift", "log.push"])
        expect(html).not.toContain(held);
      said(dir, "variant", "use", "p1", "2", dir);
      expect(Object.keys(sourcesIn(readFileSync(built(dir, ...args), "utf8"))).sort()).toEqual([
        CSS,
        JS,
      ]);
    },
  );

  test("样式引了网上的东西照样拼，提醒断网放不出来", () => {
    const dir = deck([page({ web: { css: CSS } })], {
      ...FILES,
      [CSS]: `:scope { background: url(https://example.com/a.png) }`,
    });
    expect(said(dir, "build", dir)).toContain(
      `注意，${CSS} 引了网上的 https://example.com/a.png，断网放映时出不来`,
    );
  });
});

describe("写坏了报清楚，拼装和转 PPTX 都停下", () => {
  test.each<[string, unknown, Record<string, string>, string]>([
    ["不是 {…}", CSS, {}, `要写成 {"css": `],
    ["多了不认识的键", { style: CSS }, {}, "里没有 style 这一项，只能写 css 和 js"],
    ["文件不存在", { css: "assets/web/none.css" }, {}, "找不到 css 写的 assets/web/none.css"],
    ["不在 assets/ 里", { js: "web/show.js" }, {}, "js 写的 web/show.js 不在 assets/ 里"],
    ["写反了", { css: JS }, {}, `css 写的 ${JS} 不是 CSS 文件`],
    [
      "花括号没配对，会漏到别的页",
      WEB,
      { [CSS]: `a { color: red } } b { content: "{" }` },
      `${CSS} 里的花括号没配对`,
    ],
    [
      "方括号没关上，后面的规则全丢",
      WEB,
      { [CSS]: `a { color: red }\n[data-id="n" { color: red }` },
      `${CSS} 里的方括号没配对：第 2 行`,
    ],
    [
      "圆括号没关上",
      WEB,
      { [CSS]: `a { width: calc(1px + 2px }` },
      `${CSS} 里的圆括号没配对：第 1 行`,
    ],
    ["引号没关上", WEB, { [CSS]: `a {\n  content: "x\n}` }, `${CSS} 写坏了：第 2 行`],
    [
      "@import",
      WEB,
      { [CSS]: `@import "more.css";`, "assets/web/more.css": "a { color: red }" },
      `${CSS} 里不能写 @import`,
    ],
    [
      "样式引的图找不到",
      WEB,
      { [CSS]: `a { background: url(gone.png) }` },
      `${CSS} 引的 gone.png 找不到`,
    ],
    ["脚本语法错，报第几行", WEB, { [JS]: `const a = 1;\nconst b = ;` }, `${JS} 写坏了：第 2 行`],
    ["脚本里写 import", WEB, { [JS]: `import a from "./a.js";` }, `${JS} 里不能写 import、export`],
  ])("%s", (_, web, files, why) => {
    const dir = deck([page({ web })], { ...FILES, ...files });
    for (const command of ["build", "pptx"]) {
      const done = cli(dir, command, dir);
      expect(done.code).not.toBe(0);
      expect(done.err).toContain("pages/01-p1.forge 的 web");
      expect(done.err).toContain(why);
    }
  });
});

test("只退一页：现在没有的样式、脚本和样式引的图跟着回来", () =>
  Service.use(
    async deck => {
      const id = (await deck.call("GET", "/api/archives")).body.timeline.at(-1).id;
      deck.outside(SUMMARY, raw => void delete raw.web);
      rmSync(join(deck.dir, "assets", "web"), { recursive: true });
      await deck.call("GET", "/api/mtime");
      expect(
        (await deck.post("/api/archive/restore", { id, page: "summary" })).body.error,
      ).toBeUndefined();
      expect(JSON.parse(deck.text(SUMMARY)).web).toEqual(WEB);
      expect(Object.keys(FILES).filter(file => !existsSync(join(deck.dir, file)))).toEqual([]);
    },
    dir => {
      put(dir, FILES);
      rewrite(dir, SUMMARY, raw => void (raw.web = WEB));
      spawn(["git", "init", "-q"], dir);
    },
  ));

describe.skipIf(!hasChrome())("页面效果在浏览器里", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js),
    ui = new Ui(run);
  const key = (k: string) =>
    run(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`,
    );
  const motion = (value: string) =>
    chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value }] },
      session,
    );
  const HERE = `document.querySelector('#stage > .slide.on')`;
  const LOOK = `window.lookOf = root => [root, ...root.querySelectorAll('*')].map(n => { const s = getComputedStyle(n); return [n.tagName, n.children.length ? '' : n.textContent, n.getAttribute('style'), s.outlineStyle, s.scale, s.rotate, s.animationName, s.backgroundImage, s.color, s.font].join('|'); });`;
  const look = (root: string): Promise<string[]> => run(`lookOf(${root})`);
  const words = (root = HERE) => run(`${root}.querySelector('[data-id=n]').innerText.trim()`);
  const log = () => run(`(window.log || []).filter(w => w !== 'tick')`);
  const rolling = () =>
    until("数字在滚", () =>
      run(`/^[1-9]\\d?$/.test(${HERE}.querySelector('[data-id=n]').innerText.trim())`),
    );
  const effect = `(${HERE}.getAnimations({ subtree: true }).map(a => a.animationName).filter(Boolean))`;

  async function open(url: string): Promise<void> {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, session);
    await until("页面拼好", () =>
      run(
        `!window.oldPage && document.readyState === 'complete' && !!window.DECK && !!window.DECK.whenLive`,
      ).catch(midReload),
    );
    await run(`document.fonts.ready.then(() => 1)`);
    await run(LOOK);
  }
  const start = (pages: Raw[], ...args: string[]) => open(asUri(built(deck(pages), ...args)));
  async function quiet(): Promise<void> {
    await run(`(window.log || []).length = 0`);
    await Bun.sleep(300);
    expect(await run(`window.log || []`)).toEqual([]);
  }
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-fx-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test.each([
    ["自己看的", []],
    ["发出去的", ["--final"]],
  ])(
    "%s网页：翻到才跑，只管这一页；翻走收干净，页面和没写 web 时一样；翻回来重新跑",
    async (_, args) => {
      const pages = [page(), page({ web: WEB }), page()];
      await start(without(pages), ...args);
      const plain = await look(`document.querySelectorAll('#stage > .slide')[1]`);
      await start(pages, ...args);
      expect(await log()).toEqual([]);
      await key("ArrowRight");
      await rolling();
      expect([await log(), await run(effect)]).toEqual([["run", "in"], ["drift"]]);
      expect(await run(`getComputedStyle(${HERE}).outlineStyle`)).toBe("solid");
      expect(
        await run(
          `[0, 2].map(k => getComputedStyle(document.querySelectorAll('#stage > .slide')[k]).outlineStyle)`,
        ),
      ).toEqual(["none", "none"]);
      await key("ArrowRight");
      expect(await log()).toEqual(["run", "in", "out"]);
      expect(await look(`document.querySelectorAll('#stage > .slide')[1]`)).toEqual(plain);
      await quiet();
      await key("ArrowLeft");
      await rolling();
      expect(await log()).toEqual(["run", "in"]);
    },
  );

  test("鼠标放上去有效果，点得到", async () => {
    await start([page({ web: WEB })]);
    await rolling();
    const middle = (id: string) =>
      run(
        `(() => { const r = ${HERE}.querySelector('[data-id=${id}]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
      );
    const [x, y] = await middle("card");
    await chrome.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);
    expect(await run(`getComputedStyle(${HERE}.querySelector('[data-id=card]')).rotate`)).toBe(
      "5deg",
    );
    const [cx, cy] = await middle("n");
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x: cx, y: cy, button: "left", clickCount: 1 },
        session,
      );
    expect(await log()).toContain("click");
  });

  test("总览、讲者窗口、DECK.still()：都是静止的样子", async () => {
    const pages = [page({ web: WEB }), page({ web: WEB })];
    await start(without(pages));
    await key("Escape");
    const plain = await look(`${overviewSlides}[0]`);
    await start(pages);
    await rolling();
    await key("Escape");
    expect([await look(`${overviewSlides}[0]`), await look(`${overviewSlides}[1]`)]).toEqual([
      plain,
      plain,
    ]);
    await key("Escape");
    await run(`window.DECK.still()`);
    expect(await words()).toBe("1,280 家");
    await quiet();
    const url: string = await run(`location.href.split('#')[0]`);
    await run(`window.name = 'deck-pv:' + window.DECK.id`);
    await open(url + "?pv#1");
    expect([await log(), await words(), await words(presenterNextSlide)]).toEqual([
      [],
      "1,280 家",
      "1,280 家",
    ]);
    await run(`window.name = ''`);
  });

  test("同一页还有网页块：两样一起活，翻走一起停", async () => {
    const files = {
      ...FILES,
      "assets/web/demo.html": `<!doctype html><script>setInterval(() => parent.postMessage({ demo: "tick" }, "*"), 50)</script>`,
    };
    const dir = deck(
      [
        page(),
        page(
          { web: WEB },
          {
            id: "demo",
            html: "assets/web/demo.html",
            poster: "assets/web/dot.png",
            bbox: [600, 100, 200, 200],
          },
        ),
        page(),
      ],
      files,
    );
    const frames = `[...document.querySelectorAll('.fz-web')].filter(h => h.shadowRoot && h.shadowRoot.querySelector('iframe')).length`;
    const { identifier } = await chrome.call(
      "Page.addScriptToEvaluateOnNewDocument",
      {
        source: `window.heard = 0; addEventListener('message', e => { if (e.data && e.data.demo) heard++; })`,
      },
      session,
    );
    await open(asUri(built(dir)));
    await chrome.call("Page.removeScriptToEvaluateOnNewDocument", { identifier }, session);
    await key("ArrowRight");
    await rolling();
    await until("网页块活了", () => run(`heard > 0`));
    expect(await run(frames)).toBe(1);
    await key("ArrowRight");
    expect(await run(frames)).toBe(0);
    await quiet();
  });

  test("换着看版本，页码变了：总览和翻走以后都是新页码；总览里的页名是静止的字", async () => {
    const master = {
      zh: [{ id: "no", tbox: { runs: [{ field: "page" }] }, bbox: [860, 500, 60, 20] }],
    };
    const files = {
      ...FILES,
      [JS]: `page.when("title", () => { page.runs("title")[0].textContent = "滚"; });`,
    };
    const pages = [
      page({ for: ["internal"] }),
      page({ web: WEB }, { id: "title", tbox: "标题", bbox: [0, 0, 200, 40] }),
      page(),
    ];
    await open(asUri(built(deck(pages, files, { master }))) + "#2");
    await until("脚本跑了", () =>
      run(`${HERE}.querySelector('[data-id=title]').innerText.trim() === '滚'`),
    );
    const number = (root: string) => run(`${root}.querySelector('[data-id=no]').innerText.trim()`);
    expect(await number(HERE)).toBe("2");
    await run(`window.DECK.setVersion('external')`);
    expect([await run(`window.DECK.current().name`), await number(HERE)]).toEqual(["p2", "1"]);
    await key("Escape");
    expect([
      await number(`${overviewSlides}[0]`),
      await run(`document.querySelector('.fe-tile-name').textContent`),
    ]).toEqual(["1", "标题"]);
    await key("Escape");
    await key("ArrowRight");
    expect([
      await run(`window.DECK.current().name`),
      await number(`document.querySelectorAll('#stage > .slide')[1]`),
    ]).toEqual(["p3", "1"]);
  });

  test("打印出来是静止的样子，打印完接着动", async () => {
    await start([page({ web: WEB })]);
    await rolling();
    await run(
      `addEventListener('beforeprint', () => (window.printed = [${HERE}.querySelector('[data-id=n]').textContent, getComputedStyle(${HERE}).outlineStyle]))`,
    );
    await chrome.call("Page.printToPDF", {}, session);
    expect(await run(`window.printed`)).toEqual(["1,280 家", "none"]);
    await rolling();
    expect(await log()).toEqual(["run", "in", "out", "run", "in"]);
  });

  test("带 step 的块轮到它才跑，退回去就停；翻走再回来，出过的还在", async () => {
    await start([page(), { web: WEB, zh: { blocks: [card(), count({ step: 1 })] } }, page()]);
    await key("ArrowRight");
    await until("脚本跑了", async () => (await log()).length === 1);
    expect(await log()).toEqual(["run"]);
    await key("ArrowRight");
    await rolling();
    await key("ArrowLeft");
    expect([await run(`window.DECK.stepAt()`), await log()]).toEqual([0, ["run", "in", "out"]]);
    await key("ArrowRight");
    await key("ArrowRight");
    await key("ArrowLeft");
    expect(await run(`[window.DECK.current().name, window.DECK.stepAt()]`)).toEqual(["p2", 1]);
    await rolling();
    await run(`window.DECK.still()`);
    expect(await run(`document.querySelectorAll('.fz-wait').length`)).toBe(0);
  });

  test("写稿约定里的写法管用：主题色、改填充、改字色、等逐项出现再动", async () => {
    const css = `[data-id="card"] path { fill: var(--accent2) } [data-id="n"] [data-r] { color: rgb(9, 8, 7) !important } [data-id="late"]:not(.fz-wait) { animation: drift 9s } @keyframes drift { to { scale: 2 } }`;
    const dir = deck(
      [page({ web: { css: CSS } }, card({ id: "late", step: 1 }))],
      { ...FILES, [CSS]: css },
      { theme: { colors: { accent2: "#0A0B0C" } } },
    );
    await open(asUri(built(dir)));
    await until("样式挂上", () => run(`!!${HERE}.querySelector('style')`));
    const drawn = (query: string, name: string) =>
      run(`getComputedStyle(${HERE}.querySelector('${query}')).${name}`);
    expect([
      await drawn("[data-id=card] path", "fill"),
      await drawn("[data-id=n] [data-r]", "color"),
      await run(effect),
    ]).toEqual(["rgb(10, 11, 12)", "rgb(9, 8, 7)", []]);
    await key("ArrowRight");
    expect(await run(effect)).toEqual(["drift"]);
  });

  test("样式认得出到了第几步；写了 --enter: none 的块，出来时只放样式里的动画", async () => {
    const css = `:scope[data-reached="1"] [data-id="card"] { opacity: 0.5 } [data-id="late"] { --enter: none } [data-id="late"]:not(.fz-wait) { animation: drift 9s } @keyframes drift { from { scale: 2 } }`,
      steps = [card({ id: "late", step: 1 }), card({ id: "last", step: 3 })];
    const files = { ...FILES, [CSS]: css };
    await motion("no-preference");
    await open(asUri(built(deck([page({ web: { css: CSS } }, ...steps), page()], files))));
    await until("样式挂上", () => run(`!!${HERE}.querySelector('style')`));
    const reached = () => run(`${HERE}.dataset.reached ?? null`),
      dim = () => run(`getComputedStyle(${HERE}.querySelector('[data-id=card]')).opacity`),
      playing = (id: string) =>
        run(
          `${HERE}.querySelector('[data-id=${id}]').getAnimations({ subtree: true }).map(a => a.animationName ?? "enter")`,
        );
    expect([await reached(), await dim()]).toEqual(["0", "1"]);
    await key("ArrowRight");
    expect([await reached(), await dim(), await playing("late")]).toEqual(["1", "0.5", ["drift"]]);
    await key("ArrowRight");
    expect([await reached(), await dim(), await playing("last")]).toEqual(["3", "1", ["enter"]]);
    await key("ArrowRight");
    expect(await reached()).toBe(null);
    await key("ArrowLeft");
    expect(await reached()).toBe("3");
    await run(`window.DECK.still()`);
    expect(await run(`document.querySelectorAll('[data-reached]').length`)).toBe(0);
    await motion("reduce");
  });

  test("脚本出错只坏它自己：样式照样有，翻走照样收干净", async () => {
    const dir = deck([page({ web: WEB }), page()], {
      ...FILES,
      [JS]: `page.when("n", () => { page.runs("n")[0].textContent = "坏"; throw new Error("x"); }); page.block("没有").remove();`,
    });
    await open(asUri(built(dir)));
    expect([await run(effect), await words()]).toEqual([["drift"], "坏"]);
    await key("ArrowRight");
    expect(await words(`document.querySelector('#stage > .slide')`)).toBe("1,280 家");
  });

  describe("碰上平滑切换", () => {
    const glide = [
      page({ web: WEB }),
      page({
        web: WEB,
        transition: "morph",
        zh: {
          blocks: [card({ bbox: [500, 300, 300, 200] }), count({ bbox: [500, 100, 300, 60] })],
        },
      }),
    ];
    const ghosts = `document.querySelectorAll('.fz-ghost').length`;
    beforeAll(() => motion("no-preference"));
    afterAll(() => motion("reduce"));

    test.each([
      ["往后翻", "#1", "ArrowRight"],
      ["往回翻", "#2", "ArrowLeft"],
    ])("%s：上一页先收干净再滑，滑的时候两页都是静止的样子，滑完才跑", async (_, at, turn) => {
      await open(asUri(built(deck(glide))) + at);
      await rolling();
      const words = `[...document.querySelectorAll('.fz-mix [class=tb]')].map(n => n.textContent)`;
      await run(
        `(log.length = 0, document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '${turn}', bubbles: true })))`,
      );
      expect(
        await run(`document.getAnimations().map(a => (a.pause(), a.currentTime = 500)).length`),
      ).toBeGreaterThan(0);
      expect([
        await log(),
        await run(effect),
        await run(ghosts),
        await run(`getComputedStyle(${HERE}).outlineStyle`),
      ]).toEqual([["out"], [], expect.any(Number), "none"]);
      expect(
        await run(
          `[...document.querySelectorAll('#stage [data-id=n], .fz-ghost [data-r]')].every(n => n.textContent === '1,280 家')`,
        ),
      ).toBe(true);
      expect(await run(words)).toEqual([]);
      await run(`document.getAnimations().forEach(a => a.finish())`);
      await rolling();
      expect([await log(), await run(effect), await run(ghosts)]).toEqual([
        ["out", "run", "in"],
        ["drift"],
        0,
      ]);
    });

    test("滑到一半又翻走：中间那页的效果一次都没跑", async () => {
      await open(asUri(built(deck([page(), { ...glide[1]!, web: WEB }, page()]))));
      await key("ArrowRight");
      await key("ArrowRight");
      await Bun.sleep(1200);
      expect([await run(`window.DECK.current().name`), await log()]).toEqual(["p3", []]);
    });
  });

  test("编辑视图里停掉：能选、改字、拖，写进文件的是原来的字；切到放映才动，回来又停", async () => {
    const dir = deck([page({ web: WEB })]),
      service = new ForgeService(dir);
    const block = (id: string) =>
      JSON.parse(readFileSync(join(dir, "pages/01-p1.forge"), "utf8")).zh.blocks.find(
        (b: Raw) => b.id === id,
      );
    const save = async () => {
      await run(`window.DECK.ed.save()`);
      await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
    };
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    try {
      await open(`http://127.0.0.1:${server.port}/?nofs#1`);
      await until("进编辑视图", () => ui.editing());
      await quiet();
      expect([
        await words(),
        await run(effect),
        await run(`getComputedStyle(${HERE}).outlineStyle`),
      ]).toEqual(["1,280 家", [], "none"]);
      await ui.setView("show");
      await rolling();
      await ui.setView("edit");
      expect([
        await words(),
        await run(`${HERE}.querySelectorAll('canvas, style').length`),
        await run(effect),
      ]).toEqual(["1,280 家", 0, []]);
      expect(
        await run(
          `[...document.querySelectorAll('#fe-rail .slide [data-id=n]')].map(n => n.innerText.trim())`,
        ),
      ).toEqual(["1,280 家"]);
      const spot = (id: string) =>
        run(
          `(() => { const s = ${HERE}.getBoundingClientRect(), r = ${HERE}.querySelector('[data-id=${id}]').getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2, s.width / 960]; })()`,
        );
      const mouse = (type: string, x: number, y: number, clickCount = 1) =>
        chrome.call(
          "Input.dispatchMouseEvent",
          { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount },
          session,
        );
      const [x, y, k] = await spot("card");
      await mouse("mousePressed", x, y);
      await mouse("mouseReleased", x, y);
      expect(await run(`window.DECK.shell.sel().dataset.id`)).toBe("card");
      await mouse("mousePressed", x, y);
      for (const dx of [10, 60, 100]) await mouse("mouseMoved", x + dx * k, y);
      await mouse("mouseReleased", x + 100 * k, y);
      const [tx, ty] = await spot("n");
      for (const clicks of [1, 2]) {
        await mouse("mousePressed", tx, ty, clicks);
        await mouse("mouseReleased", tx, ty, clicks);
      }
      await until("光标进去了", () => run(`!!document.activeElement.closest('[contenteditable]')`));
      await run(
        `(getSelection().selectAllChildren(document.activeElement), document.execCommand('insertText', false, '1,300 家'))`,
      );
      await save();
      expect(block("n").tbox).toBe("1,300 家");
      expect(block("card").bbox[0]).toBeGreaterThan(150);
      expect(JSON.parse(readFileSync(join(dir, "pages/01-p1.forge"), "utf8")).web).toEqual(WEB);
      await ui.setView("show");
      await rolling();
      await ui.setView("edit");
      expect(await words()).toBe("1,300 家");
      await quiet();
      const [nx, ny] = await spot("n");
      for (const clicks of [1, 2]) {
        await mouse("mousePressed", nx, ny, clicks);
        await mouse("mouseReleased", nx, ny, clicks);
      }
      await until("光标进去了", () => run(`!!document.activeElement.closest('[contenteditable]')`));
      await run(
        `(getSelection().selectAllChildren(document.activeElement), document.execCommand('insertText', false, '1,400 家'))`,
      );
      await run(
        `(window.swaps = 0, document.addEventListener('deck:swap', () => swaps++), window.DECK.ed.save(), 0)`,
      );
      await ui.setView("show");
      await until("保存的回话在放映时到", () => run(`swaps > 0 && !window.DECK.busy()`));
      await rolling();
      await ui.setView("edit");
      expect(await words()).toBe("1,400 家");
      expect(block("n").tbox).toBe("1,400 家");
    } finally {
      void server.stop(true);
    }
  });
});
