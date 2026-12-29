import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CLI, commandFor, newDeck, REPO, spawn, tempDir, until, ZH, type Done } from "./harness.ts";

function oneSentence(done: Done, ...says: string[]): void {
  const err = done.err.trim();
  expect({ code: done.code, err }).toEqual({ code: 1, err: expect.any(String) });
  expect(err.split("\n")).toHaveLength(1);
  expect(err).not.toMatch(/^\s+at /m);
  for (const s of says) expect(err).toContain(s);
}

describe("系统错误一句话", () => {
  test("临时目录不在，转 PPT 说一句 TMPDIR，退出码 1", async () => {
    await using deck = newDeck();
    const done = spawn(commandFor(CLI, "pptx", []), deck.dir, {
      ...deck.env,
      TMPDIR: join(deck.tmp, "没有这个目录"),
    });
    oneSentence(done, "TMPDIR");
  });

  test("deck.json 里的字体文件不在，说是哪个文件", async () => {
    await using deck = newDeck();
    deck.setConfig({ fonts: [{ file: "assets/挪走了.ttf", family: "X" }] });
    oneSentence(deck.run("build"), "assets/挪走了.ttf");
  });

  test.each([
    "deck.json",
    "pages/02-text.html",
    "master.html",
    "theme.css",
    "tokens.css",
    "skeleton/VERSION",
  ])("%s 其实是个文件夹：说出是哪个路径", async file => {
    await using deck = newDeck();
    expect(deck.has(file)).toBe(true);
    deck.remove(file);
    mkdirSync(deck.path(file));
    const done = deck.run("build");
    expect([done.code, done.err.trim()]).toEqual([
      1,
      `${deck.path(file)} 是目录，不是文件，没做完。检查这个路径再跑一次`,
    ]);
  });

  test("字体文件不是字体，说是哪个文件", async () => {
    await using deck = newDeck();
    deck.write("assets/假的.ttf", "这不是字体");
    deck.setConfig({ fonts: [{ file: "assets/假的.ttf", family: "X" }] });
    oneSentence(deck.run("build"), "assets/假的.ttf");
  });

  test("本地服务读不到 index.html，回一句话，终端不打堆栈", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.remove("index.html");
    const r = await s.get("/");
    expect(r.status).toBe(500);
    expect(r.body).toContain("index.html");
    expect(s.log()).not.toMatch(/^\s+at /m);
  });
});

describe("deck.json 不对", () => {
  test("没有 deck.json", async () => {
    await using deck = newDeck();
    deck.remove("deck.json");
    oneSentence(deck.run("build"), "deck.json");
  });

  test("deck.json 写坏了", async () => {
    await using deck = newDeck();
    deck.write("deck.json", '{"title": ');
    oneSentence(deck.run("build"), "deck.json");
  });

  test("缺 langs", async () => {
    await using deck = newDeck();
    const { langs: _, ...rest } = deck.config();
    deck.write("deck.json", JSON.stringify(rest));
    oneSentence(deck.run("build"), "langs");
  });

  test("缺 title 用目录名，不写 None", async () => {
    await using deck = newDeck({ name: "季度稿" });
    const { title: _, ...rest } = deck.config();
    deck.write("deck.json", JSON.stringify(rest));
    deck.runOk("build");
    expect(deck.read("index.html")).toContain("<title>季度稿</title>");
  });

  test("母版位置缺 x，说是哪一个", async () => {
    await using deck = newDeck();
    deck.setConfig({ master: { logo: { y: 10, w: 100 } } });
    oneSentence(deck.run("build"), "master", "logo");
  });
});

describe("review/ 里的文件写坏了", () => {
  test("done.json 写坏了：保存回 409 说是哪个文件，页面不动；批注接口也说清", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.write("review/done.json", '["e1",');
    const before = deck.page("text");
    const at = await s.at("text", ZH, { tag: "h2" });
    const r = await s.post("/api/save", {
      by: "小王",
      edits: [{ page: "text", lang: ZH, at, html: "改过的标题" }],
    });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("review/done.json");
    expect(deck.page("text")).toBe(before);
    const review = await s.get("/api/review");
    expect(review.status).toBe(409);
    expect(review.body.error).toContain("review/done.json");
  });

  test("done.json 不是列表", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.write("review/done.json", '{"e1": true}');
    const r = await s.get("/api/changes");
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("review/done.json");
  });
});

describe("后台重拼出错", () => {
  test("不是稿子内容的错也写进 /api/mtime 的 error，页面能提示", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.remove("skeleton/deck.css");
    const at = await s.at("text", ZH, { tag: "h2" });
    await s.save([{ page: "text", lang: ZH, at, html: "改过的标题" }]);
    const error = await until("重拼报错", async () => (await s.get("/api/mtime")).body.error);
    expect(error).toContain("skeleton/deck.css");
    expect(s.log()).not.toMatch(/^\s+at /m);
  });
});

describe("用错了 cli.js", () => {
  test("在稿子里跑技能目录的 cli.js build，说用稿子里的", async () => {
    await using deck = newDeck();
    const skill = join(tempDir(), "skill");
    const bundled = spawn(
      [process.execPath, join(REPO, "scripts", "bundle.ts"), join(skill, "skeleton")],
      REPO,
    );
    expect(bundled.code).toBe(0);
    mkdirSync(join(skill, "template"));
    const done = spawn(
      [process.execPath, join(skill, "skeleton", "cli.js"), "build"],
      deck.dir,
      deck.env,
    );
    oneSentence(done, "skeleton/cli.js");
  });
});

describe("图表写错了结构", () => {
  const CHART = /data-chart='[^']*'/;

  test.each([
    ["series 是数字列表", { type: "column", categories: ["a", "b"], series: [1, 2] }],
    [
      "series 是单个对象",
      { type: "column", categories: ["a", "b"], series: { name: "x", values: [1, 2] } },
    ],
    ["series 是 null", { type: "column", categories: ["a", "b"], series: null }],
    ["整个是数字", 3],
  ])("%s：说是哪一页的图表", async (_, spec) => {
    await using deck = newDeck();
    const file = deck.pageFile("chart");
    deck.write(file, deck.read(file).replace(CHART, `data-chart='${JSON.stringify(spec)}'`));
    oneSentence(deck.run("build"), file.slice("pages/".length), "图表");
  });

  test("隐藏页里的坏图表不挡拼装", async () => {
    await using deck = newDeck();
    const file = deck.pageFile("chart");
    deck.write(
      file,
      "<!-- hidden -->\n" +
        deck
          .read(file)
          .replace(CHART, 'data-chart=\'{"type":"column","categories":["a"],"series":[1]}\''),
    );
    const out = deck.runOk("build");
    expect(out).toContain("隐藏页");
    expect(out).toContain("图表");
  });
});

describe("新建要 git", () => {
  test("没装 git：说一句，目录一个文件都不拷", () => {
    const tmp = tempDir();
    const dir = join(tmp, "新稿");
    const noTools = join(tmp, "空");
    mkdirSync(noTools);
    mkdirSync(join(tmp, "t"));
    const done = spawn(commandFor(CLI, "new", [dir]), tmp, {
      ...process.env,
      PATH: noTools,
      TMPDIR: join(tmp, "t"),
    });
    oneSentence(done, "git");
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });
});
