import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { asUri, Chrome, evaluate } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import {
  cleanUp,
  hasChrome,
  openPageAtScreenScale,
  REPO,
  spawn,
  tempDir,
  until,
} from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { LANGS, rewrite, Service, sourcesIn, SUMMARY } from "./service.ts";
import { readPptx } from "../pptx.ts";
import { midReload, overviewSlides, presenterNextSlide, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  EMU = 12700,
  SCALE = 2;
const cli = (dir: string, args: string[], env: Record<string, string> = {}) =>
  spawn([process.execPath, CLI, ...args], dir, { ...process.env, ...env });
const noBrowser = () => ({ CHROME: Bun.which("false")!, TMPDIR: tempDir("forge-no-browser-") });
const PNG = Buffer.from(PNG_BASE64, "base64"),
  HTML = "assets/web/demo.html",
  POSTER = "assets/web/demo.png";
const DECK = { schema: "deck.v1", width: 960, height: 540, langs: ["zh"], master: { zh: [] } };
const DEMO = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="look/demo.css"><body><button id="hit" style="position:absolute;left:0;top:0;width:120px;height:80px">点</button><input id="word" style="position:absolute;left:0;top:200px;width:200px;height:40px"><img src="demo.png" alt=""><script src="demo.js"></script></body>`;
const JS = `const say = what => parent.postMessage({ demo: what }, "*"); say("live"); document.getElementById("hit").onclick = () => say("hit"); document.getElementById("word").oninput = e => say(e.target.value); setInterval(() => say("tick"), 100);`;
const FILES: Record<string, string | Uint8Array> = {
  [HTML]: DEMO,
  "assets/web/look/demo.css": `@import "more.css"; body { background: url(../demo.png) }`,
  "assets/web/look/more.css": "button { color: rgb(1, 2, 3) }",
  "assets/web/demo.js": JS,
  [POSTER]: PNG,
};
const demo = (more: Record<string, unknown> = {}) => ({
  id: "demo",
  html: HTML,
  bbox: [100, 120, 400, 200],
  poster: POSTER,
  ...more,
});
const page = (...blocks: Record<string, unknown>[]) => ({
  zh: { blocks: [{ id: "title", tbox: "标题", bbox: [56, 40, 800, 40] }, ...blocks] },
});

const FONT = "assets/web/own.ttf",
  FACE = "@font-face{font-family:Own;src:url(own.ttf)}",
  TELL = `<script>const [words, image] = [document.querySelector("p"), document.querySelector("img")], wide = font => { words.style.font = "40px " + font; return words.getBoundingClientRect().width; }; (function look() { if (image.naturalWidth && wide("Own,monospace") !== wide("monospace")) parent.postMessage({ demo: document.title }, "*"); else requestAnimationFrame(look); })();</script>`,
  SHARING = ["one", "two", "three"],
  sharing = (name: string, k: number) => ({
    id: name,
    html: `assets/web/${name}.html`,
    bbox: [100, 120 + k * 120, 400, 100],
    poster: "assets/web/still.png",
  }),
  sheet = (name: string, look: string) =>
    `<!doctype html><meta charset="utf-8"><title>${name}</title>${look}<p style="position:absolute">字 Wide</p><img src="demo.png" alt="">${TELL}`,
  SHARED: Record<string, string | Uint8Array> = {
    [FONT]: readFileSync("/System/Library/Fonts/Supplemental/Arial.ttf"),
    [POSTER]: Buffer.concat([PNG, Buffer.alloc(3000, 7)]),
    "assets/web/still.png": PNG,
    "assets/web/two.css": `${FACE} p { color: red }`,
    "assets/web/three.css": `${FACE} p { color: blue }`,
    "assets/web/one.html": sheet("one", `<style>${FACE}</style>`),
    "assets/web/two.html": sheet("two", '<link rel="stylesheet" href="two.css">'),
    "assets/web/three.html": sheet("three", '<link rel="stylesheet" href="three.css">'),
  };

afterAll(cleanUp);

function put(dir: string, files: Record<string, string | Uint8Array>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}
function deck(pages: Record<string, unknown>[], files = FILES): string {
  const dir = tempDir("forge-web-");
  put(dir, {
    "deck.json": JSON.stringify({ title: "网页块" }),
    "deck.forge": JSON.stringify(DECK),
    ...files,
  });
  pages.forEach((p, k) => put(dir, { [`pages/0${k + 1}-p${k + 1}.forge`]: JSON.stringify(p) }));
  return dir;
}
function said(dir: string, args: string[], env: Record<string, string> = {}): string {
  const done = cli(dir, args, env);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}
function pictures(
  dir: string,
  env: Record<string, string> = {},
): { id: string; box: number[]; image: Uint8Array }[] {
  const out = join(dir, "out.pptx");
  said(dir, ["pptx", dir, "-o", out], env);
  const files = unzipSync(readFileSync(out)),
    xml = strFromU8(files["ppt/slides/slide1.xml"]!),
    rels = strFromU8(files["ppt/slides/_rels/slide1.xml.rels"]!);
  return [
    ...xml.matchAll(
      /<p:pic>[\s\S]*?name="([^"]*)"[\s\S]*?r:embed="([^"]+)"[\s\S]*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>[\s\S]*?<\/p:pic>/g,
    ),
  ].map(([, id, rel, ...box]) => {
    const target = [...rels.matchAll(/<Relationship [^>]*>/g)]
      .map(m => m[0])
      .find(r => r.includes(`Id="${rel}"`))!
      .match(/Target="\.\.\/([^"]+)"/)![1];
    return { id: id!, box: box.map(v => Number(v) / EMU), image: files[`ppt/${target}`]! };
  });
}
const single = (...blocks: Record<string, unknown>[]) => deck([page(...blocks)]);

describe("网页块转成 PPTX", () => {
  test("写了 poster：同一个位置同样大小的一张图，就是 poster", () => {
    const [pic, ...rest] = pictures(single(demo()));
    expect(rest).toEqual([]);
    expect([pic!.id, pic!.box]).toEqual(["demo", [100, 120, 400, 200]]);
    expect(Buffer.from(pic!.image).equals(PNG)).toBe(true);
  });

  test("没有静止图又没有浏览器，网页块有一部分在画布外面：提醒说的是人话，点名第几页哪一块；母版和版式上的字块也一样", () => {
    const out = { tbox: "画布外", bbox: [-50, 10, 100, 20] },
      layouts = { "甲/乙": { zh: [{ id: "side", ...out }] } };
    const dir = deck([
      { layout: "甲/乙", ...page(demo({ poster: undefined, bbox: [900, 480, 200, 200] })) },
    ]);
    put(dir, {
      "deck.forge": JSON.stringify({
        ...DECK,
        master: { zh: [{ id: "corner", ...out }] },
        layouts,
      }),
    });
    const lines = said(dir, ["pptx", dir, "-o", join(dir, "out.pptx")], noBrowser())
      .split("\n")
      .filter(line => /超出画布|extends beyond/.test(line));
    expect(lines).toEqual(
      ["母版的块 corner ", "版式「甲/乙」的块 side ", "第 1 页的块 demo "].map(where =>
        expect.stringContaining(`转 PPTX 时注意，${where}超出画布`),
      ),
    );
  });

  test("放在 group 里也一样换成图；带 step 的照样逐项出现", () => {
    const dir = single(
      { id: "g", group: [demo({ bbox: [10, 20, 400, 200] })], bbox: [100, 100, 420, 240] },
      demo({ id: "later", step: 1, enter: "fade" }),
    );
    expect(pictures(dir).map(p => p.id)).toEqual(["demo", "later"]);
    expect(
      strFromU8(unzipSync(readFileSync(join(dir, "out.pptx")))["ppt/slides/slide1.xml"]!),
    ).toContain("<p:timing");
  });
});

describe("拼进单文件", () => {
  test("HTML 引的样式、样式里引的样式和图、脚本、图片都装进去，断网也能放", () => {
    const dir = single(demo());
    said(dir, ["build", dir]);
    const html = readFileSync(join(dir, "index.html"), "utf8"),
      web = sourcesIn(html);
    expect(Object.keys(web)).toEqual([HTML]);
    expect(web[HTML]).not.toMatch(/(?:src|href)="(?!data:)/);
    const css = Buffer.from(
      /href="data:text\/css;base64,([^"]+)"/.exec(web[HTML]!)![1]!,
      "base64",
    ).toString();
    expect(css).toContain(`url(data:image/png;base64,${PNG_BASE64})`);
    expect(
      Buffer.from(/@import "data:text\/css;base64,([^"]+)"/.exec(css)![1]!, "base64").toString(),
    ).toBe(FILES["assets/web/look/more.css"] as string);
  });

  const packed = (files: Record<string, string | Uint8Array>): string => {
    const dir = deck([page(demo())], { ...FILES, ...files });
    said(dir, ["build", dir]);
    return sourcesIn(readFileSync(join(dir, "index.html"), "utf8"))[HTML]!;
  };
  const unpacked = (text: string, type: string) =>
    [...text.matchAll(new RegExp(`data:${type};(?:charset=utf-8;)?base64,([\\w+/=]+)`, "g"))].map(
      ([, body]) => Buffer.from(body!, "base64").toString(),
    );

  test("三个网页块用同一个字体文件、同一张图：拼出来的网页里各只存一份，拼两次一样", () => {
    const dir = deck([page(...SHARING.map(sharing))], SHARED),
      build = () => {
        said(dir, ["build", dir]);
        return readFileSync(join(dir, "index.html"), "utf8");
      };
    const html = build();
    for (const file of [FONT, POSTER])
      expect(html.split(Buffer.from(SHARED[file]!).toString("base64"))).toHaveLength(2);
    expect(html.length).toBeLessThan(SHARED[FONT]!.length * 3);
    expect(build()).toBe(html);
  });

  test("Windows 记事本存的文件开头有 BOM：装进去的样式里没有它，第一条规则才有效", () => {
    const [css] = unpacked(
      packed({
        [HTML]: `\ufeff<!doctype html><link rel="stylesheet" href="a.css">`,
        "assets/web/a.css": "\ufeffbutton { color: red }",
      }),
      "text/css",
    );
    expect(css).toBe("button { color: red }");
  });

  test.each([
    ["逗号后面没空格", "demo.png 1x,look/two.png 2x"],
    ["逗号后面有空格", "demo.png 1x, look/two.png 2x"],
    ["没写倍数", "demo.png, look/two.png"],
  ])("srcset 里的图都装进去：%s", (_, srcset) => {
    const web = packed({
      [HTML]: `<!doctype html><img srcset="${srcset}">`,
      "assets/web/look/two.png": PNG,
    });
    expect([...web.matchAll(/data:image\/png;base64,[\w+/=]+/g)]).toHaveLength(2);
    expect(web).not.toMatch(/\.png/);
  });

  test("网页里再套的网页，它自己引的样式和图也一直装到底", () => {
    const web = packed({
      [HTML]: `<!doctype html><iframe src="in/one.html"></iframe><iframe srcdoc="<img src='demo.png' alt='&amp;quot;'>"></iframe>`,
      "assets/web/in/one.html": `<link rel="stylesheet" href="../look/demo.css"><iframe src="two.html"></iframe>`,
      "assets/web/in/two.html": `<img src="../demo.png">`,
    });
    expect(web).toContain(
      `<img src='`.replace("'", "&quot;") + `data:image/png;base64,${PNG_BASE64}`,
    );
    const [one] = unpacked(web, "text/html"),
      [two] = unpacked(one!, "text/html");
    expect(unpacked(one!, "text/css")[0]).toContain(`url(data:image/png;base64,${PNG_BASE64})`);
    expect(two).toBe(`<img src="data:image/png;base64,${PNG_BASE64}">`);
  });

  test("注释里提到的文件不算引用", () => {
    expect(
      packed({
        [HTML]: `<!doctype html><!-- <img src="old.png"> --><style>/* url(old.png) @import "old.css" */ p { color: red }</style><link rel="stylesheet" href="a.css">`,
        "assets/web/a.css": `/* 以前是 url(old.png) */ p::before { content: "url(old.png)" }`,
      }),
    ).toContain("color: red");
  });

  test.each([["it's"], ["a&b"], ["数 据"]])(
    "文件名里有特别的字，网页块照样活，静止图也在：%s",
    name => {
      const html = `assets/web/${name}.html`,
        poster = `assets/web/${name}.png`,
        dir = deck([page(demo({ html, poster }))], {
          ...FILES,
          [html]: "<p>动</p>",
          [poster]: PNG,
        });
      said(dir, ["build", dir]);
      const built = readFileSync(join(dir, "index.html"), "utf8");
      expect(Object.keys(sourcesIn(built))).toEqual([html]);
      expect(built).toContain(`src="data:image/png;base64,${PNG_BASE64}"`);
    },
  );

  test("只给自己人看的网页块，对外版里一点都没有", () => {
    const dir = single(demo({ for: ["internal"] }));
    said(dir, ["build", dir, "--final"]);
    const html = readFileSync(join(dir, `${dir.split("/").pop()}.html`), "utf8");
    expect(html).not.toContain("demo.html");
    expect(sourcesIn(html)).toEqual({});
  });

  test("引了网上的东西照样拼，提醒断网放不出来", () => {
    const dir = deck([page(demo())], {
      ...FILES,
      [HTML]: DEMO + `<script src="https://example.com/a.js"></script>`,
    });
    expect(said(dir, ["build", dir])).toContain(
      `注意，${HTML} 引了网上的 https://example.com/a.js，断网放映时出不来。存进 assets/ 再引`,
    );
  });
});

describe("网页块里的链接指到本机的文件", () => {
  const LINKS = `<a href="report.html">一</a><a href="../files/plan.pdf#p2">二</a><a href="file:///tmp/x.pdf">三</a><svg><a xlink:href="deep/map.html">四</a></svg><map><area href="room.html"></map>`;
  const FINE = `<a href="https://example.com">网</a><a href="//example.com/a">网</a><a href="#top">上</a><a href="mailto:a@example.com">信</a><a href="tel:123">话</a><a href="data:text/plain,1">数</a><a href="">空</a><a>没写</a>`;
  const LOCAL = [
    "report.html",
    "../files/plan.pdf#p2",
    "file:///tmp/x.pdf",
    "deep/map.html",
    "room.html",
  ];
  const line = (from: string, to: string) =>
    `注意，${from} 里有链接指到本机的文件 ${to}，发出去以后点不开。那个文件不会装进网页。改成网址，或者去掉这个链接`;
  const linesIn = (out: string) => out.split("\n").filter(text => text.includes("里有链接指到"));

  test("拼装逐个说出来，照样拼；网址、页内的、邮件、电话不说；套在里面的网页也看", () => {
    const dir = deck([page(demo())], {
      ...FILES,
      [HTML]: `${DEMO}${LINKS}${FINE}<iframe src="in.html"></iframe>`,
      "assets/web/in.html": `<!doctype html><a href="other.html">里</a>`,
      "assets/web/report.html": "<p>报告</p>",
    });
    const want = [...LOCAL.map(to => line(HTML, to)), line("assets/web/in.html", "other.html")];
    expect(linesIn(said(dir, ["build", dir]))).toEqual(want);
    expect(readFileSync(join(dir, "index.html"), "utf8")).not.toContain("报告");
    put(dir, { [HTML]: `${DEMO}${FINE}` });
    expect(linesIn(said(dir, ["build", dir]))).toEqual([]);
  });

  test.skipIf(!hasChrome())("查稿也说", () => {
    const dir = deck([page(demo())], { ...FILES, [HTML]: `${DEMO}<a href="report.html">一</a>` });
    expect(linesIn(said(dir, ["check", dir]))).toEqual([line(HTML, "report.html")]);
  });
});

describe("写坏了报清楚，拼装和转 PPTX 都停下", () => {
  const at = "pages/01-p1.forge 的 zh 里的块 demo：";
  test.each<[string, Record<string, unknown>, Record<string, string>, string]>([
    ["文件不存在", { html: "assets/web/none.html" }, {}, `找不到 html 写的 assets/web/none.html`],
    ["不在 assets/ 里", { html: "web/demo.html" }, {}, "html 写的 web/demo.html 不在 assets/ 里"],
    [
      "用 .. 跑出 assets/",
      { html: "assets/../deck.html" },
      {},
      "html 写的 assets/../deck.html 不在 assets/ 里",
    ],
    ["不是 HTML 的后缀", { html: POSTER }, {}, `html 写的 ${POSTER} 不是 HTML 文件`],
    ["内容不是 HTML", {}, { [HTML]: "只有一句话" }, `html 写的 ${HTML} 不是 HTML 文件`],
    ["没写大小", { bbox: undefined }, {}, "要写 bbox"],
    [
      "poster 不存在",
      { poster: "assets/web/none.png" },
      {},
      "找不到 poster 写的 assets/web/none.png",
    ],
    ["HTML 引的文件找不到", {}, { [HTML]: `<img src="gone.png">` }, `${HTML} 引的 gone.png 找不到`],
    [
      "srcset 里的图找不到",
      {},
      { [HTML]: `<img srcset="demo.png 1x,gone.png 2x">` },
      `${HTML} 引的 gone.png 找不到`,
    ],
    [
      "引了本机的绝对地址",
      {},
      { [HTML]: `<img src="file:///tmp/a.png">` },
      `${HTML} 引的 file:///tmp/a.png 装不进网页`,
    ],
    [
      "套着的网页引的图找不到",
      {},
      { [HTML]: `<iframe src="in.html"></iframe>`, "assets/web/in.html": `<img src="gone.png">` },
      "assets/web/in.html 引的 gone.png 找不到",
    ],
    [
      "两份样式互相引",
      {},
      { "assets/web/look/more.css": `@import "demo.css";` },
      "assets/web/look/demo.css → assets/web/look/more.css → assets/web/look/demo.css",
    ],
    [
      "套着的网页套回自己",
      {},
      { [HTML]: `<iframe src="demo.html"></iframe>` },
      `${HTML} → ${HTML}`,
    ],
    [
      "url 里有空格又没加引号",
      {},
      { [HTML]: `<style>p { background: url(a b.png) }</style>` },
      `${HTML} 里的 url(a b.png) 写坏了`,
    ],
    [
      "HTML 引到 assets/ 外面",
      {},
      { [HTML]: `<img src="../../deck.json">` },
      `${HTML} 引的 ../../deck.json 不在 assets/ 里`,
    ],
    [
      "一层套一层，套得太深",
      {},
      Object.fromEntries([
        [HTML, `<iframe src="d1.html"></iframe>`],
        ...Array.from({ length: 40 }, (_, k) => [
          `assets/web/d${k + 1}.html`,
          k < 39 ? `<iframe src="d${k + 2}.html"></iframe>` : "<p>到底了</p>",
        ]),
      ]),
      "assets/web/d32.html 引的 d33.html 套得太深了，一个网页里最多套 32 层。去掉几层",
    ],
    [
      "引了一千多个文件",
      {},
      Object.fromEntries([
        [HTML, Array.from({ length: 1001 }, (_, k) => `<img src="n${k}.svg">`).join("")],
        ...Array.from({ length: 1001 }, (_, k) => [`assets/web/n${k}.svg`, "<svg/>"]),
      ]),
      `${HTML} 引的文件太多，一个网页最多引 1000 个。少引几个，或者把小图拼成一张`,
    ],
    [
      "同一个大文件引了很多次，装起来超过 512 MB",
      {},
      {
        [HTML]: `<img src="big.svg">`.repeat(30),
        "assets/web/big.svg": `<svg/>${" ".repeat(15_000_000)}`,
      },
      `${HTML} 连同它引的文件装成一个网页，超过 512 MB，浏览器放不出来。把大的图或视频压小，或者少引几次`,
    ],
  ])("%s", (_, block, files, why) => {
    const dir = deck([page(demo(block))], { ...FILES, ...files });
    for (const command of ["build", "pptx"]) {
      const done = cli(dir, [command, dir]);
      expect(done.code).not.toBe(0);
      expect(done.err).toContain(at);
      expect(done.err).toContain(why);
    }
  });

  test("两页各放一个三百多 MB 的网页，加起来超过 512 MB：拼装停下，说是整份稿子的", () => {
    const other = "assets/web/other.html",
      many = `<img src="big.svg">`.repeat(16),
      dir = deck([page(demo()), page(demo({ html: other }))], {
        ...FILES,
        [HTML]: many,
        [other]: many,
        "assets/web/big.svg": `<svg/>${" ".repeat(15_000_000)}`,
      }),
      done = cli(dir, ["build", dir]);
    expect([done.code, done.err.trim()]).toEqual([
      1,
      "pages/02-p2.forge 的 zh 里的块 demo：稿子里的网页加起来超过 512 MB，浏览器放不出来。把大的图或视频压小，或者少放几个网页",
    ]);
  });

  test.each([
    ["网页块写的就是链接", { html: "assets/web/out.html" }, {}],
    ["HTML 引的是链接", {}, { [HTML]: `<img src="out.html">` }],
  ])("assets/ 里的链接指到稿子外面：%s，停下", (_, block, files) => {
    const dir = deck([page(demo(block))], { ...FILES, ...files }),
      outside = join(tempDir("forge-outside-"), "secret.html");
    writeFileSync(outside, DEMO);
    symlinkSync(outside, join(dir, "assets/web/out.html"));
    for (const command of ["build", "pptx"]) {
      const done = cli(dir, [command, dir]);
      expect([done.code === 0, done.err]).toEqual([
        false,
        expect.stringContaining("是个链接，指到稿子目录外面"),
      ]);
    }
  });

  test("没写 poster，本机又没有能用的浏览器：照样拼和转，提醒缺静止图，PPTX 里那一块没有图", () => {
    const dir = deck([page(demo({ poster: undefined }))]),
      env = noBrowser();
    for (const command of ["build", "pptx"])
      expect(said(dir, [command, dir], env)).toContain(`${HTML} 没有静止图`);
    expect(pictures(dir, env)).toEqual([]);
  });

  test("没有浏览器时，两种语言的稿子只提醒一句缺静止图：不说图找不到，也不说英文页还有中文", () => {
    const dir = deck([
        {
          zh: { blocks: [demo({ poster: undefined, desc: "演示" })] },
          en: { blocks: [demo({ poster: undefined, rot: 30 })] },
        },
      ]),
      env = noBrowser();
    put(dir, {
      "deck.forge": JSON.stringify({ ...DECK, langs: ["zh", "en"], master: { zh: [], en: [] } }),
    });
    for (const args of [
      ["build", dir],
      ["pptx", dir],
      ["pptx", dir, "--lang", "en"],
    ]) {
      expect(
        said(dir, args, env)
          .split("\n")
          .filter(line => line.includes("注意")),
      ).toEqual([expect.stringContaining(`${HTML} 没有静止图`)]);
    }
  });
});

test("只退一页：现在没有的 HTML、它引的文件和 poster 跟着回来", () =>
  Service.use(
    async deck => {
      const id = (await deck.call("GET", "/api/archives")).body.timeline.at(-1).id;
      deck.outside(SUMMARY, raw => void raw.zh.blocks.pop());
      rmSync(join(deck.dir, "assets", "web"), { recursive: true });
      await deck.call("GET", "/api/mtime");
      expect(
        (await deck.post("/api/archive/restore", { id, page: "summary" })).body.error,
      ).toBeUndefined();
      expect(deck.block(SUMMARY, "zh", "demo")).toMatchObject({ html: HTML });
      expect(Object.keys(FILES).filter(file => !existsSync(join(deck.dir, file)))).toEqual([]);
    },
    dir => {
      put(dir, FILES);
      rewrite(dir, SUMMARY, raw => void raw.zh.blocks.push(demo()));
      spawn(["git", "init", "-q"], dir);
    },
  ));

describe("加网页块、配静止图，写进稿子文件", () => {
  const browser = process.env.CHROME;
  beforeAll(() => void (process.env.CHROME = Bun.which("false")!));
  afterAll(() => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
  });
  const using = (
    run: (deck: Service) => Promise<void>,
    more: Record<string, string | Uint8Array> = {},
  ) => Service.use(run, dir => put(dir, { ...FILES, ...more }));
  const added = async (deck: Service, value: object = {}) =>
    (await deck.change(SUMMARY, "add", { value: { kind: "html", html: HTML, ...value } })).body
      .change.block as string;
  const said = async (deck: Service) =>
    (await deck.call("GET", "/api/changes")).body.changes.map(
      (c: Record<string, string>) => c.what,
    );

  test("加网页块：两种语言里同一块，放在页面正中，拼得出来；撤销一个字节不差", () =>
    using(async deck => {
      const before = deck.text(SUMMARY),
        id = await added(deck);
      for (const lang of LANGS)
        expect(deck.blocks(SUMMARY, lang).at(-1)).toEqual({
          id,
          html: HTML,
          bbox: [240, 135, 480, 270],
        });
      expect(await said(deck)).toEqual(["加网页块"]);
      expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
      await deck.post("/api/undo");
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("拼不出来的网页当场不收，说清为什么，文件不动", () =>
    using(
      async deck => {
        const before = deck.text(SUMMARY);
        for (const [value, status, why] of [
          [{ html: "assets/web/none.html" }, 409, "找不到 html 写的 assets/web/none.html"],
          [{ html: "deck.json" }, 409, "不在 assets/ 里"],
          [{ html: "../demo.html" }, 409, "不在 assets/ 里"],
          [{ html: POSTER }, 409, "不是 HTML 文件"],
          [{ html: "assets/web/lost.html" }, 409, "assets/web/lost.html 引的 gone.js 找不到"],
          [{ html: "assets/web/words.html" }, 409, "不是 HTML 文件"],
          [{ html: HTML, bbox: [0, 0, 0, 100] }, 409, "宽和高都大于 0"],
          [{}, 400, "的 html 没写"],
          [{ kind: "rect", html: HTML }, 400, "kind 是 html 时才写"],
        ] as const) {
          const done = await deck.change(SUMMARY, "add", { value: { kind: "html", ...value } });
          expect([value, done.status, done.body.error]).toEqual([
            value,
            status,
            expect.stringContaining(why),
          ]);
        }
        expect(deck.text(SUMMARY)).toBe(before);
      },
      {
        "assets/web/lost.html": `<!doctype html><script src="gone.js"></script>`,
        "assets/web/words.html": "只有字",
      },
    ));

  test("配静止图、换一张、去掉：只动 poster，图存在网页旁边；每一步都能撤，逐字节回去", () =>
    using(async deck => {
      const id = await added(deck),
        bare = deck.text(SUMMARY),
        data = `data:image/png;base64,${PNG_BASE64}`;
      const posters = () => LANGS.map(lang => deck.block(SUMMARY, lang, id)!.poster);
      expect((await deck.change(SUMMARY, "image", { id, data, name: "still.png" })).status).toBe(
        200,
      );
      expect(posters()).toEqual(["assets/web/still.png", "assets/web/still.png"]);
      expect(deck.block(SUMMARY, "zh", id)).toEqual({
        id,
        html: HTML,
        bbox: [240, 135, 480, 270],
        poster: "assets/web/still.png",
      });
      const first = deck.text(SUMMARY);
      expect((await deck.change(SUMMARY, "image", { id, src: POSTER })).status).toBe(200);
      expect(posters()).toEqual([POSTER, POSTER]);
      expect((await deck.change(SUMMARY, "image", { id, value: null })).status).toBe(200);
      expect(deck.text(SUMMARY)).toBe(bare);
      expect((await deck.change(SUMMARY, "image", { id, value: null })).body.change).toBeNull();
      expect(await said(deck)).toEqual(["加网页块", "换静止图", "换静止图", "去掉静止图"]);
      await deck.post("/api/undo");
      expect(posters()).toEqual([POSTER, POSTER]);
      await deck.post("/api/undo");
      expect(deck.text(SUMMARY)).toBe(first);
      await deck.post("/api/undo");
      expect(deck.text(SUMMARY)).toBe(bare);
    }));

  test("两种语言各跑一份网页时，给一种语言配静止图，不动另一种", () =>
    using(
      async deck => {
        const id = await added(deck);
        deck.outside(SUMMARY, raw => void (raw.en.blocks.at(-1).html = "assets/web/en.html"));
        expect((await deck.change(SUMMARY, "image", { id, src: POSTER })).status).toBe(200);
        expect(LANGS.map(lang => deck.block(SUMMARY, lang, id)!.poster)).toEqual([
          POSTER,
          undefined,
        ]);
      },
      { "assets/web/en.html": "<!doctype html><p>English</p>" },
    ));

  test("静止图不在 assets/ 里、不是图、找不到，都不收；普通图片不能去掉图", () =>
    using(
      async deck => {
        const id = await added(deck),
          before = deck.text(SUMMARY);
        for (const src of ["logo.png", HTML, "assets/web/none.png"])
          expect([src, (await deck.change(SUMMARY, "image", { id, src })).status]).toEqual([
            src,
            409,
          ]);
        expect((await deck.change(SUMMARY, "image", { id, src: "../logo.png" })).status).toBe(400);
        expect(deck.text(SUMMARY)).toBe(before);
        expect(
          (await deck.change("pages/01-cover.forge", "image", { id: "mark", value: null })).status,
        ).toBe(400);
      },
      { "logo.png": PNG },
    ));

  test("能放的网页列得出来：assets/ 里每一层的 .html；只给这台电脑", () =>
    using(
      async deck => {
        expect((await deck.call("GET", "/api/webs")).body).toEqual({
          files: ["assets/a.htm", HTML, "assets/web/in/two.html"],
        });
        expect((await deck.call("GET", `/api/webs?file=${HTML}`)).body.source).toContain(
          `src="data:image/png;base64,${PNG_BASE64}"`,
        );
        expect((await deck.call("GET", "/api/webs?file=deck.json")).status).toBe(404);
      },
      { "assets/a.htm": "<p>", "assets/web/in/two.html": "<p>" },
    ).then(() =>
      Service.use(
        async deck => {
          expect((await deck.call("GET", "/api/webs")).status).toBe(403);
        },
        () => {},
        "10.0.0.8",
      ),
    ));

  test("列出来的只有这份稿子自己的网页：指到稿子外面的链接、名字像网页的文件夹都不算，外面的内容读不出来；用别的网址打开也不给", () => {
    const outside = tempDir("forge-outside-");
    writeFileSync(join(outside, "secret.html"), "<!doctype html>外面的字");
    return using(async deck => {
      symlinkSync(join(outside, "secret.html"), join(deck.dir, "assets/web/out.html"));
      symlinkSync(outside, join(deck.dir, "assets/away"));
      symlinkSync(join(outside, "none.html"), join(deck.dir, "assets/web/gone.html"));
      symlinkSync(join(deck.dir, HTML), join(deck.dir, "assets/web/same.html"));
      mkdirSync(join(deck.dir, "assets/web/folder.html"));
      expect((await deck.call("GET", "/api/webs")).body).toEqual({
        files: [HTML, "assets/web/same.html"],
      });
      for (const file of [
        "assets/web/out.html",
        "assets/away/secret.html",
        "assets/web/gone.html",
        "assets/web/folder.html",
      ]) {
        expect([file, (await deck.call("GET", `/api/webs?file=${file}`)).status]).toEqual([
          file,
          404,
        ]);
        expect([
          file,
          (await deck.change(SUMMARY, "add", { value: { kind: "html", html: file } })).status,
        ]).toEqual([file, 409]);
      }
      for (const ask of ["", `?file=${HTML}`])
        expect(
          (await fetch(`${deck.base}/api/webs${ask}`, { headers: { host: "evil.example" } }))
            .status,
        ).toBe(403);
    });
  });

  test("加完转 PPTX：配了静止图的是同一个位置、同样大小的那张图；没配又截不成的写着缺静止图，拼和转都过，提醒还在", () =>
    using(async deck => {
      const id = await added(deck, { bbox: [100, 120, 400, 200] }),
        out = join(deck.dir, "out.pptx");
      const drawn = (): any => {
        const done = cli(deck.dir, ["pptx", deck.dir, "--lang", "zh", "-o", out], noBrowser());
        expect([done.code, done.err]).toEqual([0, ""]);
        return { said: done.out, shape: readPptx(out).slides[1]!.shapes.find(s => s.name === id) };
      };
      const bare = drawn();
      expect(bare.said).toContain(`${HTML} 没有静止图`);
      expect(bare.shape).toMatchObject({
        kind: "sp",
        text: "缺静止图：demo.html",
        x: 100,
        y: 120,
        w: 400,
        h: 200,
      });
      expect(cli(deck.dir, ["build", deck.dir], noBrowser()).code).toBe(0);
      expect((await deck.change(SUMMARY, "image", { id, src: POSTER })).status).toBe(200);
      const still = drawn();
      expect(still.said).not.toContain("没有静止图");
      expect(still.shape).toMatchObject({ kind: "pic", x: 100, y: 120, w: 400, h: 200 });
      const media = unzipSync(readFileSync(out));
      expect(
        Object.entries(media).some(
          ([name, bytes]) => name.startsWith("ppt/media/") && Buffer.from(bytes).equals(PNG),
        ),
      ).toBe(true);
    }));
});

describe.skipIf(!hasChrome())("网页块在浏览器里", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js),
    ui = new Ui(run);
  const LISTEN = `window.heard = []; addEventListener('message', e => { if (e.data && e.data.demo) heard.push(e.data.demo); });`;
  const heard = (what: string) => run(`heard.includes(${JSON.stringify(what)})`);
  const alive = `[...document.querySelectorAll('.fz-web')].filter(h => h.shadowRoot && h.shadowRoot.querySelector('iframe')).map(h => h.closest('[data-id]').dataset.id + '@' + h.closest('.slide').dataset.page)`;
  const key = (k: string) =>
    run(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`,
    );
  const at = () => run(`window.DECK.current().name`);
  const quiet = async () => {
    await run(`heard.length = 0`);
    await Bun.sleep(400);
    return run(`heard.length`);
  };

  async function open(url: string): Promise<void> {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, session);
    await until("页面拼好", () =>
      run(
        `!window.oldPage && document.readyState === 'complete' && !!window.DECK && !!window.DECK.whenLive`,
      ).catch(midReload),
    );
  }
  function built(dir: string, ...args: string[]): string {
    return asUri(join(dir, /已拼好 (\S+)：/.exec(said(dir, ["build", dir, ...args]))![1]!));
  }
  async function save(): Promise<void> {
    await run(`window.DECK.ed.save()`);
    await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
  }
  async function press(x: number, y: number): Promise<void> {
    const [left, top] = await run(
      `(() => { const r = window.DECK.current().el.querySelector('.fz-web').getBoundingClientRect(), k = r.width / ${400 * SCALE}; return [r.left + ${x} * k, r.top + ${y} * k]; })()`,
    );
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x: left, y: top, button: "left", clickCount: 1 },
        session,
      );
  }
  async function hitKey(name: string, code: number, text?: string): Promise<void> {
    await chrome.call(
      "Input.dispatchKeyEvent",
      {
        type: "keyDown",
        key: name,
        code: name,
        windowsVirtualKeyCode: code,
        ...(text && { text }),
      },
      session,
    );
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code },
      session,
    );
  }
  async function typeAt(x: number, y: number): Promise<void> {
    await until("输入框接到字", async () => {
      await press(x, y);
      await hitKey("a", 65, "a");
      return run(`heard.some(h => /^a+$/.test(h))`);
    });
  }
  async function serving(
    dir: string,
    body: (base: string) => Promise<void>,
    late = 0,
  ): Promise<void> {
    const service = new ForgeService(dir);
    await service.start();
    const answer = async (req: Request) => {
      if (late && req.url.endsWith("/api/edit")) await Bun.sleep(late);
      return service.handle(req, "127.0.0.1");
    };
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answer });
    try {
      await body(`http://127.0.0.1:${server.port}`);
    } finally {
      void server.stop(true);
    }
  }

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-web-chrome-"));
    session = await openPageAtScreenScale(chrome);
    await chrome.call("Page.addScriptToEvaluateOnNewDocument", { source: LISTEN }, session);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test.each([
    ["自己看的", []],
    ["发出去的", ["--final"]],
  ])("%s网页：翻到那一页才活，翻走就停，翻回来重新活；总览里全是静止图", async (_, args) => {
    await open(built(deck([page(), page(demo()), page(demo({ id: "other" }))]), ...args));
    expect(await run(alive)).toEqual([]);
    await key("ArrowRight");
    await until("活起来", () => heard("tick"));
    expect(await run(alive)).toEqual(["demo@p2"]);
    await key("ArrowRight");
    expect(await run(alive)).toEqual(["other@p3"]);
    await key("ArrowLeft");
    expect(await run(alive)).toEqual(["demo@p2"]);
    await key("Escape");
    expect(
      await run(`${overviewSlides}.map(s => s.querySelectorAll('.fz-web img').length)`),
    ).toEqual([0, 1, 1]);
    expect(
      await run(
        `${overviewSlides}.some(s => [...s.querySelectorAll('.fz-web')].some(h => h.shadowRoot))`,
      ),
    ).toBe(false);
    await key("Escape");
    await key("ArrowLeft");
    expect(await run(alive)).toEqual([]);
    await Bun.sleep(200);
    expect(await quiet()).toBe(0);
  });

  test("里面能点能打字；点过以后按方向键照样翻页，打字时按方向键不翻页", async () => {
    await open(built(deck([page(demo()), page()])));
    await until("活起来", () => heard("tick"));
    await press(200, 440);
    await typeAt(100, 220);
    await hitKey("ArrowRight", 39);
    await Bun.sleep(200);
    expect(await at()).toBe("p1");
    await press(60, 40);
    await until("按钮接到点按", () => heard("hit"));
    await hitKey("ArrowRight", 39);
    await until("翻到下一页", async () => (await at()) === "p2");
  });

  test.each([
    [
      "脚本建的",
      `<x-pad></x-pad><script>document.querySelector("x-pad").attachShadow({ mode: "closed" }).innerHTML = INSIDE;</script>`,
    ],
    ["写在 HTML 里的", `<x-pad><template shadowrootmode="closed">INSIDE</template></x-pad>`],
  ])(
    "封闭的影子 DOM（%s）里的输入框：打字时按方向键不翻页，点过里面的按钮照样翻",
    async (_, body) => {
      const inside = `<button onclick="parent.postMessage({ demo: 'hit' }, '*')" style="position:absolute;left:0;top:0;width:120px;height:80px">点</button><input oninput="parent.postMessage({ demo: this.value }, '*')" style="position:absolute;left:0;top:200px;width:200px;height:40px">`;
      const source = `<!doctype html><meta charset="utf-8"><body><script>document.compatMode === "CSS1Compat" && parent.postMessage({ demo: "live" }, "*");</script>${body.replace("INSIDE", body.includes("<script>") ? JSON.stringify(inside) : inside)}</body>`;
      await open(built(deck([page(demo()), page()], { ...FILES, [HTML]: source })));
      await until("活起来", () => heard("live"));
      await typeAt(100, 220);
      await hitKey("ArrowRight", 39);
      await Bun.sleep(200);
      expect(await at()).toBe("p1");
      await press(60, 40);
      await until("按钮接到点按", () => heard("hit"));
      await hitKey("ArrowRight", 39);
      await until("翻到下一页", async () => (await at()) === "p2");
    },
  );

  test.each([
    ["自己看的", []],
    ["发出去的", ["--final"]],
  ])(
    "%s网页：几个网页块共用的字体和图只存一份，每一块照样用得上那个字体、看得见那张图",
    async (_, args) => {
      await open(built(deck([page(...SHARING.map(sharing))], SHARED), ...args));
      for (const name of SHARING) await until(name, () => heard(name));
    },
  );

  test("翻走再翻回来，网页块刚重新活过来就点进去打字：输入框接得到字", async () => {
    const source = `<!doctype html><meta charset="utf-8"><body><script>parent.postMessage({ demo: "live" }, "*");</script><input oninput="parent.postMessage({ demo: this.value }, '*')" style="position:absolute;left:0;top:200px;width:200px;height:40px"></body>`;
    await open(built(deck([page(demo()), page()], { ...FILES, [HTML]: source })));
    await until("活起来", () => heard("live"));
    await key("ArrowRight");
    await run(`heard.length = 0`);
    await key("ArrowLeft");
    await until("又活起来", () => heard("live"));
    await typeAt(100, 220);
    await hitKey("ArrowRight", 39);
    await Bun.sleep(200);
    expect(await at()).toBe("p1");
  });

  test("带 step 的网页块轮到它出来才活", async () => {
    await open(built(deck([page(demo({ step: 1 }))])));
    expect(await run(alive)).toEqual([]);
    await key("ArrowRight");
    expect(await run(alive)).toEqual(["demo@p1"]);
  });

  test("讲者窗口、查版面和 PDF 用的样子、打印：都是静止图", async () => {
    const html = built(deck([page(demo()), page(demo({ id: "next" }))]));
    await open(html);
    await until("活起来", () => heard("tick"));
    await chrome.call("Emulation.setEmulatedMedia", { media: "print" }, session);
    expect(
      await run(
        `(() => { const h = document.querySelector('.slide.on .fz-web'); return [getComputedStyle(h.shadowRoot.querySelector('iframe')).display, h.querySelector('img').getClientRects().length]; })()`,
      ),
    ).toEqual(["none", 1]);
    await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, session);
    await run(`window.DECK.still()`);
    expect(await run(alive)).toEqual([]);
    expect(
      await run(`document.querySelector('.slide.on .fz-web img').getClientRects().length`),
    ).toBe(1);
    await run(`window.name = 'deck-pv:' + window.DECK.id`);
    await open(html + "?pv#1");
    expect(await run(alive)).toEqual([]);
    expect(await run(`!!${presenterNextSlide}.querySelector('.fz-web img')`)).toBe(true);
    await run(`window.name = ''`);
  });

  test("whenLive 给别的效果用：活时跑一次，停时跑收尾", async () => {
    await open(built(deck([page(demo()), page()])));
    await run(
      `window.log = []; window.DECK.whenLive('[data-id=title]', el => { const p = el.closest('.slide').dataset.page; log.push('活 ' + p); return () => log.push('停 ' + p); })`,
    );
    await key("ArrowRight");
    await run(`window.DECK.still()`);
    expect(await run(`log`)).toEqual(["活 p1", "停 p1", "活 p2", "停 p2"]);
  });

  test.each([
    ["服务马上答", 0],
    ["服务过 1.5 秒才答", 1500],
  ])("在编辑视图里打开，%s：块里的网页一下都没跑过；同一份稿子用放映打开照样活", async (_, late) =>
    serving(
      deck([page(demo())]),
      async base => {
        for (let round = 0; round < 4; round++) {
          await open(`${base}/?nofs&round=${round}#1`);
          await until("进编辑视图", () => ui.editing());
          await Bun.sleep(300);
          expect([await run(alive), await run(`heard`)]).toEqual([[], []]);
        }
        await open(`${base}/?show&nofs#1`);
        await until("放映时活", () => heard("tick"));
      },
      late,
    ),
  );

  test("别的电脑打开、服务里没有改稿的接口：只能看，块里的网页照样活", async () => {
    const service = new ForgeService(deck([page(demo())]));
    await service.start();
    for (const [ip, gone] of [
      ["192.168.1.20", false],
      ["127.0.0.1", true],
    ] as const) {
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: req =>
          gone && req.url.endsWith("/api/edit")
            ? new Response("{}", { status: 404 })
            : service.handle(req, ip),
      });
      try {
        await open(`http://127.0.0.1:${server.port}/?nofs#1`);
        await until("活起来", () => heard("tick"));
      } finally {
        void server.stop(true);
      }
    }
  });

  test("编辑视图里是静止图，能选中、拖、标给谁看、删；切到放映才活", async () => {
    const dir = deck([page(demo())]);
    const block = () =>
      JSON.parse(readFileSync(join(dir, "pages/01-p1.forge"), "utf8")).zh.blocks.find(
        (b: any) => b.id === "demo",
      );
    await serving(dir, async base => {
      await open(`${base}/?nofs#1`);
      await until("进编辑视图", () => ui.editing());
      await Bun.sleep(300);
      expect([await run(alive), await run(`heard.length`)]).toEqual([[], 0]);
      const [x, y, k] = await run(
        `(() => { const r = window.DECK.current().el.querySelector('.fz-web').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width / 400]; })()`,
      );
      const mouse = (type: string, dx = 0, buttons = 1) =>
        chrome.call(
          "Input.dispatchMouseEvent",
          { type, x: x + dx, y, button: "left", buttons, clickCount: 1 },
          session,
        );
      await mouse("mousePressed");
      await mouse("mouseReleased", 0, 0);
      expect(await run(`window.DECK.shell.sel().dataset.id`)).toBe("demo");
      await mouse("mousePressed");
      for (const dx of [10, 60, 100]) await mouse("mouseMoved", dx * k);
      await mouse("mouseReleased", 100 * k, 0);
      await save();
      expect(block()).toMatchObject({
        html: HTML,
        poster: POSTER,
        bbox: [expect.any(Number), 120, 400, 200],
      });
      expect(block().bbox[0]).toBeGreaterThan(150);
      await ui.setView("show");
      await until("放映时活", async () => (await run(alive)).length === 1);
      await ui.setView("edit");
      expect(await run(alive)).toEqual([]);
      await mouse("mousePressed", 100 * k);
      await mouse("mouseReleased", 100 * k, 0);
      await ui.reveal("audience-mark");
      expect(
        await run(`[...document.querySelectorAll('.fe-layer.on span')].map(n => n.textContent)`),
      ).toEqual(["网页块"]);
      await ui.setReaders("只给对内看");
      await save();
      expect(block().for).toEqual(["internal"]);
      const picked = `window.DECK.shell.sel()?.dataset.id === "demo"`;
      await until("块还选着", () => run(picked));
      await key("Delete");
      await until("页上没了", () => run(`!window.DECK.current().el.querySelector('.fz-web')`));
      await save();
      expect(block()).toBeUndefined();
      await open(`${base}/?nofs&again#1`);
      await until("进编辑视图", () => ui.editing());
      expect(await run(`!!window.DECK.web`)).toBe(false);
      await run(`window.oldPage = true`);
      await ui.command("history-open");
      await until("改动历史列出来", () =>
        run(`document.querySelectorAll('#rv .fe-changes > .fe-change').length > 0`),
      );
      await ui.command("history-undo-one", 0);
      await until(
        "撤销以后页面带上网页块的源码",
        () => run(`!!window.DECK.web?.[${JSON.stringify(HTML)}]`),
        20,
      );
      expect(await run(`window.oldPage`)).toBe(true);
      expect(block()).toMatchObject({ html: HTML });
    });
  });

  test("没写 poster：截一张两倍清楚的图，画的是网页的样子", async () => {
    const dir = deck([page(demo({ poster: undefined }))], {
        [HTML]: `<!doctype html><style>body{margin:0;background:rgb(200, 30, 40)}</style>`,
      }),
      env = { TMPDIR: tempDir("forge-shot-") };
    const [pic] = pictures(dir, env),
      image = Buffer.from(pic!.image);
    expect([pic!.box, image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([
      [100, 120, 400, 200],
      400 * SCALE * 2,
      200 * SCALE * 2,
    ]);
    const middle = await run(
      `(async () => { const image = new Image(); image.src = "data:image/png;base64,${image.toString("base64")}"; await image.decode(); const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d"); pen.drawImage(image, 0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data]; })()`,
    );
    expect(middle).toEqual([200, 30, 40, 255].map(value => expect.closeTo(value, -1)));
  });
});
