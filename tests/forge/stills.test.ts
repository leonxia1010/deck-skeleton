import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join } from "node:path";
import { cleanUp, commandFor, Deck, REPO, type Server, spawn, tempDir, until } from "../harness.ts";
import { NEVER } from "../never.ts";
import { unzipSync } from "fflate";
import { readPptx } from "../pptx.ts";
import { PNG_BASE64, WEBP_BASE64 } from "../template.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  BROWSER = join(REPO, "tests", "fake-browser.ts");
const PAGE = "pages/01-p1.forge",
  HTML = "assets/web/demo.html",
  POSTER = "assets/web/demo.png",
  SHOT = `data:image/webp;base64,${WEBP_BASE64}`,
  HEAVY = `data:image/png;base64,${PNG_BASE64}`;
type Block = Record<string, unknown>;
const demo = (more: Block = {}): Block => ({
  id: "demo",
  html: HTML,
  bbox: [100, 120, 400, 200],
  ...more,
});

afterAll(cleanUp);

class Stills extends Deck {
  static with(...blocks: Block[]): Stills {
    const tmp = tempDir("forge-stills-"),
      deck = new Stills(join(tmp, "deck"), tmp, CLI);
    mkdirSync(join(tmp, "t"));
    deck.write("deck.json", JSON.stringify({ title: "网页块" }));
    deck.write(
      "deck.forge",
      JSON.stringify({
        schema: "deck.v1",
        width: 960,
        height: 540,
        langs: ["zh"],
        master: { zh: [] },
      }),
    );
    deck.write(HTML, "<!doctype html><p>一</p>");
    deck.write(POSTER, Buffer.from(PNG_BASE64, "base64"));
    deck.put(...blocks);
    return deck;
  }

  lightless = false;

  override get env(): Record<string, string | undefined> {
    return {
      ...super.env,
      CHROME: BROWSER,
      BROWSERS: join(this.tmp, "browsers"),
      ...(this.lightless ? { NO_LIGHT: "1" } : {}),
    };
  }

  put(...blocks: Block[]): void {
    this.write(PAGE, JSON.stringify({ zh: { blocks } }));
  }

  get browsers(): number[] {
    const log = join(this.tmp, "browsers");
    return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(Number) : [];
  }

  get temps(): string[] {
    return readdirSync(join(this.tmp, "t")).filter(
      name => name.startsWith("deck-") && name !== "deck-forge-stills",
    );
  }

  get shelved(): string[] {
    const shelf = join(this.tmp, "t", "deck-forge-stills");
    return existsSync(shelf)
      ? readdirSync(shelf).flatMap(name =>
          readdirSync(join(shelf, name)).map(file => join(shelf, name, file)),
        )
      : [];
  }

  get cached(): string[] {
    return this.shelved.map(file => basename(file)).filter(name => name.endsWith(".png"));
  }

  get light(): string[] {
    return this.shelved.filter(file => file.endsWith(".webp"));
  }

  get built(): string {
    return this.read("index.html");
  }

  media(): string[] {
    return Object.keys(unzipSync(readFileSync(join(this.tmp, "out.pptx"))))
      .filter(name => name.startsWith("ppt/media/"))
      .map(name => extname(name));
  }

  kinds(): Record<string, string> {
    const out = join(this.tmp, "out.pptx");
    this.runOk("pptx", "-o", out);
    return Object.fromEntries(
      readPptx(out).slides[0]!.shapes.map(shape => [shape.name, shape.kind]),
    );
  }
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const allGone = (deck: Stills) =>
  until("浏览器和临时文件都没了", async () => !deck.browsers.some(alive) && !deck.temps.length);
const shown = async (server: Server, picture: string) =>
  (await server.get(`/api/page?file=${PAGE}`)).body.secs[0].includes(picture);
const stillOn = (server: Server) => shown(server, SHOT);
const change = async (server: Server, op: string, more: object) => {
  const { revs } = (await server.get("/api/edit")).body;
  expect(
    (
      await server.post("/api/edit", {
        file: PAGE,
        rev: revs[PAGE],
        lang: "zh",
        id: "demo",
        op,
        ...more,
      })
    ).status,
  ).toBe(200);
};

describe("没配静止图的网页块，自动截一张", () => {
  test("转出的 PPTX 里是同一个位置的图；没变就不再开浏览器；改了网页重截，只留新的那张", async () => {
    await using deck = Stills.with(demo());
    expect(deck.runOk("build")).not.toContain("没有静止图");
    const first = deck.cached;
    expect([first.length, deck.browsers.length]).toEqual([1, 1]);
    expect(deck.kinds()).toEqual({ demo: "pic" });
    deck.runOk("build");
    expect(deck.browsers).toHaveLength(1);
    deck.write(HTML, "<!doctype html><p>二</p>");
    deck.runOk("build");
    expect([deck.browsers.length, deck.cached.length, deck.cached[0] === first[0]]).toEqual([
      2,
      1,
      false,
    ]);
    expect(deck.light).toHaveLength(1);
    deck.put({ id: "words", tbox: "字", bbox: [0, 0, 100, 40] });
    deck.runOk("build");
    expect([deck.browsers.length, deck.cached, deck.light]).toEqual([2, [], []]);
    await allGone(deck);
  });

  test("网页里放的是轻的那张，PPTX 和拿去印 PDF 的那一页里还是 PNG；以前只截过 PNG 的，再拼一次补上轻的", async () => {
    await using deck = Stills.with(demo());
    deck.runOk("build");
    expect([deck.built.includes(SHOT), deck.built.includes(HEAVY)]).toEqual([true, false]);
    const printed = `const { assemble } = await import("${REPO}/src/forge/build.ts"), { loadDeck } = await import("${REPO}/src/forge/deck.ts"), { cutOf } = await import("${REPO}/src/forge/flatten.ts"); const deck = loadDeck("${deck.dir}"), [html] = await assemble(deck, cutOf(deck, { vid: "external" }), false); console.log(JSON.stringify([html.includes("${SHOT}"), html.includes("${HEAVY}")]));`;
    expect(spawn([process.execPath, "-e", printed], deck.dir, deck.env).out.trim()).toBe(
      "[false,true]",
    );
    deck.kinds();
    expect(deck.media()).toEqual([".png"]);
    rmSync(deck.light[0]!);
    deck.runOk("pptx", "-o", join(deck.tmp, "out.pptx"));
    expect(deck.media()).toEqual([".png"]);
    deck.runOk("build");
    expect([deck.light.length, deck.cached.length, deck.built.includes(SHOT)]).toEqual([
      1,
      1,
      true,
    ]);
    await allGone(deck);
  });

  test("轻的那张截不成：PNG 照样在，网页和 PPTX 里都是图，不说没有静止图；以前只截过 PNG 的也一样；能截了就补上", async () => {
    await using deck = Stills.with(demo());
    deck.lightless = true;
    expect(deck.runOk("build")).not.toContain("没有静止图");
    expect([deck.cached.length, deck.light.length, deck.built.includes(HEAVY)]).toEqual([
      1,
      0,
      true,
    ]);
    expect(deck.kinds()).toEqual({ demo: "pic" });
    expect(deck.runOk("build")).not.toContain("没有静止图");
    expect(deck.built.includes(HEAVY)).toBe(true);
    deck.lightless = false;
    deck.runOk("build");
    expect([deck.light.length, deck.built.includes(SHOT)]).toEqual([1, true]);
    await allGone(deck);
  });

  test("同一份稿子两处同时要拼，只开一个浏览器", async () => {
    await using deck = Stills.with(demo());
    const twice = `const { assemble } = await import("${REPO}/src/forge/build.ts"), { loadDeck } = await import("${REPO}/src/forge/deck.ts"); await Promise.all([1, 2].map(() => assemble(loadDeck("${deck.dir}"), null)));`;
    expect(spawn([process.execPath, "-e", twice], deck.dir, deck.env)).toMatchObject({
      code: 0,
      err: "",
    });
    expect(deck.browsers).toHaveLength(1);
  });

  test("自己挑了图的不截", async () => {
    await using deck = Stills.with(demo({ poster: POSTER }));
    deck.runOk("build");
    expect(deck.kinds()).toEqual({ demo: "pic" });
    expect(deck.browsers).toEqual([]);
  });

  test("一直加载不完的网页：到时间就算了，说一句，别的块照样有图，浏览器不留", async () => {
    await using deck = Stills.with(demo({ id: "stuck", html: "assets/web/stuck.html" }), demo());
    deck.write("assets/web/stuck.html", `<!doctype html><p>${NEVER}</p>`);
    const said = deck
      .runOk("build")
      .split("\n")
      .filter(line => line.includes("没有静止图"));
    expect(said).toEqual([
      expect.stringMatching(/^注意，assets\/web\/stuck\.html 没有静止图.*网页太久没加载完/),
    ]);
    expect([deck.browsers.length, deck.cached.length]).toEqual([1, 1]);
    await allGone(deck);
  });

  test("截到一半命令被强行停掉：浏览器跟着没，临时文件也没留", async () => {
    await using deck = Stills.with(demo());
    deck.write(HTML, `<!doctype html><p>${NEVER}</p>`);
    const proc = Bun.spawn(commandFor(CLI, "build", []), {
      cwd: deck.dir,
      env: deck.env,
      stdout: "ignore",
      stderr: "ignore",
    });
    await until("浏览器开了", async () => deck.browsers.length === 1);
    expect([deck.browsers.map(alive), deck.temps.length]).toEqual([[true], 1]);
    proc.kill("SIGKILL");
    await proc.exited;
    await allGone(deck);
  });
});

describe("静止图存在系统临时目录里，不越积越多", () => {
  const shelfOf = (deck: Stills) => join(deck.tmp, "t", "deck-forge-stills");
  const onShelf = (deck: Stills) => readdirSync(shelfOf(deck)).sort();
  const build = (deck: Stills, dir: string) =>
    expect(spawn([process.execPath, CLI, "build", dir], dir, deck.env)).toMatchObject({
      code: 0,
      err: "",
    });
  const beside = (deck: Stills, name: string) => {
    const dir = join(deck.tmp, name);
    cpSync(deck.dir, dir, { recursive: true });
    const had = onShelf(deck);
    build(deck, dir);
    return { dir, folder: onShelf(deck).find(entry => !had.includes(entry))! };
  };

  test("稿子删了、挪走了，下一次拼别的稿子时它那几张图跟着清掉；还在的稿子一张不动，不重截", async () => {
    await using deck = Stills.with(demo());
    deck.runOk("build");
    const [own] = onShelf(deck),
      kept = beside(deck, "kept"),
      gone = beside(deck, "gone"),
      moved = beside(deck, "moved");
    expect(new Set([own, kept.folder, gone.folder, moved.folder]).size).toBe(4);
    rmSync(gone.dir, { recursive: true });
    renameSync(moved.dir, join(deck.tmp, "elsewhere"));
    const before = deck.browsers.length;
    deck.runOk("build");
    expect(onShelf(deck)).toEqual([own!, kept.folder].sort());
    build(deck, kept.dir);
    expect(deck.browsers.length).toBe(before);
  });

  test("没有网页块的稿子拼一次也会清", async () => {
    await using deck = Stills.with(demo());
    deck.runOk("build");
    const gone = beside(deck, "gone");
    rmSync(gone.dir, { recursive: true });
    const plain = join(deck.tmp, "plain");
    cpSync(deck.dir, plain, { recursive: true });
    writeFileSync(join(plain, PAGE), JSON.stringify({ zh: { blocks: [] } }));
    build(deck, plain);
    expect(onShelf(deck)).not.toContain(gone.folder);
  });

  test("以前的版本散放在那里的图清掉；认不出是谁的文件夹、别的文件、链接和链接那头的东西都不动；移动盘没插着的稿子也不动", async () => {
    await using deck = Stills.with(demo());
    const shelf = shelfOf(deck),
      sha = (letter: string) => letter.repeat(40),
      there = join(deck.tmp, "there"),
      png = `${sha("a")}-800x400.png`;
    for (const dir of [there, join(shelf, sha("b")), join(shelf, sha("d"))])
      mkdirSync(dir, { recursive: true });
    for (const file of [
      join(shelf, png),
      join(shelf, "notes.txt"),
      join(there, png),
      join(shelf, sha("b"), png),
      join(shelf, sha("d"), png),
    ])
      writeFileSync(file, "x");
    writeFileSync(join(shelf, sha("d"), "deck.txt"), "/Volumes/没插着的盘/稿子");
    symlinkSync(there, join(shelf, sha("c")));
    symlinkSync(join(there, png), join(shelf, `${sha("e")}-800x400.png`));
    deck.runOk("build");
    expect(onShelf(deck)).toEqual(
      expect.arrayContaining([
        "notes.txt",
        sha("b"),
        sha("c"),
        sha("d"),
        `${sha("e")}-800x400.png`,
      ]),
    );
    expect(onShelf(deck)).not.toContain(png);
    expect([readdirSync(there), readdirSync(join(shelf, sha("b")))]).toEqual([[png], [png]]);
  });

  test("那个文件夹自己是个链接：链接那头什么都不删", async () => {
    await using deck = Stills.with(demo());
    const there = join(deck.tmp, "there"),
      png = `${"a".repeat(40)}-800x400.png`;
    mkdirSync(there);
    writeFileSync(join(there, png), "x");
    symlinkSync(there, shelfOf(deck));
    deck.runOk("build");
    expect(readdirSync(there)).toContain(png);
  });
});

describe("开着本地服务", () => {
  test("去掉自己挑的图，页面上换回自动截的；别的改动不再开浏览器；看存档也不开", async () => {
    await using deck = Stills.with(demo({ poster: "assets/web/own.svg" }));
    deck.write("assets/web/own.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`);
    deck.git("init", "-q");
    const server = await deck.serve();
    expect([await stillOn(server), deck.browsers.length]).toEqual([false, 0]);
    await change(server, "image", { value: null });
    await until("自动截的图在页面上", () => stillOn(server));
    expect(deck.browsers).toHaveLength(1);
    await change(server, "bbox", { value: [120, 120, 400, 200] });
    expect([await stillOn(server), deck.browsers.length]).toEqual([true, 1]);
    const { timeline } = (await server.get("/api/archives")).body;
    expect((await server.get(`/api/archive/view?id=${timeline.at(-1).id}`)).status).toBe(200);
    expect(deck.browsers).toHaveLength(1);
  });

  test("截不成的网页，只要没改就不再试", async () => {
    await using deck = Stills.with(demo());
    deck.write(HTML, `<!doctype html><p>${NEVER}</p>`);
    const server = await deck.serve();
    expect(deck.browsers).toHaveLength(1);
    await change(server, "bbox", { value: [120, 120, 400, 200] });
    expect([await stillOn(server), deck.browsers.length]).toEqual([false, 1]);
    deck.write(HTML, "<!doctype html><p>好了</p>");
    await server.get("/api/mtime");
    expect([await stillOn(server), deck.browsers.length]).toEqual([true, 2]);
  });

  test("轻的那张截不成，页面上是 PNG；只要没改就不再开浏览器去试", async () => {
    await using deck = Stills.with(demo());
    const server = await deck.serve({ env: { NO_LIGHT: "1" } });
    expect([await shown(server, HEAVY), deck.browsers.length]).toEqual([true, 1]);
    await change(server, "bbox", { value: [120, 120, 400, 200] });
    expect([await shown(server, HEAVY), deck.browsers.length]).toEqual([true, 1]);
  });

  test("一次保存里网页块改了八回大小：只按最后的大小截一张，存完页面上就是它；不改大小的一次保存不开浏览器", async () => {
    await using deck = Stills.with(demo());
    const server = await deck.serve();
    const save = async (boxes: number[][]) => {
      let { rev } = (await server.get(`/api/page?file=${PAGE}`)).body,
        polled: Promise<unknown> | undefined;
      for (const [k, value] of boxes.entries()) {
        const done = await server.post("/api/edit", {
          file: PAGE,
          rev,
          lang: "zh",
          id: "demo",
          op: "bbox",
          value,
        });
        expect(done.status).toBe(200);
        rev = done.body.rev;
        if (k === 3) polled = server.get("/api/mtime");
      }
      expect(await stillOn(server)).toBe(true);
      await polled;
      expect((await server.get("/api/mtime")).body.error).toBe("");
    };
    expect(deck.browsers).toHaveLength(1);
    await save(Array.from({ length: 8 }, (_, k) => [100, 120, 410 + k * 10, 200]));
    expect([deck.browsers.length, deck.cached]).toEqual([
      2,
      [expect.stringMatching(/-960x400\.png$/)],
    ]);
    await save(Array.from({ length: 8 }, (_, k) => [100 + k * 5, 120, 480, 200]));
    expect(deck.browsers).toHaveLength(2);
  });

  test("网页块多过一轮能截的：服务先开起来，没轮到的是空框不写字；剩下的在后面截完，页面来问就换上，不算别人改了稿子；真截不成的才写字", async () => {
    const many = Array.from({ length: 20 }, (_, k) =>
      demo({ id: `w${k}`, html: `assets/web/w${k}.html`, bbox: [10 + k * 40, 20, 30, 30] }),
    );
    await using deck = Stills.with(...many);
    many.forEach((_, k) =>
      deck.write(`assets/web/w${k}.html`, `<!doctype html><p>${k === 16 ? NEVER : k}</p>`),
    );
    const server = await deck.serve();
    const page = async () => (await server.get(`/api/page?file=${PAGE}`)).body.secs[0] as string,
      stills = (html: string) => html.split(SHOT).length - 1,
      since = async (seen: object) => (await server.post("/api/since", seen)).body;
    const early = await page(),
      { drawn: before } = await since({ revs: {}, files: {}, web: {}, stills: {} });
    expect([stills(early), early.includes("缺静止图"), deck.built.includes("缺静止图")]).toEqual([
      16,
      false,
      false,
    ]);
    const late = await until(
      "剩下的截完",
      async () => {
        const html = await page();
        return stills(html) === 19 && html.includes("缺静止图") && html;
      },
      30,
    );
    expect(late.split("缺静止图").length - 1).toBe(1);
    await until("整页文件也跟上", async () => deck.built.includes("缺静止图"));
    expect(deck.browsers).toHaveLength(2);
    const { drawn, changed } = await since(before);
    expect(
      changed.map(({ file, quiet }: { file: string; quiet: boolean }) => [file, quiet]),
    ).toEqual([[PAGE, true]]);
    expect(stills(changed[0].secs[0])).toBe(19);
    expect((await since(drawn)).changed).toEqual([]);
    expect(
      (await since({ ...before, revs: { ...before.revs, [PAGE]: "old" } })).changed.map(
        ({ quiet }: { quiet: boolean }) => quiet,
      ),
    ).toEqual([false]);
  });

  test("存完没有人再看，过一会儿也会拼好、截好", async () => {
    await using deck = Stills.with(demo());
    const server = await deck.serve();
    for (const width of [500, 520]) await change(server, "bbox", { value: [100, 120, width, 200] });
    await until("按最后的大小截好", async () =>
      deck.cached.some(name => name.endsWith("-1040x400.png")),
    );
    expect(deck.browsers).toHaveLength(2);
  });
});
