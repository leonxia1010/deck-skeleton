import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CLI, commandFor, hasChrome, newDeck, spawn, tempDir, until, ZH } from "./harness.ts";

describe("命令行", () => {
  test("用法提示里没有已经去掉的 pptx --forge", () => {
    const done = spawn([process.execPath, CLI, "不认识的命令"], tempDir());
    expect(done.code).toBe(2);
    expect(done.err).toContain("pptx");
    expect(done.err).not.toContain("--forge 目录");
  });

  test("new --langs 里一种语言都没有，说一句，不建", () => {
    const tmp = tempDir();
    mkdirSync(join(tmp, "t"));
    const dir = join(tmp, "空语言");
    const done = spawn(commandFor(CLI, "new", [dir, "--langs", ","]), tmp, {
      ...process.env,
      TMPDIR: join(tmp, "t"),
    });
    expect(done.code).toBe(1);
    expect(done.err).toContain("--langs");
    expect(existsSync(dir)).toBe(false);
  });

  test("新稿子的 .gitignore 忽略 .DS_Store 和拼好的网页，不忽略 master.html", async () => {
    await using deck = newDeck();
    expect(deck.read(".gitignore")).toBe(".DS_Store\n/*.html\n!/master.html\n");
  });
});

describe("页面写法", () => {
  test("新稿子没有母版；在 master.html 每种语言里加上 logo 那一行，除了写着不要母版的封面，每页都有", async () => {
    await using deck = newDeck();
    const pagesWithLogo = () =>
      [
        ...deck
          .read("index.html")
          .matchAll(
            / id="([^"]*)"[^>]*>\n<div class="master" data-ppt="master"><img data-m="logo"/g,
          ),
      ].map(found => found[1]);
    expect(pagesWithLogo()).toEqual([]);
    deck.write(
      "master.html",
      deck
        .read("master.html")
        .replaceAll("</section>", '  <img data-m="logo" src="assets/mark.svg" alt="">\n</section>'),
    );
    deck.runOk("build");
    expect(pagesWithLogo()).toEqual([
      "text",
      "table",
      "chart",
      "group",
      "backup",
      "text-en",
      "table-en",
      "chart-en",
      "group-en",
      "backup-en",
    ]);
  });

  test.each(["<![foo bar]>", "<![123]>"])("不认识的 %s 说一句，退出码 1", async odd => {
    await using deck = newDeck();
    deck.swap("text", "<h2", `${odd}\n    <h2`);
    const done = deck.run("build");
    expect(done.code).toBe(1);
    expect(done.err.trim().split("\n")).toHaveLength(1);
    expect(done.err).toContain("<![");
  });
});

describe("本地服务", () => {
  test("版本名没写中文时，整页标给谁看的记录写版本编号", async () => {
    await using deck = newDeck();
    deck.setConfig({
      versions: {
        external: { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
        client: { name: { en: "Client" }, audience: "client", notes: false },
      },
    });
    deck.runOk("build");
    const s = await deck.serve();
    const files = readdirSync(deck.path("pages"))
      .filter(f => f.endsWith(".html"))
      .sort();
    const list = files.map(f => ({
      name: f.replace(/^\d+[-_]/, "").slice(0, -5),
      hidden: deck.read(`pages/${f}`).split("<section")[0]!.includes("<!-- hidden -->"),
      for: null as string[] | null,
      from: null,
    }));
    list.find(w => w.name === "chart")!.for = ["client"];
    const r = await s.post("/api/save", {
      edits: [],
      pages: { base: files, was: list.map(w => ({ ...w, for: null })), want: list },
    });
    expect(r.status).toBe(200);
    expect(r.body.pagesError).toBe("");
    expect(deck.json("review/changes.json").at(-1).label).toBe("整页只给client");
  });

  test.each([
    ["<td><br></td>", ""],
    ["<td></td>", "<br>"],
    ["<td><br/></td>", "<br>"],
  ])("空格子 %s 交上来 %p，不算改动", async (cell, html) => {
    await using deck = newDeck();
    deck.swap("table", "<td>表格</td>", cell);
    deck.runOk("build");
    const s = await deck.serve();
    const before = deck.page("table");
    const at = await s.at("table", ZH, { tag: "td", text: "" });
    const out = await s.save([{ page: "table", lang: ZH, at, html }]);
    expect(out.saved).toEqual([0]);
    expect(deck.page("table")).toBe(before);
    expect(deck.has("review/changes.json")).toBe(false);
  });

  test("开 --lan 时，别的设备也不能改出血线和母版位置", async () => {
    await using deck = newDeck();
    const s = await deck.serve({ lan: true });
    const lan = await until(
      "服务打出局域网地址",
      async () => /其他设备：http:\/\/([^:/]+):/.exec(s.log())?.[1],
    );
    const before = deck.read("deck.json");
    const grid = await s.put("/api/grid", { name: "bleed-x", value: 50 }, { host: lan });
    const master = await s.put(
      "/api/master",
      { name: "logo", box: { x: 1, y: 2, w: 3 } },
      { host: lan },
    );
    expect([grid.status, master.status]).toEqual([403, 403]);
    expect(deck.read("deck.json")).toBe(before);
    expect((await s.put("/api/grid", { name: "bleed-x", value: 50 })).status).toBe(200);
  });

  test("存档的列表、哪一份里删了哪些页、以前的整份：别的设备看不到，这台电脑上换个主机名来问也看不到，说的是同一句", async () => {
    await using deck = newDeck();
    deck.runOk("build");
    const s = await deck.serve({ lan: true });
    const lan = await until(
      "服务打出局域网地址",
      async () => /其他设备：http:\/\/([^:/]+):/.exec(s.log())?.[1],
    );
    const id = (await s.get("/api/archives")).body.timeline.at(-1).id,
      paths = ["/api/archives", `/api/archive/pages?id=${id}`];
    const why = "只在这台电脑上、用 127.0.0.1 或 localhost 打开才能看",
      view = `/api/archive/view?id=${id}`;
    for (const how of [{ host: lan }, { headers: { Host: "deck.example:8765" } }]) {
      for (const path of paths)
        expect([path, await s.get(path, how)]).toEqual([
          path,
          { status: 403, body: { error: why } },
        ]);
      expect(await s.get(view, how)).toEqual({ status: 403, body: why });
    }
    for (const path of [...paths, view])
      expect([path, (await s.get(path)).status]).toEqual([path, 200]);
  });

  test("看旧存档：骨架升级以后用新骨架重拼，不拿升级前的缓存", async () => {
    await using deck = newDeck();
    deck.swap("text", "<h2", "<!-- 改一下 -->\n    <h2");
    deck.runOk("build");
    const s = await deck.serve();
    const id = (await s.get("/api/archives")).body.timeline.at(-1).id;
    expect((await s.get(`/api/archive/view?id=${id}`)).status).toBe(200);
    deck.write("skeleton/VERSION", "9.9.9\n");
    deck.write("skeleton/deck.css", deck.read("skeleton/deck.css") + "\n.新骨架{}\n");
    const after = await s.get(`/api/archive/view?id=${id}`);
    expect(after.status).toBe(200);
    expect(after.body).toContain(".新骨架{}");
  });
});

describe.skipIf(!hasChrome())("按 Ctrl+C", () => {
  test.each([
    ["pptx", "deck-pptx-"],
    ["check", "deck-check-"],
  ] as const)("%s 中途停下，不留临时目录", async (command, prefix) => {
    await using deck = newDeck();
    const tmp = join(deck.tmp, "t");
    const proc = Bun.spawn(commandFor(CLI, command, []), {
      cwd: deck.dir,
      env: deck.env,
      stdout: "ignore",
      stderr: "ignore",
    });
    await until(
      "临时目录出现",
      async () =>
        readdirSync(tmp).some(f => f.startsWith(prefix)) &&
        existsSync(
          join(
            tmp,
            readdirSync(tmp).find(f => f.startsWith(prefix))!,
            "chrome",
          ),
        ),
      30,
    );
    proc.kill("SIGINT");
    await proc.exited;
    await Bun.sleep(500);
    expect(readdirSync(tmp).filter(f => f.startsWith(prefix))).toEqual([]);
  });
});
