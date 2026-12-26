import { beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Raw } from "../../src/forge/deck.ts";
import { offPage, tooFar, turnedBox } from "../../src/forge/offpage.ts";
import { hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { readPptx } from "../pptx.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const SECRET = "PARKEDWORD", IN_GROUP = "PARKEDMEMBER", IN_LAYOUT = "PARKEDLAYOUT", ON_PAGE = "ONTHEPAGE";
const PARKED_FILL = "AB12CD", PICTURE_FILL = "13579b";
const svg = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#${fill}"/></svg>`;
const DECK = { schema: "deck.v1", width: 960, height: 540, langs: ["zh"], layouts: { plain: { zh: [{ id: "lay", tbox: IN_LAYOUT, bbox: [100, -60, 200, 40] }] } } };
const BLOCKS: Raw[] = [
  { id: "seen", tbox: ON_PAGE, bbox: [56, 52, 600, 40] },
  { id: "word", tbox: SECRET, bbox: [1000, 100, 300, 40], step: 1 },
  { id: "spare", image: "assets/spare.svg", bbox: [-300, 200, 200, 160] },
  { id: "pair", group: [{ id: "pair-a", tbox: IN_GROUP, bbox: [100, 600, 200, 30] }, { id: "pair-b", rect: "", bbox: [100, 640, 200, 30], fill: `#${PARKED_FILL}` }] },
];

function deck(blocks: readonly Raw[] = BLOCKS): string {
  const dir = tempDir("forge-off-");
  const files: Record<string, string> = {
    "deck.json": JSON.stringify({ title: "试稿" }), "deck.forge": JSON.stringify(DECK), "assets/spare.svg": svg(PICTURE_FILL),
    "pages/01-plan.forge": JSON.stringify({ layout: "plain", zh: { blocks, notes: [{ text: "先说结论。" }] } }),
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
function forge(dir: string, ...args: string[]): string {
  const done = spawn([process.execPath, CLI, args[0]!, dir, ...args.slice(1)], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}
const mentions = (text: string) => [SECRET, IN_GROUP, IN_LAYOUT, PARKED_FILL, PICTURE_FILL, Buffer.from(svg(PICTURE_FILL)).toString("base64"), "data-off="].filter(word => text.toLowerCase().includes(word.toLowerCase()));

describe("一块算不算在页面外面", () => {
  const PAGE = [960, 540] as const;
  test.each([
    ["整个在右边", [961, 0, 100, 100], true],
    ["左边正好贴着页面右边线", [960, 0, 100, 100], true],
    ["伸进页面一点点", [959, 0, 100, 100], false],
    ["整个在左上角外面", [-200, -200, 100, 100], true],
    ["比页面大，把页面整个盖住", [-100, -100, 1200, 800], false],
    ["一条竖线正好压在页面右边线上", [960, 0, 0, 540], false],
    ["一条竖线在右边线外面", [980, 0, 0, 540], true],
  ] as const)("%s", (_, box, off) => expect(offPage(box, PAGE)).toBe(off));

  test("转过的块按转完占的地方算：平放时在外面，转 90 度就伸进页面", () => {
    const box = [970, 0, 40, 400] as const;
    expect([offPage(turnedBox(box), PAGE), offPage(turnedBox(box, 90), PAGE)]).toEqual([true, false]);
  });
  test("最远放到离页面一整页的地方", () => {
    expect([[1920, 0, 50, 50], [1921, 0, 50, 50], [-1010, 0, 50, 50], [-1011, 0, 50, 50], [0, 1080, 50, 50], [0, -591, 50, 50]].map(box => tooFar(box as unknown as [number, number, number, number], PAGE))).toEqual([false, true, false, true, false, true]);
  });
});

describe("放在页面外面的块出现在哪些文件里", () => {
  let dir: string;
  beforeAll(() => {
    dir = deck();
  });

  test.each([[["--final"]], [["--with-notes"]], [["--version", "internal"]]])("网页 build %p 里一个字、一张图都没有", args => {
    const before = readdirSync(dir), out = forge(dir, "build", ...args);
    const made = /已拼好 (\S+\.html)/.exec(out)![1]!, html = readFileSync(join(dir, made), "utf8");
    expect(before).not.toContain(made);
    expect(html).toContain(ON_PAGE);
    expect(mentions(html)).toEqual([]);
  });

  const made = (out: string) => /已转好 (.+\.pptx)：/.exec(out)![1]!;
  const shapesIn = (path: string) => Object.fromEntries(readPptx(path).slides[0]!.shapes.map(({ name, x, y, w, h }) => [name, [x, y, w, h]]));

  test("对外的 PPTX 整个压缩包里都没有", () => {
    const path = made(forge(dir, "pptx"));
    const whole = Object.entries(unzipSync(readFileSync(path))).map(([name, data]) => name + strFromU8(data, true)).join("\n");
    expect(whole).toContain(ON_PAGE);
    expect(mentions(whole)).toEqual([]);
    expect(Object.keys(shapesIn(path))).toEqual(["seen"]);
  });

  test.each([[["--version", "internal"]], [["--with-notes"]]])("带讲稿的 PPTX %p 里还在页面外同样的位置，不占一次点击，也不报超出画布", args => {
    const out = forge(dir, "pptx", ...args), path = made(out), shapes = shapesIn(path), slide = strFromU8(unzipSync(readFileSync(path))["ppt/slides/slide1.xml"]!);
    expect(basename(path)).toMatch(/internal|with-notes/);
    expect(shapes).toMatchObject({ seen: [56, 52, 600, 40], word: [1000, 100, 300, 40], spare: [-300, 200, 200, 160], "pair-a": [100, 600, 200, 30], "pair-b": [100, 640, 200, 30] });
    expect(slide).toContain(SECRET);
    expect(slide).not.toContain("<p:timing");
    expect(out).not.toContain("超出画布");
  });

  test("组里只有一块在外面，整组还是页面上的，外面那块照样进文件", () => {
    const half = deck([{ id: "mix", group: [{ id: "in", rect: "", bbox: [900, 0, 40, 40] }, { id: "out", tbox: SECRET, bbox: [1000, 0, 100, 40] }] }]);
    expect(readFileSync(join(half, /已拼好 (\S+\.html)/.exec(forge(half, "build", "--final"))![1]!), "utf8")).toContain(SECRET);
  });

  test.skipIf(!hasChrome())("PDF 里没有：同一段字放回页面里就搜得到", () => {
    const words = (from: string) => {
      forge(from, "pdf", "-o", join(from, "out.pdf"), "--lang", "zh");
      return spawn(["pdftotext", join(from, "out.pdf"), "-"], from).out;
    };
    const parked = words(dir), back = words(deck(BLOCKS.map(b => (b.id === "word" ? { ...b, bbox: [56, 200, 300, 40] } : b))));
    expect([parked.includes(ON_PAGE), mentions(parked)]).toEqual([true, []]);
    expect(back).toContain(SECRET);
  });

  test.skipIf(!hasChrome())("查稿：整个在外面的不报，伸出去一半的照样报", () => {
    expect(forge(dir, "check")).toContain("版面查完：没有字超出框、叠住、超出画布的");
    const half = forge(deck([...BLOCKS, { id: "half", tbox: "伸出去一半的一行字", bbox: [880, 300, 300, 40] }]), "check");
    expect(half).toContain("的字有一部分在画布外面");
    expect(mentions(half)).toEqual([]);
  });
});
