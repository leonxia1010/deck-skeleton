import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { leftInDeck, leftOnPage } from "../../src/forge/old/carried.ts";
import { Keep } from "../../src/forge/old/keep.ts";
import { openOld, shownTo, type Source } from "../../src/forge/old/source.ts";
import { cleanUp, type Deck, type Done, EN, newDeck, spawn, tempDir, ZH } from "../harness.ts";
import { FORGE_CLI } from "../roundtrip.ts";

afterAll(cleanUp);

const WEB = "assets/web/demo.html",
  put = (dir: string, files: Record<string, string>): void => {
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), body);
    }
  },
  notCarried = (...refs: string[]) => refs.map(ref => `${ref} 在老稿子的文件夹外面，没搬`);

function oldDeck(body = "", css = ""): Deck {
  const deck = newDeck({ langs: ZH });
  deck.remove("pages");
  deck.write(
    "pages/01-first.html",
    `<section class="slide" lang="${ZH}">\n<h2 class="ttl">第一页</h2>\n<div class="body">${body}</div>\n</section>\n`,
  );
  deck.write("theme.css", `${deck.read("theme.css")}\n${css}\n`);
  put(deck.tmp, { "outside/up.png": "外面的图" });
  return deck;
}

function opened(deck: Deck): Source {
  const stage = tempDir("old-stage-");
  return openOld(deck.dir, stage);
}

async function readAs(source: Source): Promise<string> {
  return (await shownTo(source, source.readers.each[0]!))!.html;
}

function built(files: Record<string, string>): Done {
  const dir = tempDir("forge-refs-"),
    block = { id: "demo", html: WEB, bbox: [100, 120, 400, 200], poster: "assets/web/demo.svg" };
  put(dir, {
    "deck.json": JSON.stringify({ title: "网页块" }),
    "deck.forge": JSON.stringify({
      schema: "deck.v1",
      width: 960,
      height: 540,
      langs: ["zh"],
      master: { zh: [] },
    }),
    "pages/01-first.forge": JSON.stringify({ zh: { blocks: [block] } }),
    "assets/web/demo.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>`,
    ...files,
  });
  return spawn([process.execPath, FORGE_CLI, "build", dir], dir);
}

describe("两条斜杠开头、其实指着这台电脑的路径", () => {
  test("老稿子里写了：不搬，清单里照写的样子说出来，读老稿子时也不去取", async () => {
    await using deck = oldDeck();
    const outside = join(deck.tmp, "outside/up.png"),
      refs = [`//${outside}`, `//localhost${outside}`, `//LOCALHOST${outside}?v=1`];
    deck.swap("first", "</div>", `<img src="${refs[0]}"><img src="${refs[1]}"></div>`);
    deck.write("theme.css", `${deck.read("theme.css")}\n.wall{background:url(${refs[2]})}\n`);
    const source = opened(deck);
    expect(source.outside.toSorted()).toEqual(
      notCarried(refs[2]!, `第 1 页的 ${refs[0]}`, `第 1 页的 ${refs[1]}`).toSorted(),
    );
    expect(await readAs(source)).not.toContain("outside/up.png");
  });

  test("真的网址还是网址：不说在文件夹外面，原样留着", async () => {
    const web = [
      "//cdn.example.com/x.js",
      "https://example.com/a.png",
      "http://localhost:3000/a.png",
    ];
    await using deck = oldDeck(web.map(url => `<img src="${url}">`).join(""));
    const source = opened(deck);
    expect(source.outside).toEqual([]);
    const html = await readAs(source);
    for (const url of web) expect(html).toContain(`src="${url}"`);
  });

  test.each([
    ["图片", `<img src="///etc/x.png">`, "///etc/x.png"],
    ["写了 localhost 的", `<img src="//localhost/etc/x.png">`, "//localhost/etc/x.png"],
    ["样式里的", `<style>p{background:url(///etc/x.png)}</style><p>字</p>`, "///etc/x.png"],
  ])("forge 稿子的网页块里写了：拼装停下，说不在 assets/ 里，不说是网上的：%s", (_, html, ref) => {
    const { code, out, err } = built({ [WEB]: html });
    expect(code).not.toBe(0);
    expect(err).toContain(`${WEB} 引的 ${ref} 不在 assets/ 里`);
    expect(out + err).not.toContain("网上的");
  });

  test("forge 稿子的网页块引了网上的：照样拼，说是网上的", () => {
    const { code, out } = built({ [WEB]: `<script src="//cdn.example.com/x.js"></script>` });
    expect(code).toBe(0);
    expect(out).toContain(`${WEB} 引了网上的 //cdn.example.com/x.js`);
  });
});

describe("老稿子自己的文件是指到文件夹外面的链接", () => {
  const OWN = [
    "pages/01-first.html",
    "theme.css",
    "tokens.css",
    "master.html",
    "deck.json",
    "skeleton/deck.css",
    "skeleton/VERSION",
    "skeleton/notes.js",
    "review/comments.json",
    "review/done.json",
  ];

  test.each(OWN)("停下，说是哪个文件、怎么办，不留半份新稿子：%s", async name => {
    await using deck = oldDeck();
    const outside = join(deck.tmp, "outside/linked"),
      dir = join(tempDir("from-html-"), "新稿子");
    if (deck.has(name)) renameSync(deck.path(name), outside);
    else put(deck.tmp, { "outside/linked": name.endsWith(".json") ? "{}" : ":root{}" });
    mkdirSync(dirname(deck.path(name)), { recursive: true });
    symlinkSync(outside, deck.path(name));
    const { code, out, err } = spawn(
      [process.execPath, FORGE_CLI, "new", dir, "--from", deck.dir],
      deck.tmp,
    );
    expect(code).not.toBe(0);
    expect(err).toContain(
      `没转：${name} 是个链接，或者在链接里，指到稿子目录外面。把链接换成真的文件，再转一次`,
    );
    expect(out + err).not.toContain(outside);
    expect(existsSync(dir)).toBe(false);
  });

  test("整个 pages/ 是链接也停下；指到文件夹里面的链接照样读", async () => {
    await using deck = oldDeck("<p>里面的一句</p>");
    renameSync(deck.path("theme.css"), deck.path("assets/theme.css"));
    symlinkSync("assets/theme.css", deck.path("theme.css"));
    expect(await readAs(opened(deck))).toContain("里面的一句");
    renameSync(deck.path("pages"), join(deck.tmp, "outside/pages"));
    symlinkSync(join(deck.tmp, "outside/pages"), deck.path("pages"));
    expect(() => opened(deck)).toThrow("没转：pages/01-first.html 是个链接");
  });
});

describe("没搬的链接，每种语言和母版里的都说", () => {
  const LINK = `<a href="assets/plan.pdf">方案</a>`,
    LINE = "1 处链接不是网址（如 assets/plan.pdf），链接没搬，字还在",
    SKIP = `<p data-ppt="skip">只在网页上</p>`,
    SKIPPED = `1 处标了 data-ppt="skip"（老稿子转 PPT 时跳过），新稿子转 PPT 时会带上`,
    both = (zh: string, en: string) =>
      `<section class="slide" lang="${ZH}">${zh}</section>\n<section class="slide" lang="${EN}">${en}</section>\n`;

  test.each([
    ["第一种语言", both(LINK + SKIP, "x")],
    ["第二种语言", both("字", LINK + SKIP)],
  ])("只写在%s里", async (_, text) => {
    await using deck = newDeck();
    deck.remove("pages");
    deck.write("pages/01-first.html", text);
    expect(opened(deck).pages.flatMap(leftOnPage)).toEqual([SKIPPED, LINE]);
  });

  test("只写在母版里", async () => {
    await using deck = newDeck();
    deck.write("master.html", both("字", LINK + SKIP));
    const source = opened(deck),
      lines = leftInDeck(source, new Keep(deck.dir, tempDir("new-deck-"), [], () => {}));
    expect(lines).toEqual(expect.arrayContaining([`母版里 ${SKIPPED}`, `母版里 ${LINE}`]));
  });
});
