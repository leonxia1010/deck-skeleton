import { expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { assemble } from "../../src/forge/build.ts";
import { type Deck, loadDeck } from "../../src/forge/deck.ts";
import { type Cut, cutOf } from "../../src/forge/flatten.ts";
import { copyDemo, freePort, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { readPptx } from "../pptx.ts";
import { ownRepo } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const DECK = {
  schema: "deck.v1",
  width: 960,
  height: 540,
  langs: ["zh", "en"],
  theme: { colors: { accent1: "#216E3B" } },
  styles: { title: "22pt, bold" },
};
const PAGE = {
  zh: {
    title: "今天定的事",
    blocks: [
      { tbox: "今天定三件事", bbox: [56, 52, 600, 40], st: "@title, #accent1" },
      { id: "box", rect: "", bbox: [56, 120, 200, 100], fill: "#accent1" },
    ],
    notes: [{ text: "先说结论。" }],
  },
  en: { blocks: [{ tbox: "Three things today", bbox: [56, 52, 600, 40], st: "@title" }] },
};

function deck(): string {
  const dir = tempDir("forge-cli-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "试稿" }));
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(DECK));
  writeFileSync(join(dir, "pages", "01-plan.forge"), JSON.stringify(PAGE));
  return dir;
}

const run = (dir: string, ...args: string[]) =>
  spawn([process.execPath, CLI, "pptx", dir, ...args], dir);
function external(dir: string): [Deck, Cut] {
  const deck = loadDeck(dir);
  return [deck, cutOf(deck, { vid: "external" })];
}
const accent = (path: string) =>
  /<a:accent1>\s*<a:srgbClr val="([0-9A-F]+)"/.exec(
    strFromU8(unzipSync(readFileSync(path))["ppt/theme/theme1.xml"]!),
  )?.[1];

test("一条命令转成 PPTX：形状名是块的 id，--with-notes 带讲稿", () => {
  const dir = deck();
  const done = run(dir, "--lang", "zh", "--with-notes", "-o", join(dir, "out.pptx"));
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  const ids = JSON.parse(readFileSync(join(dir, "pages", "01-plan.forge"), "utf8")).zh.blocks.map(
    (b: { id: string }) => b.id,
  );
  const [slide] = readPptx(join(dir, "out.pptx")).slides;
  expect(slide!.shapes.map(s => s.name)).toEqual(ids);
  expect(slide!.shapes[0]!.paras![0]!.runs[0]!.sz).toBe("2200");
  expect(slide!.notes).toBe("先说结论。");
});

const EVERYONE = "先说结论",
  OURS = "回本月数是估算";
const forge = (dir: string, command: string, ...args: string[]) =>
  spawn([process.execPath, CLI, command, dir, ...args], dir);
const parts = (path: string) =>
  Object.entries(unzipSync(readFileSync(path))).map(([name, data]): [string, string] => [
    name,
    strFromU8(data),
  ]);

test("对外版 PPTX 加 --with-notes：另出一个文件，备注里有讲稿，只给自己人的那条不在，每一页和不加时一样；不加时整个文件里没有讲稿", () => {
  const dir = tempDir("forge-with-notes-");
  copyDemo(dir);
  const base = join(dir, dir.split("/").pop()!);
  expect(forge(dir, "pptx").code).toBe(0);
  const before = [".pptx", "-en.pptx"].map(end => readFileSync(base + end));
  const done = forge(dir, "pptx", "--with-notes");
  expect([done.code, done.err]).toEqual([0, ""]);
  expect(done.out).toContain("版本：对外\n");
  expect(done.out).toContain("-with-notes.pptx 里带着讲稿，只给自己人");
  expect([".pptx", "-en.pptx"].map(end => readFileSync(base + end))).toEqual(before);
  expect(existsSync(`${base}-en-with-notes.pptx`)).toBe(true);

  const bare = parts(`${base}.pptx`),
    noted = parts(`${base}-with-notes.pptx`);
  const slides = (files: [string, string][]) =>
    files.filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  expect(slides(bare)).toHaveLength(5);
  expect(slides(noted)).toEqual(slides(bare));
  expect(readPptx(`${base}-with-notes.pptx`).slides[1]!.notes).toBe(
    "先说结论：明年开 12 家，八家在华东。",
  );
  for (const words of [EVERYONE, OURS])
    expect(bare.filter(([, text]) => text.includes(words))).toEqual([]);
  expect(noted.filter(([, text]) => text.includes(OURS))).toEqual([]);
});

test("对外版网页加 --with-notes：另出一个文件，提醒只给自己人；页面和不加时一样，不加时整个文件里没有讲稿", () => {
  const dir = tempDir("forge-with-notes-");
  copyDemo(dir);
  const base = join(dir, dir.split("/").pop()!),
    pages = (html: string) => html.match(/<section class="slide[\s\S]*<\/section>/)![0];
  const plain = forge(dir, "build", "--final"),
    talk = forge(dir, "build", "--with-notes");
  expect([plain.code, talk.code]).toEqual([0, 0]);
  expect(plain.out).not.toContain("带着讲稿");
  expect(talk.out).toContain("版本：对外，带讲稿");
  expect(talk.out).toContain("-with-notes.html 里带着讲稿，只给自己人");
  const bare = readFileSync(`${base}.html`, "utf8"),
    noted = readFileSync(`${base}-with-notes.html`, "utf8");
  expect(pages(noted)).toBe(pages(bare));
  expect([
    bare.includes(EVERYONE),
    bare.includes(OURS),
    noted.includes(EVERYONE),
    noted.includes(OURS),
  ]).toEqual([false, false, true, false]);
});

test("--with-notes 也能加在自己写的版本上，带的是那一类人能看的讲稿；对内版本来就带，文件名不变", () => {
  const dir = deck();
  writeFileSync(
    join(dir, "deck.json"),
    JSON.stringify({
      output: "稿子",
      versions: {
        internal: { audience: "internal", notes: "internal" },
        partner: { audience: "partner", notes: false },
      },
    }),
  );
  writeFileSync(
    join(dir, "pages", "01-plan.forge"),
    JSON.stringify({
      ...PAGE,
      zh: {
        ...PAGE.zh,
        notes: [
          { text: "都能看" },
          { text: "给合作方", for: ["partner"] },
          { text: "给自己人", for: ["internal"] },
        ],
      },
    }),
  );
  for (const version of ["partner", "internal"])
    expect(run(dir, "--lang", "zh", "--version", version, "--with-notes").code).toBe(0);
  expect(readPptx(join(dir, "稿子-partner-with-notes.pptx")).slides[0]!.notes).toBe(
    "都能看\n给合作方",
  );
  expect(readPptx(join(dir, "稿子-internal.pptx")).slides[0]!.notes).toBe("都能看\n给自己人");
});

test("--presenter 去掉了：一句话说改用什么，不出文件；稿子自己写的讲者版用 --version 照样出", () => {
  const dir = deck();
  for (const [command, now] of [
    ["build", "build --with-notes"],
    ["pptx", "pptx --with-notes"],
    ["pdf", "直接用 pdf"],
  ] as const) {
    const done = forge(dir, command, "--presenter");
    expect([done.code, done.out, done.err.trim().split("\n").length]).toEqual([2, "", 1]);
    expect(done.err).toContain(now);
  }
  expect(readdirSync(dir).sort()).toEqual(["deck.forge", "deck.json", "pages"]);
  writeFileSync(
    join(dir, "deck.json"),
    JSON.stringify({
      output: "稿子",
      versions: {
        external: { audience: "external", notes: false },
        presenter: { name: "讲者", audience: "external", notes: "internal" },
      },
    }),
  );
  const own = run(dir, "--lang", "zh", "--version", "presenter");
  expect([own.code, own.err]).toEqual([0, ""]);
  expect(readPptx(join(dir, "稿子-presenter.pptx")).slides[0]!.notes).toBe("先说结论。");
});

test.skipIf(!hasChrome())("对内版转 PDF：说清讲稿不进 PDF，照它给的命令转 PPTX 就有讲稿", () => {
  const dir = deck(),
    done = forge(dir, "pdf", "--version", "internal", "--lang", "zh");
  expect([done.code, done.err]).toEqual([0, ""]);
  expect(done.out).toContain("要带讲稿的用 pptx --version internal");
});

const versions = (dir: string, versions: object) =>
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ versions }));
const onPlan = (dir: string, extra: readonly object[], notes: readonly object[] = []) =>
  writeFileSync(
    join(dir, "pages", "01-plan.forge"),
    JSON.stringify({
      zh: { ...PAGE.zh, notes, blocks: [...PAGE.zh.blocks, ...extra] },
      en: { blocks: [...PAGE.en.blocks, ...extra] },
    }),
  );
const marked = (who: readonly string[]) => ({
  id: "only",
  rect: "",
  bbox: [300, 120, 200, 100],
  for: who,
});
const PARKED = { id: "memo", tbox: "别忘了问预算", bbox: [1000, 100, 300, 40] };
const notForClient = (who: string) => `注意，这一份带着只给${who}看的内容，不要发给客户`;
function reminded(dir: string, command: string, ...args: string[]): string[] {
  const done = forge(dir, command, ...args);
  expect([command, ...args, done.code, done.err]).toEqual([command, ...args, 0, ""]);
  return done.out.split("\n").filter(line => /不要发给|只给自己人/.test(line));
}

test("提醒看这一份里有没有不给客户看的内容：对内版里一样对内的都没有就不提醒，有一块只给对内看才提醒，对外版不提醒", () => {
  const dir = deck();
  onPlan(dir, []);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
    reminded(dir, "build", "--version", "internal"),
  ]).toEqual([[], []]);
  onPlan(dir, [marked(["internal"])]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
    reminded(dir, "build", "--version", "internal"),
  ]).toEqual([[notForClient("对内")], [notForClient("对内")]]);
  expect([reminded(dir, "pptx", "--lang", "zh"), reminded(dir, "build", "--final")]).toEqual([
    [],
    [],
  ]);
});

test("给第三类人的版本：里面没有不给客户看的内容就不提醒；有只给他们看的块，说出是给谁的", () => {
  const dir = deck();
  versions(dir, {
    external: { name: "对外", audience: "external", notes: false },
    partner: { name: "合作方", audience: "partner", notes: false },
  });
  onPlan(dir, []);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "partner"),
    reminded(dir, "build", "--version", "partner"),
  ]).toEqual([[], []]);
  onPlan(dir, [marked(["partner"])]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "partner"),
    reminded(dir, "build", "--version", "partner"),
  ]).toEqual([[notForClient("合作方")], [notForClient("合作方")]]);
});

test("版本配了带讲稿、稿子里一句讲稿都没写：这一份里没有讲稿，不提醒", () => {
  const dir = deck();
  versions(dir, {
    external: { audience: "external", notes: "external" },
    internal: { audience: "internal", notes: "internal" },
  });
  onPlan(dir, []);
  expect([
    reminded(dir, "pptx", "--lang", "zh"),
    reminded(dir, "build", "--final"),
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
  ]).toEqual([[], [], []]);
});

test("稿子里没有叫 external 的版本：带着只给团队看的块的那一版照样提醒，说的是不要发给别人；给客户的那一版不提醒", () => {
  const dir = deck(),
    ours = "注意，这一份带着只给团队看的内容，不要发给别人";
  versions(dir, {
    client: { name: "客户", audience: "client", notes: false },
    team: { name: "团队", audience: "team", notes: false },
  });
  onPlan(dir, [marked(["team"])]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "team"),
    reminded(dir, "build", "--version", "team"),
  ]).toEqual([[ours], [ours]]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "client"),
    reminded(dir, "build", "--version", "client"),
  ]).toEqual([[], []]);
});

test("带讲稿的 PPTX 里一句讲稿都没有、但带着放在页面外面的块：提醒；不带讲稿的那一份和拼出的网页里没有这一块，不提醒", () => {
  const dir = deck(),
    stem = dir.split("/").pop()!;
  const inside = (name: string) =>
    Object.values(unzipSync(readFileSync(join(dir, name)))).some(part =>
      strFromU8(part).includes(PARKED.tbox),
    );
  onPlan(dir, [PARKED]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--with-notes"),
    inside(`${stem}-with-notes.pptx`),
  ]).toEqual([["注意，这一份带着放在页面外面的东西，不要发给客户"], true]);
  expect([reminded(dir, "pptx", "--lang", "zh"), inside(`${stem}.pptx`)]).toEqual([[], false]);
  expect([
    reminded(dir, "build", "--with-notes"),
    readFileSync(join(dir, `${stem}-with-notes.html`), "utf8").includes(PARKED.tbox),
  ]).toEqual([[], false]);
});

test("工作版 index.html：带着只给对内看的块、放在页面外面的东西、隐藏的页，带了哪几样就说哪几样；一样都没有不提醒", () => {
  const dir = deck();
  onPlan(dir, []);
  expect(reminded(dir, "build")).toEqual([]);
  onPlan(dir, [marked(["internal"])]);
  expect(reminded(dir, "build")).toEqual([notForClient("对内")]);
  onPlan(dir, [marked(["internal"]), PARKED]);
  writeFileSync(
    join(dir, "pages", "02-old.forge"),
    JSON.stringify({ hidden: true, zh: { blocks: [] }, en: { blocks: [] } }),
  );
  expect(reminded(dir, "build")).toEqual([
    "注意，这一份带着只给对内看的内容、放在页面外面的东西、隐藏的页，不要发给客户",
  ]);
});

test("一块同时给对外和对内看不算；一组块整组只给对内看算；整页只给对内看也算", () => {
  const dir = deck(),
    internal = () => reminded(dir, "pptx", "--lang", "zh", "--version", "internal");
  onPlan(dir, [marked(["external", "internal"])]);
  expect(internal()).toEqual([]);
  onPlan(dir, [
    { id: "set", for: ["internal"], group: [{ id: "in", rect: "", bbox: [300, 120, 200, 100] }] },
  ]);
  expect(internal()).toEqual([notForClient("对内")]);
  onPlan(dir, []);
  writeFileSync(
    join(dir, "pages", "02-team.forge"),
    JSON.stringify({ for: ["internal"], zh: { blocks: [] }, en: { blocks: [] } }),
  );
  expect([internal(), reminded(dir, "pptx", "--lang", "zh")]).toEqual([[notForClient("对内")], []]);
});

test("一块只给对内看、又放在页面外面：对内版的网页里没有它，不提醒；对内版的 PPTX 里有它，两样都说", () => {
  const dir = deck(),
    stem = dir.split("/").pop()!;
  onPlan(dir, [{ ...PARKED, for: ["internal"] }]);
  expect([
    reminded(dir, "build", "--version", "internal"),
    readFileSync(join(dir, `${stem}-internal.html`), "utf8").includes(PARKED.tbox),
  ]).toEqual([[], false]);
  expect(reminded(dir, "pptx", "--lang", "zh", "--version", "internal")).toEqual([
    "注意，这一份带着只给对内看的内容、放在页面外面的东西，不要发给客户",
  ]);
});

const onlyEnglish = (dir: string, extra: readonly object[]) =>
  writeFileSync(
    join(dir, "pages", "01-plan.forge"),
    JSON.stringify({
      zh: { ...PAGE.zh, notes: [] },
      en: { blocks: [...PAGE.en.blocks, ...extra] },
    }),
  );

test("只有英文那一面有只给对内看的块：中文的 PPTX 不提醒，英文的提醒；装着两种语言的网页提醒", () => {
  const dir = deck();
  onlyEnglish(dir, [marked(["internal"])]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
    reminded(dir, "pptx", "--lang", "en", "--version", "internal"),
    reminded(dir, "build", "--version", "internal"),
  ]).toEqual([[], [notForClient("对内")], [notForClient("对内")]]);
});

test("母版、版式里只给对内看的块：这一版的网页只带页面用到的那几层，没有一页用到就不提醒；PPTX 和工作版每一层都带着，照样提醒", () => {
  const dir = deck(),
    ours = [{ id: "stamp", tbox: "内部稿", bbox: [700, 20, 200, 30], for: ["internal"] }],
    said = [notForClient("对内")];
  const layers = (more: object) =>
    writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...DECK, ...more }));
  const page = (top: object) =>
    writeFileSync(
      join(dir, "pages", "01-plan.forge"),
      JSON.stringify({ ...top, zh: { ...PAGE.zh, notes: [] }, en: PAGE.en }),
    );
  const lines = () => [
    reminded(dir, "build", "--version", "internal"),
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
    reminded(dir, "build"),
  ];
  layers({ layouts: { inner: { zh: ours, en: ours } } });
  page({});
  expect(lines()).toEqual([[], said, said]);
  page({ layout: "inner" });
  expect(lines()).toEqual([said, said, said]);
  page({ layout: "inner", master: false });
  expect(lines()).toEqual([[], said, said]);
  layers({ master: { zh: ours, en: ours }, layouts: { bare: { master: false, zh: [], en: [] } } });
  page({ layout: "bare" });
  expect(lines()).toEqual([[], said, said]);
  page({});
  expect(lines()).toEqual([said, said, said]);
  layers({ master: { zh: ours, en: ours }, layouts: { plain: { zh: [], en: [] } } });
  page({ layout: "plain" });
  expect(lines()).toEqual([said, said, said]);
  page({ layout: "plain", master: false });
  expect(lines()).toEqual([[], said, said]);
});

test("只给对内看的一组里只有给对外看的块：对内版里这一组是空的，不提醒；工作版里组和块都在，提醒", () => {
  const dir = deck();
  onPlan(dir, [
    {
      id: "wrap",
      for: ["internal"],
      group: [{ id: "inner", rect: "", bbox: [300, 120, 200, 100], for: ["external"] }],
    },
  ]);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
    reminded(dir, "build", "--version", "internal"),
    reminded(dir, "build"),
  ]).toEqual([[], [], [notForClient("对内")]]);
});

test("带着讲稿的那一份只说讲稿那一句，里面还有只给对内看的块也不再多说一句", () => {
  const dir = deck(),
    stem = dir.split("/").pop()!;
  onPlan(dir, [marked(["internal"])], PAGE.zh.notes);
  expect([
    reminded(dir, "pptx", "--lang", "zh", "--version", "internal"),
    reminded(dir, "build", "--version", "internal"),
  ]).toEqual([
    [
      `讲稿：1 页放进了备注。${stem}-internal.pptx 里带着讲稿，只给自己人。发给客户的用不带讲稿的对外版`,
    ],
    [
      `注意，${stem}-internal.html 里带着讲稿，只给自己人。发给客户的用不带讲稿的对外版。网页里按 N 就能看到讲稿`,
    ],
  ]);
});

function remindedOnPdf(dir: string, ...args: string[]): [lang: string, said: string[]][] {
  const done = forge(dir, "pdf", ...args),
    made: [string, string[]][] = [];
  expect([...args, done.code, done.err]).toEqual([...args, 0, ""]);
  for (const line of done.out.split("\n")) {
    const lang = /^已转好 .+（(\w+)）$/.exec(line)?.[1];
    if (lang) made.push([lang, []]);
    else if (/不要发给|只给自己人/.test(line)) made.at(-1)![1].push(line);
  }
  return made;
}

test.skipIf(!hasChrome())(
  "转 PDF：这一版里有不给客户看的块才提醒；哪种语言那一面有，才在哪种语言的 PDF 上提醒",
  () => {
    const dir = deck();
    onPlan(dir, []);
    expect(remindedOnPdf(dir, "--version", "internal")).toEqual([
      ["zh", []],
      ["en", []],
    ]);
    onPlan(dir, [marked(["internal"])]);
    expect(remindedOnPdf(dir)).toEqual([
      ["zh", []],
      ["en", []],
    ]);
    onlyEnglish(dir, [marked(["internal"])]);
    expect(remindedOnPdf(dir, "--version", "internal")).toEqual([
      ["zh", []],
      ["en", [notForClient("对内")]],
    ]);
  },
);

test.skipIf(!hasChrome())(
  "转 PDF：稿子里没有叫 external 的版本，带着只给团队看的块的那一版提醒不要发给别人，给客户的那一版不提醒",
  () => {
    const dir = deck();
    versions(dir, {
      client: { name: "客户", audience: "client", notes: false },
      team: { name: "团队", audience: "team", notes: "team" },
    });
    onPlan(dir, [marked(["team"])]);
    expect(
      ["client", "team"].map(vid => remindedOnPdf(dir, "--lang", "zh", "--version", vid)),
    ).toEqual([[["zh", []]], [["zh", ["注意，这一份带着只给团队看的内容，不要发给别人"]]]]);
  },
);

test("不加 --lang 每种语言出一个文件，对外版不带讲稿", () => {
  const dir = deck();
  expect(run(dir).code).toBe(0);
  const zh = join(dir, `${dir.split("/").pop()}.pptx`),
    en = zh.replace(/\.pptx$/, "-en.pptx");
  expect([existsSync(zh), existsSync(en)]).toEqual([true, true]);
  expect(readPptx(zh).slides[0]!.notes).toBe("");
});

test("换主色只改 deck.forge 一行，用主色的块跟着变", () => {
  const dir = deck();
  expect(run(dir, "--lang", "zh", "-o", join(dir, "green.pptx")).code).toBe(0);
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({ ...DECK, theme: { colors: { accent1: "#C0392B" } } }),
  );
  expect(run(dir, "--lang", "zh", "-o", join(dir, "red.pptx")).code).toBe(0);
  expect([accent(join(dir, "green.pptx")), accent(join(dir, "red.pptx"))]).toEqual([
    "216E3B",
    "C0392B",
  ]);
  const [green, red] = ["green.pptx", "red.pptx"].map(f =>
    strFromU8(unzipSync(readFileSync(join(dir, f)))["ppt/slides/slide1.xml"]!),
  );
  expect(red).toBe(green!);
  expect(red).toContain('<a:schemeClr val="accent1"');
  expect(red).not.toContain("216E3B");
});

test("示范稿已经整理好，中英文都转得干净，对外版不带只给自己人的块", () => {
  const dir = tempDir("forge-template-");
  copyDemo(dir);
  const tidy = spawn([process.execPath, CLI, "fmt", dir], dir);
  expect(tidy.out).not.toContain(".forge");
  const done = run(dir);
  expect(done.code).toBe(0);
  expect(done.err).toBe("");
  expect(done.out).not.toContain("注意");
  const zh = join(dir, `${dir.split("/").pop()}.pptx`),
    en = zh.replace(/\.pptx$/, "-en.pptx");
  for (const path of [zh, en]) {
    const { slides } = readPptx(path);
    expect(slides.length).toBe(5);
    expect(slides.flatMap(s => s.shapes.map(x => x.name))).not.toContain("check");
  }
});

test("字离框边：不写 margin 和 PowerPoint 默认一样（左右 7.2pt、上下 3.6pt），写了照写的，网页和 PPTX 一样", async () => {
  const dir = deck();
  const blocks = [
    { id: "tbox", tbox: "甲", bbox: [56, 52, 300, 40] },
    { id: "tbox-set", tbox: "乙", bbox: [56, 100, 300, 40], margin: [1, 2, 3, 4] },
    { id: "rect", rect: "丙", bbox: [56, 150, 300, 40] },
    { id: "table", table: [{ tr: ["丁"] }], bbox: [56, 200, 300, 40] },
    { id: "table-set", table: [{ tr: ["戊"] }], bbox: [56, 250, 300, 40], margin: [1, 2, 3, 4] },
  ];
  writeFileSync(
    join(dir, "pages", "01-plan.forge"),
    JSON.stringify({ zh: { blocks }, en: { blocks } }),
  );
  expect(run(dir, "--lang", "zh", "-o", join(dir, "out.pptx")).code).toBe(0);
  const set = { lIns: "12700", rIns: "25400", tIns: "38100", bIns: "50800" };
  const shapes = Object.fromEntries(
    readPptx(join(dir, "out.pptx")).slides[0]!.shapes.map(s => [s.name, s.body ?? {}]),
  );
  expect(
    [shapes.tbox, shapes["tbox-set"], shapes.rect].map(({ anchor: _, ...insets }) => insets),
  ).toEqual([{}, set, {}]);
  const cells = [
    ...strFromU8(unzipSync(readFileSync(join(dir, "out.pptx")))["ppt/slides/slide1.xml"]!).matchAll(
      /<a:tcPr\b[^>]*>/g,
    ),
  ].map(m => m[0]);
  expect(cells.map(cell => /mar[LRTB]=/.test(cell))).toEqual([false, true]);
  expect(cells[1]).toContain('marL="12700"');

  const [html] = await assemble(...external(dir));
  const pad = (id: string) =>
    /padding:([^;"]+)/.exec(html.slice(html.indexOf(`data-id="${id}"`)))![1];
  const powerpoint = "7.2px 14.4px 7.2px 14.4px",
    given = "6px 4px 8px 2px";
  expect(["tbox", "tbox-set", "rect", "table", "table-set"].map(pad)).toEqual([
    powerpoint,
    given,
    powerpoint,
    powerpoint,
    given,
  ]);
});

test("稿子写错了，说清哪里错，不出文件", () => {
  const dir = deck();
  writeFileSync(join(dir, "pages", "02-more.forge"), JSON.stringify({ zh: { blocks: [] } }));
  const done = run(dir, "--lang", "zh", "-o", join(dir, "out.pptx"));
  expect(done.code).toBe(1);
  expect(done.err).toContain("pages/02-more.forge 缺 en");
  expect(existsSync(join(dir, "out.pptx"))).toBe(false);
});

test.each([
  "deck.forge",
  "deck.json",
  "pages/02-summary.forge",
  "pages/summary~2.forge",
  "review/changes.json",
])("%s 其实是个文件夹：build 说出是哪个路径，不出文件", file => {
  const dir = join(tempDir("forge-folder-"), "稿子");
  copyDemo(dir);
  copyFileSync(join(dir, "pages/02-summary.forge"), join(dir, "pages/summary~2.forge"));
  ownRepo(dir);
  rmSync(join(dir, file), { force: true });
  mkdirSync(join(dir, file), { recursive: true });
  const done = spawn([process.execPath, CLI, "build"], dir, {
    ...process.env,
    TMPDIR: tempDir("forge-folder-temp-"),
  });
  expect([done.code, done.err.trim(), existsSync(join(dir, "index.html"))]).toEqual([
    1,
    `${join(dir, file)} 是目录，不是文件，没做完。检查这个路径再跑一次`,
    false,
  ]);
});

test("skeleton/VERSION 其实是个文件夹：build 说出是哪个路径", () => {
  const dir = join(tempDir("forge-folder-"), "稿子");
  copyDemo(dir);
  ownRepo(dir);
  rmSync(join(dir, "skeleton/VERSION"), { force: true });
  mkdirSync(join(dir, "skeleton/VERSION"), { recursive: true });
  const done = spawn([process.execPath, CLI, "build"], dir, {
    ...process.env,
    TMPDIR: tempDir("forge-folder-temp-"),
  });
  expect([done.code, done.err.trim()]).toEqual([
    1,
    `${join(dir, "skeleton/VERSION")} 是目录，不是文件，没做完。检查这个路径再跑一次`,
  ]);
});

test("上标：run 写 baseline，PPTX 里那一段字带 baseline，网页上画成上标；表格格子里也一样", async () => {
  const dir = deck();
  const runs = {
    runs: [
      { text: "mc" },
      { text: "2", baseline: 30 },
      { text: "H" },
      { text: "2", baseline: -25 },
      { text: "O" },
    ],
  };
  const blocks = [
    { id: "eq", tbox: runs, bbox: [56, 52, 300, 40], st: "24pt" },
    { id: "t", table: [{ tr: [runs] }], bbox: [56, 120, 300, 40] },
  ];
  writeFileSync(
    join(dir, "pages", "01-plan.forge"),
    JSON.stringify({ zh: { blocks }, en: { blocks } }),
  );
  expect(run(dir, "--lang", "zh", "-o", join(dir, "out.pptx")).code).toBe(0);
  const xml = strFromU8(unzipSync(readFileSync(join(dir, "out.pptx")))["ppt/slides/slide1.xml"]!);
  const shifted = [
    ...xml.matchAll(
      /<a:rPr\b[^>]*\bbaseline="(-?\d+)"[^>]*>(?:(?!<a:t>)[\s\S])*<a:t>([^<]*)<\/a:t>/g,
    ),
  ].map(m => [m[1], m[2]]);
  expect(shifted).toEqual([
    ["30000", "2"],
    ["-25000", "2"],
    ["30000", "2"],
    ["-25000", "2"],
  ]);
  expect(xml).not.toMatch(/[]/);
  expect(
    xml.match(/<a:t>[^<]*<\/a:t>/g)!.filter(t => t.includes("mc") || t.includes(">O<")),
  ).toHaveLength(4);

  const [html] = await assemble(...external(dir));
  const sups = [
    ...html.matchAll(
      /<sup data-b="(-?\d+)" style="vertical-align:(-?[\d.]+)px[^"]*"><span[^>]*font-size:([\d.]+)px[^>]*>2<\/span><\/sup>/g,
    ),
  ].map(m => [m[1], m[2], m[3]]);
  expect(sups.slice(0, 2)).toEqual([
    ["30", "14.4", "32"],
    ["-25", "-12", "32"],
  ]);
});

async function serving(
  dir: string,
  body: (url: string, log: () => string) => Promise<void>,
): Promise<void> {
  const port = await freePort(),
    file = join(dir, "serve.log"),
    fd = openSync(file, "a");
  const proc = Bun.spawn([process.execPath, CLI, "serve", "--port", String(port)], {
    cwd: dir,
    stdout: fd,
    stderr: fd,
  });
  closeSync(fd);
  const log = () => readFileSync(file, "utf8");
  const url = `http://127.0.0.1:${port}`;
  try {
    await until(
      "本地服务起来",
      async () => {
        if (proc.exitCode !== null)
          throw new Error(`本地服务没起来，退出码 ${proc.exitCode}\n${log()}`);
        return fetch(`${url}/api/mtime`).then(
          () => true,
          () => false,
        );
      },
      20,
    );
    await body(url, log);
  } finally {
    proc.kill();
    await proc.exited;
  }
}

test("serve：稿子里有文件写错了也起来，先放上一次拼好的网页、说哪里错了，改好自己重拼", async () => {
  const STORES = join("pages", "03-stores.forge");
  const cases: [(dir: string) => void, string][] = [
    [dir => writeFileSync(join(dir, STORES), "{"), "pages/03-stores.forge 写坏了"],
    [
      dir =>
        writeFileSync(
          join(dir, STORES),
          JSON.stringify({
            layout: "尾页",
            ...JSON.parse(readFileSync(join(dir, STORES), "utf8")),
          }),
        ),
      "pages/03-stores.forge 的 layout 写了「尾页」",
    ],
    [
      dir => {
        const deck = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
        const twin = [{ id: "foot", rect: "", bbox: [0, 0, 10, 10] }];
        writeFileSync(
          join(dir, "deck.forge"),
          JSON.stringify({ ...deck, layouts: { 内页: { zh: twin, en: twin } } }),
        );
      },
      "母版和版式「内页」都有 id 是 foot 的块",
    ],
  ];
  for (const [spoil, said] of cases) {
    const dir = tempDir("forge-serve-");
    copyDemo(dir);
    expect(spawn([process.execPath, CLI, "build"], dir).code).toBe(0);
    const built = readFileSync(join(dir, "index.html"), "utf8"),
      good = {
        deck: readFileSync(join(dir, "deck.forge")),
        stores: readFileSync(join(dir, STORES)),
      };
    spoil(dir);
    await serving(dir, async (url, log) => {
      await until("提醒打出来", async () =>
        log().includes("注意，拼装失败，先放上一次拼好的 index.html："),
      );
      expect(log()).toContain(said);
      expect(await fetch(url).then(r => r.text())).toStartWith(built);
      const was = await fetch(`${url}/api/mtime`).then(r => r.json());
      expect(was.error).toContain(said);
      writeFileSync(join(dir, "deck.forge"), good.deck);
      writeFileSync(join(dir, STORES), good.stores);
      await until("改好以后重拼", () =>
        fetch(`${url}/api/mtime`)
          .then(r => r.json())
          .then(now => now.error === "" && now.mtime !== was.mtime),
      );
    });
  }
});
