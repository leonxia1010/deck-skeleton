import { describe, expect, test } from "bun:test";
import { newDeck, until, ZH, type Deck, type Server } from "./harness.ts";

const OLD_LINE = "不用图片或符号字符冒充项目符号";
const NEW_SVG = "<svg xmlns='http://www.w3.org/2000/svg'/>";

const timeline = async (s: Server): Promise<any[]> => (await s.get("/api/archives")).body.timeline;
const ids = async (s: Server): Promise<string[]> => (await timeline(s)).map(a => a.id);
const keptAt = async (s: Server, kind: string): Promise<string> =>
  (await timeline(s)).find(a => a.kept_at === kind)!.id;
const appendTheme = (deck: Deck, more: string) =>
  deck.write("theme.css", deck.read("theme.css") + more);

async function restore(s: Server, body: Record<string, unknown>) {
  const r = await s.post("/api/archive/restore", body);
  expect(r.status).toBe(200);
  return r.body;
}

describe("Archive", () => {
  test("工作版拼装只在源文件变了时留一份", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    expect((await timeline(s)).map(a => a.first)).toEqual([true]);
    expect(deck.runOk("build")).not.toContain("留了一份");
    expect(await ids(s)).toHaveLength(1);
    deck.swap("text", OLD_LINE, "改过的一条");
    appendTheme(deck, "\n/* 动了一下 */\n");
    expect(deck.runOk("build")).toContain("留了一份");
    const newest = (await timeline(s))[0];
    expect([newest.pages, newest.other, newest.kept_at]).toEqual([
      ["text"],
      ["配色和字号"],
      "build",
    ]);
    deck.runOk("build", "--final");
    expect(await ids(s)).toHaveLength(2);
  });

  test("留存档不碰平常的 git", async () => {
    await using deck = newDeck();
    const log = deck.git("log", "--oneline");
    const status = deck.git("status", "--porcelain");
    deck.swap("text", OLD_LINE, "改过的一条");
    expect(deck.runOk("build")).toContain("留了一份");
    expect(deck.git("log", "--oneline")).toBe(log);
    expect(deck.git("status", "--porcelain").replace(" M pages/02-text.html\n", "")).toBe(status);
    expect(deck.git("diff", "--cached", "--name-only")).toBe("");
    expect(deck.git("branch", "--format=%(refname)").split(/\s+/)).toEqual(
      deck.git("for-each-ref", "--format=%(refname)", "refs/heads").split(/\s+/),
    );
  });

  test("整份恢复逐字节一样，还能撤回", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first] = await ids(s);
    const then = deck.sources();
    deck.swap("text", OLD_LINE, "改过的一条");
    deck.write("pages/07-extra.html", deck.page("text").replace("改过的一条", "新加的一页"));
    deck.remove("pages/03-table.html");
    deck.write("assets/new.svg", NEW_SVG);
    const changedState = deck.sources();
    await restore(s, { id: first });
    expect(deck.sources()).toEqual(then);
    const beforeRestore = await keptAt(s, "before-restore");
    expect(beforeRestore).not.toBe(first!);
    await restore(s, { id: beforeRestore });
    expect(deck.sources()).toEqual(changedState);
  });

  test("只恢复一页时只动那一页", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first] = await ids(s);
    const oldText = deck.page("text");
    deck.swap("text", OLD_LINE, "改过的一条");
    deck.swap("table", "<td>", "<td>改 ");
    const tableNow = deck.page("table");
    deck.rename("pages/02-text.html", "pages/09-text.html");
    expect((await restore(s, { id: first, page: "text" })).changed).toEqual(["pages/09-text.html"]);
    expect(deck.read("pages/09-text.html")).toBe(oldText);
    expect(deck.has("pages/02-text.html")).toBe(false);
    expect(deck.page("table")).toBe(tableNow);
    expect((await s.post("/api/archive/restore", { id: first, page: "text" })).status).toBe(409);
    expect((await s.post("/api/archive/restore", { id: first, page: "没有的页" })).status).toBe(
      409,
    );
  });

  test("只能恢复它自己留的存档", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const head = deck.git("rev-parse", "HEAD").trim();
    const before = deck.sources();
    for (const bad of [head, "HEAD", "0".repeat(40), ""]) {
      expect((await s.post("/api/archive/restore", { id: bad })).status).toBe(409);
    }
    expect(deck.sources()).toEqual(before);
  });

  test("嵌在别的仓库里的稿子不留存档，并说明原因", async () => {
    await using deck = newDeck();
    deck.remove(".git");
    const outer = Bun.spawnSync(["git", "init", "-q"], { cwd: deck.tmp });
    expect(outer.exitCode).toBe(0);
    const s = await deck.serve();
    expect((await s.get("/api/archives")).body.unavailable).toContain("嵌在别的 git 仓库里");
    expect(deck.runOk("build")).not.toContain("留了一份");
    expect(
      Bun.spawnSync(["git", "for-each-ref", "refs/deck-archive"], {
        cwd: deck.tmp,
      }).stdout.toString(),
    ).toBe("");
    expect((await s.post("/api/archive/restore", { id: "0".repeat(40) })).status).toBe(409);
  });

  test("断网检查在内嵌图片旁边照样看得到远程的东西", async () => {
    await using deck = newDeck();
    deck.write(
      "assets/big.png",
      new Uint8Array(Array.from({ length: 256 * 400 }, (_, k) => k % 256)),
    );
    deck.swap(
      "text",
      "<ul ",
      '<img src="assets/big.png" alt=""><img src="https://example.com/far.png" alt=""><a href="https://example.com/link">链</a>\n    <ul ',
    );
    appendTheme(deck, "\n.x{background:url(https://example.com/bg.png)}\n");
    const said = deck.runOk("build");
    expect(said).toContain("注意，断网时加载不了：https://example.com/far.png");
    expect(said).toContain("注意，断网时加载不了：https://example.com/bg.png");
    expect(said).not.toContain("https://example.com/link");
    expect(said.split("断网时加载不了")).toHaveLength(3);
  });

  test("中文名字的页面文件按名字列出", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.write("pages/08-报价 明细.html", deck.page("text"));
    deck.runOk("build");
    const [withPage] = await timeline(s);
    expect(withPage.pages).toEqual(["报价 明细"]);
    await restore(s, { id: (await ids(s)).at(-1) });
    expect(deck.has("pages/08-报价 明细.html")).toBe(false);
    await restore(s, { id: withPage.id });
    expect(deck.has("pages/08-报价 明细.html")).toBe(true);
  });

  test("和现在比有什么不同，算上恢复会改的一切", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first] = await ids(s);
    expect((await s.post("/api/archive/compare", { id: first })).status).toBe(200);
    const differs = async () => (await s.get("/api/archives")).body.comparing.differs;
    expect(await differs()).toEqual({ pages: [], other: [], reordered: false });
    appendTheme(deck, "\n");
    deck.write("assets/new.svg", NEW_SVG);
    deck.write("pages/07-extra.html", deck.page("text"));
    deck.remove("pages/03-table.html");
    expect(await differs()).toEqual({
      pages: ["table", "extra"],
      other: ["图", "配色和字号"],
      reordered: false,
    });
    expect(await ids(s)).toEqual([first!]);
  });

  test("命令行拼装保留页面上选的对比", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first] = await ids(s);
    deck.swap("text", OLD_LINE, "改过的一条");
    expect((await s.post("/api/archive/compare", { id: first })).status).toBe(200);
    deck.runOk("build");
    const html = deck.read("index.html");
    expect(html).toContain('"old": ["text"]');
    expect(html).toMatch(/"compareArchive": \d+/);
    expect((await s.post("/api/archive/compare", { id: null })).status).toBe(200);
    deck.runOk("build");
    expect(deck.read("index.html")).not.toContain('"compareArchive":');
    expect(
      deck
        .git("for-each-ref", "--format=%(refname)", "refs/deck-archive")
        .split(/\s+/)
        .filter(Boolean),
    ).toEqual(["refs/deck-archive/main"]);
  });

  test("存档能按当时的样子拼出来看", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first] = await ids(s);
    appendTheme(deck, "\n.only-now{color:red}\n");
    deck.swap("text", OLD_LINE, "改过的一条");
    deck.remove("pages/03-table.html");
    deck.runOk("build");
    const before = deck.sources();
    const view = async (id: string) => {
      const r = await s.get(`/api/archive/view?id=${id}`);
      expect(r.status).toBe(200);
      return r.body as string;
    };
    const old = await view(first!);
    expect(old).toContain(OLD_LINE);
    expect(old).toContain('data-page="table"');
    expect(old).not.toContain("only-now");
    expect(old).not.toContain('id="sh-top"');
    expect(old).not.toContain("api/save");
    expect(await view((await ids(s))[0]!)).toContain("only-now");
    expect(deck.sources()).toEqual(before);
    expect(deck.git("status", "--porcelain", "--", "skeleton")).toBe("");
  });
});

describe("ServedArchive", () => {
  const payload = async (s: Server, html: string) => ({
    by: "小王",
    edits: [{ page: "text", lang: ZH, at: await s.at("text", ZH, { text: OLD_LINE }), html }],
  });

  test("通过本地服务先对比再恢复一页", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.runOk("build");
    const [first] = await ids(s);
    const old = deck.page("text");
    deck.swap("text", OLD_LINE, "改过的一条");
    deck.write("master.html", deck.read("master.html") + "\n");
    expect((await s.post("/api/archive/compare", { id: first })).status).toBe(200);
    expect(deck.read("index.html")).toContain('"old": ["text"]');
    const held = (await s.get("/api/archives")).body.comparing;
    expect([held.id, held.differs]).toEqual([
      first,
      { pages: ["text"], other: ["母版"], reordered: false },
    ]);
    expect(deck.config()).not.toHaveProperty("compare");
    const r = await s.post("/api/archive/restore", { id: first, page: "text" });
    expect([r.status, r.body.changed]).toEqual([200, ["pages/02-text.html"]]);
    expect(deck.page("text")).toBe(old);
    const now = (await s.get("/api/archives")).body;
    expect(now.comparing).toBeNull();
    expect(now.timeline.map((a: any) => a.kept_at)).toEqual(["after-restore", "build", "build"]);
    expect(deck.read("index.html")).not.toContain('"compareArchive":');
    const again = await s.post("/api/archive/restore", { id: first, page: "text" });
    expect(again.status).toBe(409);
    expect(again.body.error).toContain("一样");
    expect((await s.post("/api/archive/compare", { id: first })).status).toBe(200);
    expect((await s.post("/api/archive/compare", { id: null })).status).toBe(200);
    expect((await s.get("/api/archives")).body.comparing).toBeNull();
  });

  test("旧版的样子单独发成一页", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.runOk("build");
    const [first] = await ids(s);
    deck.swap("text", OLD_LINE, "改过的一条");
    const old = await s.get(`/api/archive/view?id=${first}`);
    expect(old.status).toBe(200);
    expect(old.body).toContain(OLD_LINE);
    expect((await s.get(`/api/archive/view?id=${"0".repeat(40)}`)).status).toBe(409);
  });

  test("在页面上保存也留一份", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.runOk("build");
    const before = (await timeline(s)).length;
    expect((await s.post("/api/save", await payload(s, "页面上改的"))).status).toBe(200);
    const now = await until("页面保存后的存档", async () => {
      const t = await timeline(s);
      return t.length > before && t;
    });
    expect([now.length, now[0].pages, now[0].kept_at]).toEqual([before + 1, ["text"], "page-save"]);
  });
});
