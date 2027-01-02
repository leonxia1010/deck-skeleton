import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { configFor, leftInDeck, leftOnPage } from "../../src/forge/old/carried.ts";
import { Keep, NOWHERE } from "../../src/forge/old/keep.ts";
import { openOld, shownTo, type Source } from "../../src/forge/old/source.ts";
import { onDisk } from "../../src/forge/shelf.ts";
import { packNow } from "../../src/forge/webfile.ts";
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

type Carried = { files: Record<string, string>; html: string; packed: string; wrong: string[] };

async function carried(
  deck: Deck,
  cut: { html?: string; css?: string },
  left: string[] = [],
): Promise<Carried> {
  const dir = tempDir("new-deck-"),
    keep = new Keep(
      deck.dir,
      dir,
      [],
      () => "",
      ref => left.push(ref),
    ),
    html = await keep.piece("first", { html: "", css: "", families: [], ...cut }, ZH);
  keep.tidy(JSON.stringify([{ html }]));
  const { text, wrong } = packNow(onDisk(dir), html),
    files = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(file => statSync(join(dir, file)).isFile())
      .map(file => [file, readFileSync(join(dir, file), "utf8")] as const);
  return {
    files: Object.fromEntries(files),
    html: readFileSync(join(dir, html), "utf8"),
    packed: text,
    wrong,
  };
}

const inlined = (text: string): string => Buffer.from(text).toString("base64");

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

describe("各种写法引了文件夹外面的文件，都不搬、都说出来", () => {
  const OUT = "../outside/up.png";

  test.each([
    ["表格的 background", `<table background="${OUT}"><tr><td>字</td></tr></table>`, OUT],
    ["格子的 background", `<table><tr><td background="${OUT}">字</td></tr></table>`, OUT],
    ...[
      "fill",
      "stroke",
      "filter",
      "mask",
      "clip-path",
      "marker-start",
      "marker-mid",
      "marker-end",
    ].map(name => [
      `图形的 ${name}`,
      `<svg><path d="M0 0L9 9" ${name}="url(${OUT}#p)"/></svg>`,
      `${OUT}#p`,
    ]),
    [
      "用动画换上的图",
      `<svg><image href="assets/mark.svg"><set attributeName="href" to="${OUT}"/></image></svg>`,
      OUT,
    ],
    [
      "用动画轮着换的图",
      `<svg><image><animate attributeName="xlink:href" values="assets/mark.svg;${OUT}"/></image></svg>`,
      OUT,
    ],
  ])("%s", async (_, body, ref) => {
    await using deck = oldDeck(body);
    const source = opened(deck);
    expect(source.outside).toEqual(notCarried(`第 1 页的 ${ref}`));
    const html = await readAs(source);
    expect(html).not.toContain(OUT);
    const left: string[] = [],
      again = /<div class="body"[^>]*>([\s\S]*)<\/div>/.exec(html)![1]!,
      { wrong } = await carried(deck, { html: again }, left);
    expect({ left, wrong }).toEqual({ left: [], wrong: [] });
  });

  test("只指着页内的图形、没有文件的，一个字都不动", async () => {
    const body = `<svg fill="none"><path d="M0 0L9 9" fill="url(#p)" clip-path="polygon(0 0, 9px 9px)" marker-end="url('#m')"/><animate attributeName="x" values="1;2" to="3"/></svg>`;
    await using deck = oldDeck(body);
    const source = opened(deck);
    expect(source.outside).toEqual([]);
    expect((await readAs(source)).replaceAll(/ data-e="\d+"/g, "")).toContain(body);
    const { html, wrong } = await carried(deck, { html: body });
    expect(html).toContain(body);
    expect(wrong).toEqual([]);
  });
});

describe("老稿子用到的文件，自己又引了别的文件", () => {
  test("样式文件、网页、SVG 里面再引出去的：搬过去的那份里没有它，清单里说是哪个文件引的", async () => {
    const body = `<iframe src="assets/in/demo.html"></iframe><object data="assets/map.svg"></object><div class="wall"></div>`;
    await using deck = oldDeck(body, `@import "assets/extra.css";`);
    put(deck.dir, {
      "assets/extra.css": `.a{background:url(../../outside/up.png)}`,
      "assets/in/demo.html": `<link rel="stylesheet" href="look.css"><img src="ok.png"><img src="../../../outside/up.png">`,
      "assets/in/look.css": `@import "more.css";p{color:red}`,
      "assets/in/more.css": `p{background:url("../../../outside/up.png?v=2")}`,
      "assets/in/ok.png": "里面的图",
      "assets/map.svg": `<svg xmlns="http://www.w3.org/2000/svg"><image href="../../outside/up.png"/></svg>`,
    });
    const inner = [
      "assets/in/demo.html 里的 ../../../outside/up.png",
      "assets/in/more.css 里的 ../../../outside/up.png?v=2",
      "assets/map.svg 里的 ../../outside/up.png",
    ];
    expect(opened(deck).outside.toSorted()).toEqual(
      notCarried("assets/extra.css 里的 ../../outside/up.png", ...inner).toSorted(),
    );
    const left: string[] = [],
      { files, packed, wrong } = await carried(deck, { html: body }, left);
    expect(wrong).toEqual([]);
    expect(left.toSorted()).toEqual(inner.toSorted());
    expect(Object.keys(files).toSorted()).toEqual([
      "assets/in/demo.html",
      "assets/in/look.css",
      "assets/in/more.css",
      "assets/in/ok.png",
      "assets/map.svg",
      "assets/web/first.html",
    ]);
    expect(Object.values(files).join("\n")).not.toContain("outside");
    expect(files["assets/in/look.css"]).toBe(deck.read("assets/in/look.css"));
    expect(packed).toContain("data:text/html");
  });
});

describe("平常的文件名都搬得过去", () => {
  const PICTURE = "里面的图";

  test.each([
    ["空格和括号", "photo (1).png", `<img src="assets/photo (1).png">`],
    ["引用里写成 %20", "my photo.png", `<img src="assets/my%20photo.png">`],
    ["逗号", "a,b.png", `<img src="assets/a,b.png">`],
    ["& 号", "a&b.png", `<img src="assets/a&amp;b.png">`],
    ["单引号", "it's.png", `<img src="assets/it's.png">`],
    ["百分号", "增长 100%.png", `<img src="assets/增长 100%.png">`],
    ["井号", "a#1.png", `<img src="assets/a%231.png?v=2">`],
    [
      "行内样式里的底图",
      "a.png",
      `<div style="background: url(&quot;assets/a.png&quot;) no-repeat"></div>`,
    ],
    [
      "行内样式里带括号的底图",
      "photo (1).png",
      `<div style="background: url(&quot;assets/photo (1).png&quot;)"></div>`,
    ],
    ["srcset 里的", "a (2).png", `<img srcset="assets/a%20(2).png 1x, assets/a%20(2).png 2x">`],
    ["写了 ./ 的", "a.png", `<img src="./assets/a.png">`],
  ])("%s", async (_, name, html) => {
    await using deck = oldDeck();
    put(deck.dir, { [`assets/${name}`]: PICTURE });
    const { files, packed, wrong } = await carried(deck, { html });
    expect(wrong).toEqual([]);
    expect(files[`assets/${name}`]).toBe(PICTURE);
    expect(packed).toContain(`data:image/png;base64,${inlined(PICTURE)}`);
  });

  test("样式里没加引号、用反斜杠写的，和不在 assets/ 里的图，也搬", async () => {
    await using deck = oldDeck();
    put(deck.dir, { "assets/photo (1).png": PICTURE, "pics/旧 图.png": "另一张" });
    const { packed, wrong } = await carried(deck, {
      css: `.a{background:url(assets/photo\\ \\(1\\).png)}.b{background:url("pics/旧 图.png")}`,
    });
    expect(wrong).toEqual([]);
    expect(packed).toContain(inlined(PICTURE));
    expect(packed).toContain(inlined("另一张"));
  });

  test("引用后面指着文件里哪一块的，那一段还在", async () => {
    await using deck = oldDeck();
    put(deck.dir, { "assets/icons.svg": `<svg xmlns="http://www.w3.org/2000/svg"/>` });
    const { html } = await carried(deck, {
      html: `<svg><use href="assets/icons.svg#star"/></svg>`,
    });
    expect(html).toContain(`href="../icons.svg#star"`);
  });

  test("写成 ..%2f 的照样算文件夹外面的，不出错；文件夹里没有的，说找不到", async () => {
    const ref = "..%2foutside%2fup.png";
    await using deck = oldDeck(`<img src="${ref}">`);
    expect(opened(deck).outside).toEqual(notCarried(`第 1 页的 ${ref}`));
    const left: string[] = [],
      { html, wrong } = await carried(
        deck,
        { html: `<img src="${ref}"><img src="assets/gone (1).png">` },
        left,
      );
    expect(left).toEqual([ref]);
    expect(html).toContain(`<img src="${NOWHERE}">`);
    expect(wrong).toEqual([expect.stringContaining("找不到（按 assets/gone (1).png 找的）")]);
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
      lines = leftInDeck(
        source,
        new Keep(
          deck.dir,
          tempDir("new-deck-"),
          [],
          () => "",
          () => {},
        ),
      );
    expect(lines).toEqual(expect.arrayContaining([`母版里 ${SKIPPED}`, `母版里 ${LINE}`]));
  });
});

describe("老稿子的版本", () => {
  const PRESENTER = {
      name: { zh: "讲者", en: "Presenter" },
      audience: "external",
      notes: "internal",
    },
    EXTERNAL = { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
    INTERNAL = { name: { zh: "对内", en: "Internal" }, audience: "internal", notes: "internal" },
    dropped = (name: string) =>
      `版本「${name}」没搬：forge 里带讲稿不另算一种版本。要页面和「对外」一样、带讲稿的，导出「对外」时勾「带讲稿」`;

  function converted(versions?: object): { config: Record<string, unknown>; said: string[] } {
    const deck = newDeck();
    if (versions)
      deck.write(
        "deck.json",
        JSON.stringify({ ...(JSON.parse(deck.read("deck.json")) as object), versions }),
      );
    const said: string[] = [],
      config = configFor(
        opened(deck),
        undefined,
        new Keep(
          deck.dir,
          tempDir("new-deck-"),
          [],
          () => "",
          () => {},
        ),
        line => said.push(line),
      );
    return { config, said };
  }

  test("老稿子没写版本：新稿子也不写，和新建的 forge 稿子一样只有对内、对外；讲者版说明没搬", () => {
    const { config, said } = converted();
    expect(config).not.toHaveProperty("versions");
    expect(said).toEqual([dropped("讲者")]);
  });

  test("带讲稿的那种写在不带讲稿的前面，留下的还是不带讲稿的", () => {
    const { config, said } = converted({
      presenter: PRESENTER,
      external: EXTERNAL,
      internal: INTERNAL,
    });
    expect(config).not.toHaveProperty("versions");
    expect(said).toEqual([dropped("讲者")]);
  });

  test("老稿子自己加的版本照搬，带讲稿的那种还是不搬", () => {
    const board = { name: { zh: "董事会", en: "Board" }, audience: "board", notes: false };
    const { config, said } = converted({
      internal: INTERNAL,
      external: EXTERNAL,
      presenter: PRESENTER,
      board,
    });
    expect(config.versions).toEqual({ internal: INTERNAL, external: EXTERNAL, board });
    expect(said).toEqual([dropped("讲者")]);
  });
});
