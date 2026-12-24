import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { rewrite, Service, SUMMARY } from "./service.ts";
import { midReload, overviewSlides, presenterNextSlide, Ui } from "./ui.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"), EMU = 12700, SCALE = 2;
const BROKEN_BROWSER = { CHROME: Bun.which("false")! };
const cli = (dir: string, args: string[], env: Record<string, string> = {}) => spawn([process.execPath, CLI, ...args], dir, { ...process.env, ...env });
const PNG = Buffer.from(PNG_BASE64, "base64"), HTML = "assets/web/demo.html", POSTER = "assets/web/demo.png";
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
const demo = (more: Record<string, unknown> = {}) => ({ id: "demo", html: HTML, bbox: [100, 120, 400, 200], poster: POSTER, ...more });
const page = (...blocks: Record<string, unknown>[]) => ({ zh: { blocks: [{ id: "title", tbox: "标题", bbox: [56, 40, 800, 40] }, ...blocks] } });

afterAll(cleanUp);

function put(dir: string, files: Record<string, string | Uint8Array>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}
function deck(pages: Record<string, unknown>[], files = FILES): string {
  const dir = tempDir("forge-web-");
  put(dir, { "deck.json": JSON.stringify({ title: "网页块" }), "deck.forge": JSON.stringify(DECK), ...files });
  pages.forEach((p, k) => put(dir, { [`pages/0${k + 1}-p${k + 1}.forge`]: JSON.stringify(p) }));
  return dir;
}
function said(dir: string, args: string[], env: Record<string, string> = {}): string {
  const done = cli(dir, args, env);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}
function pictures(dir: string, env: Record<string, string> = {}): { id: string; box: number[]; image: Uint8Array }[] {
  const out = join(dir, "out.pptx");
  said(dir, ["pptx", dir, "-o", out], env);
  const files = unzipSync(readFileSync(out)), xml = strFromU8(files["ppt/slides/slide1.xml"]!), rels = strFromU8(files["ppt/slides/_rels/slide1.xml.rels"]!);
  return [...xml.matchAll(/<p:pic>[\s\S]*?name="([^"]*)"[\s\S]*?r:embed="([^"]+)"[\s\S]*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>[\s\S]*?<\/p:pic>/g)].map(([, id, rel, ...box]) => {
    const target = [...rels.matchAll(/<Relationship [^>]*>/g)].map(m => m[0]).find(r => r.includes(`Id="${rel}"`))!.match(/Target="\.\.\/([^"]+)"/)![1];
    return { id: id!, box: box.map(v => Number(v) / EMU), image: files[`ppt/${target}`]! };
  });
}
const sourcesIn = (html: string): Record<string, string> => JSON.parse(/window\.DECK\.web=(\{.*\});$/m.exec(html)?.[1] ?? "{}");
const single = (...blocks: Record<string, unknown>[]) => deck([page(...blocks)]);

describe("网页块转成 PPTX", () => {
  test("写了 poster：同一个位置同样大小的一张图，就是 poster", () => {
    const [pic, ...rest] = pictures(single(demo()));
    expect(rest).toEqual([]);
    expect([pic!.id, pic!.box]).toEqual(["demo", [100, 120, 400, 200]]);
    expect(Buffer.from(pic!.image).equals(PNG)).toBe(true);
  });

  test("放在 group 里也一样换成图；带 step 的照样逐项出现", () => {
    const dir = single({ id: "g", group: [demo({ bbox: [10, 20, 400, 200] })], bbox: [100, 100, 420, 240] }, demo({ id: "later", step: 1, enter: "fade" }));
    expect(pictures(dir).map(p => p.id)).toEqual(["demo", "later"]);
    expect(strFromU8(unzipSync(readFileSync(join(dir, "out.pptx")))["ppt/slides/slide1.xml"]!)).toContain("<p:timing");
  });
});

describe("拼进单文件", () => {
  test("HTML 引的样式、样式里引的样式和图、脚本、图片都装进去，断网也能放", () => {
    const dir = single(demo());
    said(dir, ["build", dir]);
    const html = readFileSync(join(dir, "index.html"), "utf8"), web = sourcesIn(html);
    expect(Object.keys(web)).toEqual([HTML]);
    expect(web[HTML]).not.toMatch(/(?:src|href)="(?!data:)/);
    const css = Buffer.from(/href="data:text\/css;base64,([^"]+)"/.exec(web[HTML]!)![1]!, "base64").toString();
    expect(css).toContain(`url(data:image/png;base64,${PNG_BASE64})`);
    expect(Buffer.from(/@import "data:text\/css;base64,([^"]+)"/.exec(css)![1]!, "base64").toString()).toBe(FILES["assets/web/look/more.css"] as string);
  });

  const packed = (files: Record<string, string | Uint8Array>): string => {
    const dir = deck([page(demo())], { ...FILES, ...files });
    said(dir, ["build", dir]);
    return sourcesIn(readFileSync(join(dir, "index.html"), "utf8"))[HTML]!;
  };
  const unpacked = (text: string, type: string) => [...text.matchAll(new RegExp(`data:${type};(?:charset=utf-8;)?base64,([\\w+/=]+)`, "g"))].map(([, body]) => Buffer.from(body!, "base64").toString());

  test("Windows 记事本存的文件开头有 BOM：装进去的样式里没有它，第一条规则才有效", () => {
    const [css] = unpacked(packed({ [HTML]: `\ufeff<!doctype html><link rel="stylesheet" href="a.css">`, "assets/web/a.css": "\ufeffbutton { color: red }" }), "text/css");
    expect(css).toBe("button { color: red }");
  });

  test.each([["逗号后面没空格", "demo.png 1x,look/two.png 2x"], ["逗号后面有空格", "demo.png 1x, look/two.png 2x"], ["没写倍数", "demo.png, look/two.png"]])("srcset 里的图都装进去：%s", (_, srcset) => {
    const web = packed({ [HTML]: `<!doctype html><img srcset="${srcset}">`, "assets/web/look/two.png": PNG });
    expect([...web.matchAll(/data:image\/png;base64,[\w+/=]+/g)]).toHaveLength(2);
    expect(web).not.toMatch(/\.png/);
  });

  test("网页里再套的网页，它自己引的样式和图也一直装到底", () => {
    const web = packed({ [HTML]: `<!doctype html><iframe src="in/one.html"></iframe><iframe srcdoc="<img src='demo.png' alt='&amp;quot;'>"></iframe>`, "assets/web/in/one.html": `<link rel="stylesheet" href="../look/demo.css"><iframe src="two.html"></iframe>`, "assets/web/in/two.html": `<img src="../demo.png">` });
    expect(web).toContain(`<img src='`.replace("'", "&quot;") + `data:image/png;base64,${PNG_BASE64}`);
    const [one] = unpacked(web, "text/html"), [two] = unpacked(one!, "text/html");
    expect(unpacked(one!, "text/css")[0]).toContain(`url(data:image/png;base64,${PNG_BASE64})`);
    expect(two).toBe(`<img src="data:image/png;base64,${PNG_BASE64}">`);
  });

  test("注释里提到的文件不算引用", () => {
    expect(packed({ [HTML]: `<!doctype html><!-- <img src="old.png"> --><style>/* url(old.png) @import "old.css" */ p { color: red }</style><link rel="stylesheet" href="a.css">`, "assets/web/a.css": `/* 以前是 url(old.png) */ p::before { content: "url(old.png)" }` })).toContain("color: red");
  });

  test.each([["it's"], ["a&b"], ["数 据"]])("文件名里有特别的字，网页块照样活，静止图也在：%s", name => {
    const html = `assets/web/${name}.html`, poster = `assets/web/${name}.png`, dir = deck([page(demo({ html, poster }))], { ...FILES, [html]: "<p>动</p>", [poster]: PNG });
    said(dir, ["build", dir]);
    const built = readFileSync(join(dir, "index.html"), "utf8");
    expect(Object.keys(sourcesIn(built))).toEqual([html]);
    expect(built).toContain(`src="data:image/png;base64,${PNG_BASE64}"`);
  });

  test("只给自己人看的网页块，对外版里一点都没有", () => {
    const dir = single(demo({ for: ["internal"] }));
    said(dir, ["build", dir, "--final"]);
    const html = readFileSync(join(dir, `${dir.split("/").pop()}.html`), "utf8");
    expect(html).not.toContain("demo.html");
    expect(sourcesIn(html)).toEqual({});
  });

  test("引了网上的东西照样拼，提醒断网放不出来", () => {
    const dir = deck([page(demo())], { ...FILES, [HTML]: DEMO + `<script src="https://example.com/a.js"></script>` });
    expect(said(dir, ["build", dir])).toContain(`注意，${HTML} 引了网上的 https://example.com/a.js，断网放映时出不来。存进 assets/ 再引`);
  });
});

describe("写坏了报清楚，拼装和转 PPTX 都停下", () => {
  const at = "pages/01-p1.forge 的 zh 里的块 demo：";
  test.each<[string, Record<string, unknown>, Record<string, string>, string]>([
    ["文件不存在", { html: "assets/web/none.html" }, {}, `找不到 html 写的 assets/web/none.html`],
    ["不在 assets/ 里", { html: "web/demo.html" }, {}, "html 写的 web/demo.html 不在 assets/ 里"],
    ["用 .. 跑出 assets/", { html: "assets/../deck.html" }, {}, "html 写的 assets/../deck.html 不在 assets/ 里"],
    ["不是 HTML 的后缀", { html: POSTER }, {}, `html 写的 ${POSTER} 不是 HTML 文件`],
    ["内容不是 HTML", {}, { [HTML]: "只有一句话" }, `html 写的 ${HTML} 不是 HTML 文件`],
    ["没写大小", { bbox: undefined }, {}, "要写 bbox"],
    ["poster 不存在", { poster: "assets/web/none.png" }, {}, "找不到 poster 写的 assets/web/none.png"],
    ["HTML 引的文件找不到", {}, { [HTML]: `<img src="gone.png">` }, `${HTML} 引的 gone.png 找不到`],
    ["srcset 里的图找不到", {}, { [HTML]: `<img srcset="demo.png 1x,gone.png 2x">` }, `${HTML} 引的 gone.png 找不到`],
    ["引了本机的绝对地址", {}, { [HTML]: `<img src="file:///tmp/a.png">` }, `${HTML} 引的 file:///tmp/a.png 装不进网页`],
    ["套着的网页引的图找不到", {}, { [HTML]: `<iframe src="in.html"></iframe>`, "assets/web/in.html": `<img src="gone.png">` }, "assets/web/in.html 引的 gone.png 找不到"],
    ["两份样式互相引", {}, { "assets/web/look/more.css": `@import "demo.css";` }, "assets/web/look/demo.css → assets/web/look/more.css → assets/web/look/demo.css"],
    ["套着的网页套回自己", {}, { [HTML]: `<iframe src="demo.html"></iframe>` }, `${HTML} → ${HTML}`],
    ["url 里有空格又没加引号", {}, { [HTML]: `<style>p { background: url(a b.png) }</style>` }, `${HTML} 里的 url(a b.png) 写坏了`],
    ["HTML 引到 assets/ 外面", {}, { [HTML]: `<img src="../../deck.json">` }, `${HTML} 引的 ../../deck.json 不在 assets/ 里`],
  ])("%s", (_, block, files, why) => {
    const dir = deck([page(demo(block))], { ...FILES, ...files });
    for (const command of ["build", "pptx"]) {
      const done = cli(dir, [command, dir]);
      expect(done.code).not.toBe(0);
      expect(done.err).toContain(at);
      expect(done.err).toContain(why);
    }
  });

  test.each([["网页块写的就是链接", { html: "assets/web/out.html" }, {}], ["HTML 引的是链接", {}, { [HTML]: `<img src="out.html">` }]])("assets/ 里的链接指到稿子外面：%s，停下", (_, block, files) => {
    const dir = deck([page(demo(block))], { ...FILES, ...files }), outside = join(tempDir("forge-outside-"), "secret.html");
    writeFileSync(outside, DEMO);
    symlinkSync(outside, join(dir, "assets/web/out.html"));
    for (const command of ["build", "pptx"]) {
      const done = cli(dir, [command, dir]);
      expect([done.code === 0, done.err]).toEqual([false, expect.stringContaining("是个链接，指到稿子目录外面")]);
    }
  });

  test("改了大小，浏览器又开不起来：PPTX 里是提醒说的虚线框，不拉伸原来大小的那张图", () => {
    const html = `<!doctype html><p>${crypto.randomUUID()}</p>`, box = (width: number) => deck([page(demo({ poster: undefined, bbox: [0, 0, width, 50] }))], { [HTML]: html });
    const tmp = tempDir("forge-stills-"), env = { ...BROKEN_BROWSER, TMPDIR: tmp }, still = join(tmp, "deck-forge-stills", `${createHash("sha1").update(html).digest("hex")}-400x100.png`);
    put("/", { [still]: PNG });
    expect(pictures(box(200), env).map(p => Buffer.from(p.image).equals(PNG))).toEqual([true]);
    const dir = box(80);
    expect(pictures(dir, env)).toEqual([]);
    expect(said(dir, ["pptx", dir], env)).toContain("只有一个虚线框");
  });

  test("没写 poster，浏览器又开不起来：照样拼和转，提醒缺静止图", () => {
    const dir = deck([page(demo({ poster: undefined }))], { ...FILES, [HTML]: `${DEMO}<!-- ${crypto.randomUUID()} -->` });
    for (const command of ["build", "pptx"]) expect(said(dir, [command, dir], BROKEN_BROWSER)).toContain(`${HTML} 没截成静止图`);
  });
});

test("只退一页：现在没有的 HTML、它引的文件和 poster 跟着回来", () => Service.use(async deck => {
  const id = (await deck.call("GET", "/api/archives")).body.timeline.at(-1).id;
  deck.outside(SUMMARY, raw => void raw.zh.blocks.pop());
  rmSync(join(deck.dir, "assets", "web"), { recursive: true });
  await deck.call("GET", "/api/mtime");
  expect((await deck.post("/api/archive/restore", { id, page: "summary" })).body.error).toBeUndefined();
  expect(deck.block(SUMMARY, "zh", "demo")).toMatchObject({ html: HTML });
  expect(Object.keys(FILES).filter(file => !existsSync(join(deck.dir, file)))).toEqual([]);
}, dir => {
  put(dir, FILES);
  rewrite(dir, SUMMARY, raw => void raw.zh.blocks.push(demo()));
  spawn(["git", "init", "-q"], dir);
}));

describe.skipIf(!hasChrome())("网页块在浏览器里", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js), ui = new Ui(run);
  const LISTEN = `window.heard = []; addEventListener('message', e => { if (e.data && e.data.demo) heard.push(e.data.demo); });`;
  const heard = (what: string) => run(`heard.includes(${JSON.stringify(what)})`);
  const alive = `[...document.querySelectorAll('.fz-web')].filter(h => h.shadowRoot && h.shadowRoot.querySelector('iframe')).map(h => h.closest('[data-id]').dataset.id + '@' + h.closest('.slide').dataset.page)`;
  const key = (k: string) => run(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);
  const at = () => run(`window.DECK.current().name`);
  const quiet = async () => {
    await run(`heard.length = 0`);
    await Bun.sleep(400);
    return run(`heard.length`);
  };

  async function open(url: string): Promise<void> {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, session);
    await until("页面拼好", () => run(`!window.oldPage && document.readyState === 'complete' && !!window.DECK && !!window.DECK.whenLive`).catch(midReload));
  }
  function built(dir: string, ...args: string[]): string {
    return asUri(join(dir, /已拼好 (\S+)：/.exec(said(dir, ["build", dir, ...args]))![1]!));
  }
  async function save(): Promise<void> {
    await run(`window.DECK.ed.save()`);
    await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
  }
  async function press(x: number, y: number): Promise<void> {
    const [left, top] = await run(`(() => { const r = window.DECK.current().el.querySelector('.fz-web').getBoundingClientRect(), k = r.width / ${400 * SCALE}; return [r.left + ${x} * k, r.top + ${y} * k]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await chrome.call("Input.dispatchMouseEvent", { type, x: left, y: top, button: "left", clickCount: 1 }, session);
  }
  async function hitKey(name: string, code: number, text?: string): Promise<void> {
    await chrome.call("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, ...(text && { text }) }, session);
    await chrome.call("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code }, session);
  }
  async function serving(dir: string, body: (base: string) => Promise<void>): Promise<void> {
    const service = new ForgeService(dir);
    await service.start();
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => service.handle(req, "127.0.0.1") });
    try {
      await body(`http://127.0.0.1:${server.port}`);
    } finally {
      server.stop(true);
    }
  }

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-web-chrome-"));
    session = await openPage(chrome);
    await chrome.call("Page.addScriptToEvaluateOnNewDocument", { source: LISTEN }, session);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test.each([["自己看的", []], ["发出去的", ["--final"]]])("%s网页：翻到那一页才活，翻走就停，翻回来重新活；总览里全是静止图", async (_, args) => {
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
    expect(await run(`${overviewSlides}.map(s => s.querySelectorAll('.fz-web img').length)`)).toEqual([0, 1, 1]);
    expect(await run(`${overviewSlides}.some(s => [...s.querySelectorAll('.fz-web')].some(h => h.shadowRoot))`)).toBe(false);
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
    await press(100, 220);
    await until("输入框接到字", async () => {
      await hitKey("a", 65, "a");
      return run(`heard.some(h => /^a+$/.test(h))`);
    });
    await hitKey("ArrowRight", 39);
    await Bun.sleep(200);
    expect(await at()).toBe("p1");
    await press(60, 40);
    await until("按钮接到点按", () => heard("hit"));
    await hitKey("ArrowRight", 39);
    await until("翻到下一页", async () => (await at()) === "p2");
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
    expect(await run(`(() => { const h = document.querySelector('.slide.on .fz-web'); return [getComputedStyle(h.shadowRoot.querySelector('iframe')).display, h.querySelector('img').getClientRects().length]; })()`)).toEqual(["none", 1]);
    await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, session);
    await run(`window.DECK.still()`);
    expect(await run(alive)).toEqual([]);
    expect(await run(`document.querySelector('.slide.on .fz-web img').getClientRects().length`)).toBe(1);
    await run(`window.name = 'deck-pv:' + window.DECK.id`);
    await open(html + "?pv#1");
    expect(await run(alive)).toEqual([]);
    expect(await run(`!!${presenterNextSlide}.querySelector('.fz-web img')`)).toBe(true);
    await run(`window.name = ''`);
  });

  test("whenLive 给别的效果用：活时跑一次，停时跑收尾", async () => {
    await open(built(deck([page(demo()), page()])));
    await run(`window.log = []; window.DECK.whenLive('[data-id=title]', el => { const p = el.closest('.slide').dataset.page; log.push('活 ' + p); return () => log.push('停 ' + p); })`);
    await key("ArrowRight");
    await run(`window.DECK.still()`);
    expect(await run(`log`)).toEqual(["活 p1", "停 p1", "活 p2", "停 p2"]);
  });

  test("编辑视图里是静止图，能选中、拖、标给谁看、删；切到放映才活", async () => {
    const dir = deck([page(demo())]);
    const block = () => JSON.parse(readFileSync(join(dir, "pages/01-p1.forge"), "utf8")).zh.blocks.find((b: any) => b.id === "demo");
    await serving(dir, async base => {
      await open(`${base}/?nofs#1`);
      await until("进编辑视图", () => ui.editing());
      await Bun.sleep(300);
      expect([await run(alive), await run(`heard.length`)]).toEqual([[], 0]);
      const [x, y, k] = await run(`(() => { const r = window.DECK.current().el.querySelector('.fz-web').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width / 400]; })()`);
      const mouse = (type: string, dx = 0, buttons = 1) => chrome.call("Input.dispatchMouseEvent", { type, x: x + dx, y, button: "left", buttons, clickCount: 1 }, session);
      await mouse("mousePressed");
      await mouse("mouseReleased", 0, 0);
      expect(await run(`window.DECK.shell.sel().dataset.id`)).toBe("demo");
      await mouse("mousePressed");
      for (const dx of [10, 60, 100]) await mouse("mouseMoved", dx * k);
      await mouse("mouseReleased", 100 * k, 0);
      await save();
      expect(block()).toMatchObject({ html: HTML, poster: POSTER, bbox: [expect.any(Number), 120, 400, 200] });
      expect(block().bbox[0]).toBeGreaterThan(150);
      await ui.setView("show");
      await until("放映时活", async () => (await run(alive)).length === 1);
      await ui.setView("edit");
      expect(await run(alive)).toEqual([]);
      await mouse("mousePressed", 100 * k);
      await mouse("mouseReleased", 100 * k, 0);
      await ui.reveal("audience-mark");
      expect(await run(`[...document.querySelectorAll('.fe-layer.on span')].map(n => n.textContent)`)).toEqual(["网页块"]);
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
      await until("改动历史列出来", () => run(`document.querySelectorAll('#rv .fe-changes > .fe-change').length > 0`));
      await ui.command("history-undo-one", 0);
      await until("撤销以后页面带上网页块的源码", () => run(`!window.oldPage && !!window.DECK && !!window.DECK.web`).catch(midReload), 20);
      expect(block()).toMatchObject({ html: HTML });
    });
  });

  test("没写 poster：截一张两倍清楚的图，内容和大小没变不重截；改了内容重截", async () => {
    const mark = crypto.randomUUID(), body = (colour: string) => `<!doctype html><!-- ${mark} --><style>body{margin:0;background:${colour}}</style>`;
    const dir = deck([page(demo({ poster: undefined }))], { [HTML]: body("rgb(200, 30, 40)") });
    const [pic] = pictures(dir), size = Buffer.from(pic!.image);
    expect([pic!.box, size.readUInt32BE(16), size.readUInt32BE(20)]).toEqual([[100, 120, 400, 200], 400 * SCALE * 2, 200 * SCALE * 2]);
    expect(said(dir, ["build", dir], BROKEN_BROWSER)).not.toContain("没截成静止图");
    put(dir, { [HTML]: body("rgb(30, 200, 40)") });
    expect(said(dir, ["build", dir], BROKEN_BROWSER)).toContain("没截成静止图");
    expect(Buffer.from(pictures(dir)[0]!.image).equals(size)).toBe(false);
  });
});
