import { expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assemble } from "../../src/forge/build.ts";
import { type Deck, loadDeck } from "../../src/forge/deck.ts";
import { type Cut, cutOf } from "../../src/forge/flatten.ts";
import { copyDemo, freePort, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { readPptx } from "../pptx.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const DECK = {
  schema: "deck.v1", width: 960, height: 540, langs: ["zh", "en"],
  theme: { colors: { accent1: "#216E3B" } }, styles: { title: "22pt, bold" },
};
const PAGE = {
  zh: {
    title: "今天定的事",
    blocks: [{ tbox: "今天定三件事", bbox: [56, 52, 600, 40], st: "@title, #accent1" }, { id: "box", rect: "", bbox: [56, 120, 200, 100], fill: "#accent1" }],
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

const run = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, "pptx", dir, ...args], dir);
function external(dir: string): [Deck, Cut] {
  const deck = loadDeck(dir);
  return [deck, cutOf(deck, { vid: "external" })];
}
const accent = (path: string) => /<a:accent1>\s*<a:srgbClr val="([0-9A-F]+)"/.exec(strFromU8(unzipSync(readFileSync(path))["ppt/theme/theme1.xml"]!))?.[1];

test("一条命令转成 PPTX：形状名是块的 id，--with-notes 带讲稿", () => {
  const dir = deck();
  const done = run(dir, "--lang", "zh", "--with-notes", "-o", join(dir, "out.pptx"));
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  const ids = JSON.parse(readFileSync(join(dir, "pages", "01-plan.forge"), "utf8")).zh.blocks.map((b: { id: string }) => b.id);
  const [slide] = readPptx(join(dir, "out.pptx")).slides;
  expect(slide!.shapes.map(s => s.name)).toEqual(ids);
  expect(slide!.shapes[0]!.paras![0]!.runs[0]!.sz).toBe("2200");
  expect(slide!.notes).toBe("先说结论。");
});

const EVERYONE = "先说结论", OURS = "回本月数是估算";
const forge = (dir: string, command: string, ...args: string[]) => spawn([process.execPath, CLI, command, dir, ...args], dir);
const parts = (path: string) => Object.entries(unzipSync(readFileSync(path))).map(([name, data]): [string, string] => [name, strFromU8(data)]);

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

  const bare = parts(`${base}.pptx`), noted = parts(`${base}-with-notes.pptx`);
  const slides = (files: [string, string][]) => files.filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  expect(slides(bare)).toHaveLength(5);
  expect(slides(noted)).toEqual(slides(bare));
  expect(readPptx(`${base}-with-notes.pptx`).slides[1]!.notes).toBe("先说结论：明年开 12 家，八家在华东。");
  for (const words of [EVERYONE, OURS]) expect(bare.filter(([, text]) => text.includes(words))).toEqual([]);
  expect(noted.filter(([, text]) => text.includes(OURS))).toEqual([]);
});

test("对外版网页加 --with-notes：另出一个文件，提醒只给自己人；页面和不加时一样，不加时整个文件里没有讲稿", () => {
  const dir = tempDir("forge-with-notes-");
  copyDemo(dir);
  const base = join(dir, dir.split("/").pop()!), pages = (html: string) => html.match(/<section class="slide[\s\S]*<\/section>/)![0];
  const plain = forge(dir, "build", "--final"), talk = forge(dir, "build", "--with-notes");
  expect([plain.code, talk.code]).toEqual([0, 0]);
  expect(plain.out).not.toContain("带着讲稿");
  expect(talk.out).toContain("版本：对外，带讲稿");
  expect(talk.out).toContain("-with-notes.html 里带着讲稿，只给自己人");
  const bare = readFileSync(`${base}.html`, "utf8"), noted = readFileSync(`${base}-with-notes.html`, "utf8");
  expect(pages(noted)).toBe(pages(bare));
  expect([bare.includes(EVERYONE), bare.includes(OURS), noted.includes(EVERYONE), noted.includes(OURS)]).toEqual([false, false, true, false]);
});

test("--with-notes 也能加在自己写的版本上，带的是那一类人能看的讲稿；对内版本来就带，文件名不变", () => {
  const dir = deck();
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ output: "稿子", versions: { internal: { audience: "internal", notes: "internal" }, partner: { audience: "partner", notes: false } } }));
  writeFileSync(join(dir, "pages", "01-plan.forge"), JSON.stringify({ ...PAGE, zh: { ...PAGE.zh, notes: [{ text: "都能看" }, { text: "给合作方", for: ["partner"] }, { text: "给自己人", for: ["internal"] }] } }));
  for (const version of ["partner", "internal"]) expect(run(dir, "--lang", "zh", "--version", version, "--with-notes").code).toBe(0);
  expect(readPptx(join(dir, "稿子-partner-with-notes.pptx")).slides[0]!.notes).toBe("都能看\n给合作方");
  expect(readPptx(join(dir, "稿子-internal.pptx")).slides[0]!.notes).toBe("都能看\n给自己人");
});

test("--presenter 去掉了：一句话说改用什么，不出文件；稿子自己写的讲者版用 --version 照样出", () => {
  const dir = deck();
  for (const [command, now] of [["build", "build --with-notes"], ["pptx", "pptx --with-notes"], ["pdf", "直接用 pdf"]] as const) {
    const done = forge(dir, command, "--presenter");
    expect([done.code, done.out, done.err.trim().split("\n").length]).toEqual([2, "", 1]);
    expect(done.err).toContain(now);
  }
  expect(readdirSync(dir).sort()).toEqual(["deck.forge", "deck.json", "pages"]);
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ output: "稿子", versions: { external: { audience: "external", notes: false }, presenter: { name: "讲者", audience: "external", notes: "internal" } } }));
  const own = run(dir, "--lang", "zh", "--version", "presenter");
  expect([own.code, own.err]).toEqual([0, ""]);
  expect(readPptx(join(dir, "稿子-presenter.pptx")).slides[0]!.notes).toBe("先说结论。");
});

test.skipIf(!hasChrome())("对内版转 PDF：说清讲稿不进 PDF，照它给的命令转 PPTX 就有讲稿", () => {
  const dir = deck(), done = forge(dir, "pdf", "--version", "internal", "--lang", "zh");
  expect([done.code, done.err]).toEqual([0, ""]);
  expect(done.out).toContain("要带讲稿的用 pptx --version internal");
});

test.skipIf(!hasChrome())("转 PDF 的提醒看这一版给谁看，不看人群叫什么名字：给客户的不提醒，只给自己人的提醒", () => {
  const dir = deck(), OURS = "这一份带着只给自己人的内容，不要发给客户";
  const warns = (vid: string) => {
    const done = forge(dir, "pdf", "--version", vid, "--lang", "zh");
    expect([vid, done.code, done.err]).toEqual([vid, 0, ""]);
    return done.out.includes(OURS);
  };
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ versions: { client: { name: "客户", audience: "client", notes: false }, talk: { name: "讲者", audience: "client", notes: "team" }, team: { name: "团队", audience: "team", notes: "team" } } }));
  expect([warns("client"), warns("talk"), warns("team")]).toEqual([false, false, true]);
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ versions: { external: { audience: "external" }, internal: { audience: "internal" } } }));
  expect([warns("external"), warns("internal")]).toEqual([false, true]);
});

test.skipIf(!hasChrome())("对内的那一版改了名、又关了讲稿：转 PDF 照样提醒不要发给客户，对外版不提醒", () => {
  const dir = deck();
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ versions: { external: { name: "对外", audience: "external", notes: false }, team: { name: "团队", audience: "team", notes: false } } }));
  const warned = ["external", "team"].map(vid => {
    const done = forge(dir, "pdf", "--version", vid, "--lang", "zh");
    expect([vid, done.code, done.err]).toEqual([vid, 0, ""]);
    return done.out.includes("这一份带着只给自己人的内容，不要发给客户");
  });
  expect(warned).toEqual([false, true]);
});

test("对内的那一版改了名、又关了讲稿：转 PPTX、拼这一版的网页照样提醒不要发给客户，对外版不提醒", () => {
  const dir = deck();
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ versions: { external: { name: "对外", audience: "external", notes: false }, team: { name: "团队", audience: "team", notes: false } } }));
  const warned = (...command: [string, ...string[]]) => ["external", "team"].map(vid => {
    const done = forge(dir, ...command, "--version", vid);
    expect([vid, done.code, done.err]).toEqual([vid, 0, ""]);
    return done.out.includes("注意，这一份带着只给自己人的内容，不要发给客户\n");
  });
  expect([warned("pptx", "--lang", "zh"), warned("build")]).toEqual([[false, true], [false, true]]);
});

test("带着讲稿的那一份只说讲稿那一句，不再多说一句只给自己人", () => {
  const dir = deck();
  const [pptx, page] = [forge(dir, "pptx", "--version", "internal", "--lang", "zh"), forge(dir, "build", "--version", "internal")];
  expect([pptx.code, page.code]).toEqual([0, 0]);
  expect([pptx.out, page.out].map(out => [out.includes("里带着讲稿，只给自己人"), out.includes("这一份带着只给自己人的内容")])).toEqual([[true, false], [true, false]]);
});

test("不加 --lang 每种语言出一个文件，对外版不带讲稿", () => {
  const dir = deck();
  expect(run(dir).code).toBe(0);
  const zh = join(dir, `${dir.split("/").pop()}.pptx`), en = zh.replace(/\.pptx$/, "-en.pptx");
  expect([existsSync(zh), existsSync(en)]).toEqual([true, true]);
  expect(readPptx(zh).slides[0]!.notes).toBe("");
});

test("换主色只改 deck.forge 一行，用主色的块跟着变", () => {
  const dir = deck();
  expect(run(dir, "--lang", "zh", "-o", join(dir, "green.pptx")).code).toBe(0);
  writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...DECK, theme: { colors: { accent1: "#C0392B" } } }));
  expect(run(dir, "--lang", "zh", "-o", join(dir, "red.pptx")).code).toBe(0);
  expect([accent(join(dir, "green.pptx")), accent(join(dir, "red.pptx"))]).toEqual(["216E3B", "C0392B"]);
  const [green, red] = ["green.pptx", "red.pptx"].map(f => strFromU8(unzipSync(readFileSync(join(dir, f)))["ppt/slides/slide1.xml"]!));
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
  const zh = join(dir, `${dir.split("/").pop()}.pptx`), en = zh.replace(/\.pptx$/, "-en.pptx");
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
  writeFileSync(join(dir, "pages", "01-plan.forge"), JSON.stringify({ zh: { blocks }, en: { blocks } }));
  expect(run(dir, "--lang", "zh", "-o", join(dir, "out.pptx")).code).toBe(0);
  const set = { lIns: "12700", rIns: "25400", tIns: "38100", bIns: "50800" };
  const shapes = Object.fromEntries(readPptx(join(dir, "out.pptx")).slides[0]!.shapes.map(s => [s.name, s.body ?? {}]));
  expect([shapes.tbox, shapes["tbox-set"], shapes.rect].map(({ anchor: _, ...insets }) => insets)).toEqual([{}, set, {}]);
  const cells = [...strFromU8(unzipSync(readFileSync(join(dir, "out.pptx")))["ppt/slides/slide1.xml"]!).matchAll(/<a:tcPr\b[^>]*>/g)].map(m => m[0]);
  expect(cells.map(cell => /mar[LRTB]=/.test(cell))).toEqual([false, true]);
  expect(cells[1]).toContain('marL="12700"');

  const [html] = await assemble(...external(dir));
  const pad = (id: string) => /padding:([^;"]+)/.exec(html.slice(html.indexOf(`data-id="${id}"`)))![1];
  const powerpoint = "7.2px 14.4px 7.2px 14.4px", given = "6px 4px 8px 2px";
  expect(["tbox", "tbox-set", "rect", "table", "table-set"].map(pad)).toEqual([powerpoint, given, powerpoint, powerpoint, given]);
});

test("稿子写错了，说清哪里错，不出文件", () => {
  const dir = deck();
  writeFileSync(join(dir, "pages", "02-more.forge"), JSON.stringify({ zh: { blocks: [] } }));
  const done = run(dir, "--lang", "zh", "-o", join(dir, "out.pptx"));
  expect(done.code).toBe(1);
  expect(done.err).toContain("pages/02-more.forge 缺 en");
  expect(existsSync(join(dir, "out.pptx"))).toBe(false);
});

test("上标：run 写 baseline，PPTX 里那一段字带 baseline，网页上画成上标；表格格子里也一样", async () => {
  const dir = deck();
  const runs = { runs: [{ text: "mc" }, { text: "2", baseline: 30 }, { text: "H" }, { text: "2", baseline: -25 }, { text: "O" }] };
  const blocks = [{ id: "eq", tbox: runs, bbox: [56, 52, 300, 40], st: "24pt" }, { id: "t", table: [{ tr: [runs] }], bbox: [56, 120, 300, 40] }];
  writeFileSync(join(dir, "pages", "01-plan.forge"), JSON.stringify({ zh: { blocks }, en: { blocks } }));
  expect(run(dir, "--lang", "zh", "-o", join(dir, "out.pptx")).code).toBe(0);
  const xml = strFromU8(unzipSync(readFileSync(join(dir, "out.pptx")))["ppt/slides/slide1.xml"]!);
  const shifted = [...xml.matchAll(/<a:rPr\b[^>]*\bbaseline="(-?\d+)"[^>]*>(?:(?!<a:t>)[\s\S])*<a:t>([^<]*)<\/a:t>/g)].map(m => [m[1], m[2]]);
  expect(shifted).toEqual([["30000", "2"], ["-25000", "2"], ["30000", "2"], ["-25000", "2"]]);
  expect(xml).not.toMatch(/[]/);
  expect(xml.match(/<a:t>[^<]*<\/a:t>/g)!.filter(t => t.includes("mc") || t.includes(">O<"))).toHaveLength(4);

  const [html] = await assemble(...external(dir));
  const sups = [...html.matchAll(/<sup data-b="(-?\d+)" style="vertical-align:(-?[\d.]+)px[^"]*"><span[^>]*font-size:([\d.]+)px[^>]*>2<\/span><\/sup>/g)].map(m => [m[1], m[2], m[3]]);
  expect(sups.slice(0, 2)).toEqual([["30", "14.4", "32"], ["-25", "-12", "32"]]);
});

async function serving(dir: string, body: (url: string, log: () => string) => Promise<void>): Promise<void> {
  const port = await freePort(), file = join(dir, "serve.log"), fd = openSync(file, "a");
  const proc = Bun.spawn([process.execPath, CLI, "serve", "--port", String(port)], { cwd: dir, stdout: fd, stderr: fd });
  closeSync(fd);
  const log = () => readFileSync(file, "utf8");
  const url = `http://127.0.0.1:${port}`;
  try {
    await until("本地服务起来", async () => {
      if (proc.exitCode !== null) throw new Error(`本地服务没起来，退出码 ${proc.exitCode}\n${log()}`);
      return fetch(`${url}/api/mtime`).then(() => true, () => false);
    }, 20);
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
    [dir => writeFileSync(join(dir, STORES), JSON.stringify({ layout: "尾页", ...JSON.parse(readFileSync(join(dir, STORES), "utf8")) })), "pages/03-stores.forge 的 layout 写了「尾页」"],
    [dir => {
      const deck = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
      const twin = [{ id: "foot", rect: "", bbox: [0, 0, 10, 10] }];
      writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...deck, layouts: { 内页: { zh: twin, en: twin } } }));
    }, "母版和版式「内页」都有 id 是 foot 的块"],
  ];
  for (const [spoil, said] of cases) {
    const dir = tempDir("forge-serve-");
    copyDemo(dir);
    expect(spawn([process.execPath, CLI, "build"], dir).code).toBe(0);
    const built = readFileSync(join(dir, "index.html"), "utf8"), good = { deck: readFileSync(join(dir, "deck.forge")), stores: readFileSync(join(dir, STORES)) };
    spoil(dir);
    await serving(dir, async (url, log) => {
      await until("提醒打出来", async () => log().includes("注意，拼装失败，先放上一次拼好的 index.html："));
      expect(log()).toContain(said);
      expect(await fetch(url).then(r => r.text())).toStartWith(built);
      const was = await fetch(`${url}/api/mtime`).then(r => r.json());
      expect(was.error).toContain(said);
      writeFileSync(join(dir, "deck.forge"), good.deck);
      writeFileSync(join(dir, STORES), good.stores);
      await until("改好以后重拼", () => fetch(`${url}/api/mtime`).then(r => r.json()).then(now => now.error === "" && now.mtime !== was.mtime));
    });
  }
});

