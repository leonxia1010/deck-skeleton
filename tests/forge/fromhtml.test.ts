import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { stamp } from "../../src/deck/html.ts";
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
  movesDeck,
  oldDeck,
  SECRETS,
  strayDeck,
  STRAYS,
  WORDS,
} from "./olddeck.ts";

const LANGS = [ZH, EN],
  MINUTES = 300_000;
const OFF = skipping("fromhtml.test.ts", { convert: hasChrome() ? "" : "没有 Chrome" });

const forge = (cwd: string, ...args: string[]): Done =>
  spawn([process.execPath, FORGE_CLI, ...args], cwd);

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
