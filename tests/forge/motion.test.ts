import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { pixels } from "../png.ts";
import { midReload, overviewSlides, presenterNextSlide, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);

afterAll(cleanUp);

const DECK = {
  schema: "deck.v1",
  width: 960,
  height: 540,
  langs: ["zh", "en"],
  transition: "fade",
  master: {
    zh: [{ id: "logo", rect: "", bbox: [900, 10, 40, 20], fill: "#accent1", step: 1 }],
    en: [],
  },
};
const LINES = [{ text: "第一条" }, { text: "" }, { text: "第二条" }];
const MOVING = {
  zh: {
    blocks: [
      { id: "title", tbox: "标题一直在", bbox: [56, 40, 800, 40] },
      {
        id: "card",
        rect: "",
        bbox: [56, 120, 200, 200],
        fill: "#accent1",
        step: 1,
        enter: "fly-left",
      },
      { id: "list", tbox: LINES, bbox: [300, 120, 400, 200], step: 2, build: "paragraph" },
      {
        id: "late",
        rect: "",
        bbox: [720, 120, 100, 100],
        fill: "#accent2",
        step: 3,
        enter: "zoom",
      },
      {
        id: "pair",
        group: [
          { id: "p1", rect: "", bbox: [0, 0, 40, 40], step: 1 },
          { id: "p2", rect: "", bbox: [60, 0, 40, 40] },
        ],
        bbox: [56, 400, 100, 40],
        step: 4,
        enter: "wipe-top",
      },
      {
        id: "note",
        rect: "甲\n乙",
        bbox: [720, 400, 100, 60],
        fill: "#accent3",
        step: 5,
        build: "paragraph",
        enter: "appear",
      },
    ],
  },
  en: {
    blocks: [
      { id: "title", tbox: "Always here", bbox: [56, 40, 800, 40] },
      { id: "card", rect: "", bbox: [56, 120, 200, 200], fill: "#accent1" },
      {
        id: "list",
        tbox: [{ text: "First" }, { text: "" }, { text: "Second" }],
        bbox: [300, 120, 400, 200],
      },
      { id: "late", rect: "", bbox: [720, 120, 100, 100], fill: "#accent2" },
      {
        id: "pair",
        group: [
          { id: "p1", rect: "", bbox: [0, 0, 40, 40] },
          { id: "p2", rect: "", bbox: [60, 0, 40, 40] },
        ],
        bbox: [56, 400, 100, 40],
      },
      { id: "note", rect: "A\nB", bbox: [720, 400, 100, 60], fill: "#accent3" },
    ],
  },
};
const plain = (title: string, extra: Record<string, unknown> = {}) => ({
  ...extra,
  zh: { blocks: [{ id: "t", tbox: title, bbox: [56, 40, 800, 40] }] },
  en: { blocks: [{ id: "t", tbox: title, bbox: [56, 40, 800, 40] }] },
});

const lines = (id: string, bbox: number[]) => ({
  id,
  tbox: [{ text: "一" }, { text: "二" }],
  bbox,
});
const sides = (blocks: unknown[]) => ({ zh: { blocks }, en: { blocks } });
const GROUPED = {
  "04-loose.forge": sides([
    {
      id: "g",
      group: [lines("a", [60, 100, 200, 120]), lines("b", [360, 100, 200, 120])],
      step: 1,
      build: "paragraph",
    },
  ]),
  "05-tight.forge": sides([
    {
      id: "g",
      group: [lines("a", [0, 0, 200, 120]), lines("b", [300, 0, 200, 120])],
      local_coord: true,
      bbox: [60, 100, 500, 120],
      step: 1,
      build: "paragraph",
    },
  ]),
};

function deck(pages: Record<string, unknown> = {}): string {
  const dir = tempDir("forge-motion-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "会动的稿子" }));
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(DECK));
  const all = {
    "01-moving.forge": MOVING,
    "02-push.forge": plain("推进来", { transition: "push" }),
    "03-still.forge": plain("不转场", { transition: "none" }),
    ...pages,
  };
  for (const [file, page] of Object.entries(all))
    writeFileSync(join(dir, "pages", file), JSON.stringify(page));
  return dir;
}

function entering(blocks: unknown[]): string {
  const dir = tempDir("forge-motion-enter-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "从哪边出来" }));
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({
      schema: "deck.v1",
      width: 960,
      height: 540,
      langs: ["zh"],
      master: { zh: [] },
    }),
  );
  writeFileSync(join(dir, "pages", "01-enter.forge"), JSON.stringify({ zh: { blocks } }));
  return dir;
}
const box = (id: string, bbox: number[], more: Record<string, unknown> = {}) => ({
  id,
  rect: "",
  bbox,
  fill: "#accent1",
  ...more,
});
const pair = (id: string, first: number[], second: number[], more: Record<string, unknown>) => ({
  id,
  group: [box(`${id}1`, first), box(`${id}2`, second)],
  ...more,
});

function slides(dir: string, lang: string): string[] {
  const out = join(dir, `${lang}.pptx`);
  const done = cli(dir, "pptx", dir, "--lang", lang, "-o", out);
  expect([done.code, done.err]).toEqual([0, ""]);
  const files = unzipSync(readFileSync(out));
  return Object.keys(files)
    .filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort()
    .map(n => strFromU8(files[n]!));
}

const spid = (xml: string, name: string) =>
  new RegExp(`<p:cNvPr id="(\\d+)" name="${name}"`).exec(xml)![1];
const clicks = (xml: string) => xml.split('<p:cond delay="indefinite"/>').slice(1);
const targets = (click: string) =>
  [
    ...click.matchAll(
      /presetID="(\d+)"[^>]*presetSubtype="(\d+)"[\s\S]*?<p:spTgt spid="(\d+)"(?:\/>|>(<p:bg\/>|<p:txEl><p:pRg st="(\d+)")?)/g,
    ),
  ].map(m => [m[1], m[2], m[3], m[4] === "<p:bg/>" ? "bg" : (m[5] ?? null)]);

describe("转成 PPTX：PowerPoint 原生的转场和动画", () => {
  test("全稿默认淡入，单页能换成推入或关掉；不写的稿子没有转场", () => {
    const xml = slides(deck(), "zh");
    expect(xml.map(x => /<p:transition spd="fast"><p:(\w+)\/>/.exec(x)?.[1] ?? null)).toEqual([
      "fade",
      "push",
      null,
    ]);
    const bare = deck();
    writeFileSync(join(bare, "deck.forge"), JSON.stringify({ ...DECK, transition: undefined }));
    expect(slides(bare, "zh").map(x => x.includes("<p:transition"))).toEqual([false, true, false]);
  });

  test("擦出来的方向照 PowerPoint 自己的写法：从哪边来，方向的编号和擦除的滤镜写的都是哪边", () => {
    const blocks = ["wipe", "wipe-top", "wipe-right", "wipe-bottom", "wipe-left"].map(
      (enter, k) => ({
        id: `w${k}`,
        rect: "",
        bbox: [56 + k * 60, 120, 40, 40],
        fill: "#accent1",
        step: k + 1,
        enter,
      }),
    );
    const [xml] = slides(deck({ "00-wipes.forge": { zh: { blocks }, en: { blocks } } }), "zh");
    expect(
      clicks(xml!).map(click => [
        /presetSubtype="(\d+)"/.exec(click)![1],
        /filter="([^"]+)"/.exec(click)![1],
      ]),
    ).toEqual([
      ["4", "wipe(down)"],
      ["1", "wipe(up)"],
      ["2", "wipe(right)"],
      ["4", "wipe(down)"],
      ["8", "wipe(left)"],
    ]);
  });

  test("每种出现方式里的动作照 PowerPoint 自己的写法：直接出现什么都不动，淡入和擦出来只有滤镜，飞入挪位置并带 additive，放大改宽高、不带 additive", () => {
    const blocks = ["appear", "fade", "fly-left", "wipe-left", "zoom"].map((enter, k) => ({
      id: `e${k}`,
      rect: "",
      bbox: [56 + k * 60, 120, 40, 40],
      fill: "#accent1",
      step: k + 1,
      enter,
    }));
    const [xml] = slides(deck({ "00-enters.forge": { zh: { blocks }, en: { blocks } } }), "zh");
    const moves = (click: string) =>
      [
        ...click.matchAll(
          /<p:anim calcmode="lin" valueType="num"><p:cBhvr( additive="base")?>[\s\S]*?<p:attrName>(\w+)<\/p:attrName>[\s\S]*?<p:tav tm="0"><p:val><p:\w+ val="([^"]*)"\/>|<p:animEffect transition="in" filter="([^"]+)">/g,
        ),
      ].map(m => m[4] ?? `${m[2]} 从 ${m[3]}${m[1] ? "，additive" : ""}`);
    expect(clicks(xml!).map(moves)).toEqual([
      [],
      ["fade"],
      ["ppt_x 从 0-#ppt_w/2，additive", "ppt_y 从 #ppt_y，additive"],
      ["wipe(left)"],
      ["ppt_w 从 0", "ppt_h 从 0", "fade"],
    ]);
  });

  test("飞入从哪一边来，起点就在哪一边的页面外面，另一个方向不动；不写方向是从下面", () => {
    const blocks = ["fly", "fly-top", "fly-right", "fly-bottom", "fly-left"].map((enter, k) => ({
      id: `e${k}`,
      rect: "",
      bbox: [56 + k * 60, 120, 40, 40],
      fill: "#accent1",
      step: k + 1,
      enter,
    }));
    const [xml] = slides(deck({ "00-flies.forge": { zh: { blocks }, en: { blocks } } }), "zh");
    const from = (click: string) => [
      /presetSubtype="(\d+)"/.exec(click)![1],
      ...[
        ...click.matchAll(
          /<p:attrName>(ppt_[xy])<\/p:attrName>[\s\S]*?<p:tav tm="0"><p:val><p:\w+ val="([^"]*)"\/>/g,
        ),
      ].map(m => `${m[1]} 从 ${m[2]}`),
    ];
    expect(clicks(xml!).map(from)).toEqual([
      ["4", "ppt_x 从 #ppt_x", "ppt_y 从 1+#ppt_h/2"],
      ["1", "ppt_x 从 #ppt_x", "ppt_y 从 0-#ppt_h/2"],
      ["2", "ppt_x 从 1+#ppt_w/2", "ppt_y 从 #ppt_y"],
      ["4", "ppt_x 从 #ppt_x", "ppt_y 从 1+#ppt_h/2"],
      ["8", "ppt_x 从 0-#ppt_w/2", "ppt_y 从 #ppt_y"],
    ]);
  });

  test("按一下出一样：同一步的一起出，文字块一段一下，空段跳过，有底色的形状底色跟第一段一起出，group 里的块跟着 group 一起出；母版和 group 里自己写的 step 不算", () => {
    const [moving, push] = slides(deck(), "zh");
    const id = (name: string) => spid(moving!, name);
    expect(clicks(moving!).map(targets)).toEqual([
      [["2", "8", id("card"), null]],
      [["10", "0", id("list"), "0"]],
      [
        ["10", "0", id("list"), "2"],
        ["53", "16", id("late"), null],
      ],
      [
        ["22", "1", id("p1"), null],
        ["22", "1", id("p2"), null],
      ],
      [
        ["1", "0", id("note"), "bg"],
        ["1", "0", id("note"), "0"],
      ],
      [["1", "0", id("note"), "1"]],
    ]);
    expect(moving).toContain(`<p:bldP spid="${id("note")}" grpId="0" build="p" animBg="1"/>`);
    expect(moving).toContain(`<p:bldP spid="${id("list")}" grpId="0" build="p"/>`);
    expect(moving).not.toContain('name="logo"');
    expect(push).not.toContain("<p:timing");
  });

  test("build 写在 group 上不起作用：没写 local_coord 的组每块各一个动作、排在同一下，写了的组整组一个动作，都不拆成一段一下", () => {
    const [, , , loose, tight] = slides(deck(GROUPED), "zh");
    expect(clicks(loose!).map(targets)).toEqual([
      [
        ["10", "0", spid(loose!, "a"), null],
        ["10", "0", spid(loose!, "b"), null],
      ],
    ]);
    expect(clicks(tight!).map(targets)).toEqual([[["10", "0", spid(tight!, "g"), null]]]);
    expect(loose! + tight!).not.toContain('build="p"');
  });

  test("step、enter、build 不分语言：只写在一种语言里，另一种语言的同一块一起动", () => {
    const [zh] = slides(deck(), "zh"),
      [en] = slides(deck(), "en");
    expect(
      clicks(en!)
        .map(targets)
        .map(c => c.map(t => t[3])),
    ).toEqual(
      clicks(zh!)
        .map(targets)
        .map(c => c.map(t => t[3])),
    );
  });
});

describe("fmt 和页面上保存不丢这几个字段", () => {
  test("fmt 整理以后 transition、step、enter、build 都在，键的顺序不变", () => {
    const dir = deck();
    expect(cli(dir, "fmt", dir).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8")).transition).toBe("fade");
    const page = JSON.parse(readFileSync(join(dir, "pages", "01-moving.forge"), "utf8"));
    expect(page.zh.blocks.map((b: Record<string, unknown>) => [b.step, b.enter, b.build])).toEqual(
      MOVING.zh.blocks.map(b => [b.step, b.enter, b.build]),
    );
    expect(JSON.parse(readFileSync(join(dir, "pages", "02-push.forge"), "utf8")).transition).toBe(
      "push",
    );
  });

  test("页面上改字、挪位置、换填充：有 step 的块存回去 step 还在，页面的 transition 还在", async () => {
    const dir = deck();
    const service = new ForgeService(dir);
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    const call = async (body?: unknown) =>
      (
        await fetch(`http://127.0.0.1:${server.port}/api/edit`, {
          method: body ? "POST" : "GET",
          body: body ? JSON.stringify(body) : undefined,
        })
      ).json() as Promise<Record<string, any>>;
    try {
      const file = "pages/01-moving.forge";
      for (const [id, op, value] of [
        ["list", "text", [{ text: "改过的第一条" }, { text: "第二条" }]],
        ["card", "bbox", [60, 120, 200, 200]],
        ["late", "fill", "#accent3"],
      ] as const) {
        const { revs } = await call();
        const done = await call({ file, rev: revs[file], lang: "zh", id, op, value });
        expect(done.error).toBeUndefined();
      }
      const page = JSON.parse(readFileSync(join(dir, file), "utf8"));
      expect(
        page.zh.blocks.map((b: Record<string, unknown>) => [b.id, b.step, b.enter, b.build]),
      ).toEqual(MOVING.zh.blocks.map(b => [b.id, b.step, b.enter, b.build]));
      const { revs } = await call();
      expect(
        (
          await call({
            file: "pages/02-push.forge",
            rev: revs["pages/02-push.forge"],
            lang: "zh",
            id: "t",
            op: "text",
            value: "改过",
          })
        ).error,
      ).toBeUndefined();
      expect(JSON.parse(readFileSync(join(dir, "pages", "02-push.forge"), "utf8")).transition).toBe(
        "push",
      );
    } finally {
      void server.stop(true);
    }
  });
});

const HELPERS = `(() => {
  const D = window.DECK;
  const gone = n => !!n && getComputedStyle(n).visibility === 'hidden';
  window.T = {
    key(k) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); return T.now(); },
    hidden(root) { return [...root.querySelectorAll('.b[data-id], .p')].filter(n => gone(n) && !gone(n.parentElement.closest('.b[data-id], .p'))).map(n => n.dataset.id || 'p' + n.dataset.k); },
    now() { const c = D.current(); return { page: c.name, step: D.stepAt ? D.stepAt() : null, hidden: T.hidden(c.el).length }; },
  };
})()`;

const ENTERING = `(() => {
  const D = window.DECK, tidy = v => Math.round(v * 10) / 10 + 0;
  const page = () => { const el = D.current().el, s = el.getBoundingClientRect(); return { el, s, unit: s.width / 960 }; };
  const placed = nodes => { const { s, unit } = page(), all = nodes.map(n => n.getBoundingClientRect()); return [Math.min(...all.map(r => r.left)) - s.left, Math.min(...all.map(r => r.top)) - s.top, Math.max(...all.map(r => r.right)) - s.left, Math.max(...all.map(r => r.bottom)) - s.top].map(v => tidy(v / unit)); };
  window.E = {
    next(t) { T.key('ArrowRight'); document.getAnimations().forEach(a => { a.pause(); a.currentTime = t; }); },
    done() { document.getAnimations().forEach(a => a.finish()); },
    at(...ids) { return placed(ids.map(id => page().el.querySelector('[data-id="' + id + '"]'))); },
    line(id, k) { return placed([page().el.querySelectorAll('[data-id="' + id + '"] .p')[k]]); },
    shows(id, x, y) { const { s, unit } = page(); return document.elementsFromPoint(s.left + x * unit, s.top + y * unit).some(n => !!n.closest('[data-id="' + id + '"]')); },
    inside(id, part) { return placed([page().el.querySelector('[data-id="' + id + '"] ' + part)]); },
    frame() { const { s, unit } = page(); return [s.left, s.top, unit]; },
  };
})()`;

describe.skipIf(!hasChrome())("网页放映：按一下出一样，转场（真浏览器）", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js);
  const ui = new Ui(run);
  async function open(url: string): Promise<void> {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, session);
    await until("页面拼好", () =>
      run(
        `!window.oldPage && document.readyState === 'complete' && !!window.DECK && !!window.DECK.stepAt`,
      ).catch(midReload),
    );
    await run(HELPERS);
  }
  function built(dir: string, ...args: string[]): string {
    const done = cli(dir, "build", dir, ...args);
    expect([done.code, done.err]).toEqual([0, ""]);
    return asUri(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!));
  }
  async function inked(x: number, y: number, w: number, h: number, most = 740): Promise<boolean[]> {
    const [left, top, unit]: number[] = await run(`E.frame()`);
    const { data } = await chrome.call(
      "Page.captureScreenshot",
      {
        format: "png",
        clip: {
          x: left! + x * unit!,
          y: top! + y * unit!,
          width: w * unit!,
          height: h * unit!,
          scale: 1,
        },
      },
      session,
    );
    return pixels(Buffer.from(data, "base64")).map(
      ([red, green, blue]) => red! + green! + blue! <= most,
    );
  }
  const blank = async (x: number, y: number, w: number, h: number) =>
    !(await inked(x, y, w, h)).includes(true);
  function template(): string {
    const dir = tempDir("forge-motion-web-");
    copyDemo(dir);
    return dir;
  }

  const motion = (value: string) =>
    chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value }] },
      session,
    );
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-motion-chrome-"));
    session = await openPage(chrome);
    await motion("no-preference");
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test("标了三步的页按三下出完，第四下翻页；往回翻是出完的样子，再往回按一下收回最后一步；换语言停在同一步", async () => {
    await open(built(template()));
    expect(await run(`T.now()`)).toEqual({ page: "cover", step: 0, hidden: 0 });
    expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "summary", step: 0, hidden: 15 });
    expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "summary", step: 1, hidden: 10 });
    expect(await run(`T.key(' ')`)).toEqual({ page: "summary", step: 2, hidden: 5 });
    await ui.command("show-bar-next");
    expect(await run(`T.now()`)).toEqual({ page: "summary", step: 3, hidden: 0 });
    expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "stores", step: 0, hidden: 0 });
    expect(await run(`T.key('ArrowLeft')`)).toEqual({ page: "summary", step: 3, hidden: 0 });
    expect(await run(`T.key('ArrowLeft')`)).toEqual({ page: "summary", step: 2, hidden: 5 });
    expect(await run(`T.key('l')`)).toEqual({ page: "summary", step: 2, hidden: 5 });
    expect(await run(`document.documentElement.lang`)).toBe("en");
  });

  test("往后翻一页放这页的转场：淡入时上一页垫在下面，推入时两页一起往左走；放完上一页收起来；往回翻不放", async () => {
    await open(built(template()));
    const turning = `(() => { const out = document.querySelector('#stage > .slide.fz-out'); return { out: out && out.dataset.page, moving: document.getAnimations().map(a => a.effect.target.dataset.page + ':' + Object.keys(a.effect.getKeyframes()[0]).filter(k => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)).join()).sort() }; })()`;
    await run(`T.key('ArrowRight')`);
    expect(await run(turning)).toEqual({ out: "cover", moving: ["summary:opacity"] });
    await until("淡入放完", () => run(`!document.querySelector('#stage > .slide.fz-out')`));
    await run(`(T.key('ArrowRight'), T.key('ArrowRight'), T.key('ArrowRight'))`);
    await until("三步放完", () => run(`document.getAnimations().length === 0`));
    await run(`T.key('ArrowRight')`);
    expect(await run(turning)).toEqual({
      out: "summary",
      moving: ["stores:translate", "summary:translate"],
    });
    expect(
      await run(
        `document.getAnimations().find(a => a.effect.target.dataset.page === 'stores').effect.getKeyframes()[0].translate`,
      ),
    ).toBe("100%");
    await until("推入放完", () =>
      run(`document.getAnimations().length === 0 && !document.querySelector('.fz-out')`),
    );
    await run(`T.key('ArrowLeft')`);
    expect(await run(turning)).toEqual({ out: null, moving: [] });
  });

  test("系统设了减少动态效果：按一下直接出来，翻到有转场的页直接换，都不放动画；关掉这个设置照常放", async () => {
    const press = () => run(`(T.key('ArrowRight'), document.getAnimations().length)`),
      kinds = ["fade", "fly-left", "wipe", "zoom"];
    const turned = () =>
      run(
        `(T.key('ArrowRight'), [window.DECK.current().name, document.getAnimations().length, !!document.querySelector('#stage > .slide.fz-out')])`,
      );
    await open(
      built(
        entering(
          kinds.map((enter, k) =>
            box(`e${k}`, [100 + k * 120, 200, 80, 80], { step: k + 1, enter }),
          ),
        ),
      ),
    );
    await motion("reduce");
    const calm: number[] = [];
    for (const _ of kinds) calm.push(await press());
    const all = await run(`T.now()`);
    await motion("no-preference");
    await run(`window.DECK.setStep(0)`);
    const lively: boolean[] = [];
    for (const _ of kinds) lively.push((await press()) > 0);
    expect({ calm, all, lively }).toEqual({
      calm: [0, 0, 0, 0],
      all: { page: "enter", step: 4, hidden: 0 },
      lively: [true, true, true, true],
    });
    await open(built(template()));
    await motion("reduce");
    const fade = await turned();
    await run(`(T.key('ArrowRight'), T.key('ArrowRight'), T.key('ArrowRight'))`);
    const push = await turned();
    await motion("no-preference");
    await run(`window.DECK.show(0)`);
    const [page, playing, under] = await turned();
    expect({ fade, push, again: [page, playing > 0, under] }).toEqual({
      fade: ["summary", 0, false],
      push: ["stores", 0, false],
      again: ["summary", true, true],
    });
  });

  test("总览和讲者视图里的下一页是出完的样子", async () => {
    const html = built(template());
    await open(html);
    expect(await run(`T.key('ArrowRight').hidden`)).toBe(15);
    await run(`T.key('Escape')`);
    expect(
      await run(`T.hidden(${overviewSlides}.find(s => s.dataset.page === 'summary'))`),
    ).toEqual([]);
    await run(`T.key('Escape')`);
    await run(`window.name = 'deck-pv:' + window.DECK.id`);
    await open(html + "?pv#1");
    expect(await run(`${presenterNextSlide}.dataset.page`)).toBe("summary");
    expect(await run(`T.hidden(${presenterNextSlide})`)).toEqual([]);
    await run(`window.name = ''`);
  });

  test("文字块一段一下，空段不占一下，有底色的形状底色和第一段一起出；没写 step 的块一开始就在", async () => {
    await open(built(deck()));
    expect(await run(`T.hidden(window.DECK.current().el)`)).toEqual([
      "card",
      "p0",
      "p2",
      "late",
      "pair",
      "p0",
      "p1",
    ]);
    const seen: string[][] = [];
    for (let k = 0; k < 6; k++)
      seen.push(await run(`(T.key('ArrowRight'), T.hidden(window.DECK.current().el))`));
    expect(seen).toEqual([
      ["p0", "p2", "late", "pair", "p0", "p1"],
      ["p2", "late", "pair", "p0", "p1"],
      ["pair", "p0", "p1"],
      ["p0", "p1"],
      ["p1"],
      [],
    ]);
    expect(await run(`T.key('ArrowRight').page`)).toBe("push");
  });

  test("发出去的单文件网页放映时也逐项出现；打印时出完", async () => {
    await open(built(template(), "--final"));
    expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "summary", step: 0, hidden: 15 });
    await chrome.call("Emulation.setEmulatedMedia", { media: "print" }, session);
    expect(await run(`T.now().hidden`)).toBe(0);
    await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, session);
    await motion("no-preference");
  });

  test("编辑视图里不放动效：所有块都在，按方向键不翻页；切回放映从第 0 步开始", async () => {
    const service = new ForgeService(template());
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    try {
      await open(`http://127.0.0.1:${server.port}/#2`);
      await until("进编辑视图", () => ui.editing());
      expect(await run(`T.now()`)).toMatchObject({ page: "summary", hidden: 0 });
      expect(await run(`T.key('ArrowRight')`)).toMatchObject({ page: "summary", hidden: 0 });
      expect(await run(`T.key('ArrowLeft')`)).toMatchObject({ page: "summary", hidden: 0 });
      await ui.setView("show");
      expect(await run(`T.now()`)).toEqual({ page: "summary", step: 0, hidden: 15 });
      await ui.setView("edit");
      expect(await run(`T.now().hidden`)).toBe(0);
    } finally {
      void server.stop(true);
    }
  });

  test("只给部分人看的块写了 step：每个版本、每种语言每页按几下出完和同一版本转出的 PPTX 一样；隐藏页不出现；放到一半换版本，看得见的不变", async () => {
    const box = (k: number) => [56 + 150 * k, 140, 130, 200];
    const side = (steps: boolean) => ({
      blocks: [
        { id: "a", rect: "", bbox: box(0), fill: "#accent1", ...(steps && { step: 1 }) },
        {
          id: "b",
          rect: "",
          bbox: box(1),
          fill: "#accent2",
          for: ["internal"],
          ...(steps && { step: 2 }),
        },
        { id: "c", rect: "", bbox: box(2), fill: "#accent3", ...(steps && { step: 3 }) },
      ],
    });
    const twoSteps = {
      blocks: [
        { id: "x", rect: "", bbox: box(0), step: 1 },
        { id: "y", rect: "", bbox: box(1), step: 2 },
      ],
    };
    const dir = deck({
      "04-aud.forge": { zh: side(true), en: side(false) },
      "05-hid.forge": { hidden: true, zh: twoSteps, en: twoSteps },
      "06-inner.forge": { for: ["internal"], zh: twoSteps, en: twoSteps },
    });
    function pptx(version: string, lang: string): number[] {
      const out = join(dir, `${version}-${lang}.pptx`);
      const done = cli(dir, "pptx", dir, "--version", version, "--lang", lang, "-o", out);
      expect([done.code, done.err]).toEqual([0, ""]);
      const files = unzipSync(readFileSync(out));
      return Object.keys(files)
        .filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort()
        .map(n => clicks(strFromU8(files[n]!)).length);
    }
    await open(built(dir));
    const walk = `((v, l) => { const D = window.DECK; D.setVersion(v); D.show(0, l); const out = [0]; for (;;) { const was = D.current().index; T.key('ArrowRight'); if (D.current().index === was) { if (D.stepAt() === out[out.length - 1]) return out; out[out.length - 1] = D.stepAt(); } else out.push(0); } })`;
    const seen: Record<string, number[]> = {};
    for (const version of ["internal", "external"])
      for (const lang of ["zh", "en"]) {
        seen[`${version} ${lang}`] = await run(
          `${walk}(${JSON.stringify(version)}, ${JSON.stringify(lang)})`,
        );
        expect([version, lang, seen[`${version} ${lang}`]]).toEqual([
          version,
          lang,
          pptx(version, lang),
        ]);
      }
    expect(seen["internal zh"]).toEqual([6, 0, 0, 3, 2]);
    expect(seen["external zh"]).toEqual([6, 0, 0, 2]);
    await run(
      `(window.DECK.setVersion('internal'), window.DECK.show(0, 'zh'), window.DECK.show(3))`,
    );
    await run(`(T.key('ArrowRight'), T.key('ArrowRight'))`);
    expect(await run(`T.now()`)).toEqual({ page: "aud", step: 2, hidden: 1 });
    await run(`window.DECK.setVersion('external')`);
    expect(await run(`T.now()`)).toEqual({ page: "aud", step: 1, hidden: 1 });
    expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "aud", step: 2, hidden: 0 });
    expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "aud", step: 2, hidden: 0 });
  });

  test("build 写在 group 上：网页上每页按几下出完和转出的 PPTX 一样，这两种组都是一下", async () => {
    const dir = deck(GROUPED);
    const pptx = slides(dir, "zh").map(xml => clicks(xml).length);
    await open(built(dir));
    const web = await run(
      `(() => { const D = window.DECK; D.show(0, 'zh'); const out = [0]; for (;;) { const was = D.current().index; T.key('ArrowRight'); if (D.current().index === was) { if (D.stepAt() === out[out.length - 1]) return out; out[out.length - 1] = D.stepAt(); } else out.push(0); } })()`,
    );
    expect(web).toEqual(pptx);
    expect(web.slice(3)).toEqual([1, 1]);
  });

  test("在后面的页按「从头放」、点总览、打页号、按 Home 跳回前面的页，都从第 0 下起；只有按 ← 往回翻是出完的样子", async () => {
    const service = new ForgeService(deck({ "04-far.forge": plain("后面的页") }));
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    const start = { page: "moving", step: 0, hidden: 7 };
    try {
      await open(`http://127.0.0.1:${server.port}/?nofs#4`);
      await until("进编辑视图", () => ui.editing());
      expect(await run(`T.now().page`)).toBe("far");
      await run(
        `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))`,
      );
      expect(await run(`T.now()`)).toEqual(start);
      expect(await run(`T.key('ArrowRight')`)).toEqual({ page: "moving", step: 1, hidden: 6 });
      await run(`window.DECK.show(1)`);
      expect(await run(`T.key('ArrowLeft')`)).toEqual({ page: "moving", step: 6, hidden: 0 });
      await run(`window.DECK.show(3)`);
      await ui.command("show-bar-overview");
      await ui.command("view-overview-jump", 0);
      expect(await run(`T.now()`)).toEqual(start);
      await run(`window.DECK.show(3)`);
      await run(`T.key('1')`);
      expect(await run(`T.key('Enter')`)).toEqual(start);
      await run(`window.DECK.show(3)`);
      expect(await run(`T.key('Home')`)).toEqual(start);
    } finally {
      void server.stop(true);
    }
  });

  test("讲者窗口按 ← 翻回只有一下的页，观众窗口直接是出完的样子，不多放一次；讲者按 → 出下一样，观众窗口照常放", async () => {
    const one = {
      blocks: [{ id: "o", rect: "", bbox: [56, 140, 200, 200], fill: "#accent1", step: 1 }],
    };
    await open(
      built(deck({ "04-one.forge": { zh: one, en: one }, "05-after.forge": plain("后一页") })) +
        "#5",
    );
    const presenter = async (index: number, step: number) => {
      await run(
        `window.postMessage({ kind: 'deck-pv', deck: window.DECK.id, type: 'go', index: ${index}, lang: 'zh', step: ${step}, ver: window.DECK.version() }, '*')`,
      );
      await until("观众窗口跟上", () =>
        run(`window.DECK.current().index === ${index} && window.DECK.stepAt() === ${step}`),
      );
      return run(`({ ...T.now(), moving: document.getAnimations().length })`);
    };
    expect(await presenter(3, 1)).toEqual({ page: "one", step: 1, hidden: 0, moving: 0 });
    expect(await presenter(3, 0)).toEqual({ page: "one", step: 0, hidden: 1, moving: 0 });
    expect(await presenter(3, 1)).toEqual({ page: "one", step: 1, hidden: 0, moving: 1 });
  });

  test("开着讲者窗口翻页：发给另一个窗口的是翻过去以后的第几下，往后翻是第 0 下，往回翻是出完", async () => {
    const one = {
      blocks: [{ id: "o", rect: "", bbox: [56, 140, 200, 200], fill: "#accent1", step: 1 }],
    };
    await open(
      built(deck({ "02-one.forge": { zh: one, en: one }, "03-after.forge": plain("后一页") })) +
        "#1",
    );
    await run(
      `window.sent = []; window.open = () => ({ closed: false, focus() {}, postMessage(m) { window.sent.push([m.index, m.step]); } }); T.key('p')`,
    );
    for (let k = 0; k < 9; k++) await run(`window.DECK.go(1)`);
    await run(`window.DECK.go(-1)`);
    await run(`window.DECK.go(-1)`);
    await run(`window.DECK.go(-1)`);
    expect(await run(`window.sent`)).toEqual([
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [1, 0],
      [1, 1],
      [2, 0],
      [1, 1],
      [1, 0],
      [0, 6],
    ]);
  });

  test("讲者翻到下一页，观众窗口也放转场：推入两页一起动，淡入新页动，不转场的页和往回翻不动", async () => {
    await open(built(deck({ "04-fade.forge": plain("淡进来") })) + "#1");
    const presenter = async (index: number, step: number) => {
      await run(
        `window.postMessage({ kind: 'deck-pv', deck: window.DECK.id, type: 'go', index: ${index}, lang: 'zh', step: ${step}, ver: window.DECK.version() }, '*')`,
      );
      await until("观众窗口跟上", () =>
        run(`window.DECK.current().index === ${index} && window.DECK.stepAt() === ${step}`),
      );
      return run(`({ page: window.DECK.current().name, moving: document.getAnimations().length })`);
    };
    expect(await presenter(1, 0)).toEqual({ page: "push", moving: 2 });
    expect(await presenter(2, 0)).toEqual({ page: "still", moving: 0 });
    expect(await presenter(3, 0)).toEqual({ page: "fade", moving: 1 });
    expect(await presenter(2, 0)).toEqual({ page: "still", moving: 0 });
  });

  test("没写 local_coord 的组和转出的 PPTX 一样，组里的每一块各做各的：擦到一半时每一块都露出靠来的那一半，飞入时每一块都从紧贴页面的外面进来，放大时每一块从自己的正中长出来，淡入时叠在下面的那块透过上面的那块看得见", async () => {
    await open(
      built(
        entering([
          pair("gw", [60, 60, 100, 60], [260, 60, 100, 60], { step: 1, enter: "wipe-left" }),
          pair("gl", [60, 150, 100, 60], [260, 150, 100, 60], { step: 2, enter: "fly-left" }),
          pair("gt", [520, 150, 100, 60], [720, 170, 100, 60], { step: 3, enter: "fly-top" }),
          pair("gb", [60, 250, 100, 60], [260, 270, 100, 60], { step: 4, enter: "fly" }),
          pair("gr", [520, 260, 100, 60], [720, 260, 100, 60], { step: 5, enter: "fly-right" }),
          pair("gz", [520, 60, 100, 60], [720, 60, 100, 60], { step: 6, enter: "zoom" }),
          {
            id: "gf",
            group: [
              box("gf1", [60, 400, 100, 60], { fill: "#000000" }),
              box("gf2", [60, 400, 100, 60], { fill: "#ffffff" }),
            ],
            step: 7,
            enter: "fade",
          },
        ]),
      ),
    );
    await run(ENTERING);
    await run(`E.next(250)`);
    expect(await run(`[85, 135, 285, 335].map(x => E.shows('gw', x, 90))`)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    const starts: number[][][] = [];
    for (const id of ["gl", "gt", "gb", "gr"])
      starts.push(await run(`(E.done(), E.next(0), [E.at('${id}1'), E.at('${id}2')])`));
    expect(starts).toEqual([
      [
        [-100, 150, 0, 210],
        [-100, 150, 0, 210],
      ],
      [
        [520, -60, 620, 0],
        [720, -60, 820, 0],
      ],
      [
        [60, 540, 160, 600],
        [260, 540, 360, 600],
      ],
      [
        [960, 260, 1060, 320],
        [960, 260, 1060, 320],
      ],
    ]);
    expect(await run(`(E.done(), E.next(250), [E.at('gz1'), E.at('gz2')])`)).toEqual([
      [545, 75, 595, 105],
      [745, 75, 795, 105],
    ]);
    await run(`(E.done(), E.next(250))`);
    const faint = await blank(70, 410, 80, 40);
    await run(`E.done()`);
    expect([faint, await blank(70, 410, 80, 40)]).toEqual([false, true]);
    expect(await run(`(E.done(), E.at('gw1', 'gw2', 'gz1', 'gz2'))`)).toEqual([60, 60, 820, 120]);
  });

  test("横线和竖线擦出来：擦到一半时靠来的那一半已经画出来，另一半还没有", async () => {
    await open(
      built(
        entering([
          {
            id: "hl",
            line: "0,0->300,0",
            bbox: [60, 360, 300, 0],
            stroke: "#000000",
            line_width: 3,
            step: 1,
            enter: "wipe-left",
          },
          {
            id: "vl",
            line: "0,0->0,300",
            bbox: [440, 60, 0, 300],
            stroke: "#000000",
            line_width: 3,
            step: 2,
            enter: "wipe-top",
          },
        ]),
      ),
    );
    await run(ENTERING);
    await run(`E.next(250)`);
    expect(await run(`[E.shows('hl', 135, 360), E.shows('hl', 285, 360)]`)).toEqual([true, false]);
    await run(`(E.done(), E.next(250))`);
    expect(await run(`[E.shows('vl', 440, 135), E.shows('vl', 440, 285)]`)).toEqual([true, false]);
    expect(await run(`(E.done(), [E.shows('hl', 285, 360), E.shows('vl', 440, 285)])`)).toEqual([
      true,
      true,
    ]);
  });

  test("转过、翻过的块：擦出来按页面的左右算，不跟着块转；转过的文字块一段一段飞入，从页面的那一边进来；没转的块照旧", async () => {
    await open(
      built(
        entering([
          box("rw", [560, 400, 200, 60], { rot: 90, step: 1, enter: "wipe-left" }),
          {
            id: "fw",
            group: [box("fw1", [0, 0, 100, 60]), box("fw2", [200, 0, 100, 60])],
            local_coord: true,
            bbox: [60, 400, 300, 60],
            flip: "h",
            step: 2,
            enter: "wipe-left",
          },
          {
            id: "rp",
            tbox: [{ text: "甲" }, { text: "乙" }],
            bbox: [780, 400, 160, 60],
            rot: 90,
            step: 3,
            build: "paragraph",
            enter: "fly-left",
          },
          box("ow", [60, 60, 200, 60], { step: 5, enter: "wipe-left" }),
          box("of", [300, 60, 100, 60], { step: 6, enter: "fly-top" }),
          box("oz", [500, 60, 100, 60], { step: 7, enter: "zoom" }),
        ]),
      ),
    );
    await run(ENTERING);
    await run(`E.next(250)`);
    expect(await run(`[E.shows('rw', 645, 480), E.shows('rw', 675, 380)]`)).toEqual([true, false]);
    await run(`(E.done(), E.next(250))`);
    expect(await run(`[E.shows('fw', 110, 430), E.shows('fw', 310, 430)]`)).toEqual([true, false]);
    const lines: number[][][] = [];
    for (const k of [0, 1])
      lines.push(
        await run(`(E.done(), E.next(0), [E.line('rp', ${k}), (E.done(), E.line('rp', ${k}))])`),
      );
    for (const [start, end] of lines)
      expect([start![2], start![1], start![3]]).toEqual([0, end![1]!, end![3]!]);
    await run(`E.next(250)`);
    expect(await run(`[E.shows('ow', 110, 90), E.shows('ow', 210, 90)]`)).toEqual([true, false]);
    expect(await run(`(E.done(), E.next(0), E.at('of'))`)).toEqual([300, -60, 400, 0]);
    expect(await run(`(E.done(), E.next(250), E.at('oz'))`)).toEqual([525, 75, 575, 105]);
  });

  test("字超出框的文字块从下往上擦出来：超出去的字和框里的字是一趟擦出来的，不先露出来，也不等到放完才出现", async () => {
    await open(
      built(
        entering([
          {
            id: "tall",
            tbox: [{ text: "一" }, { text: "二" }, { text: "三" }, { text: "四" }],
            bbox: [60, 60, 200, 20],
            step: 1,
            enter: "wipe",
          },
        ]),
      ),
    );
    await run(ENTERING);
    const [frame, first, last] = (await run(
      `[E.at('tall'), E.line('tall', 0), E.line('tall', 3)]`,
    )) as number[][];
    expect(last![1]!).toBeGreaterThan(frame![3]!);
    const middle = (line: number[]) =>
      `E.shows('tall', ${(line[0]! + line[2]!) / 2}, ${(line[1]! + line[3]!) / 2})`;
    const seen: boolean[][] = [];
    for (const t of [10, 250])
      seen.push(
        await run(
          `(E.done(), window.DECK.setStep(0), E.next(${t}), [${middle(first!)}, ${middle(last!)}])`,
        ),
      );
    expect(seen).toEqual([
      [false, false],
      [false, true],
    ]);
    expect(await run(`(E.done(), [${middle(first!)}, ${middle(last!)}])`)).toEqual([true, true]);
  });

  test("粗线和粗边框：边线露在框外面的那半截跟着一趟擦出来，飞入时连边线一起从页面外面进来", async () => {
    await open(
      built(
        entering([
          {
            id: "tv",
            line: "0,0->0,300",
            bbox: [440, 60, 0, 300],
            stroke: "#000000",
            line_width: 40,
            step: 1,
            enter: "wipe-left",
          },
          box("tb", [60, 60, 200, 100], {
            stroke: "#000000",
            line_width: 40,
            step: 2,
            enter: "wipe-left",
          }),
          box("tf", [600, 200, 200, 100], {
            stroke: "#000000",
            line_width: 40,
            step: 3,
            enter: "fly",
          }),
        ]),
      ),
    );
    await run(ENTERING);
    const at = (step: number, t: number, probes: string) =>
      run(`(E.done(), window.DECK.setStep(${step}), E.next(${t}), [${probes}])`);
    const line = `E.shows('tv', 428, 200), E.shows('tv', 452, 200)`;
    expect([await at(0, 10, line), await at(0, 250, line)]).toEqual([
      [false, false],
      [true, false],
    ]);
    expect([
      await at(1, 10, `E.shows('tb', 50, 110)`),
      await at(1, 490, `E.shows('tb', 270, 110)`),
    ]).toEqual([[false], [true]]);
    expect(await at(2, 0, `E.shows('tf', 700, 530)`)).toEqual([false]);
    expect(
      await run(
        `(E.done(), [E.shows('tv', 428, 200), E.shows('tv', 452, 200), E.shows('tb', 50, 110), E.shows('tb', 270, 110), E.shows('tf', 700, 190)])`,
      ),
    ).toEqual([true, true, true, true, true]);
  });
  test("边线粗的尖头形状、外框粗的表格：尖出去的那一截、外框露在表格外面的那半截，擦之前不先露出来，放完都在", async () => {
    await open(
      built(
        entering([
          {
            id: "cv",
            chevron: "",
            tip_depth: 0.25,
            bbox: [100, 60, 200, 100],
            fill: "#ffffff",
            stroke: "#000000",
            line_width: 30,
            step: 1,
            enter: "wipe-right",
          },
          {
            id: "tk",
            table: [["甲"]],
            bbox: [100, 300, 200, 60],
            stroke: "#000000",
            bw_left: 24,
            bw_right: 24,
            bw_top: 24,
            bw_bottom: 24,
            step: 2,
            enter: "wipe-right",
          },
        ]),
      ),
    );
    await run(ENTERING);
    const stop = (step: number, t: number) =>
      run(`(E.done(), window.DECK.setStep(${step}), E.next(${t}), 0)`);
    const tip = () => blank(316.5, 108, 3, 4),
      rim = () => blank(304, 320, 6, 20);
    await stop(0, 0);
    const early = [await tip()];
    await stop(1, 0);
    early.push(await rim());
    await run(`E.done()`);
    expect({ early, after: [await tip(), await rim()] }).toEqual({
      early: [true, true],
      after: [false, false],
    });
  });
  test("边线粗的形状，尖角是弧线夹出来的也算：擦之前不先露出来，擦到头不缺，擦的范围也没有多算", async () => {
    const shapes = [
      { preset: "ellipseRibbon", bbox: [380, 220, 200, 100] },
      { preset: "heart", bbox: [430, 170, 100, 200] },
      { preset: "triangle", bbox: [380, 220, 200, 100] },
    ];
    const froms = ["wipe", "wipe-top", "wipe-left", "wipe-right"],
      wrong: string[] = [];
    for (const shape of shapes) {
      await open(
        built(
          entering(
            froms.map((enter, k) => ({
              id: `c${k}`,
              ...shape,
              fill: "#ffffff",
              stroke: "#000000",
              line_width: 24,
              step: k + 1,
              enter,
            })),
          ),
        ),
      );
      await run(ENTERING);
      for (const [k, from] of froms.entries()) {
        await run(
          `(E.done(), window.DECK.setStep(${k}), E.done(), document.querySelectorAll('.slide.on .b').forEach(b => { b.style.visibility = b.dataset.id === 'c${k}' ? '' : 'hidden'; }), E.next(0), 0)`,
        );
        const at = async (ms: number) => {
          await run(`document.getAnimations().forEach(a => { a.currentTime = ${ms}; })`);
          return inked(280, 70, 400, 400, 380);
        };
        const [first, soon, nearly, last] = [
          await at(0),
          await at(25),
          await at(475),
          await at(499.9),
        ];
        await run(`E.done()`);
        const whole = await inked(280, 70, 400, 400, 380),
          along = /left|right/.test(from) ? 1 : Math.sqrt(whole.length);
        const deep = (spots: boolean[]) =>
          spots.filter((on, i) => on && (spots[i - along] || spots[i + along])).length;
        const found = {
          early: deep(first!),
          missing: deep(whole.map((on, i) => on && !last![i])),
          started: soon!.includes(true),
          unfinished: whole.some((on, i) => on && !nearly![i]),
        };
        if (found.early || found.missing || !found.started || !found.unfinished)
          wrong.push(`${shape.preset} ${from}: ${JSON.stringify(found)}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 120_000);
  test("带阴影的块、行比框高的表格、两头有头的线：阴影、超出去的那几行、线头都跟着一趟擦出来，不先露出来，也不等到放完才出现", async () => {
    await open(
      built(
        entering([
          box("sh", [100, 60, 200, 100], {
            shadow: { blur: 16, dist: 20, angle: 90, color: "#ff000000" },
            step: 1,
            enter: "wipe",
          }),
          {
            id: "le",
            line: "0,0->200,0",
            bbox: [500, 100, 200, 0],
            stroke: "#000000",
            line_width: 10,
            line_ends: ["oval", "diamond"],
            step: 2,
            enter: "wipe-right",
          },
          {
            id: "tt",
            table: [["甲"], ["乙"], ["丙"]],
            bbox: [60, 300, 200, 30],
            step: 3,
            enter: "wipe",
          },
        ]),
      ),
    );
    await run(ENTERING);
    const stop = (step: number, t: number) =>
      run(`(E.done(), window.DECK.setStep(${step}), E.next(${t}), 0)`);
    const [, , , bottom]: number[] = await run(
      `(E.done(), window.DECK.setStep(3), E.done(), E.inside('tt', 'table'))`,
    );
    expect(bottom).toBeGreaterThan(340);
    const seen: Record<string, boolean[]> = { shadow: [], ends: [], table: [] };
    await stop(0, 10);
    seen.shadow!.push(await blank(120, 164, 160, 12));
    await stop(0, 490);
    seen.shadow!.push(await blank(120, 164, 160, 12));
    await stop(1, 10);
    seen.ends!.push(await blank(707, 96, 7, 8));
    await stop(1, 490);
    seen.ends!.push(await blank(487, 96, 7, 8));
    await stop(2, 0);
    seen.table!.push(
      ...(await run(`[E.shows('tt', 160, ${bottom! - 1}), E.shows('tt', 160, 305)]`)),
    );
    await stop(2, 490);
    seen.table!.push(await run(`E.shows('tt', 160, ${bottom! - 1})`));
    seen.table!.push(await run(`(E.done(), E.shows('tt', 160, 305))`));
    expect(seen).toEqual({
      shadow: [true, false],
      ends: [true, false],
      table: [false, false, true, true],
    });
  });
});

describe.skipIf(!hasChrome())("check 报写错的 step、enter、build、transition", () => {
  test("用人话说哪一页哪一块、可以写什么；写对的不报", () => {
    const fine = tempDir("forge-motion-check-");
    copyDemo(fine);
    const clean = cli(fine, "check", fine);
    expect(clean.code).toBe(0);
    expect(clean.out).not.toMatch(/step|enter|build|transition/);
    const dir = deck({
      "04-wrong.forge": {
        transition: "dissolve",
        zh: {
          blocks: [
            { id: "zero", rect: "", bbox: [0, 0, 10, 10], step: 0 },
            { id: "spin", rect: "", bbox: [0, 0, 10, 10], step: 1, enter: "spin" },
            { id: "pic", rect: "", bbox: [0, 0, 10, 10], step: 1, build: "paragraph" },
            { id: "line", tbox: "字", bbox: [0, 0, 10, 10], step: 1, build: "line" },
            { id: "lone", tbox: "字", bbox: [0, 0, 10, 10], enter: "fade" },
            { id: "both", tbox: "字", bbox: [0, 0, 10, 10], step: 1 },
            {
              id: "g",
              group: [{ id: "kid", rect: "", bbox: [0, 0, 10, 10], step: 2 }],
              bbox: [0, 0, 10, 10],
            },
            {
              id: "gb",
              group: [{ id: "word", tbox: "字", bbox: [0, 0, 10, 10] }],
              step: 1,
              build: "paragraph",
            },
          ],
        },
        en: { blocks: [{ id: "both", tbox: "A", bbox: [0, 0, 10, 10], step: 2 }] },
      },
    });
    writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...DECK, transition: "spin" }));
    const done = cli(dir, "check", dir);
    expect(done.code).toBe(0);
    const lines = done.out.split("\n").filter(l => /step|enter|build|transition/.test(l));
    expect(lines).toEqual([
      '注意，deck.forge 的 transition 写了 "spin"，可以写 fade、push、morph、none',
      "注意，deck.forge 的 master 的 zh 里的块 logo：母版里的块不做逐项出现，删掉 step、enter、build",
      "注意，pages/01-moving.forge 的 zh 里的块 p1：group 里的块不能单独出来：step、enter 写在 group 上；一段一下（build）在 group 里做不了，把这块拿出 group 再写",
      '注意，pages/04-wrong.forge 的 transition 写了 "dissolve"，可以写 fade、push、morph、none',
      "注意，pages/04-wrong.forge 的 zh 里的块 zero：step 要写正整数（第几下出来），如 1、2、3，现在是 0",
      '注意，pages/04-wrong.forge 的 zh 里的块 spin：enter 写了 "spin"，可以写 appear、fade、fly、fly-top、fly-right、fly-bottom、fly-left、wipe、wipe-top、wipe-right、wipe-bottom、wipe-left、zoom',
      "注意，pages/04-wrong.forge 的 zh 里的块 pic：build 只能写在有字的块上（tbox，或带字的形状），这块是 rect",
      '注意，pages/04-wrong.forge 的 zh 里的块 line：build 写了 "line"，只能写 "paragraph"（一段一下）',
      "注意，pages/04-wrong.forge 的 zh 里的块 lone：写了 enter 没写 step，这块一开始就在",
      "注意，pages/04-wrong.forge 的 zh 里的块 kid：group 里的块不能单独出来：step、enter 写在 group 上；一段一下（build）在 group 里做不了，把这块拿出 group 再写",
      "注意，pages/04-wrong.forge 的 zh 里的块 gb：build 只能写在有字的块上（tbox，或带字的形状），这块是 group",
      "注意，pages/04-wrong.forge 的块 both：几种语言的 step 不一样（zh 是 1，en 是 2），同一块在各种语言里一起出来，写成一样，或者只写在一种语言里",
    ]);
  }, 120_000);
});
