import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { cleanUp, hasChrome, newDeck, tempDir, until, ZH, type Deck } from "./harness.ts";
import { makeTemplate } from "./template.ts";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const UL = '    <ul style="position:absolute;left:0;top:240px;width:100%">',
  LINE = "不用图片或符号字符冒充项目符号";
const leads = (path: string) => new RegExp(`${path}.*是个链接.*指到稿子目录外面`);

function outside(deck: Deck, files: Record<string, string | Uint8Array> = {}): string {
  const dir = join(deck.tmp, "outside");
  mkdirSync(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

function moveOut(deck: Deck, path: string, to: string): void {
  const body = deck.bytes(path);
  deck.remove(path);
  writeFileSync(to, body);
  symlinkSync(to, deck.path(path));
}

const held = (dir: string) =>
  Object.fromEntries(readdirSync(dir).map(name => [name, readFileSync(join(dir, name), "utf8")]));

describe("稿子里的链接指到稿子目录外面", () => {
  test.each([
    ["单引号", "'"],
    ["双引号", '"'],
  ])(
    "页面上的图是这样的链接（%s）：转 PPT、转 PDF、查版面都不读它，说出是哪张",
    async (_, quote) => {
      await using deck = newDeck();
      symlinkSync(
        outside(deck, { "theirs.png": Buffer.from(PNG, "base64") }),
        deck.path("assets/away"),
      );
      deck.swap("text", UL, `    <img src=${quote}assets/away/theirs.png${quote} alt="">\n${UL}`);
      for (const command of ["pptx", "pdf", "check"] as const) {
        const done = deck.run(command, "--lang", ZH);
        expect([command, done.code, done.err]).toEqual([
          command,
          1,
          expect.stringMatching(leads("assets/away/theirs.png")),
        ]);
      }
    },
  );

  test("拼：和图不在时一样不出文件，说出是哪张；配色里的底图、字体也一样；指到稿子里面的链接照样用", async () => {
    await using deck = newDeck();
    const away = outside(deck, { "theirs.png": Buffer.from(PNG, "base64"), "f.ttf": "x" });
    deck.write("assets/own.png", Buffer.from(PNG, "base64"));
    symlinkSync("own.png", deck.path("assets/same.png"));
    deck.swap("text", UL, `    <img src="assets/same.png" alt="">\n${UL}`);
    expect(deck.runOk("build")).toContain("已拼好");
    const before = deck.read("index.html"),
      theme = deck.read("theme.css");
    symlinkSync(join(away, "theirs.png"), deck.path("assets/theirs.png"));
    deck.write("theme.css", `${theme}\n.slide{background-image:url(assets/theirs.png)}\n`);
    const drawn = deck.run("build");
    expect([drawn.code, drawn.err]).toEqual([1, expect.stringMatching(leads("assets/theirs.png"))]);
    expect(deck.read("index.html")).toBe(before);
    deck.write("theme.css", theme);
    symlinkSync(join(away, "f.ttf"), deck.path("assets/f.ttf"));
    deck.setConfig({ fonts: [{ family: "F", file: "assets/f.ttf" }] });
    const lettered = deck.run("build");
    expect([lettered.code, lettered.err]).toEqual([
      1,
      expect.stringMatching(leads("assets/f.ttf")),
    ]);
  });

  test("底版是这样的链接：不拿它转 PPT", async () => {
    await using deck = newDeck();
    symlinkSync(
      join(outside(deck, { "base.pptx": makeTemplate(960, 540) }), "base.pptx"),
      deck.path("assets/base.pptx"),
    );
    deck.setConfig({ pptx: { template: "assets/base.pptx" } });
    const done = deck.run("pptx", "--lang", ZH);
    expect([done.code, done.err]).toEqual([1, expect.stringMatching(leads("assets/base.pptx"))]);
  });

  test("退回某一页：那一页的文件后来换成了这样的链接，不退，外面的文件不变", async () => {
    await using deck = newDeck();
    const s = await deck.serve(),
      away = outside(deck),
      file = deck.pageFile("text");
    const { timeline } = (await s.get("/api/archives")).body;
    deck.swap("text", LINE, "改过的一条");
    moveOut(deck, file, join(away, "theirs.html"));
    const before = held(away),
      got = await s.post("/api/archive/restore", { id: timeline.at(-1).id, page: "text" });
    expect([got.status, got.body.error]).toEqual([409, expect.stringMatching(leads(file))]);
    expect(held(away)).toEqual(before);
  });

  test("改字、全部替换、存批注、改出血线、从底版读配色：都不写到外面，说出是哪个文件", async () => {
    await using deck = newDeck();
    const s = await deck.serve(),
      away = outside(deck),
      file = deck.pageFile("text");
    const at = await s.at("text", ZH, { text: LINE });
    moveOut(deck, file, join(away, "theirs.html"));
    moveOut(deck, "deck.json", join(away, "deck.json"));
    moveOut(deck, "tokens.css", join(away, "tokens.css"));
    deck.write("base.pptx", makeTemplate(960, 540));
    const before = held(away);
    const saved = await s.post("/api/save", {
      by: "",
      edits: [{ page: "text", lang: ZH, at, html: "改过的" }],
    });
    expect(JSON.stringify(saved.body)).toMatch(leads(file));
    const replaced = await s.post("/api/replace", { find: LINE, to: "改过的", write: true });
    expect([replaced.status, replaced.body.error]).toEqual([
      409,
      expect.stringMatching(leads(file)),
    ]);
    const grid = await s.put("/api/grid", { name: "bleed-x", value: 77 });
    expect([grid.status, grid.body]).toEqual([500, expect.stringMatching(leads("deck.json"))]);
    const tokens = deck.run("tokens", "--from", "base.pptx");
    expect([tokens.code, tokens.err]).toEqual([1, expect.stringMatching(leads("tokens.css"))]);
    expect(held(away)).toEqual(before);
    const notes = join(deck.tmp, "notes");
    mkdirSync(notes);
    if (deck.has("review")) deck.remove("review");
    symlinkSync(notes, deck.path("review"));
    const review = await s.put("/api/review", { state: {}, md: "# 批注\n" });
    expect([review.status, review.body]).toEqual([
      500,
      expect.stringMatching(leads("review/comments.json")),
    ]);
    expect(readdirSync(notes)).toEqual([]);
  });
});

describe.skipIf(!hasChrome())("在网页上写批注，没存上时说的话（真浏览器）", () => {
  let chrome: Chrome, session: string;
  const profile = tempDir("deck-links-chrome-");
  const run = (js: string) => evaluate(chrome, session, js);
  const toast = (): Promise<string> =>
    run(
      `(t => t.classList.contains('open') ? t.textContent : '')(document.getElementById('toast'))`,
    );

  beforeAll(async () => {
    chrome = Chrome.open(profile);
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  async function comment(text: string): Promise<void> {
    await run(
      `['c', 'Enter'].forEach(key => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))`,
    );
    await until("能写批注", () => run(`!!document.querySelector('#rv-card.open textarea')`));
    await run(
      `(box => { box.value = ${JSON.stringify(text)}; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })(document.querySelector('#rv-card.open textarea'))`,
    );
  }

  test("存批注的地方是指到稿子外面的链接：说出是哪个、怎么办；换回真的文件夹就存上；服务停了照旧说服务停了", async () => {
    await using deck = newDeck();
    const s = await deck.serve(),
      away = outside(deck);
    await chrome.call("Page.navigate", { url: s.url }, session);
    await until("页面能写批注", () =>
      run(`document.readyState === 'complete' && !!window.DECK?.newComment`),
    );
    if (deck.has("review")) deck.remove("review");
    symlinkSync(away, deck.path("review"));
    await comment("这一页太满");
    await until("说一句", async () => (await toast()).includes("没存上"));
    expect(await toast()).toBe(
      "没存上：review/comments.json 是个链接，或者在链接里，指到稿子目录外面。把链接换成真的文件或文件夹，再试一次",
    );
    expect(readdirSync(away)).toEqual([]);
    unlinkSync(deck.path("review"));
    await comment("换张图");
    await until(
      "两条都存进文件",
      async () =>
        deck.has("review/comments.json") &&
        ["这一页太满", "换张图"].every(text => deck.read("review/comments.json").includes(text)),
    );
    await s.stop();
    await comment("再写一句");
    await until("说服务停了", async () => (await toast()) === "没存上：本地服务停了");
  });
});
