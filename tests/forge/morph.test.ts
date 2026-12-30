import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { pixels } from "../png.ts";
import { PNG_BASE64 } from "../template.ts";
import { type Block, LANGS, rewrite, Service, STORES, SUMMARY } from "./service.ts";
import { midReload, overviewSlides } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
type Raw = Record<string, unknown>;
const box = (id: string, bbox: number[], extra: Raw = {}): Raw => ({
  id,
  rect: "",
  bbox,
  fill: "#accent1",
  ...extra,
});
const words = (id: string, text: string, bbox: number[], extra: Raw = {}): Raw => ({
  id,
  tbox: text,
  bbox,
  ...extra,
});
const page = (blocks: Raw[], extra: Raw = {}, en = blocks): Raw => ({
  ...extra,
  zh: { blocks },
  en: { blocks: en },
});
const MORPH = { transition: "morph" };

function deck(pages: Record<string, Raw>, extra: Raw = {}): string {
  const dir = tempDir("forge-morph-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "平滑的稿子" }));
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({ schema: "deck.v1", width: 960, height: 540, langs: ["zh", "en"], ...extra }),
  );
  for (const [file, content] of Object.entries(pages))
    writeFileSync(join(dir, "pages", `${file}.forge`), JSON.stringify(content));
  return dir;
}
function slides(dir: string, lang = "zh"): string[] {
  const out = join(dir, `${lang}.pptx`),
    done = cli(dir, "pptx", dir, "--lang", lang, "-o", out);
  expect([done.code, done.err]).toEqual([0, ""]);
  const files = unzipSync(readFileSync(out));
  return Object.keys(files)
    .filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort()
    .map(n => strFromU8(files[n]!));
}
const names = (xml: string) =>
  [...xml.matchAll(/<p:cNvPr id="\d+" name="([^"]+)"/g)].map(m => m[1]!);

const PAIR = {
  "01-a": page([
    box("card", [40, 100, 200, 100]),
    words("only-a", "只在前一页", [40, 400, 200, 30]),
    box("late", [300, 100, 50, 50]),
    box("same", [600, 100, 50, 50]),
    box("turned", [700, 100, 50, 50]),
    { id: "pair", group: [box("g1", [40, 300, 40, 40]), box("g2", [100, 300, 40, 40])] },
  ]),
  "02-b": page(
    [
      box("card", [500, 200, 400, 200], { fill: "#accent2" }),
      words("only-b", "只在后一页", [40, 440, 200, 30]),
      box("late", [400, 100, 50, 50], { step: 1 }),
      box("same", [600, 100, 50, 50]),
      words("turned", "变成文字了", [800, 100, 100, 50]),
      { id: "pair", group: [box("g1", [40, 500, 40, 40]), box("g2", [200, 300, 40, 40])] },
    ],
    MORPH,
  ),
};

describe("转成 PPTX：PowerPoint 的平滑切换", () => {
  test("写成 PowerPoint 存出来的样子：认得的放平滑，不认得的退回淡入；同一页的逐项出现排在它后面", () => {
    const [first, second] = slides(deck(PAIR));
    expect(first).not.toContain("p159:morph");
    const alternate = /<mc:AlternateContent[^>]*>.*<\/mc:AlternateContent>/.exec(second!)![0];
    expect(alternate).toMatch(
      /xmlns:p159="http:\/\/schemas\.microsoft\.com\/office\/powerpoint\/2015\/09\/main"/,
    );
    expect(alternate.replace(/ xmlns:\w+="[^"]*"/g, "")).toBe(
      '<mc:AlternateContent><mc:Choice Requires="p159"><p:transition spd="slow" p14:dur="1000"><p159:morph option="byObject"/></p:transition></mc:Choice><mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>',
    );
    expect(second!.replace(/<p:cSld>.*<\/p:cSld>/, "")).toMatch(
      /<\/p:clrMapOvr><mc:AlternateContent.*<\/mc:AlternateContent><p:timing>/,
    );
  });

  test("id 相同的形状两页同名，名字用 !! 开头；这一页要按一下才出来的块名字不同，PowerPoint 不会先把它滑过来", () => {
    const [first, second] = slides(deck(PAIR)).map(names);
    expect(first).toEqual(["!!card", "!!only-a", "!!late", "!!same", "!!turned", "!!g1", "!!g2"]);
    expect(second).toEqual([
      "!!card",
      "!!only-b",
      "!!late (2)",
      "!!same",
      "!!turned",
      "!!g1",
      "!!g2",
    ]);
  });

  test("连着几页平滑：名字一直接下去，按一下才出来的块从它出来那页另起一个；种类变了也另起", () => {
    const at = (x: number, extra: Raw = {}) => box("card", [x, 100, 100, 100], extra);
    const dir = deck({
      "01-a": page([at(0)]),
      "02-b": page([at(100, { step: 1 })], MORPH),
      "03-c": page([at(200)], MORPH),
      "04-d": page([{ id: "card", line: "0,0->100,100" }], MORPH),
      "05-e": page([at(0)]),
    });
    expect(slides(dir).map(names)).toEqual([
      ["!!card"],
      ["!!card (2)"],
      ["!!card (2)"],
      ["!!card (3)"],
      ["card"],
    ]);
  });

  test("同一页里名字不撞：$for 画出来的几块按先后各接各的，id 里本来就带 (2) 的也不撞", () => {
    const cards = (y: number) => ({
      id: "cards",
      $for: "$items, row",
      items: ["一", "二", "三"],
      gap: 10,
      bbox: [0, y, 300, 50],
      block: { id: "card", rect: "$items", fill: "#accent1" },
    });
    const [first, second] = slides(
      deck({
        "01-a": page([cards(0), box("card (2)", [0, 300, 50, 50])]),
        "02-b": page([cards(100), box("card (2)", [0, 400, 50, 50])], MORPH),
      }),
    ).map(names);
    expect(new Set(first).size).toBe(4);
    expect(second).toEqual(first!);
  });

  test("和网页认同一份分类：表格变成图表、图片变成文字框另起一个；网页块和图片算一类，接得上", () => {
    const png = "assets/a.png",
      html = "assets/a.html",
      at = { bbox: [0, 0, 100, 100] };
    const table = { id: "a", table: [["甲"], ["1"]], ...at },
      chart = {
        id: "a",
        chart: {
          type: "bar",
          series: [{ value: "一" }],
          data: {
            table: [
              ["甲", "一"],
              ["乙", 1],
            ],
          },
        },
        ...at,
      };
    const picture = { id: "b", image: png, ...at },
      live = { id: "b", html, poster: png, ...at };
    const dir = deck({
      "01-a": page([table, picture]),
      "02-b": page([chart, live], MORPH),
      "03-c": page([chart, words("b", "字", [0, 0, 100, 100])], MORPH),
      "04-d": page([{ ...chart, bbox: [200, 0, 100, 100] }], MORPH),
    });
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, png), Buffer.from(PNG_BASE64, "base64"));
    writeFileSync(join(dir, html), "<p>动</p>");
    expect(slides(dir).map(names)).toEqual([
      ["!!a", "!!b"],
      ["!!a (2)", "!!b"],
      ["!!a (2)", "!!b (2)"],
      ["!!a (3)"],
    ]);
  });

  test("隐藏页不放，前后两页跳过它接着配；没有平滑的页名字和转场都和原来一样", () => {
    const card = (x: number) =>
      page(
        [box("card", [x, 0, 10, 10], x === 1 ? { step: 1 } : {})],
        x === 0 ? {} : { ...MORPH, ...(x === 1 && { hidden: true }) },
      );
    expect(slides(deck({ "01-a": card(0), "02-b": card(1), "03-c": card(2) })).map(names)).toEqual([
      ["!!card"],
      ["!!card"],
    ]);
    const [first, second] = slides(
      deck({ ...PAIR, "02-b": { ...PAIR["02-b"], transition: "push" } }),
    );
    expect(names(first! + second!).filter(name => name.startsWith("!!"))).toEqual([]);
    expect(second).toContain('<p:transition spd="fast"><p:push/></p:transition>');
  });
});

test("新建稿子带的示范页里有一页平滑切换：标题和联系卡片从上一页滑过来", () => {
  const dir = tempDir("forge-morph-demo-");
  cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
  const [next, decide] = slides(dir).slice(4, 6);
  expect(decide).toContain('<p159:morph option="byObject"/>');
  expect(names(decide!)).toEqual(["!!title", "!!contact-bg", "!!contact-head", "!!contact"]);
  expect(names(next!)).toEqual(expect.arrayContaining(names(decide!)));
});

const pastedNext = (run: (dir: string, added: string[]) => Promise<void>) =>
  Service.use(
    async deck => {
      const added: string[] = [],
        change = async (file: string, op: string, more: Raw) => {
          const done = await deck.change(file, op, more);
          expect(done.body.error).toBeUndefined();
          return done.body.change.block as string;
        };
      for (const file of [SUMMARY, STORES])
        added.push(await change(file, "add", { value: { kind: "rect", bbox: [10, 10, 40, 40] } }));
      const blocks = Object.fromEntries(
        LANGS.map(lang => [lang, [deck.block(SUMMARY, lang, "card") as Block]]),
      );
      await change(STORES, "paste", { value: { blocks } });
      await change(STORES, "bbox", { id: "card", value: [600, 400, 100, 80] });
      await change(STORES, "transition", { value: "morph" });
      await run(deck.dir, added);
    },
    dir =>
      rewrite(dir, SUMMARY, raw =>
        LANGS.forEach(lang => raw[lang].blocks.push(box("card", [40, 420, 200, 60]))),
      ),
  );

test("卡片粘到下一页、挪开、选平滑：转成 PPTX 两页是同一个名字，PowerPoint 会滑；两页各自新加的块不同名", () =>
  pastedNext(async (dir, added) => {
    const [first, second] = slides(dir).slice(1, 3).map(names);
    expect([first, second]).toEqual([
      expect.arrayContaining(["!!card", `!!${added[0]}`]),
      expect.arrayContaining(["!!card", `!!${added[1]}`]),
    ]);
    expect([first!.includes(`!!${added[1]}`), second!.includes(`!!${added[0]}`)]).toEqual([
      false,
      false,
    ]);
  }));

const HELPERS = `(() => {
  const D = window.DECK, slide = () => D.current().el;
  window.T = {
    key(k) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); return document.getAnimations().length; },
    at(t) { document.getAnimations().forEach(a => { a.pause(); a.currentTime = t; }); },
    end() { document.getAnimations().forEach(a => a.play()); },
    place(id) {
      const s = slide().getBoundingClientRect(), k = s.width / 960, n = slide().querySelector('.b[data-id="' + id + '"]:not([data-master])');
      const shape = n.querySelector('path, img') || n, r = shape.getBoundingClientRect();
      return [r.left - s.left, r.top - s.top, r.width, r.height].map(v => Math.round(v / k));
    },
    seen(id) { const n = slide().querySelector('.b[data-id="' + id + '"]'); return +(+getComputedStyle(n).opacity).toFixed(2) * (getComputedStyle(n).visibility === 'visible'); },
    ghosts() { return [...slide().querySelectorAll(':scope > .fz-ghost.b')].filter(n => n.textContent).map(n => [n.textContent, +(+getComputedStyle(n).opacity).toFixed(2)]); },
    left() { return document.querySelectorAll('.fz-ghost, .fz-gone').length + document.getAnimations().length; },
  };
})()`;

describe.skipIf(!hasChrome())("网页放映：平滑切换（真浏览器）", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js);
  const motion = (value: string) =>
    chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value }] },
      session,
    );
  async function open(dir: string, hash = ""): Promise<void> {
    const done = cli(dir, "build", dir, "--final");
    expect([done.code, done.err]).toEqual([0, ""]);
    await run(`window.oldPage = true`);
    await chrome.call(
      "Page.navigate",
      { url: asUri(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!)) + hash },
      session,
    );
    await until("页面拼好", () =>
      run(
        `!window.oldPage && document.readyState === 'complete' && !!window.DECK && !!window.DECK.stepAt`,
      ).catch(midReload),
    );
    await run(HELPERS);
  }
  const places = (...ids: string[]) => run(`${JSON.stringify(ids)}.map(T.place)`);

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-morph-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false },
      session,
    );
    await motion("no-preference");
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("id 相同的块从上一页的位置和大小滑到这一页的；往回翻滑回去；放完不留东西", async () => {
    await open(deck(PAIR));
    await run(`(T.key('ArrowRight'), T.at(0))`);
    expect(await places("card", "g1", "g2", "same")).toEqual([
      [40, 100, 200, 100],
      [40, 300, 40, 40],
      [100, 300, 40, 40],
      [600, 100, 50, 50],
    ]);
    await run(`T.at(500)`);
    const [x, y, w, h] = (await places("card"))[0];
    expect([x > 40 && x < 500, y > 100 && y < 200, w > 200 && w < 400, h > 100 && h < 200]).toEqual(
      [true, true, true, true],
    );
    await run(`T.at(999.9)`);
    expect(await places("card", "g1", "g2")).toEqual([
      [500, 200, 400, 200],
      [40, 500, 40, 40],
      [200, 300, 40, 40],
    ]);
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
    await run(`(T.key('ArrowLeft'), T.at(0))`);
    expect([await run(`window.DECK.current().name`), await places("card")]).toEqual([
      "a",
      [[500, 200, 400, 200]],
    ]);
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
    expect(await places("card")).toEqual([[40, 100, 200, 100]]);
  });

  test("卡片粘到下一页、挪开、选平滑：从上一页的位置滑过来；两页各自新加的块不配对，淡入", () =>
    pastedNext(async (dir, added) => {
      await open(dir, "#2");
      await run(
        `(() => { while (window.DECK.current().name === 'summary') T.key('ArrowRight'); T.at(0); })()`,
      );
      expect([
        await run(`window.DECK.current().name`),
        await places("card"),
        await run(`T.seen('${added[1]}')`),
      ]).toEqual(["stores", [[40, 420, 200, 60]], 0]);
      await run(`T.at(999.9)`);
      expect([await places("card"), await run(`T.seen('${added[1]}')`)]).toEqual([
        [[600, 400, 100, 80]],
        1,
      ]);
      await run(`T.end()`);
      await until("放完", () => run(`T.left() === 0`));
    }));

  test("上一页是图、这一页同一个 id 是网页块：算一类，从图的位置滑过来", async () => {
    const png = "assets/a.png",
      html = "assets/a.html",
      dir = deck({
        "01-a": page([{ id: "b", image: png, bbox: [0, 0, 100, 100] }]),
        "02-b": page([{ id: "b", html, poster: png, bbox: [400, 200, 200, 200] }], MORPH),
      });
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, png), Buffer.from(PNG_BASE64, "base64"));
    writeFileSync(join(dir, html), "<p>动</p>");
    await open(dir);
    await run(`(T.key('ArrowRight'), T.at(0))`);
    expect([
      await run(`document.querySelectorAll('.fz-ghost.b').length`),
      (await places("b"))[0]!.slice(0, 2),
    ]).toEqual([0, [0, 0]]);
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
  });

  test("只在一页有的块淡入淡出；这一页要按一下才出来的块，上一页的那份淡出，按了才出来", async () => {
    await open(deck(PAIR));
    await run(`(T.key('ArrowRight'), T.at(0))`);
    expect([
      await run(`T.seen('only-b')`),
      await run(`T.ghosts()`),
      await run(`T.seen('late')`),
    ]).toEqual([0, [["只在前一页", 1]], 0]);
    await run(`T.at(999.9)`);
    expect([
      await run(`T.seen('only-b')`),
      await run(`T.ghosts()`),
      await run(`T.seen('late')`),
    ]).toEqual([1, [["只在前一页", 0]], 0]);
    await run(`T.key('ArrowRight')`);
    expect([
      await run(`window.DECK.stepAt()`),
      await run(`document.querySelectorAll('.fz-ghost, .fz-gone').length`),
    ]).toEqual([1, 0]);
    await until("出来了", () => run(`T.seen('late') === 1 && T.left() === 0`));
    await run(`(T.key('ArrowLeft'), T.key('ArrowLeft'), T.at(0))`);
    expect([await run(`window.DECK.current().name`), await run(`T.seen('late')`)]).toEqual([
      "a",
      0,
    ]);
  });

  test("从逐项出完的那页往回翻，它也滑回去", async () => {
    await open(
      deck({
        "01-a": page([box("late", [300, 100, 50, 50])]),
        "02-b": page([box("late", [400, 100, 50, 50], { step: 1 })], MORPH),
        "03-c": page([box("late", [600, 100, 50, 50])], MORPH),
      }),
      "#3",
    );
    await run(`(T.key('ArrowLeft'), T.at(0))`);
    expect([
      await run(`window.DECK.current().name`),
      await run(`T.seen('late')`),
      await places("late"),
    ]).toEqual(["b", 1, [[600, 100, 50, 50]]]);
  });

  test("同一张图放大：从原来的位置和大小滑过去；换了一张图，旧图淡出新图淡入", async () => {
    const svg = (colour: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${colour}"/></svg>`;
    const dir = deck({
      "01-a": page([
        { id: "one", image: "assets/a.svg", bbox: [40, 40, 100, 100] },
        { id: "two", image: "assets/a.svg", bbox: [40, 300, 100, 100] },
      ]),
      "02-b": page(
        [
          { id: "one", image: "assets/a.svg", bbox: [500, 60, 300, 200] },
          { id: "two", image: "assets/b.svg", bbox: [500, 300, 200, 200] },
        ],
        MORPH,
      ),
    });
    mkdirSync(join(dir, "assets"));
    for (const [file, colour] of [
      ["a", "red"],
      ["b", "blue"],
    ] as const)
      writeFileSync(join(dir, "assets", `${file}.svg`), svg(colour));
    await open(dir);
    await run(`(T.key('ArrowRight'), T.at(0))`);
    expect(await places("one")).toEqual([[40, 40, 100, 100]]);
    const fading = `[...document.querySelectorAll('.slide.on .b[data-id="two"] .fz-mix > div')].map(n => { const s = window.DECK.current().el.getBoundingClientRect(), r = n.getBoundingClientRect(), k = s.width / 960; return [+(+getComputedStyle(n).opacity).toFixed(2), ...[r.left - s.left, r.top - s.top, r.width, r.height].map(v => Math.round(v / k))]; })`;
    expect(await run(fading)).toEqual([
      [1, 40, 300, 100, 100],
      [0, 40, 300, 100, 100],
    ]);
    await run(`T.at(999.9)`);
    expect([await places("one"), await run(fading)]).toEqual([
      [[500, 60, 300, 200]],
      [
        [0, 500, 300, 200, 200],
        [1, 500, 300, 200, 200],
      ],
    ]);
  });

  test("字号和字变了：旧字淡出新字淡入，两份一起挪", async () => {
    await open(
      deck({
        "01-a": page([words("t", "旧标题", [40, 40, 400, 40], { st: "20pt" })]),
        "02-b": page([words("t", "新标题", [400, 300, 400, 80], { st: "40pt" })], MORPH),
      }),
    );
    await run(`(T.key('ArrowRight'), T.at(0))`);
    const layers = `[...document.querySelectorAll('.slide.on .fz-mix > div')].map(n => { const p = n.querySelector('.p'), r = p.getBoundingClientRect(); return [n.textContent, +(+getComputedStyle(n).opacity).toFixed(2), Math.round(r.left), Math.round(r.height)]; })`;
    const [old, fresh] = await run(layers);
    expect([old.slice(0, 2), fresh.slice(0, 2)]).toEqual([
      ["旧标题", 1],
      ["新标题", 0],
    ]);
    expect([Math.abs(old[2] - fresh[2]) <= 1, Math.abs(old[3] - fresh[3]) <= 1]).toEqual([
      true,
      true,
    ]);
    await run(`T.at(999.9)`);
    expect((await run(layers)).map((l: unknown[]) => l.slice(0, 2))).toEqual([
      ["旧标题", 0],
      ["新标题", 1],
    ]);
  });

  test("母版里的块不动：两页一样的一直在，页面里和它同名的块不跟它配；页码换成新的", async () => {
    const master = {
      zh: [
        box("logo", [900, 10, 40, 20]),
        { id: "no", tbox: { runs: [{ field: "page" }] }, bbox: [860, 500, 60, 20] },
      ],
      en: [],
    };
    await open(
      deck(
        {
          "01-a": page([box("card", [0, 100, 50, 50])]),
          "02-b": page([box("card", [100, 100, 50, 50]), box("logo", [0, 0, 40, 20])], MORPH),
        },
        { master },
      ),
    );
    await run(`(T.key('ArrowRight'), T.at(0))`);
    expect([await places("logo"), await run(`T.seen('logo')`)]).toEqual([[[0, 0, 40, 20]], 1]);
    expect(
      await run(
        `document.getAnimations().map(a => a.effect.target).filter(n => n.closest('[data-master]')).map(n => n.dataset.id)`,
      ),
    ).toEqual(["no"]);
    expect(
      await run(
        `(() => { const own = document.querySelector('.slide.on .b[data-id="logo"]:not([data-master])'); return getComputedStyle(own).opacity; })()`,
      ),
    ).toBe("0");
    expect(await run(`T.ghosts()`)).toEqual([["1", 1]]);
  });

  test("只在一种语言里有的块：有它的语言里滑，没有的语言里淡入", async () => {
    const zh = [box("card", [0, 100, 50, 50])];
    await open(
      deck({
        "01-a": page(zh, {}, [words("t", "Hi", [0, 0, 90, 20])]),
        "02-b": page([box("card", [100, 100, 50, 50])], MORPH),
      }),
    );
    await run(`(T.key('ArrowRight'), T.at(0))`);
    expect([await places("card"), await run(`T.seen('card')`)]).toEqual([[[0, 100, 50, 50]], 1]);
    await run(`(window.DECK.show(0, 'en'), T.key('ArrowRight'), T.at(0))`);
    expect([await places("card"), await run(`T.seen('card')`)]).toEqual([[[100, 100, 50, 50]], 0]);
  });

  test("带箭头的线变色、变粗：箭头和线身一起从旧样子变到新样子", async () => {
    const row = (y: number, colour: string, width: number) =>
      ["triangle", "stealth", "arrow", "diamond", "oval"].map((end, k): Raw => ({
        id: end,
        line: `100,${y + 60 * k}->300,${y + 60 * k}`,
        stroke: colour,
        line_width: width,
        line_ends: [end, end],
      }));
    await open(
      deck({ "01-a": page(row(40, "#FF0000", 2)), "02-b": page(row(140, "#0000FF", 6), MORPH) }),
    );
    await run(`T.key('ArrowRight')`);
    const looks = `[...document.querySelectorAll('.slide.on .b:not(.fz-ghost)')].map(b => {
      const paint = n => { const s = getComputedStyle(n); return (s.stroke === 'none' ? s.fill : s.stroke).replace(/\\.\\d+/g, ''); }, svg = b.querySelector('svg.g'), body = [...svg.querySelectorAll(':scope > path')].pop();
      const wide = n => { const m = n.closest('marker'), scale = new DOMMatrix(getComputedStyle(n).transform).a; return Math.round(m.markerWidth.baseVal.value * scale / parseFloat(getComputedStyle(body).strokeWidth) * 10); };
      return { id: b.dataset.id, body: paint(body), heads: [...svg.querySelectorAll('marker > *')].map(n => paint(n)), wide: [...svg.querySelectorAll('marker > *')].map(wide) };
    })`;
    for (const [at, colour] of [
      [0, "rgb(255, 0, 0)"],
      [500, null],
      [999.99, "rgb(0, 0, 255)"],
    ] as const) {
      await run(`T.at(${at})`);
      const seen = (await run(looks)) as {
        id: string;
        body: string;
        heads: string[];
        wide: number[];
      }[];
      expect(seen.length).toBe(5);
      for (const { body, heads, wide } of seen) {
        expect(heads).toEqual([body, body]);
        if (colour) expect(body).toBe(colour);
        else expect(["rgb(255, 0, 0)", "rgb(0, 0, 255)"]).not.toContain(body);
        expect(wide).toEqual(Array(2).fill(seen[0]!.wide[0]));
      }
    }
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
  });

  test("扇形从 90 度长到整圈：同一块一路长过去，不是两块淡入淡出", async () => {
    const share = (sweep: number, bbox: number[]): Raw => ({
      id: "share",
      pie: "",
      start_angle: 270,
      sweep_angle: sweep,
      bbox,
      fill: "#accent1",
    });
    await open(
      deck({
        "01-a": page([share(90, [100, 100, 200, 200])]),
        "02-b": page([share(200, [400, 100, 200, 200])], MORPH),
        "03-c": page([share(360, [600, 100, 300, 300])], MORPH),
      }),
    );
    const left = `(() => { const n = window.DECK.current().el.querySelector('.b[data-id="share"] path'); return [document.querySelectorAll('.fz-mix').length, [[40, 120], [150, 50]].map(([x, y]) => n.isPointInFill(new DOMPoint(x, y)))]; })()`;
    await run(`T.key('ArrowRight')`);
    await run(`T.at(0)`);
    expect([await places("share"), await run(left)]).toEqual([
      [[200, 100, 100, 100]],
      [0, [false, true]],
    ]);
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
    await run(`T.key('ArrowRight')`);
    await run(`T.at(999.99)`);
    expect([await places("share"), await run(left)]).toEqual([
      [[600, 100, 300, 300]],
      [0, [true, true]],
    ]);
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
  });

  test("箭头换了样式：一开始还是旧的头，放的过程中旧头淡出新头淡入，放完是新的头", async () => {
    const ENDS = ["triangle", "stealth", "arrow", "diamond", "oval"],
      row = (turn: number, colour: string, width: number) =>
        ENDS.map((_, k): Raw => ({
          id: `l${k}`,
          line: `100,${60 + 60 * k}->300,${60 + 60 * k}`,
          stroke: colour,
          line_width: width,
          line_ends: [ENDS[(k + turn) % 5], ENDS[(k + turn + 1) % 5]],
        }));
    await open(
      deck({ "01-a": page(row(0, "#000000", 6)), "02-b": page(row(1, "#0000FF", 9), MORPH) }),
    );
    const picture = async (): Promise<number[]> => {
      const { data } = await chrome.call("Page.captureScreenshot", { format: "png" }, session);
      const png = Buffer.from(data, "base64"),
        wide = png.readUInt32BE(16),
        side = wide / 320,
        blocks = Array<number>(320 * 160).fill(0);
      pixels(png)
        .slice(0, wide * side * 160)
        .forEach(
          ([red], k) =>
            (blocks[
              Math.floor(Math.floor(k / wide) / side) * 320 + Math.floor((k % wide) / side)
            ]! += red! / side ** 2),
        );
      return blocks;
    };
    const apart = (a: number[], b: number[]) =>
      a.filter((value, k) => Math.abs(value - b[k]!) > 40).length;
    const before = await picture();
    await run(`(T.key('ArrowRight'), T.at(0))`);
    const start = await picture();
    await run(`T.at(500)`);
    const middle = await picture();
    await run(`T.at(999.99)`);
    const finish = await picture();
    await run(`T.end()`);
    await until("放完", () => run(`T.left() === 0`));
    const after = await picture();
    expect(apart(before, after)).toBeGreaterThan(20);
    expect([apart(before, start), apart(finish, after)]).toEqual([0, 0]);
    expect([apart(before, middle) > 5, apart(middle, after) > 5]).toEqual([true, true]);
  });

  test("系统设了减少动效就直接换；跳着翻页不滑；放到一半开总览，看到的是放完的样子", async () => {
    await open(deck({ ...PAIR, "03-c": page([box("card", [0, 0, 50, 50])], MORPH) }));
    await motion("reduce");
    expect(await run(`T.key('ArrowRight')`)).toBe(0);
    await motion("no-preference");
    await run(`window.DECK.show(0)`);
    expect(await run(`(window.DECK.show(2), document.getAnimations().length)`)).toBe(0);
    await run(`(window.DECK.show(0), T.key('ArrowRight'))`);
    await run(`T.key('Escape')`);
    const shown = `${overviewSlides}.map(s => [...s.querySelectorAll('.b')].filter(n => n.checkVisibility()).map(n => n.innerText.replace(/\\s/g, '')).filter(Boolean))[1]`;
    expect(await run(shown)).toEqual(["只在后一页", "变成文字了"]);
  });
});
