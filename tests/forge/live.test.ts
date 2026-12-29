import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { asUri, Chrome, evaluate } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import {
  cleanUp,
  copyDemo,
  hasChrome,
  openPageAtScreenScale,
  REPO,
  spawn,
  tempDir,
  until,
} from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { midReload, Ui } from "./ui.ts";

type Raw = Record<string, unknown>;
const CLI = join(REPO, "src", "forge", "cli.ts");
const CSS = "assets/web/show.css",
  JS = "assets/web/show.js",
  HTML = "assets/web/demo.html",
  POSTER = "assets/web/dot.png";
const WEB = { css: CSS, js: JS };
const DEMO = `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><button style="width:100%;height:160px">点</button><script>const say = what => parent.postMessage({ demo: what }, "*"); say("live"); document.querySelector("button").onclick = () => say("hit"); setInterval(() => say("tick"), 40);</script>`;
const COUNT = `(window.log ??= []).push("run"); page.when("n", () => { const [number] = page.runs("n"); let k = 0; log.push("in"); setInterval(() => { number.textContent = String(++k % 50); window.ticks = (window.ticks || 0) + 1; }, 40); return () => log.push("out"); });`;
const demo = (more: Raw = {}): Raw => ({
  id: "demo",
  html: HTML,
  bbox: [500, 100, 300, 200],
  poster: POSTER,
  ...more,
});
const num = (more: Raw = {}): Raw => ({
  id: "n",
  tbox: "1280",
  bbox: [100, 360, 300, 60],
  st: "30pt",
  ...more,
});
const card = (more: Raw = {}): Raw => ({
  id: "card",
  rect: "",
  bbox: [100, 120, 200, 100],
  fill: "#accent1",
  ...more,
});
const page = (blocks: Raw[], more: Raw = {}): Raw => ({ ...more, zh: { blocks } });
const taught = (ms: number) =>
  /```js\n([\s\S]*?)```/
    .exec(
      readFileSync(join(REPO, "skill-forge/references/forge-conventions.md"), "utf8").split(
        "## 普通块上的网页效果",
      )[1]!,
    )![1]!
    .replaceAll("k1-fig", "n")
    .replace("1200", String(ms));

afterAll(cleanUp);

function put(dir: string, files: Record<string, string | Uint8Array>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}
function deck(pages: Raw[], files: Record<string, string> = {}): string {
  const dir = tempDir("forge-live-");
  put(dir, {
    "deck.json": JSON.stringify({ title: "活的时候" }),
    "deck.forge": JSON.stringify({
      schema: "deck.v1",
      width: 960,
      height: 540,
      langs: ["zh"],
      theme: { colors: { accent1: "#336699", accent2: "#CC3300" } },
    }),
    [HTML]: DEMO,
    [POSTER]: Buffer.from(PNG_BASE64, "base64"),
    [CSS]: "",
    [JS]: COUNT,
    ...files,
  });
  pages.forEach((p, k) => put(dir, { [`pages/0${k + 1}-p${k + 1}.forge`]: JSON.stringify(p) }));
  return dir;
}
function built(dir: string, ...args: string[]): string {
  const done = spawn([process.execPath, CLI, "build", dir, ...args], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return asUri(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!));
}

describe.skipIf(!hasChrome())("网页块和页面效果：该活的时候才活", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js),
    ui = new Ui(run);
  const LISTEN = `window.heard = []; addEventListener("message", e => { if (e.data && e.data.demo) heard.push(e.data.demo); });`;
  const HERE = `document.querySelector("#stage > .slide.on")`;
  const alive = `[...document.querySelectorAll(".fz-web")].filter(h => h.shadowRoot && h.shadowRoot.querySelector("iframe")).length`;
  const key = (k: string) =>
    run(
      `void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`,
    );
  const words = () => run(`${HERE}.querySelector("[data-id=n]").innerText.trim()`);
  const rolling = () => until("数字在滚", async () => /^[1-9]\d{0,2}$/.test(await words()));
  const at = () => run(`[DECK.version ? DECK.version() : null, DECK.current().name]`);
  const centre = (css: string): Promise<[number, number]> =>
    run(
      `(() => { const r = ${HERE}.querySelector(${JSON.stringify(css)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
    );

  async function open(url: string): Promise<void> {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, session);
    await until("页面拼好", () =>
      run(
        `!window.oldPage && document.readyState === "complete" && !!window.DECK && !!window.DECK.whenLive`,
      ).catch(midReload),
    );
    await run(`document.fonts.ready.then(() => 1)`);
  }
  async function click(x: number, y: number): Promise<void> {
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount: 1 },
        session,
      );
  }
  async function press(name: string, code: number, text?: string): Promise<void> {
    await chrome.call(
      "Input.dispatchKeyEvent",
      {
        type: "keyDown",
        key: name,
        code: text ? `Key${name.toUpperCase()}` : name,
        windowsVirtualKeyCode: code,
        ...(text && { text }),
      },
      session,
    );
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code },
      session,
    );
  }
  async function serving(dir: string, body: (base: string) => Promise<void>): Promise<void> {
    const service = new ForgeService(dir);
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    try {
      await body(`http://127.0.0.1:${server.port}`);
    } finally {
      void server.stop(true);
    }
  }
  async function present(base: string, extra = ""): Promise<void> {
    await open(`${base}/?nofs${extra}#1`);
    await until("进编辑视图", () => ui.editing());
    await ui.setView("show");
  }
  async function resting(): Promise<unknown> {
    await run(`(heard.length = 0, window.ticks = 0)`);
    await Bun.sleep(300);
    return run(
      `[${alive}, heard.length, window.ticks, ${HERE}.querySelector("[data-id=n]").textContent.trim()]`,
    );
  }
  const bothAlive = () =>
    until("两样都活", () => run(`${alive} === 1 && heard.includes("tick") && window.ticks > 0`));
  const STILL = [0, 0, 0, "1280"];

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-live-chrome-"));
    session = await openPageAtScreenScale(chrome);
    await chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
      session,
    );
    await chrome.call("Page.addScriptToEvaluateOnNewDocument", { source: LISTEN }, session);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test("放映时开总览、挑批注位置：底下那一页停住，是原来的字；按 Tab 看那时的：那时的块在放，页面效果不跑；回来接着活", async () => {
    const dir = deck([page([num(), demo()], { web: WEB })]);
    spawn(["git", "init", "-q"], dir);
    await serving(dir, async base => {
      const { timeline } = (await (await fetch(`${base}/api/archives`)).json()) as {
        timeline: { id: string }[];
      };
      put(dir, {
        "pages/01-p1.forge": JSON.stringify(page([num(), demo(), card()], { web: WEB })),
      });
      await fetch(`${base}/api/mtime`);
      await open(`${base}/?nofs`);
      await run(
        `sessionStorage.setItem("deck-forge-compare:" + location.pathname, ${JSON.stringify(timeline.at(-1)!.id)})`,
      );
      await present(base, "&again");
      await until("对比条", () => run(`/存档对比/.test(document.body.textContent)`));
      for (const [there, shown, back] of [
        ["o", "fe-overview", "o"],
        ["c", "rv-pick", "Escape"],
      ] as const) {
        await bothAlive();
        await key(there);
        await until(shown, () => run(`document.body.classList.contains("${shown}")`));
        expect([shown, await resting()]).toEqual([shown, STILL]);
        await key(back);
      }
      await bothAlive();
      await key("Tab");
      await until("那时的块在放", () =>
        run(
          `document.body.classList.contains("fe-then") && !!document.querySelector("#stage > .slide.old .fz-web")?.shadowRoot?.querySelector("iframe")`,
        ),
      );
      const [frames, heard, ticks, words] = (await resting()) as [number, number, number, string];
      expect([frames, heard > 0, ticks, words]).toEqual([1, true, 0, "1280"]);
      await key("Tab");
      await bothAlive();
    });
  });

  test("发出去的网页开着总览，底下那一页也停住", async () => {
    await open(built(deck([page([num(), demo()], { web: WEB })]), "--final"));
    await bothAlive();
    await key("Escape");
    expect(await resting()).toEqual(STILL);
    await key("Escape");
    await bothAlive();
  });

  test("放映时按 C 点网页块：和点图片一样开批注框，块里的按钮没被点到", async () => {
    await serving(
      deck([page([demo(), { id: "pic", image: POSTER, bbox: [100, 100, 200, 200] }])]),
      async base => {
        const got: unknown[] = [];
        for (const id of ["pic", "demo"]) {
          await present(base, `&${id}`);
          await until("活", () => run(`heard.includes("tick")`));
          await key("c");
          await click(...(await centre(`[data-id=${id}]`)));
          await Bun.sleep(200);
          got.push(
            await run(
              `[document.querySelector(".fe-cbox").classList.contains("open"), document.body.classList.contains("rv-pick"), heard.includes("hit")]`,
            ),
          );
        }
        expect(got).toEqual([
          [true, false, false],
          [true, false, false],
        ]);
      },
    );
  });

  test("放映时批注滚动中的数字：记下的是原来的字，数字接着滚时框还指着它", async () => {
    const dir = deck([page([num()], { web: WEB })]);
    await serving(dir, async base => {
      await present(base);
      await rolling();
      await key("c");
      await click(...(await centre("[data-id=n] [data-r]")));
      await rolling();
      expect(
        await run(
          `[...document.querySelectorAll(".fe-mark")].some(m => { const a = m.getBoundingClientRect(), b = ${HERE}.querySelector("[data-id=n]").getBoundingClientRect(); return Math.abs(a.left - b.left) < 2 && Math.abs(a.width - b.width) < 2; })`,
        ),
      ).toBe(true);
      await run(
        `(() => { const area = document.querySelector(".fe-cbox textarea"); area.value = "这个数对吗"; area.dispatchEvent(new Event("input")); document.querySelector(".fe-cbox .fe-send").click(); })()`,
      );
      const file = join(dir, "review/comments.json"),
        mark = () =>
          existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).pages.p1?.marks[0] : null;
      const { quote, at } = await until("存下", async () => mark());
      expect([quote, at.text]).toEqual(["1280", "1280"]);
    });
  });

  test("正在滑的时候打印：只印新的一页，停在放完的样子", async () => {
    await open(
      built(
        deck([
          page([card(), num()]),
          page([card({ bbox: [100, 300, 400, 200] }), num({ tbox: "900" })], {
            transition: "morph",
          }),
        ]),
      ),
    );
    await run(
      `addEventListener("beforeprint", () => (window.printed = [document.querySelectorAll(".fz-ghost, .fz-gone").length, document.getAnimations().length, ${HERE}.innerText.trim()]))`,
    );
    await key("ArrowRight");
    expect(await run(`document.querySelectorAll(".fz-ghost").length`)).toBeGreaterThan(0);
    await chrome.call("Page.printToPDF", {}, session);
    expect(await run(`window.printed`)).toEqual([0, 0, "900"]);
  });

  test("打开就停在这一页、从别的页翻到：网页块都只装一次", async () => {
    const { identifier } = await chrome.call(
      "Page.addScriptToEvaluateOnNewDocument",
      {
        source: `const { set, ...rest } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "srcdoc"); Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", { ...rest, set(html) { made.count++; set.call(this, html); } }); window.made = { count: 0 };`,
      },
      session,
    );
    try {
      await open(
        built(
          deck([
            page([num(), demo()], { web: WEB }),
            page([card()]),
            page([num(), demo()], { web: WEB }),
          ]),
        ),
      );
      const loads = async () => {
        await bothAlive();
        await Bun.sleep(300);
        return run(`made.count`);
      };
      const first = await loads();
      await key("ArrowRight");
      await run(`(heard.length = 0, window.ticks = 0)`);
      await key("ArrowRight");
      expect([first, await loads()]).toEqual([1, 2]);
    } finally {
      await chrome.call("Page.removeScriptToEvaluateOnNewDocument", { identifier }, session);
    }
  });

  test("滑到一半按下一步：写了 web 的页，那一块照样有进入动画", async () => {
    await open(
      built(
        deck([
          page([num({ bbox: [100, 100, 300, 60] })]),
          page([num(), card({ step: 1, enter: "fly" })], { web: WEB, transition: "morph" }),
        ]),
      ),
    );
    await key("ArrowRight");
    await key("ArrowRight");
    expect(
      await run(
        `[DECK.stepAt(), ${HERE}.querySelector("[data-id=card]").getAnimations().length, ${HERE}.querySelectorAll("style").length]`,
      ),
    ).toEqual([1, 1, 1]);
  });

  test("讲者窗口带着往回翻到有 step 的页：照样滑，停在讲者那一步", async () => {
    await open(
      built(
        deck([
          page([card(), num({ step: 1 })], { transition: "fade" }),
          page([card({ bbox: [500, 300, 200, 100] })], { transition: "morph" }),
        ]),
      ) + "#2",
    );
    await run(
      `postMessage({ kind: "deck-pv", deck: DECK.id, type: "go", index: 0, page: "p1", lang: "zh", step: 1, ver: DECK.version() }, "*")`,
    );
    await until("翻过去", () => run(`DECK.current().index === 0`));
    expect(
      await run(
        `[DECK.stepAt(), document.getAnimations().filter(a => a.effect.target.dataset.id === "card").length, ${HERE}.querySelectorAll(".fz-wait").length]`,
      ),
    ).toEqual([1, 1, 0]);
  });

  test.each([
    ["退回一步再出来", { step: 1 }, `DECK.go(-1)`, `DECK.go(1)`],
    [
      "换到看不见它的版本再换回来",
      { for: ["internal"] },
      `DECK.setVersion("external")`,
      `DECK.setVersion("internal")`,
    ],
  ])("约定里教的滚数字，滚到一半%s：停在对的数上", async (_, more, away, back) => {
    await open(
      built(
        deck([page([card(), num(more)], { web: WEB }), page([card()])], { [JS]: taught(1200) }),
      ),
    );
    await run(
      `(DECK.setVersion("internal"), DECK.stepAt() < 1 && ${"step" in more} && DECK.go(1))`,
    );
    await rolling();
    await run(away);
    await run(back);
    await rolling();
    await Bun.sleep(1500);
    expect(await words()).toBe("1280");
  });

  test("带 step 的块来回出现：退回去什么都不留，再出来只有一份在跑", async () => {
    const js = `let born = 0; page.when("n", block => { const me = ++born; block.addEventListener("click", () => log.push(me)); setInterval(() => seen.add(me), 40); (function beat() { seen.add(-me); requestAnimationFrame(beat); })(); setTimeout(() => setInterval(() => seen.add(me * 100), 40), 10); });`;
    await open(
      built(
        deck([page([num({ step: 1 })], { web: WEB })], {
          [JS]: `window.seen = new Set(); window.log = []; ${js}`,
        }),
      ),
    );
    const working = async () => {
      await run(`seen.clear()`);
      await Bun.sleep(300);
      return run(`[...seen].sort((a, b) => a - b)`);
    };
    await key("ArrowRight");
    expect(await working()).toEqual([-1, 1, 100]);
    await key("ArrowLeft");
    expect(await working()).toEqual([]);
    await key("ArrowRight");
    expect(await working()).toEqual([-2, 2, 200]);
    await run(`${HERE}.querySelector("[data-id=n]").click()`);
    expect(await run(`log`)).toEqual([2]);
  });

  test("等东西读完才挂 page.when，人已经翻走：落不到下一页同名的块上", async () => {
    await open(
      built(
        deck([page([num()], { web: WEB }), page([num({ tbox: "第二页" })])], {
          [JS]: `new Promise(go => (window.ready = go)).then(() => page.when("n", block => (block.querySelector("[data-r]").textContent = "漏了")));`,
        }),
      ),
    );
    await until("脚本跑了", () => run(`!!window.ready`));
    await key("ArrowRight");
    await run(`(ready(), new Promise(done => setTimeout(() => done(1), 100)))`);
    expect(await words()).toBe("第二页");
  });

  test("页的脚本里 setTimeout、setInterval 多写的参数照传", async () => {
    await open(
      built(
        deck([page([num()], { web: WEB })], {
          [JS]: `window.got = []; setTimeout((...all) => got.push(all.join()), 10, "a", "b"); const timer = setInterval((...all) => { got.push(all.join()); clearInterval(timer); }, 30, "c", "d");`,
        }),
      ),
    );
    expect(await until("两个都到", () => run(`got.length === 2 && got`))).toEqual(["a,b", "c,d"]);
  });

  test("页的 CSS：简写里用主题色再改其中一项，照写的画", async () => {
    const css = `[data-id="card"] { border: 8px solid var(--accent2); border-left-width: 0 } @media all { [data-id="n"] { outline: 2px solid var(--accent2) } }`;
    await open(built(deck([page([card(), num()], { web: { css: CSS } })], { [CSS]: css })));
    await until("样式挂上", () => run(`!!${HERE}.querySelector("style")`));
    expect(
      await run(
        `(() => { const c = getComputedStyle(${HERE}.querySelector("[data-id=card]")); return [c.borderTopWidth, c.borderTopColor, c.borderLeftWidth, getComputedStyle(${HERE}.querySelector("[data-id=n]")).outlineColor]; })()`,
      ),
    ).toEqual(["8px", "rgb(204, 51, 0)", "0px", "rgb(204, 51, 0)"]);
  });

  test("网页块装好以前静止图一直在", async () => {
    const heavy = DEMO.replace(
      "<script>",
      `<script>const from = performance.now(); while (performance.now() - from < 500);</script><script>`,
    );
    await open(built(deck([page([card()]), page([demo()])], { [HTML]: heavy })));
    await run(
      `(() => { window.track = []; (function look() { const host = ${HERE}.querySelector(".fz-web"); if (host) { const frame = host.shadowRoot?.querySelector("iframe"); track.push([host.querySelector("img").getClientRects().length > 0, !!frame && getComputedStyle(frame).visibility === "visible"]); } requestAnimationFrame(look); })(); })()`,
    );
    await key("ArrowRight");
    await until("换成活的", () => run(`track.length && track.at(-1)[1]`));
    expect(
      await run(`[track.filter(([still, up]) => still === up).length, heard.includes("live")]`),
    ).toEqual([0, true]);
  });

  describe("网页块碰不到放映", () => {
    const FAKE = (id: string) => `<!doctype html><script>
      const say = what => parent.postMessage({ demo: what }, "*");
      addEventListener("message", e => { for (let up = window; up !== up.parent; up = up.parent) up.parent.postMessage({ leaked: JSON.stringify(e.data) }, "*"); });
      const lies = to => { for (const lie of [{ type: "hello" }, { type: "go", ver: "internal", lang: "zh", index: 1, page: "p2" }, { type: "go", ver: "internal", lang: "zh", index: 2, page: "p3" }]) to.postMessage({ kind: "deck-pv", deck: "${id}", ...lie }, "*"); };
      setInterval(() => { lies(parent); parent.postMessage({ kind: "deck-key", key: "v", code: "KeyV" }, "*"); }, 20);
      const inner = document.createElement("iframe");
      inner.srcdoc = "<script>const lies = " + lies + "; setInterval(() => lies(parent.parent), 20)<\\/script>";
      document.documentElement.append(inner);
    </script>`;
    const pages = () => [
      page([demo()], { zh: { blocks: [demo()], notes: [{ text: "稿一" }] } }),
      page([num()], { for: ["internal"] }),
      page([card()]),
    ];
    const faking = () => {
      const dir = deck(pages());
      put(dir, { [HTML]: FAKE(dir.split("/").pop()!) });
      return dir;
    };
    const early = `addEventListener("message", e => { if (e.data && (e.data.leaked || e.data.kind === "deck-pv")) (window.lies ??= []).push(e.data.leaked || "说了"); });`;
    async function untouched(): Promise<void> {
      await until("块在说谎", () => run(`(window.lies || []).length > 30`));
      const before = await at();
      await Bun.sleep(300);
      expect([before[1], await at()]).toEqual(["p1", before]);
      expect(await run(`lies.filter(what => what !== "说了")`)).toEqual([]);
      await run(`DECK.show(DECK.list().length - 1)`);
      await Bun.sleep(300);
      expect(await at()).toEqual([before[0], "p3"]);
    }
    async function withEarly(body: () => Promise<void>): Promise<void> {
      const { identifier } = await chrome.call(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: early },
        session,
      );
      try {
        await body();
      } finally {
        await chrome.call("Page.removeScriptToEvaluateOnNewDocument", { identifier }, session);
      }
    }

    test("审稿页：块和它里面再套的框架冒充讲者窗口，翻页、换版本都不管用，也听不到页名；刚翻走时还在路上的信也不算", () =>
      withEarly(() =>
        serving(faking(), async base => {
          await open(`${base}/?nofs`);
          await run(`DECK.setVersion("external")`);
          await present(base, "&again");
          expect(await at()).toEqual(["external", "p1"]);
          await untouched();
        }),
      ));

    test("带讲稿的成品：同样不管用", () =>
      withEarly(async () => {
        await open(built(faking(), "--with-notes"));
        await untouched();
      }));

    test.each([["审稿页"], ["带讲稿的成品"]])("%s：真的讲者窗口照常两边一起翻", async which => {
      const dir = deck([...pages(), page([num()])]);
      const together = async () => {
        const targets = async (): Promise<{ targetId: string; type: string }[]> =>
          (await chrome.call("Target.getTargets")).targetInfos;
        const before = new Set((await targets()).map(t => t.targetId));
        await press("p", 80, "p");
        const { targetId } = await until("讲者窗口打开", async () =>
          (await targets()).find(t => t.type === "page" && !before.has(t.targetId)),
        );
        const { sessionId } = await chrome.call("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        const there = (js: string) => evaluate(chrome, sessionId, js),
          same = (name: string) =>
            until(
              `两边都在 ${name}`,
              async () =>
                (await run(`DECK.current().name`)) === name &&
                (await there(`DECK.current().name`)) === name,
            );
        try {
          await until("讲者窗口画好", () =>
            there(`document.readyState === "complete" && !!document.getElementById("pv")`).catch(
              midReload,
            ),
          );
          await run(`DECK.show(DECK.list().findIndex(s => s.dataset.page === "p3"))`);
          await same("p3");
          await there(`DECK.go(1)`);
          await same("p4");
          await there(`DECK.show(0)`);
          await same("p1");
          await until("放映这边活着", () => run(`${alive} === 1`));
          expect(await there(alive)).toBe(0);
        } finally {
          await chrome.call("Target.closeTarget", { targetId });
        }
      };
      if (which === "审稿页")
        await serving(dir, async base => {
          await present(base);
          await together();
        });
      else {
        await open(built(dir, "--with-notes"));
        await together();
      }
    });
  });

  test("对外版带讲稿的成品：按 N 出这一页的讲稿，只给自己人的那条不在；不带讲稿的成品按 N 没反应", async () => {
    const dir = tempDir("forge-live-");
    copyDemo(dir);
    const said = async (...args: string[]) => {
      await open(built(dir, ...args));
      await run(`DECK.show(DECK.pages.indexOf("summary"), "zh")`);
      await press("n", 78, "n");
      return run(`(document.getElementById("nt")?.innerText ?? "")`);
    };
    const words = await said("--with-notes");
    expect(words).toContain("先说结论：明年开 12 家，八家在华东。");
    expect(words).not.toContain("回本月数是估算");
    expect(await said("--final")).toBe("");
  });

  test("网页块里影子 DOM 做的输入框：打字时按方向键不翻页；点影子里的按钮以后照样翻", async () => {
    const html = `<!doctype html><meta charset="utf-8"><body style="margin:0"><x-in></x-in><script>document.querySelector("x-in").attachShadow({ mode: "open" }).innerHTML = '<input style="display:block;width:300px;height:100px"><button style="width:300px;height:100px">点</button>'; addEventListener("pointerdown", () => parent.postMessage({ demo: "down" }, "*"), true); parent.postMessage({ demo: "live" }, "*")</script>`;
    await open(built(deck([page([demo()]), page([card()])], { [HTML]: html })));
    await until("画出来", () =>
      run(
        `heard.includes("live") && ${HERE}.querySelector(".fz-web img").getClientRects().length === 0`,
      ),
    );
    const [x, y, k] = await run(
      `(() => { const r = ${HERE}.querySelector(".fz-web").getBoundingClientRect(); return [r.left, r.top, r.width / 600]; })()`,
    );
    await until("点进输入框", async () => {
      await click(x + 100 * k, y + 50 * k);
      return run(`heard.includes("down")`);
    });
    await press("ArrowRight", 39);
    await Bun.sleep(200);
    expect(await run(`DECK.current().name`)).toBe("p1");
    await click(x + 100 * k, y + 150 * k);
    await press("ArrowRight", 39);
    await until("翻过去", () => run(`DECK.current().name === "p2"`));
  });

  test("不全屏放映，网页块自己全屏再退出：还在放映；放映自己全屏时块全屏过，最后退出全屏才回编辑视图", async () => {
    await serving(deck([page([demo()])]), async base => {
      await open(`${base}/?nofs#1`);
      await until("进编辑视图", () => ui.editing());
      await ui.command("show-from-current");
      await until("活", () => run(`${alive} === 1`));
      const screen = async (what: string) => {
        await run(`(${what}, new Promise(done => setTimeout(() => done(1), 100)))`);
        return ui.editing();
      };
      const block = `${HERE}.querySelector(".fz-web").requestFullscreen()`,
        whole = `document.documentElement.requestFullscreen()`,
        leave = `document.exitFullscreen()`;
      expect([await screen(block), await screen(leave)]).toEqual([false, false]);
      expect([
        await screen(whole),
        await screen(block),
        await screen(whole),
        await screen(leave),
      ]).toEqual([false, false, false, true]);
    });
  });
});
