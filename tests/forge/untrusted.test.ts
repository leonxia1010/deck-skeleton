import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { named, ownRepo, rewrite, Service, SUMMARY } from "./service.ts";
import { midReload } from "./ui.ts";
import { select } from "./web/web.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"), NEXT = "pages/05-next.forge";
type Raw = Record<string, any>;

afterAll(cleanUp);

function demo(touch: (dir: string) => void = () => {}): string {
  const dir = join(tempDir("forge-untrusted-"), "in", "deck");
  copyDemo(dir);
  touch(dir);
  return dir;
}
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
const settings = (more: Raw) => (dir: string) => rewrite(dir, "deck.json", raw => void Object.assign(raw, more));
const linked = (href: string) => (dir: string) => rewrite(dir, NEXT, raw => void (named(raw.zh.blocks, "contact").tbox = { runs: [{ text: "电话：" }, { text: "点我", href }] }));
function built(dir: string, ...args: string[]): string {
  const done = cli(dir, "build", ...args);
  expect([done.code, done.err]).toEqual([0, ""]);
  return readFileSync(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!), "utf8");
}

describe("deck.json 的 output 只能是文件名，导出不写到稿子外面", () => {
  const COMMANDS = [["build", "--final"], ["pptx", "--lang", "zh"]];
  test.each(["../x", "../../x.html", "..", "sub/x", "/tmp/x", "a\\b", "a\nb"])("写成 %j：build 和 pptx 都停下，说怎么改，里外都没多出文件", output => {
    const dir = demo(settings({ output })), files = () => readdirSync(dirname(dirname(dir)), { recursive: true }).sort(), before = files();
    for (const command of COMMANDS) {
      const done = cli(dir, ...command);
      expect([command[0], done.code, done.err.trim()]).toEqual([command[0], 1, 'deck.json 的 output 要写成文件名，不带文件夹，如 "store-plan"。改好再导出']);
    }
    expect(files()).toEqual(before);
  });

  test("页面上导出也一样停下", () => Service.use(async deck => {
    const outside = readdirSync(dirname(deck.dir)).filter(name => name.startsWith("escaped"));
    expect((await deck.post("/api/export", { kind: "pptx", version: "external", lang: "zh", withNotes: false })).status).toBe(200);
    const end = await until("导出有结果", async () => {
      const { body } = await deck.call("GET", "/api/export");
      return body.state !== "running" && body;
    });
    expect(end).toMatchObject({ state: "failed", error: expect.stringContaining("deck.json 的 output 要写成文件名") });
    expect(readdirSync(dirname(deck.dir)).filter(name => name.startsWith("escaped"))).toEqual(outside);
  }, settings({ output: "../escaped" })));

  test.each([["store-plan", "store-plan.html"], ["开店 计划.v2.html", "开店 计划.v2.html"]])("%j 照样出 %s", (output, file) => {
    const dir = demo(settings({ output }));
    expect(cli(dir, "build", "--final").code).toBe(0);
    expect(existsSync(join(dir, file))).toBe(true);
  });
});

describe("不是网址的链接画成普通的字", () => {
  const seen = (href: string, ...args: string[]) => {
    const html = built(demo(linked(href)), ...args), slide = `.slide[lang="zh"][data-page="next"]`;
    const block = select(html, `${slide} .b[data-id="contact"]`).map(found => found.text), link = select(html, `${slide} .b[data-id="contact"] a`).map(found => found.attrs.href);
    const under = select(html, `${slide} .b[data-id="contact"] span[data-r="0:1"]`).map(found => found.attrs.style!.includes("underline"));
    return { html, block, link, under };
  };

  test.each([["改稿用的", []], ["发出去的", ["--final"]]])("%s网页里没有 javascript: 链接，字还在，不带下划线", (_, args) => {
    for (const href of ["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd"]) {
      const { html, block, link, under } = seen(href, ...args);
      expect([href, block, link, under]).toEqual([href, ["电话：点我"], [], [false]]);
      expect(html).not.toContain("alert(1)");
      expect(html).not.toContain("/etc/passwd");
    }
  });

  test("网址、邮件、电话和页内的链接照样能点", () => {
    for (const href of ["https://example.com/?a=1&b=2", "HTTP://example.com", "mailto:a@example.com", "tel:+86-21-5555", "#2"]) {
      const { link, under } = seen(href);
      expect([href, link, under]).toEqual([href, [href], [true]]);
    }
  });
});

describe("deck.json 的 favicon 写什么都出不了那个属性", () => {
  const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;
  const icons = (html: string) => select(html, `link[rel="icon"]`).map(found => found.attrs.href!.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))));
  const marks = (html: string) => select(html, "script,img,meta,iframe").length;
  const plain = marks(built(demo(settings({ favicon: "https://example.com/a.ico" })), "--final"));

  test.each([`"><script>window.hit = 1</script>`, `x" onload="window.hit = 1`, `{{CONFIG}}`, `{{TITLE}}{{FONTS}}`, `data:image/svg+xml,${SVG}`])("%s 原样留在图标地址里", favicon => {
    const html = built(demo(dir => {
      settings({ favicon, title: { zh: `"><img src=x onerror="window.hit = 1">`, en: "x" } })(dir);
    }), "--final");
    expect([icons(html), marks(html)]).toEqual([[favicon], plain]);
  });

  test("assets/ 里的图标照样装进网页，名字里有 & 也一样", () => {
    for (const favicon of ["assets/logo.svg", "assets/a&b.svg"]) {
      const html = built(demo(dir => {
        settings({ favicon })(dir);
        mkdirSync(join(dir, "assets"), { recursive: true });
        writeFileSync(join(dir, favicon), SVG);
      }), "--final");
      expect(icons(html)).toEqual([`data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`]);
    }
  });
});

describe.skipIf(!hasChrome())("在浏览器里", () => {
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-untrusted-chrome-"));
    tab = await Tab.open(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test("「看」存档里的整份稿子：页面自己的脚本照样跑、照样能翻页，往稿子里写会被拒", async () => {
    const SPY = "assets/web/spy.js", ADDED = "脚本写进来的";
    const dir = demo(ownRepo), service = new ForgeService(dir), answers: [string, number][] = [];
    await service.start();
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async req => {
      const res = await service.handle(req, "127.0.0.1");
      if (req.method !== "GET") answers.push([new URL(req.url).pathname, res.status]);
      return res;
    } });
    const base = `http://127.0.0.1:${server.port}`, get = async (path: string) => (await fetch(base + path)).json() as Promise<Raw>;
    try {
      const { revs } = await get("/api/edit"), write = { file: SUMMARY, rev: revs[SUMMARY], lang: "zh", op: "text", id: "title", value: ADDED };
      mkdirSync(join(dir, "assets/web"), { recursive: true });
      writeFileSync(join(dir, SPY), `fetch("/api/edit", { method: "POST", body: ${JSON.stringify(JSON.stringify(write))} }).catch(() => {}).then(() => { document.title = "写过了"; });`);
      rewrite(dir, "pages/01-cover.forge", raw => void (raw.web = { js: SPY }));
      await get("/api/mtime");
      const { timeline } = await get("/api/archives"), before = readFileSync(join(dir, SUMMARY), "utf8");
      await tab.run(`window.oldPage = true`);
      await tab.run(`void (location.href = ${JSON.stringify(`${base}/api/archive/view?id=${timeline[0].id}`)})`);
      await until("脚本跑完", () => tab.run(`!window.oldPage && document.title === "写过了"`).catch(midReload));
      expect(answers).toEqual([["/api/edit", 403]]);
      expect(readFileSync(join(dir, SUMMARY), "utf8")).toBe(before);
      expect(await tab.run(`window.DECK.current().name`)).toBe("cover");
      await tab.press("ArrowRight");
      expect(await tab.run(`[window.DECK.current().name, document.querySelector("#stage > .slide.on").textContent.includes("重心放在华东")]`)).toEqual(["summary", true]);
    } finally {
      server.stop(true);
    }
  });

  test("改一块字，里面那个不是网址的链接还留在文件里；真的链接去掉了就是去掉了", () => Desk.use(async desk => {
    await tab.visit(desk.url);
    await tab.go("next");
    const typed = (id: string, words: string) => tab.run(`(() => { const u = window.DECK.current().el.querySelector('.b[data-id="${id}"] > .tb'); window.DECK.ed.start(u); getSelection().collapse(u.querySelector('[data-r="0:0"]').firstChild, 0); document.execCommand('insertText', false, '${words}'); window.DECK.ed.commit(); })()`);
    await typed("contact", "新");
    await tab.run(`(() => { const u = window.DECK.current().el.querySelector('.b[data-id="contact-head"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('unlink'); window.DECK.ed.commit(); })()`);
    await tab.save();
    await tab.saved();
    const { blocks } = desk.raw("next").zh;
    expect(named(blocks, "contact").tbox).toEqual({ runs: [{ text: "新电话：" }, { text: "点我", href: "file:///plan.docx" }] });
    expect(JSON.stringify(named(blocks, "contact-head").tbox)).not.toContain("href");
  }, dir => {
    linked("file:///plan.docx")(dir);
    rewrite(dir, NEXT, raw => void (named(raw.zh.blocks, "contact-head").tbox = { runs: [{ text: "有问题找" }, { text: "拓展部", href: "https://example.com" }] }));
  }));

  test("在页面上加电话链接，写进文件，画出来能点", () => Desk.use(async desk => {
    await tab.visit(desk.url);
    await tab.go("next");
    await tab.run(`(() => { const u = window.DECK.current().el.querySelector('.b[data-id="contact-head"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); })()`);
    await tab.ui.command("text-link-add");
    await tab.run(`(() => { const box = document.activeElement; box.value = "tel:+862155550000"; box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); window.DECK.ed.commit(); })()`);
    await tab.save();
    await tab.saved();
    expect(JSON.stringify(named(desk.raw("next").zh.blocks, "contact-head").tbox)).toContain('"href":"tel:+862155550000"');
    expect(await tab.run(`window.DECK.current().el.querySelector('.b[data-id="contact-head"] a').getAttribute("href")`)).toBe("tel:+862155550000");
  }));
});
