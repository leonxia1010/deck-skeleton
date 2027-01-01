import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stamp } from "../../src/deck/html.ts";
import type { Told } from "../../src/forge/old/convert.ts";
import { type Deck, hasChrome, locate, newDeck, skipping, spawn, tempDir, ZH } from "../harness.ts";
import { FORGE_CLI, type Raw } from "../roundtrip.ts";

const MINUTES = 300_000,
  OFF = skipping("oldversions.test.ts", { convert: hasChrome() ? "" : "没有 Chrome" }),
  LOWER = 7,
  OURS = ["internal"],
  THEIRS = ["external"];

const SAY = `<p class="say">两版都有的一句</p>`,
  GLASS = `<div class="glass">玻璃上的一句</div>`,
  NOTE = `<p class="x-note" data-for="internal">只给自己人的说明</p>`,
  LOOKS = `.flow{position:absolute;left:0;top:0;width:1600px;display:flex;flex-direction:column;gap:60px}
.body .flow p{margin:0;font-size:40px;line-height:60px}
.glass{width:500px;height:120px;background:#d0d4d8;font-size:40px;line-height:120px;filter:blur(1px)}`,
  lower = (px: number) => `.slide:not(:has(.x-note)) .flow{padding-top:${px}px}`;

type Page = { body: string; only?: string };

function deckOf(pages: Page[], css: string, config: Record<string, unknown> = {}): Deck {
  const deck = newDeck({ title: "两个版本", langs: ZH });
  deck.remove("pages");
  deck.setConfig(config);
  deck.write("theme.css", `${deck.read("theme.css")}\n${LOOKS}\n${css}\n`);
  for (const [k, { body, only }] of pages.entries())
    deck.write(
      `pages/0${k + 1}-page${k + 1}.html`,
      `${only ? `<!-- for: ${only} -->\n` : ""}<section class="slide" lang="${ZH}">\n<h2 class="ttl">第 ${k + 1} 张</h2>\n<div class="body"><div class="flow">${body}</div></div>\n</section>\n`,
    );
  return deck;
}

type Made = { dir: string; said: string; told: Told[]; pages: Raw[][]; master: Raw[] };

const forge = (cwd: string, ...args: string[]) =>
  spawn([process.execPath, FORGE_CLI, ...args], cwd, process.env, MINUTES);
const json = (...path: string[]): any => JSON.parse(readFileSync(join(...path), "utf8"));

function converted(old: Deck): Made {
  const dir = join(tempDir("from-html-"), "新稿子"),
    { code, out, err } = forge(old.tmp, "new", dir, "--from", old.dir, "--json");
  if (code !== 0) throw new Error(`退出码 ${code}\n${err}`);
  return {
    dir,
    said: err,
    told: out
      .trim()
      .split("\n")
      .map(line => JSON.parse(line) as Told)
      .filter(line => line.page),
    pages: readdirSync(join(dir, "pages"))
      .toSorted()
      .map(file => json(dir, "pages", file)[ZH].blocks as Raw[]),
    master: (json(dir, "deck.forge").master?.[ZH] ?? []) as Raw[],
  };
}

const flat = (blocks: Raw[]): Raw[] =>
    blocks.flatMap(block => [block, ...(block.group ? flat(block.group as Raw[]) : [])]),
  runsIn = (block: Raw): Raw[] => ((block.tbox ?? []) as Raw[]).flatMap(para => para.runs as Raw[]),
  wordsIn = (block: Raw): string =>
    runsIn(block)
      .map(run => (run.text as string | undefined) ?? "#")
      .join(""),
  saying = (blocks: Raw[], words: string) => flat(blocks).filter(block => wordsIn(block) === words),
  readBy = (made: Made, audience: string): Told =>
    made.told.find(one => one.audience === audience)!,
  numbersOf = ({ pixelsAtRest, textOffPx, settled, steps }: Told) => ({
    pixelsAtRest,
    textOffPx,
    settled,
    steps,
  });

describe.skipIf(!!OFF.convert)("两个版本都有的内容，新稿子里只有一块", () => {
  test(
    "对内版多一句说明，把别的挤开几个像素：别的照对外版的位置各一块，说明单独一块只给自己人",
    async () => {
      await using old = deckOf([{ body: SAY + GLASS + NOTE }], lower(LOWER));
      await using bare = deckOf([{ body: SAY + GLASS }], lower(LOWER));
      const made = converted(old),
        plain = converted(bare),
        [blocks] = made.pages as [Raw[]];
      expect(blocks.filter(block => block.for).map(block => [wordsIn(block), block.for])).toEqual([
        ["只给自己人的说明", OURS],
      ]);
      expect(blocks.filter(block => !block.for)).toEqual(plain.pages[0]!);
      expect(blocks.filter(block => block.html)).toHaveLength(1);
      expect(numbersOf(readBy(made, "external"))).toEqual(numbersOf(plain.told[0]!));
      expect(readBy(made, "internal")).toMatchObject({
        layoutOf: "external",
        movedPx: LOWER,
        settled: true,
      });
      expect(readBy(made, "internal").pixelsAtRest).toBeLessThan(0.001);
      expect(made.said).toContain(
        `这一页照「对外」版的位置放。两版都有的内容，和「对内」版原来的位置最多差 ${LOWER.toFixed(1)} px`,
      );
      expect(forge(made.dir, "build", "--version", "external")).toMatchObject({ code: 0 });
      const sent = readdirSync(made.dir).filter(file => file.endsWith(".html"));
      for (const file of sent.filter(name => name !== "index.html"))
        expect(readFileSync(join(made.dir, file), "utf8")).not.toContain("只给自己人的说明");
    },
    MINUTES,
  );

  test(
    "中间有一页只给自己人，后面两版的页码不一样：页码还是一块，没有一块标着只给谁",
    async () => {
      await using old = deckOf(
        [{ body: SAY }, { body: SAY, only: "internal" }, { body: SAY }, { body: SAY }],
        `.slide .pgno{left:1700px;right:auto;width:auto;font:40px/50px Georgia}`,
        { pageNumber: true },
      );
      const { pages, master, said } = converted(old);
      for (const blocks of [master, ...pages]) {
        expect(flat(blocks).filter(block => block.for)).toEqual([]);
        expect(
          flat(blocks).filter(block => runsIn(block).some(run => run.field === "page")).length,
        ).toBeLessThanOrEqual(1);
      }
      expect(said).not.toContain("版的位置放");
    },
    MINUTES,
  );

  test.each([
    ["带阴影", "text-shadow:3px 3px 0 #c00", "页码的字带阴影没搬"],
    ["带描边", "-webkit-text-stroke:3px #c00", "页码字画出来和老稿子不一样"],
  ])(
    "两版的页码不一样，页码又%s、原生画不出来：页码还是会自己编号的一块，不写死成网页块，清单里写着",
    async (_, look, told) => {
      await using old = deckOf(
        [{ body: SAY }, { body: SAY, only: "internal" }, { body: SAY }],
        `.slide .pgno{left:1700px;right:auto;width:auto;font:40px/50px Georgia;${look}}`,
        { pageNumber: true },
      );
      const { pages, master, said } = converted(old),
        all = [master, ...pages].flatMap(flat);
      expect(all.filter(block => block.html || block.for)).toEqual([]);
      expect(
        all.filter(block => runsIn(block).some(run => run.field === "page")).length,
      ).toBeGreaterThan(0);
      expect(said).toContain(`${told}：页码要跟着页数变，不留作网页块`);
    },
    MINUTES,
  );

  test(
    "多出来的说明会盖住照对外版放的字：这一页还是一版一套，清单里写着为什么",
    async () => {
      await using old = deckOf(
        [{ body: SAY + NOTE }],
        `${lower(90)}\n.body .flow .x-note{position:absolute;left:0;top:100px}`,
      );
      const made = converted(old);
      expect(saying(made.pages[0]!, "两版都有的一句").map(block => block.for)).toEqual(
        expect.arrayContaining([OURS, THEIRS]),
      );
      expect(made.said).toMatch(
        /第 1 页：[\s\S]*这一页还是每个版本各有一套块，一样的字要每套都改。「对内」版多出来的 x-note 会盖住两版都有的内容/,
      );
      expect(readBy(made, "internal")).toMatchObject({ layoutOf: "internal", movedPx: 0 });
    },
    MINUTES,
  );

  test(
    "一句话里两版的字不一样：这一句还是两块，旁边一样的那句一块",
    async () => {
      await using old = deckOf(
        [
          {
            body: `${SAY}<p>报价<b class="x-note" data-for="internal">三百</b><b data-for="external">四百</b></p><p>投入四百二十万<span data-for="internal">，内部算三百九十万</span></p>`,
          },
        ],
        lower(LOWER),
      );
      const [blocks] = converted(old).pages as [Raw[]];
      expect(saying(blocks, "报价三百").map(block => block.for)).toEqual([OURS]);
      expect(saying(blocks, "报价四百").map(block => block.for)).toEqual([THEIRS]);
      expect(saying(blocks, "投入四百二十万，内部算三百九十万").map(b => b.for)).toEqual([OURS]);
      expect(saying(blocks, "投入四百二十万").map(block => block.for)).toEqual([THEIRS]);
      expect(saying(blocks, "两版都有的一句").map(block => block.for)).toEqual([undefined]);
    },
    MINUTES,
  );

  test(
    "一组里只有一句是只给自己人的：还是一组，只有那一句标着；鼠标效果指的都是留下来的块",
    async () => {
      await using old = deckOf(
        [
          {
            body: `<div class="card" data-ppt="group"><p class="tip">放上来变色</p><p>组里的一句</p>${NOTE}</div>`,
          },
        ],
        `${lower(LOWER)}\n.card{position:relative;width:800px;height:400px;background:#e8ecf0}.card .x-note{position:absolute;left:0;bottom:60px}.card:hover .tip{color:#c03060}`,
      );
      const { dir, pages } = converted(old),
        [blocks] = pages as [Raw[]],
        ids = new Set(flat(blocks).map(block => block.id)),
        css = readFileSync(join(dir, "assets/web/page1.css"), "utf8"),
        pointed = [...css.matchAll(/data-id="([^"]+)"/g)].map(m => m[1]);
      expect(blocks.filter(block => block.group)).toHaveLength(1);
      expect(flat(blocks).filter(block => block.for)).toEqual(saying(blocks, "只给自己人的说明"));
      expect(saying(blocks, "只给自己人的说明").map(block => block.for)).toEqual([OURS]);
      expect(pointed.length).toBeGreaterThan(0);
      for (const id of pointed) expect(ids).toContain(id);
    },
    MINUTES,
  );

  test(
    "对外版里整张卡是网页块、对内版里不是：卡还是一块，多出来的说明放在它上面",
    async () => {
      await using old = deckOf(
        [{ body: `<div class="card"><p>卡里的一句</p>${NOTE}</div>` }],
        `.slide:not(:has(.x-note)) .card{filter:blur(1px)}\n.card{position:relative;width:800px;height:400px;background:#e8ecf0}.card .x-note{position:absolute;left:40px;bottom:60px}`,
      );
      const [blocks] = converted(old).pages as [Raw[]];
      expect(blocks.filter(block => block.html).map(block => block.for)).toEqual([undefined]);
      expect(flat(blocks).filter(block => block.for)).toEqual(saying(blocks, "只给自己人的说明"));
      expect(blocks.at(-1)).toMatchObject({ for: OURS });
      expect(saying(blocks, "卡里的一句")).toEqual([]);
    },
    MINUTES,
  );

  test(
    "批注写在两版都有的字和网页块上：跟到合成的那一块，不掉到整页上",
    async () => {
      await using old = deckOf([{ body: SAY + GLASS + NOTE }], lower(LOWER));
      const section = stamp(old.page("page1").match(/<section[\s\S]*?<\/section>/)![0]),
        mark = (id: string, quote: string) => ({
          id,
          lang: ZH,
          msgs: [{ by: "小王", ts: "2026-12-01T10:00:00Z", text: "这里再看一下" }],
          kind: "el",
          quote,
          at: locate(section, { text: quote }).at,
        });
      old.write(
        "review/comments.json",
        JSON.stringify({
          v: 2,
          deck: "",
          pages: {
            page1: {
              marks: [
                mark("m1", "两版都有的一句"),
                mark("m2", "玻璃上的一句"),
                mark("m3", "只给自己人的说明"),
              ],
            },
          },
          all: [],
          choices: {},
        }),
      );
      const { dir, pages, said } = converted(old),
        [blocks] = pages as [Raw[]],
        [say] = saying(blocks, "两版都有的一句"),
        [note] = saying(blocks, "只给自己人的说明"),
        glass = blocks.filter(block => block.html);
      expect(saying(blocks, "两版都有的一句")).toHaveLength(1);
      expect(glass).toHaveLength(1);
      expect(json(dir, "review/comments.json").pages.page1.marks).toMatchObject([
        { id: "m1", kind: "el", at: { e: say!.id } },
        { id: "m2", kind: "el", at: { e: glass[0]!.id } },
        { id: "m3", kind: "el", at: { e: note!.id } },
      ]);
      expect(said).not.toContain("挂在了整页上");
    },
    MINUTES,
  );

  test(
    "三种版本，一句说明给其中两种看：说明也只有一块，标着这两种",
    async () => {
      await using old = deckOf(
        [{ body: SAY + NOTE.replace(`"internal"`, `"internal board"`) }],
        lower(LOWER),
        {
          versions: {
            internal: { name: { zh: "对内" }, audience: "internal", notes: "internal" },
            external: { name: { zh: "对外" }, audience: "external", notes: false },
            board: { name: { zh: "董事会" }, audience: "board", notes: false },
          },
        },
      );
      const made = converted(old),
        [blocks] = made.pages as [Raw[]],
        [note, ...more] = saying(blocks, "只给自己人的说明");
      expect(more).toEqual([]);
      expect((note!.for as string[]).toSorted()).toEqual(["board", "internal"]);
      expect(saying(blocks, "两版都有的一句").map(block => block.for)).toEqual([undefined]);
      expect(existsSync(join(made.dir, "index.html"))).toBe(true);
    },
    MINUTES,
  );
});
