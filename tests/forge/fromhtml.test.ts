import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { stamp } from "../../src/deck/html.ts";
import { readPng } from "../../src/forge/png.ts";
import type { Told } from "../../src/forge/old/convert.ts";
import {
  type Deck,
  type Done,
  EN,
  hasChrome,
  locate,
  newDeck,
  skipping,
  spawn,
  tempDir,
  until,
  ZH,
} from "../harness.ts";
import { FORGE_CLI, type Raw } from "../roundtrip.ts";
import {
  LOOKS,
  looksDeck,
  lostDeck,
  movesDeck,
  oldDeck,
  paintedDeck,
  SECRETS,
  STEPS,
  stepsDeck,
  strayDeck,
  STRAYS,
  UNLIKE,
  unlikeDeck,
  WORDS,
} from "./olddeck.ts";

const LANGS = [ZH, EN],
  MINUTES = 300_000;
const OFF = skipping("fromhtml.test.ts", { convert: hasChrome() ? "" : "没有 Chrome" });

const forge = (cwd: string, ...args: string[]): Done =>
  spawn([process.execPath, FORGE_CLI, ...args], cwd, process.env, MINUTES);

type Made = { dir: string; said: string; pages: Told[] };

function converted(old: Deck): Made {
  const dir = join(tempDir("from-html-"), "新稿子"),
    { code, out, err } = forge(old.tmp, "new", dir, "--from", old.dir, "--json");
  if (code !== 0) throw new Error(`退出码 ${code}\n${err}`);
  const lines = out
    .trim()
    .split("\n")
    .map(line => JSON.parse(line) as Told);
  return { dir, said: err, pages: lines.filter(line => line.page) };
}

function hashes(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(f => statSync(join(dir, f)).isFile())
      .toSorted()
      .map(f => [
        f,
        createHash("sha256")
          .update(readFileSync(join(dir, f)))
          .digest("hex"),
      ]),
  );
}

const json = (dir: string, file: string): Raw =>
  JSON.parse(readFileSync(join(dir, file), "utf8")) as Raw;
const page = (dir: string, name: string): any =>
  json(dir, `pages/${readdirSync(join(dir, "pages")).find(f => f.includes(`-${name}.`))!}`);
const flat = (blocks: Raw[]): Raw[] =>
  blocks.flatMap(b => [b, ...(b.group ? flat(b.group as Raw[]) : [])]);
const wordsIn = (b: Raw): string =>
  ((b.tbox ?? []) as Raw[])
    .flatMap(p => (p.runs as Raw[]).map(r => (r.text as string | undefined) ?? "#"))
    .join("");
const webs = (dir: string): string[] => {
  const at = join(dir, "assets", "web");
  return existsSync(at) ? readdirSync(at).filter(f => f.endsWith(".html")) : [];
};
const spoken = (html: string): string =>
  html
    .replace(/<(style|head)\b[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, "");

const like = (told: Told) => {
  expect(told).toMatchObject({ settled: true });
  expect(told.textOffPx).toBeLessThan(1);
  if (!told.charts.length) expect(told.pixelsAtRest).toBeLessThan(0.01);
};

describe.skipIf(!!OFF.convert)("各种画法的老稿子", () => {
  let old: Deck, made: Made, before: Record<string, string>;
  beforeAll(() => {
    old = looksDeck();
    before = hashes(old.dir);
    made = converted(old);
  }, MINUTES);
  afterAll(() => old[Symbol.asyncDispose]());

  test("每一页都和老稿子对得上，老稿子一个字节没动", () => {
    expect(made.pages.map(p => p.name)).toEqual(["film", "pseudo", "shapes", "caps"]);
    made.pages.forEach(like);
    expect(hashes(old.dir)).toEqual(before);
  });

  test("老稿子上看得见的字一句不少，用样式编的号也在", () => {
    const said = [
      ...["film", "pseudo", "shapes"].flatMap(name =>
        flat(page(made.dir, name)[ZH].blocks).map(wordsIn),
      ),
      ...webs(made.dir).map(f => spoken(readFileSync(join(made.dir, "assets/web", f), "utf8"))),
    ];
    for (const words of [...LOOKS.film, ...LOOKS.pseudo, ...LOOKS.shapes, "第 1 步", "第 2 步"])
      expect(said).toContain(words);
  });

  test("只有录像和带滤镜的那一处是网页块，每个网页块里只有它自己", () => {
    expect(made.pages.map(p => p.web.map(w => w.id))).toEqual([["video"], [], ["soft"], ["glass"]]);
    const text = (id: string) => readFileSync(join(made.dir, `assets/web/${id}.html`), "utf8");
    expect(spoken(text("film-video"))).toBe("");
    expect(text("film-video")).toContain('<video src="../film.webm"');
    expect(existsSync(join(made.dir, "assets/film.webm"))).toBe(true);
    expect(spoken(text("shapes-soft"))).toBe(LOOKS.shapes[1]!);
    for (const file of webs(made.dir))
      expect(text(file.slice(0, -5))).not.toMatch(/window\.DECK|id="(bar|ov|toast)"/);
  });

  test("用样式变成大写的字：能改的块里写成看到的样子，网页块里留着原来的字和样式", () => {
    const words = flat(page(made.dir, "caps")[ZH].blocks).map(wordsIn),
      glass = readFileSync(join(made.dir, "assets/web/caps-glass.html"), "utf8");
    expect(words).toEqual(expect.arrayContaining(LOOKS.caps.shown));
    for (const held of LOOKS.caps.held) expect(spoken(glass)).toContain(held.replace(/\s/g, ""));
    expect(glass).toContain("text-transform: uppercase");
  });

  test("渐变底、渐变字、曲线和切出来的形状都是能改的块，没有变成图片", () => {
    const blocks = flat(page(made.dir, "shapes")[ZH].blocks),
      by = (id: string) => blocks.find(b => b.id === id)!;
    expect(by("wash").fill).toMatch(/^#204080,.*#F0F4FF@/);
    expect((by("big") as any).tbox[0].runs[0].color).toMatch(/^#C03060,.*#3060C0@/);
    expect(by("curve")).toMatchObject({
      path: expect.any(String),
      stroke: expect.stringContaining("#C03060"),
    });
    expect(by("tag")).toMatchObject({ path: expect.any(String) });
    expect(blocks.filter(b => b.image)).toEqual([]);
  });
});

describe.skipIf(!!OFF.convert)("会动的老稿子", () => {
  let old: Deck, made: Made;
  beforeAll(() => {
    old = movesDeck();
    made = converted(old);
  }, MINUTES);
  afterAll(() => old[Symbol.asyncDispose]());

  test("动起来、鼠标放上去、停下来都和老稿子对得上，搬不了的只留它自己做网页块", () => {
    for (const told of made.pages) {
      like(told);
      for (const share of [
        ...Object.values(told.pixelsMoving),
        ...Object.values(told.pixelsHovering),
      ])
        expect(share).toBeLessThan(0.01);
    }
    expect(made.pages.map(p => p.web.map(w => w.id))).toEqual([[], [], ["wide"], [], [], ["wide"]]);
    expect(made.said).toContain("看不见的字「谁也看不见的一句」没搬");
    const words = flat(page(made.dir, "moves")[ZH].blocks).map(wordsIn);
    expect(words).toEqual(expect.arrayContaining(["86%", "落下来", "一个字一个字出来的一句话"]));
  });

  test(
    "拼出来的网页上，数字真的从小数到大，鼠标放上去整块一起变",
    async () => {
      expect(forge(made.dir, "build")).toMatchObject({ code: 0 });
      const chrome = Chrome.within(tempDir("from-html-look-"));
      try {
        const tab = await openPage(chrome),
          at = asUri(join(made.dir, "index.html")),
          ask = (expression: string) => evaluate(chrome, tab, expression) as Promise<any>;
        const shown = (id: string) =>
          `document.querySelector('.slide[lang="${ZH}"] [data-id="${id}"]')`;
        await chrome.call(
          "Emulation.setEmulatedMedia",
          { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
          tab,
        );
        await chrome.call("Page.navigate", { url: `${at}#2` }, tab);
        await until("第 2 页出来", () => ask(`!!${shown("more")}?.getClientRects().length`));
        await ask(
          `window.counted = []; (function note() { const n = ${shown("count")}; if (n?.getClientRects().length) counted.push(n.textContent.trim()); requestAnimationFrame(note); })()`,
        );
        for (const type of ["keyDown", "keyUp"])
          await chrome.call(
            "Input.dispatchKeyEvent",
            { type, key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
            tab,
          );
        await until("数字数到头", () => ask(`counted.length > 60 && counted.at(-1) === "86%"`));
        const steps = (await ask("[...new Set(counted)]")) as string[];
        expect(steps.length).toBeGreaterThan(2);
        const look = () => ask(`Number(getComputedStyle(${shown("more")}).opacity)`);
        await chrome.call("Page.navigate", { url: `${at}#2` }, tab);
        await until("翻到第 2 页", () => ask(`!!${shown("more")}?.getClientRects().length`));
        expect(await look()).toBeCloseTo(0.4);
        const [x, y] = await ask(
          `(() => { const { left, top, width } = ${shown("link")}.getBoundingClientRect(); return [left + width * 0.9, top + 10]; })()`,
        );
        await chrome.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, tab);
        await until("那句话变清楚", async () => (await look()) === 1);
      } finally {
        await chrome.close();
      }
    },
    MINUTES,
  );
});

const marks = (old: Deck) => {
  const floor = WORDS[ZH]!.ours,
    at = locate(stamp(old.page("cost").match(/<section[\s\S]*?<\/section>/)![0]), {
      text: floor,
    }).at,
    say = (id: string, text: string) => ({
      id,
      lang: ZH,
      msgs: [{ by: "小王", ts: "2026-12-01T10:00:00Z", text }],
    });
  return {
    v: 2,
    deck: "",
    pages: {
      cost: { marks: [{ ...say("m1", "这个数再核一下"), kind: "el", quote: floor, at }] },
      gone: { marks: [{ ...say("m2", "整页重做"), kind: "page", quote: "" }] },
    },
    all: [],
    choices: {},
  };
};

describe.skipIf(!!OFF.convert)("两种语言、几个版本的老稿子", () => {
  let old: Deck, made: Made;
  beforeAll(() => {
    old = oldDeck();
    old.write("review/comments.json", JSON.stringify(marks(old)));
    made = converted(old);
  }, MINUTES);
  afterAll(() => old[Symbol.asyncDispose]());

  test("页名、顺序、隐藏和给谁看都照旧，母版只有一份", () => {
    const files = readdirSync(join(made.dir, "pages")).toSorted();
    expect(files).toEqual([
      "01-cover.forge",
      "02-cost.forge",
      "03-chart.forge",
      "04-ours.forge",
      "05-spare.forge",
    ]);
    const said = files.map(f => json(made.dir, `pages/${f}`));
    expect(said.map(p => p.hidden ?? false)).toEqual([false, false, false, false, true]);
    expect(said.map(p => p.for ?? null)).toEqual([null, null, null, ["internal"], null]);
    expect(said.map(p => p.master ?? true)).toEqual([false, true, true, true, true]);
    const { master } = json(made.dir, "deck.forge") as any;
    for (const lang of LANGS)
      expect(master[lang].map((b: Raw) => b.image ?? wordsIn(b))).toEqual([
        "assets/mark.svg",
        WORDS[lang]!.line,
        "#",
      ]);
    made.pages.forEach(like);
  });

  test("只给自己人的字和讲稿还标着只给自己人，发给客户的网页里一句都没有", () => {
    for (const lang of LANGS) {
      const { sentence, secret, theirs, ours, plain, aside } = WORDS[lang]!,
        { blocks, notes } = page(made.dir, "cost")[lang],
        read = (who: string) =>
          (blocks as Raw[]).filter(b => !b.for || (b.for as string[]).includes(who)).map(wordsIn);
      expect(read("internal")).toEqual(expect.arrayContaining([sentence + secret, ours]));
      expect(read("external")).toEqual(expect.arrayContaining([sentence, theirs]));
      expect(notes).toEqual([{ text: plain }, { text: aside, for: ["internal"] }]);
    }
    const { code, err } = forge(made.dir, "build", "--version", "external");
    expect({ code, err }).toMatchObject({ code: 0 });
    const web = readFileSync(join(made.dir, "store-plan.html"), "utf8");
    for (const secret of SECRETS) expect(web).not.toContain(secret);
  });

  test("图表还是数字；批注跟到了新的那一块，搬不了的说了是哪一条", () => {
    const chart = flat(page(made.dir, "chart")[ZH].blocks).find(b => b.chart) as any;
    expect(chart.chart.data.table.slice(1).map((row: Raw) => row.tr)).toEqual([
      ["甲", 10],
      ["乙", 20],
    ]);
    const { pages } = json(made.dir, "review/comments.json") as any,
      floor = page(made.dir, "cost")[ZH].blocks.find((b: Raw) => wordsIn(b) === WORDS[ZH]!.ours);
    expect(pages.cost.marks).toMatchObject([{ id: "m1", kind: "el", at: { e: floor.id } }]);
    expect(made.said).toContain("批注「整页重做」没搬");
  });
});

describe.skipIf(!!OFF.convert)("老稿子引了文件夹外面的图", () => {
  let old: Deck, made: Made;
  beforeAll(() => {
    old = strayDeck();
    made = converted(old);
  }, MINUTES);
  afterAll(() => old[Symbol.asyncDispose]());

  test("外面的图一张都没进新稿子，用链接指出去的也没有；清单里逐条写了没搬，页上别的都在", () => {
    const files = Object.values(hashes(made.dir));
    for (const secret of STRAYS.secrets)
      expect(files).not.toContain(createHash("sha256").update(secret).digest("hex"));
    for (const ref of STRAYS.refs) expect(made.said).toContain(`${ref} 在老稿子的文件夹外面，没搬`);
    const text = readdirSync(made.dir, { recursive: true, encoding: "utf8" })
      .filter(f => /\.(forge|html|css|json)$/.test(f))
      .map(f => readFileSync(join(made.dir, f), "utf8"))
      .join("\n");
    for (const secret of STRAYS.secrets) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(Buffer.from(secret).toString("base64").slice(0, 60));
    }
    const { blocks } = page(made.dir, "stray")[ZH];
    expect(flat(blocks).filter(b => b.image)).toMatchObject([{ image: "assets/mark.svg" }]);
    expect(flat(blocks).map(wordsIn)).toContain(STRAYS.words[0]!);
    const held = readFileSync(join(made.dir, "assets/web/stray-glass.html"), "utf8");
    expect(spoken(held)).toBe(STRAYS.words[1]!);
    made.pages.forEach(like);
  });
});

type Tab = {
  ask: (expression: string) => Promise<any>;
  open: (page: number, lang: string) => Promise<void>;
  press: () => Promise<void>;
  dots: (at: number, points: readonly (readonly [number, number])[]) => Promise<Dot[]>;
};
type Seen = { page: number; seen: string[] };
const PAGES = { open: 1, rest: 2, focus: 3, list: 4, count: 5, room: 6, tour: 7 },
  LOOK = `(words => {
  const slide = [...document.querySelectorAll("#stage > .slide")].find(s => s.getClientRects().length);
  slide.getAnimations({ subtree: true }).forEach(a => a.finish());
  const clear = el => {
    let all = 1;
    for (let up = el; up; up = up.parentElement) all *= Number(getComputedStyle(up).opacity);
    return getComputedStyle(el).visibility === "visible" && all > 0.1;
  };
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT),
    said = [];
  while (walker.nextNode()) if (clear(walker.currentNode.parentElement)) said.push(walker.currentNode.textContent.trim());
  const pictures = [...slide.querySelectorAll('.body img, [data-id="img"]')].filter(clear);
  return {
    page: DECK.current().index + 1,
    seen: [...words.filter(word => said.includes(word)), ...(pictures.length ? ["图"] : [])],
  };
})`;

const shownIn = async (file: string, job: (tab: Tab) => Promise<void>): Promise<void> => {
  const chrome = Chrome.within(tempDir("from-html-steps-"));
  try {
    const tab = await openPage(chrome),
      ask = (expression: string) => evaluate(chrome, tab, expression) as Promise<any>;
    await chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
      tab,
    );
    await chrome.call("Page.navigate", { url: asUri(file) }, tab);
    await until("网页打开", () => ask("!!globalThis.DECK?.current?.()"));
    await job({
      ask,
      open: async (page, lang) => {
        await ask(`location.hash = "#${page}/${lang}"`);
        await until("翻到这一页", () =>
          ask(
            `DECK.current().index === ${page - 1} && DECK.current().el.lang === "${lang}" && DECK.current().el.getClientRects().length > 0`,
          ),
        );
      },
      press: async () => {
        for (const type of ["keyDown", "keyUp"])
          await chrome.call(
            "Input.dispatchKeyEvent",
            { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
            tab,
          );
        await ask("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
      },
      dots: async (at, points) => {
        const [left, top, k, across] = (await ask(
          `DECK.current().el.getAnimations({ subtree: true }).forEach(a => ${at === Infinity ? "a.finish()" : `{ a.pause(); a.currentTime = ${at}; }`}), (r => [r.left, r.top, r.width / 1920, innerWidth])(DECK.current().el.getBoundingClientRect())`,
        )) as [number, number, number, number];
        const { data } = await chrome.call("Page.captureScreenshot", { format: "png" }, tab),
          { width, rgb } = readPng(Buffer.from(data as string, "base64"));
        return points.map(([x, y]): Dot => {
          const [u, v] = [left + x * k, top + y * k].map(p => Math.round((p * width) / across));
          return [...rgb.subarray((v! * width + u!) * 3).subarray(0, 3)] as Dot;
        });
      },
    });
  } finally {
    await chrome.close();
  }
};
type Dot = [r: number, g: number, b: number];
const INSIDE = [400, 700] as const,
  OUTSIDE = [
    [1300, 600],
    [600, 900],
  ] as const;
const light = ([r, g, b]: Dot) => r + g + b;

async function dimmed({ press, dots }: Tab): Promise<{ inside: number[]; outside: Dot[][] }> {
  const inside: number[] = [],
    outside: Dot[][] = [];
  const note = async (at: number) => {
    const [first, ...others] = await dots(at, [INSIDE, ...OUTSIDE]);
    inside.push(light(first!));
    outside.push(others);
  };
  await note(Infinity);
  for (let n = 0; n < 3; n++) {
    await press();
    for (const at of [80, 450, Infinity]) await note(at);
  }
  return { inside, outside };
}

describe.skipIf(!!OFF.convert)("按一下出来一点的老稿子", () => {
  let old: Deck, made: Made;
  beforeAll(() => {
    old = stepsDeck();
    made = converted(old);
  }, MINUTES);
  afterAll(() => old[Symbol.asyncDispose]());

  const walked = async (tab: Tab, page: number, lang: string): Promise<Seen[]> => {
    const words = JSON.stringify(Object.values(STEPS[lang]!)),
      out: Seen[] = [];
    await tab.open(page, lang);
    for (let n = 0; n < 9; n++) {
      const look = (await tab.ask(`${LOOK}(${words})`)) as Seen;
      out.push(look.page === page ? look : { ...look, seen: [] });
      if (look.page !== page) break;
      await tab.press();
    }
    return out;
  };

  test("每一页按几下和老稿子一样多，停下来、动到一半、按到一半都和老稿子对得上", () => {
    for (const told of made.pages) {
      like(told);
      expect(told.notes).toEqual([]);
      for (const share of Object.values(told.pixelsMoving)) expect(share).toBeLessThan(0.001);
    }
    for (const lang of LANGS)
      expect(made.pages.filter(p => p.lang === lang).map(p => p.steps)).toEqual([
        4, 0, 3, 3, 2, 3, 3,
      ]);
    const focus = made.pages.find(p => p.name === "focus")!;
    expect(Object.keys(focus.pixelsMoving)).toEqual(
      expect.arrayContaining(["0+rest", "1+rest", "2+rest", "3+480"]),
    );
    expect(made.said).toMatch(/第 1 页：.*分 4 下出来/);
    expect(made.said).toMatch(/第 2 页：(?!.*下出来)/);
  });

  test("一步一步出来的字和图都在新稿子里，写着第几下、怎么出来", () => {
    for (const lang of LANGS) {
      const of = (name: string) =>
          (page(made.dir, name)[lang].blocks as Raw[])
            .filter(b => b.step)
            .map(b => [b.step, b.enter, b.image ?? flat([b]).map(wordsIn).join("")]),
        w = STEPS[lang]!;
      expect(of("open")).toEqual([
        [1, "fade", w.first],
        [2, "fade", "assets/mark.svg"],
        [2, "fade", w.beside],
        [3, "fade", w.panel],
        [4, "zoom", w.pop],
      ]);
      expect(of("focus").map(([step, , said]) => [step, said])).toEqual([
        [1, w.near],
        [2, w.middle],
        [3, w.far],
      ]);
      expect(of("list").map(([step, , said]) => [step, said])).toEqual([
        [1, w.one],
        [2, w.two],
        [3, w.three],
      ]);
      const [, held] = page(made.dir, "count")[lang].blocks.filter((b: Raw) => b.html) as Raw[];
      expect(held).toMatchObject({ step: 2 });
      expect(spoken(readFileSync(join(made.dir, held!.html as string), "utf8"))).toBe(
        w.held!.replace(/\s/g, ""),
      );
    }
  });

  test(
    "放的时候按向右键：每一下出来的东西、出来的先后、按几下才翻页，新旧两版一样",
    async () => {
      old.runOk("build");
      expect(forge(made.dir, "build")).toMatchObject({ code: 0 });
      const names = ["open", "rest", "focus", "list"] as const,
        was: Seen[][] = [],
        now: Seen[][] = [];
      for (const [file, all] of [
        [join(old.dir, "index.html"), was],
        [join(made.dir, "index.html"), now],
      ] as const)
        await shownIn(file, async tab => {
          for (const lang of LANGS)
            for (const name of names) all.push(await walked(tab, PAGES[name], lang));
        });
      expect(now).toEqual(was);
      const w = STEPS[ZH]!;
      expect(now[0]!.map(one => one.seen)).toEqual([
        [],
        [w.first!],
        [w.first!, w.beside!, "图"],
        [w.first!, w.beside!, w.panel!, "图"],
        [w.first!, w.beside!, w.panel!, w.pop!, "图"],
        [],
      ]);
      expect(now.map(all => all.length)).toEqual([6, 2, 5, 5, 6, 2, 5, 5]);
    },
    MINUTES,
  );

  test(
    "放的时候：在一个框里打亮一处，只有框里变暗，框外从头到尾不变，按下一下、按到最后也不闪",
    async () => {
      expect(forge(made.dir, "build")).toMatchObject({ code: 0 });
      await shownIn(join(made.dir, "index.html"), async tab => {
        for (const name of ["room", "tour"] as const) {
          await tab.open(PAGES[name], ZH);
          const { inside, outside } = await dimmed(tab),
            [clear, , coming, lit] = inside as [number, number, number, number];
          for (const one of outside) expect(one).toEqual(outside[0]!);
          expect(lit).toBeLessThan(clear - 100);
          expect(coming).toBeLessThan(clear);
          expect(coming).toBeGreaterThan(lit);
          expect(inside[6]).toBe(lit);
          expect(inside[9]).toBe(clear);
        }
      });
    },
    MINUTES,
  );

  test(
    "放的时候：先出来的让暗、正在讲的打亮，按完都恢复；数字真的一路数上去；动画等到那一下才开始",
    async () => {
      expect(forge(made.dir, "build")).toMatchObject({ code: 0 });
      await shownIn(join(made.dir, "index.html"), async ({ ask, open, press }) => {
        const block = (id: string) => `DECK.current().el.querySelector('[data-id="${id}"]')`,
          shop = async (id: string) => {
            await ask(
              `DECK.current().el.getAnimations({ subtree: true }).forEach(a => a.finish())`,
            );
            return (await ask(
              `(cs => [Number(cs.opacity), cs.boxShadow !== "none"])(getComputedStyle(${block(id)}))`,
            )) as [number, boolean];
          };
        await open(PAGES.focus, ZH);
        await press();
        expect(await shop("shop")).toEqual([1, true]);
        await press();
        expect(await shop("shop")).toEqual([0.34, false]);
        expect(await shop("shop-2")).toEqual([1, true]);
        await press();
        for (const id of ["shop", "shop-2", "shop-3"]) expect(await shop(id)).toEqual([1, false]);

        await open(PAGES.open, ZH);
        const growing = () =>
          ask(
            `DECK.current().el.getAnimations({ subtree: true }).filter(a => /clip-path/.test(JSON.stringify(a.effect.getKeyframes().map(f => Object.keys(f).map(k => k.replace(/[A-Z]/g, c => "-" + c.toLowerCase())))))).length`,
          );
        await press();
        await press();
        expect(await growing()).toBe(0);
        await press();
        expect(await growing()).toBe(1);

        await open(PAGES.count, ZH);
        await ask(
          `window.counted = []; (function note() { const n = ${block("p")}; if (n && !n.closest(".fz-wait")) counted.push(n.textContent.replace(/\\u200b/g, "").trim()); requestAnimationFrame(note); })()`,
        );
        await press();
        const whole = `1,280 ${STEPS[ZH]!.shops}`;
        await until("数字数到头", () =>
          ask(`counted.length > 60 && counted.at(-1) === ${JSON.stringify(whole)}`),
        );
        const numbers = ((await ask("[...new Set(counted)]")) as string[]).map(said =>
          Number(said.split(" ")[0]!.replace(",", "")),
        );
        expect(numbers.length).toBeGreaterThan(4);
        expect(numbers.some(n => n > 100 && n < 1200)).toBe(true);
      });
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("画出来和老稿子不一样的几处", () => {
  test(
    "留作网页块，原因里说是底色、边线、图片、图形还是字，不带老稿子里的名字和内容",
    async () => {
      await using old = unlikeDeck();
      const [told] = converted(old).pages;
      like(told!);
      expect(told!.web.map(({ id, why }) => [id, why])).toEqual(
        ["底色", "边线", "图片", "图形", "字"].map((kind, k) => [
          UNLIKE[k]!,
          `${kind}画出来和老稿子不一样`,
        ]),
      );
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("打亮的那一处搬过来不对", () => {
  test(
    "宁可不打亮，也不把整页压暗；清单里说了是哪一处，字和先后都在",
    async () => {
      await using old = paintedDeck();
      const made = converted(old),
        [told] = made.pages,
        w = STEPS[ZH]!;
      expect(told!.notes.join("\n")).toMatch(/spot 在按到一半时的样子搬不过来/);
      expect(
        (page(made.dir, "painted")[ZH].blocks as Raw[])
          .filter(b => b.step)
          .map(b => [b.step, flat([b]).map(wordsIn).join("")]),
      ).toEqual([
        [1, w.near],
        [2, w.middle],
        [3, w.far],
      ]);
      expect(forge(made.dir, "build")).toMatchObject({ code: 0 });
      await shownIn(join(made.dir, "index.html"), async tab => {
        await tab.open(1, ZH);
        const { outside } = await dimmed(tab);
        for (const one of outside) expect(one).toEqual(outside[0]!);
      });
      await shownIn(join(made.dir, "index.html"), async tab => {
        await tab.open(1, ZH);
        await tab.press();
        await tab.press();
        await tab.dots(Infinity, []);
        expect(
          await tab.ask(
            `[...DECK.current().el.querySelectorAll('[data-step]')].map(b => Number(getComputedStyle(b).opacity))`,
          ),
        ).toEqual([0.34, 1, 1]);
      });
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("按一下才出来的字没搬成", () => {
  test(
    "停下来，说是哪一句，不留半份新稿子",
    async () => {
      await using old = lostDeck();
      const dir = join(tempDir("from-html-"), "新稿子"),
        { code, err } = forge(old.tmp, "new", dir, "--from", old.dir);
      expect(code).not.toBe(0);
      expect(err).toContain("少了字「写在标题标签里的一句」");
      expect(existsSync(dir)).toBe(false);
    },
    MINUTES,
  );
});

describe("转不了的老稿子", () => {
  test("骨架太老就停下，说是哪一版、要先升级，不留半份新稿子", () => {
    const old = newDeck({ langs: ZH }),
      dir = join(tempDir("from-html-"), "新稿子");
    old.write("skeleton/VERSION", "v0.4.1\n");
    const { code, err } = forge(old.tmp, "new", dir, "--from", old.dir);
    expect(code).not.toBe(0);
    expect(err).toContain("v0.4.1");
    expect(err).toContain("upgrade");
    expect(existsSync(dir)).toBe(false);
  });
});
