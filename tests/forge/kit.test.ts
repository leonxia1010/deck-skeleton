import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { cleanUp, copyDemo, type Done, hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { importDeck } from "../roundtrip.ts";
import { DECK, idsOf, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"), PHOTO = "assets/photo-here.svg", CLEAN = "版面查完：没有字超出框、叠住、超出画布的";
const SAMPLES = ["cover", "agenda", "section", "points", "compare", "columns", "chart", "picture"], COMPONENTS = ["text-box", "number-card", "timeline", "process", "price-table", "quote"], LOOKS = ["green", "navy", "mono"];
const NAMES = ["title", "subtitle", "body", "label", "figure", "small"];

type Raw = Record<string, any>;

const run = (dir: string, command: string, ...rest: string[]): Done => spawn([process.execPath, CLI, command, ...rest, dir], dir);
const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string): Raw => JSON.parse(text(dir, file));
const sources = (dir: string) => Object.fromEntries(["deck.forge", ...readdirSync(join(dir, "pages")).sort().map(f => `pages/${f}`)].map(f => [f, text(dir, f)]));
const pptxParts = (path: string) => Object.fromEntries(Object.entries(unzipSync(readFileSync(path))).map(([name, data]) => [name, strFromU8(data)]));

function printed(dir: string, name: string): string {
  const done = run(dir, "kit", name);
  expect([name, done.code]).toEqual([name, 0]);
  return done.out;
}

function filled(dir: string, names: readonly string[] = [...SAMPLES, ...COMPONENTS]): string {
  for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
  names.forEach((name, k) => writeFileSync(join(dir, "pages", `${String(k + 1).padStart(2, "0")}-${name}.forge`), printed(dir, name)));
  return dir;
}

function demo(touch: (deck: Raw) => void = () => {}): string {
  const dir = tempDir("forge-kit-");
  copyDemo(dir);
  rewrite(dir, DECK, touch);
  return dir;
}

function imported(width: number, height: number, lang: string): string {
  const dir = tempDir("forge-kit-old-"), panels = [{ blocks: [{ tbox: "Old page", bbox: [40, 40, 300, 40] }] }];
  const fonts = { major: { latin: "Arial", ea: "PingFang SC" }, minor: { latin: "Arial", ea: "PingFang SC" } };
  writeFileSync(join(dir, "old.forge"), JSON.stringify({ schema_version: "forge.v1", unit: "pt", width, height, st: "18pt, #tx1", theme: { fonts }, panels }));
  const done = spawn([process.execPath, join(REPO, "src", "cli.ts"), "forge", join(dir, "old.forge"), "-o", join(dir, "old.pptx")], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  const back = importDeck(join(dir, "old.pptx"), "--langs", lang);
  expect([back.code, back.err]).toEqual([0, ""]);
  return back.dir;
}

function eachBlock(page: Raw, visit: (block: Raw) => void): void {
  const walk = (list: Raw[]): void => list.forEach(b => (visit(b), walk(b.group ?? [])));
  for (const side of Object.values(page)) if (Array.isArray(side?.blocks)) walk(side.blocks);
}

describe("kit 命令", () => {
  test("不写名字列出全部样页、组件、风格，不用在稿子目录里", () => {
    const dir = tempDir("forge-kit-"), done = spawn([process.execPath, CLI, "kit"], dir);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect([...done.out.matchAll(/^ {2}(\S+)/gm)].map(m => m[1]!)).toEqual([...SAMPLES, ...COMPONENTS, ...LOOKS]);
  });

  test("英文名、中文名打印的一样；没有的名字说清楚", () => {
    const dir = demo();
    expect(printed(dir, "三栏")).toBe(printed(dir, "columns"));
    const done = run(dir, "kit", "没有的");
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toContain("没有叫「没有的」的样页、组件或风格");
  });

  test("直接写进页面文件：空文件先建好了也打印得出，稿子别的文件不动，占位的图存进 assets/", () => {
    const dir = demo(), before = sources(dir), file = join(dir, "pages", "06-picture.forge");
    writeFileSync(file, "");
    const done = run(dir, "kit", "picture");
    expect(done.code).toBe(0);
    expect(done.err).toContain(PHOTO);
    writeFileSync(file, done.out);
    expect(existsSync(join(dir, PHOTO))).toBe(true);
    expect(sources(dir)).toEqual({ ...before, "pages/06-picture.forge": done.out });
    const built = run(dir, "build");
    expect([built.code, built.err, built.out.includes(PHOTO)]).toEqual([0, "", false]);
  });

  test("只用主题色的名字，没有写死的颜色；两种语言的块一一对上，字不一样", () => {
    const dir = demo();
    for (const name of [...SAMPLES, ...COMPONENTS]) {
      const out = printed(dir, name), page = JSON.parse(out);
      expect([name, out.match(/#[0-9A-Fa-f]{3,8}\b(?![0-9a-z])/g)]).toEqual([name, null]);
      expect([...new Set([...out.matchAll(/#(?:[0-9A-Fa-f]{2})?(tx\d|bg\d|accent\d)\b/g)].map(m => m[0]))].length).toBeGreaterThan(0);
      expect(idsOf(page.en.blocks)).toEqual(idsOf(page.zh.blocks));
      expect(JSON.stringify(page.en)).not.toMatch(/\p{Script=Han}/u);
      expect(JSON.stringify(page.zh)).toMatch(/\p{Script=Han}/u);
      expect(new Set(idsOf(page.zh.blocks)).size).toBe(idsOf(page.zh.blocks).length);
    }
    expect(readFileSync(join(dir, PHOTO), "utf8")).not.toMatch(/#[0-9A-Fa-f]{3,8}/);
  });

  test("只有一种语言的稿子只打印那一种", () => {
    const dir = demo(deck => {
      deck.langs = ["en"];
      delete deck.master.zh;
    });
    expect(Object.keys(JSON.parse(printed(dir, "columns")))).toEqual(["en"]);
  });

  test("风格打印 12 个主题色和这份稿子的文字样式：只换颜色，字号粗细照稿子的；墨绿就是新稿子的样子", () => {
    const dir = demo(), deck = raw(dir, DECK);
    expect(JSON.parse(printed(dir, "green"))).toEqual({ theme: { colors: deck.theme.colors }, styles: deck.styles });
    rewrite(dir, DECK, d => (d.styles.title = "36pt, #accent3, italic"));
    const mono = JSON.parse(printed(dir, "黑白"));
    expect(Object.keys(mono.theme.colors)).toEqual(Object.keys(deck.theme.colors));
    expect(mono.theme.colors.accent1).not.toBe(deck.theme.colors.accent1);
    expect([mono.styles.title, mono.styles.figure]).toEqual(["36pt, italic, #tx1", "30pt, bold, #accent2"]);
    rewrite(dir, DECK, d => {
      Object.assign(d.theme.colors, mono.theme.colors);
      Object.assign(d.styles, mono.styles);
    });
    expect(run(dir, "build").code).toBe(0);
  });
});

describe("每个样页和组件都能用", () => {
  let dir = "";
  beforeAll(() => {
    dir = filled(demo());
  });

  test("拼得出，转 PPTX 没有「注意」，过 officecli 校验", () => {
    const built = run(dir, "build"), made = run(dir, "pptx");
    expect([built.code, built.err, built.out.includes("注意"), made.code, made.err, made.out.includes("注意")]).toEqual([0, "", false, 0, "", false]);
    for (const end of [".pptx", "-en.pptx"]) {
      const path = join(dir, basename(dir) + end);
      expect(Object.keys(pptxParts(path)).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(14);
      if (!Bun.which("officecli")) continue;
      const done = spawn(["officecli", "validate", path], dir);
      spawn(["officecli", "close", path], dir);
      expect(done.out + done.err).toContain("no errors");
    }
  });

  test.skipIf(!hasChrome())("两种语言都没有字超出框；把一处字写长就查得出", () => {
    expect(run(dir, "check").out.trim()).toBe(CLEAN);
    rewrite(dir, "pages/06-columns.forge", page => (page.zh.blocks[1].tbox = "很长的副标题".repeat(40)));
    expect(run(dir, "check").out).toContain("columns（zh）：块 sub 的字超出自己的框");
  });
});

test("组件照打印的样子粘进页面：两种语言各一整组，撤销一次就没了", () =>
  Service.use(async deck => {
    const before = sources(deck.dir), page = JSON.parse(printed(deck.dir, "number-card")), blocks = { zh: page.zh.blocks, en: page.en.blocks };
    expect((await deck.change(SUMMARY, "paste", { value: { blocks } })).status).toBe(200);
    for (const lang of ["zh", "en"] as const) expect(deck.block(SUMMARY, lang, "number-card")).toEqual(blocks[lang][0]);
    expect((await deck.post("/api/undo")).status).toBe(200);
    expect(sources(deck.dir)).toEqual(before);
  }));

describe("别的页面大小、没有文字样式的稿子", () => {
  for (const [width, height, lang] of [[720, 405, "zh"], [720, 405, "en"], [720, 540, "zh"]] as const) test.skipIf(!hasChrome())(`从 ${width}×${height} 的 PPTX 导入的${lang === "zh" ? "中文" : "英文"}稿：全部样页和组件放进去，没有字超出框，转 PPTX 没有「注意」`, () => {
    const dir = imported(width, height, lang), deck = raw(dir, DECK);
    expect([deck.width, deck.height, NAMES.filter(name => name in (deck.styles ?? {}))]).toEqual([width, height, []]);
    filled(dir);
    expect(run(dir, "check").out.trim()).toBe(CLEAN);
    const made = run(dir, "pptx");
    expect([made.code, made.err, made.out.includes("注意")]).toEqual([0, "", false]);
  });

  test("字号和位置一起缩，最小 8 磅；没有样式的稿子把字号写在块上，颜色还是名字", () => {
    const dir = imported(720, 405, "zh"), cover = JSON.parse(printed(dir, "cover")).zh.blocks, agenda = JSON.parse(printed(dir, "agenda")).zh.blocks;
    expect(cover.map((b: Raw) => [b.id, b.bbox, b.st])).toEqual([
      ["client", [42, 48, 450, 19.5], "10.5pt, #bg1"],
      ["title", [42, 159, 636, 43.5], "30pt, bold, #bg1"],
      ["sub", [42, 211.5, 636, 21], "12pt, #bg1"],
      ["date", [42, 345, 450, 15], "8pt, #bg1"],
    ]);
    expect(agenda.find((b: Raw) => b.id === "d1").st).toBe("9pt, #tx2");
    for (const name of [...SAMPLES, ...COMPONENTS]) for (const [, size] of printed(dir, name).matchAll(/(\d+(?:\.\d+)?)pt/g)) expect(Number(size)).toBeGreaterThanOrEqual(8);
  });

  test("有样式的稿子缩小后还跟着样式的颜色：样式的字号正好就不重写，不合适才写在后面", () => {
    const small = (title: string) => demo(deck => {
      Object.assign(deck, { width: 720, height: 405 });
      deck.styles.title = title;
    });
    const title = (dir: string) => JSON.parse(printed(dir, "columns")).zh.blocks[0].st;
    expect([title(small("18pt, bold, #tx1")), title(small("24pt, bold, #tx1"))]).toEqual(["@title", "@title, 18pt"]);
  });

  test("长宽比不一样时，圆还是圆的，图不拉变形，都不出页面", () => {
    const dir = demo(deck => Object.assign(deck, { width: 720, height: 540 }));
    const dots: number[][] = [];
    eachBlock(JSON.parse(printed(dir, "timeline")), b => "circle" in b && dots.push(b.bbox));
    expect(dots).toHaveLength(8);
    for (const [, , w, h] of dots) expect(w).toBe(h);
    const photo = JSON.parse(printed(dir, "picture")).zh.blocks[0];
    expect(photo.bbox[2] / photo.bbox[3]).toBeCloseTo(480 / 540, 2);
    expect(photo.clip.bbox).toEqual([0, 0, 360, 540]);
  });
});
