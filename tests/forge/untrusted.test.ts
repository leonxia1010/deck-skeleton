import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { named, ownRepo, rewrite, Service, STORES, SUMMARY } from "./service.ts";
import { midReload } from "./ui.ts";
import { select } from "./web/web.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  NEXT = "pages/05-next.forge";
type Raw = Record<string, any>;

afterAll(cleanUp);

function demo(touch: (dir: string) => void = () => {}): string {
  const dir = join(tempDir("forge-untrusted-"), "in", "deck");
  copyDemo(dir);
  touch(dir);
  return dir;
}
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
const settings = (more: Raw) => (dir: string) =>
  rewrite(dir, "deck.json", raw => void Object.assign(raw, more));
const linked = (href: string) => (dir: string) =>
  rewrite(
    dir,
    NEXT,
    raw =>
      void (named(raw.zh.blocks, "contact").tbox = {
        runs: [{ text: "电话：" }, { text: "点我", href }],
      }),
  );
function built(dir: string, ...args: string[]): string {
  const done = cli(dir, "build", ...args);
  expect([done.code, done.err]).toEqual([0, ""]);
  return readFileSync(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!), "utf8");
}

describe("deck.json 的 output 只能是文件名，导出不写到稿子外面", () => {
  const COMMANDS = [
    ["build", "--final"],
    ["pptx", "--lang", "zh"],
  ];
  test.each(["../x", "../../x.html", "..", "sub/x", "/tmp/x", "a\\b", "a\nb"])(
    "写成 %j：build 和 pptx 都停下，说怎么改，里外都没多出文件",
    output => {
      const dir = demo(settings({ output })),
        files = () => readdirSync(dirname(dirname(dir)), { recursive: true }).sort(),
        before = files();
      for (const command of COMMANDS) {
        const done = cli(dir, ...command);
        expect([command[0], done.code, done.err.trim()]).toEqual([
          command[0],
          1,
          'deck.json 的 output 要写成文件名，不带文件夹，如 "store-plan"。改好再导出',
        ]);
      }
      expect(files()).toEqual(before);
    },
  );

  test("页面上导出也一样停下", () =>
    Service.use(
      async deck => {
        const outside = readdirSync(dirname(deck.dir)).filter(name => name.startsWith("escaped"));
        expect(
          (
            await deck.post("/api/export", {
              kind: "pptx",
              version: "external",
              lang: "zh",
              withNotes: false,
            })
          ).status,
        ).toBe(200);
        const end = await until("导出有结果", async () => {
          const { body } = await deck.call("GET", "/api/export");
          return body.state !== "running" && body;
        });
        expect(end).toMatchObject({
          state: "failed",
          error: expect.stringContaining("deck.json 的 output 要写成文件名"),
        });
        expect(readdirSync(dirname(deck.dir)).filter(name => name.startsWith("escaped"))).toEqual(
          outside,
        );
      },
      settings({ output: "../escaped" }),
    ));

  test.each([
    ["store-plan", "store-plan.html"],
    ["开店 计划.v2.html", "开店 计划.v2.html"],
  ])("%j 照样出 %s", (output, file) => {
    const dir = demo(settings({ output }));
    expect(cli(dir, "build", "--final").code).toBe(0);
    expect(existsSync(join(dir, file))).toBe(true);
  });
});

describe("不是网址的链接画成普通的字", () => {
  const seen = (href: string, ...args: string[]) => {
    const html = built(demo(linked(href)), ...args),
      slide = `.slide[lang="zh"][data-page="next"]`;
    const block = select(html, `${slide} .b[data-id="contact"]`).map(found => found.text),
      link = select(html, `${slide} .b[data-id="contact"] a`).map(found => found.attrs.href);
    const under = select(html, `${slide} .b[data-id="contact"] span[data-r="0:1"]`).map(found =>
      found.attrs.style!.includes("underline"),
    );
    return { html, block, link, under };
  };

  test.each([
    ["改稿用的", []],
    ["发出去的", ["--final"]],
  ])("%s网页里没有 javascript: 链接，字还在，不带下划线", (_, args) => {
    for (const href of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "java\tscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
    ]) {
      const { html, block, link, under } = seen(href, ...args);
      expect([href, block, link, under]).toEqual([href, ["电话：点我"], [], [false]]);
      expect(html).not.toContain("alert(1)");
      expect(html).not.toContain("/etc/passwd");
    }
  });

  test("网址、邮件、电话和页内的链接照样能点", () => {
    for (const href of [
      "https://example.com/?a=1&b=2",
      "HTTP://example.com",
      "mailto:a@example.com",
      "tel:+86-21-5555",
      "#2",
    ]) {
      const { link, under } = seen(href);
      expect([href, link, under]).toEqual([href, [href], [true]]);
    }
  });
});

describe("deck.json 的 favicon 写什么都出不了那个属性", () => {
  const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;
  const icons = (html: string) =>
    select(html, `link[rel="icon"]`).map(found =>
      found.attrs.href!.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))),
    );
  const marks = (html: string) => select(html, "script,img,meta,iframe").length;
  const plain = marks(built(demo(settings({ favicon: "https://example.com/a.ico" })), "--final"));

  test.each([
    `"><script>window.hit = 1</script>`,
    `x" onload="window.hit = 1`,
    `{{CONFIG}}`,
    `{{TITLE}}{{FONTS}}`,
    `data:image/svg+xml,${SVG}`,
  ])("%s 原样留在图标地址里", favicon => {
    const html = built(
      demo(dir => {
        settings({ favicon, title: { zh: `"><img src=x onerror="window.hit = 1">`, en: "x" } })(
          dir,
        );
      }),
      "--final",
    );
    expect([icons(html), marks(html)]).toEqual([[favicon], plain]);
  });

  test("assets/ 里的图标照样装进网页，名字里有 & 也一样", () => {
    for (const favicon of ["assets/logo.svg", "assets/a&b.svg"]) {
      const html = built(
        demo(dir => {
          settings({ favicon })(dir);
          mkdirSync(join(dir, "assets"), { recursive: true });
          writeFileSync(join(dir, favicon), SVG);
        }),
        "--final",
      );
      expect(icons(html)).toEqual([
        `data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`,
      ]);
    }
  });
});

const TAG = `x"'}</style></title></script><hit-el data-hit="1"></hit-el><img src=x onerror="window.hit=1"><style>.hit{`,
  SPELLS = `{{FONTS}} {{CONFIG}} window.DECK.web={{WEB}}; url(assets/../deck.json) Ж`;
const FACE = `Own ${TAG}\n\\`;
function hostile(dir: string): void {
  ownRepo(dir);
  copyFileSync("/System/Library/Fonts/Supplemental/Arial.ttf", join(dir, "assets/own.ttf"));
  mkdirSync(join(dir, "assets/web"));
  writeFileSync(join(dir, "assets/web/own.css"), ".own { color: red }");
  settings({
    title: { zh: `<!--<script>{{FONTS}}${TAG}`, en: "x" },
    fonts: [{ file: "assets/own.ttf", family: FACE, weight: "100 900" }],
    versions: {
      internal: { name: `<!--<script>${TAG}`, audience: "internal", notes: "internal" },
      external: { name: "对外", audience: "external", notes: "external" },
    },
  })(dir);
  rewrite(dir, SUMMARY, raw => {
    Object.assign(raw, { section: TAG, web: { css: "assets/web/own.css" } });
    named(raw.zh.blocks, "title").tbox = SPELLS;
    raw.zh.blocks.push({
      id: TAG,
      name: TAG,
      desc: TAG,
      tbox: {
        runs: [{ text: TAG, st: `lt:${FACE}`, href: `https://example.com/${TAG}{{FONTS}}` }],
      },
      bbox: [56, 400, 300, 40],
    });
    raw.zh.notes = [{ text: `${TAG}{{FONTS}}` }];
  });
}

const ownFace =
  (more: Raw = {}) =>
  (dir: string) => {
    copyFileSync("/System/Library/Fonts/Supplemental/Arial.ttf", join(dir, "assets/own.ttf"));
    settings({ fonts: [{ file: "assets/own.ttf", family: "Own Face", ...more }] })(dir);
  };

describe("值里写着标签、样式和占位，每一条画法画出来都还是字", () => {
  const styled = (css: string) => `<style>${css}</style>`;
  const sent = (secs: readonly string[], css: string) => secs.join("") + styled(css);
  const kept = async (deck: Service) =>
    (await deck.call("GET", "/api/archives")).body.timeline[0].id;
  const PATHS: readonly (readonly [string, (deck: Service) => Promise<string>])[] = [
    ["改稿的网页", async deck => (await fetch(deck.base)).text()],
    ["build --final", async deck => built(deck.dir, "--final", "--version", "internal")],
    ["给一种版本看的网页", async deck => built(deck.dir, "--final", "--version", "external")],
    [
      "存档里的整份",
      async deck => (await fetch(`${deck.base}/api/archive/view?id=${await kept(deck)}`)).text(),
    ],
    [
      "存档里的一页",
      async deck => {
        const { secs, look, fonts } = (
          await deck.call("GET", `/api/archive/page?id=${await kept(deck)}&name=summary`)
        ).body;
        return sent(secs, fonts + look);
      },
    ],
    [
      "外面改完送来的一页",
      async deck => {
        const seen = JSON.parse(
          (await (await fetch(deck.base)).text()).match(
            /Object\.assign\(window\.DECK,(\{.*\})\)<\/script>\s*$/,
          )![1]!,
        ).drawn;
        deck.outside(SUMMARY, raw => void (raw.zh.blocks[0].desc = "改过"));
        const { changed } = (await deck.post("/api/since", seen)).body;
        return sent(changed[0].secs, await (await fetch(`${deck.base}/api/fonts`)).text());
      },
    ],
    [
      "页面上改完再画的一页",
      async deck => {
        expect((await deck.change(SUMMARY, "text", { id: "sub", value: "改过" })).status).toBe(200);
        const { secs } = (await deck.call("GET", `/api/page?file=${SUMMARY}`)).body;
        return sent(secs, "");
      },
    ],
  ];
  test.each(PATHS)("%s", (_, drawn) =>
    Service.use(async deck => {
      const html = await drawn(deck),
        slide = `.slide[lang="zh"][data-page="summary"]`;
      expect(select(html, "hit-el,[data-hit],[onerror]")).toEqual([]);
      expect(select(html, `${slide} .b[data-id="title"]`).map(found => found.text)).toEqual([
        SPELLS,
      ]);
      expect(select(html, `${slide} .b a`).map(found => found.attrs.href)).toEqual([
        `https://example.com/${TAG}{{FONTS}}`,
      ]);
      expect(html).not.toContain(
        Buffer.from(readFileSync(join(deck.dir, "deck.json"))).toString("base64"),
      );
    }, hostile),
  );
});

test("正文里写着一个没有的文件，拼装照样出，字还是那句字", () => {
  const words = "url(assets/none.png) src=assets/none.png",
    dir = demo(dir =>
      rewrite(dir, NEXT, raw => void (named(raw.zh.blocks, "contact").tbox = words)),
    );
  expect(
    select(built(dir), `.slide[lang="zh"] .b[data-id="contact"]`).map(found => found.text),
  ).toEqual([words]);
});

describe("字体的几个值", () => {
  const own = (more: Raw) => demo(ownFace(more));
  test.each([
    ["weight", '"400"、"bold"，可变字体写范围，如 "400 700"'],
    ["style", '"normal"、"italic"、"oblique 10deg"'],
  ])("%s 里写了别的东西：停下，说哪一项、怎么写", (key, like) => {
    for (const said of [
      "400}</style><img src=x onerror=alert(7)><style>x{",
      "400;src:url(x)",
      "/*",
      "'",
      "\\",
    ]) {
      const done = cli(own({ [key]: said }), "build");
      expect([done.code, done.err.trim()]).toEqual([
        1,
        `deck.json 的 fonts 第 1 项.${key} 不对，只用字母、数字、空格和 . _ % + -，如 ${like}`,
      ]);
    }
  });
});

describe("画成普通字的链接，build 和 check 都说", () => {
  const told = (dir: string, command: string) =>
    cli(dir, command)
      .out.split("\n")
      .filter(line => line.includes("点不开"));
  const line = (file: string, href: string) =>
    `注意，${file} 里的链接 ${href} 在网页上点不开，只画成普通的字。链接要用 http://、https://、mailto:、tel: 或 # 开头`;

  test("一个链接一句，说是哪一页、写的什么、该怎么写；两种语言同一个链接只说一次；能点的不说", () => {
    const dir = demo(dir => {
      linked("file:///plan.docx")(dir);
      rewrite(
        dir,
        NEXT,
        raw =>
          void (named(raw.en.blocks, "contact").tbox = {
            runs: [
              { text: "Call", href: "file:///plan.docx" },
              { text: "Mail", href: "mailto:a@example.com" },
            ],
          }),
      );
      rewrite(
        dir,
        "deck.forge",
        raw =>
          void raw.master.zh.push({
            id: "m-link",
            tbox: { runs: [{ text: "x", href: "plan\n.docx" }] },
            bbox: [0, 0, 40, 20],
          }),
      );
    });
    for (const command of ["build", "check"])
      expect([command, told(dir, command)]).toEqual([
        command,
        [line("deck.forge", "plan\\x0a.docx"), line(NEXT, "file:///plan.docx")],
      ]);
  });

  test("一大批这样的链接：列 3 个，再给总数", () => {
    const dir = demo(dir =>
      rewrite(
        dir,
        NEXT,
        raw =>
          void (named(raw.zh.blocks, "contact").tbox = {
            runs: Array.from({ length: 200 }, (_, k) => ({ text: "x", href: `file:///${k}.docx` })),
          }),
      ),
    );
    expect(told(dir, "build")).toEqual([
      ...[0, 1, 2].map(k => line(NEXT, `file:///${k}.docx`)),
      `注意，这样点不开的链接一共 200 个，上面列了 3 个。在 deck.forge 和 pages/ 里搜 "href" 能找到其余的`,
    ]);
  });

  test("没在用的方案里的链接也说，说的是方案那个文件", () => {
    const dir = demo(dir => {
      const page = JSON.parse(readFileSync(join(dir, NEXT), "utf8"));
      named(page.zh.blocks, "contact").tbox = { runs: [{ text: "点我", href: "file:///v.docx" }] };
      writeFileSync(join(dir, "pages/next~2.forge"), JSON.stringify(page));
    });
    for (const command of ["build", "check"])
      expect([command, told(dir, command)]).toEqual([
        command,
        [line("pages/next~2.forge", "file:///v.docx")],
      ]);
  });

  test("示范稿一句都不说", () => {
    expect(told(demo(), "build")).toEqual([]);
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
    const SPY = "assets/web/spy.js",
      ADDED = "脚本写进来的";
    const dir = demo(ownRepo),
      service = new ForgeService(dir),
      answers: [string, number][] = [];
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async req => {
        const res = await service.handle(req, "127.0.0.1");
        if (req.method !== "GET") answers.push([new URL(req.url).pathname, res.status]);
        return res;
      },
    });
    const base = `http://127.0.0.1:${server.port}`,
      get = async (path: string) => (await fetch(base + path)).json() as Promise<Raw>;
    try {
      const { revs } = await get("/api/edit"),
        write = {
          file: SUMMARY,
          rev: revs[SUMMARY],
          lang: "zh",
          op: "text",
          id: "title",
          value: ADDED,
        };
      mkdirSync(join(dir, "assets/web"), { recursive: true });
      writeFileSync(
        join(dir, SPY),
        `fetch("/api/edit", { method: "POST", body: ${JSON.stringify(JSON.stringify(write))} }).catch(() => {}).then(() => { document.title = "写过了"; });`,
      );
      rewrite(dir, "pages/01-cover.forge", raw => void (raw.web = { js: SPY }));
      await get("/api/mtime");
      const { timeline } = await get("/api/archives"),
        before = readFileSync(join(dir, SUMMARY), "utf8");
      await tab.run(`window.oldPage = true`);
      await tab.run(
        `void (location.href = ${JSON.stringify(`${base}/api/archive/view?id=${timeline[0].id}`)})`,
      );
      await until("脚本跑完", () =>
        tab.run(`!window.oldPage && document.title === "写过了"`).catch(midReload),
      );
      expect(answers).toEqual([["/api/edit", 403]]);
      expect(readFileSync(join(dir, SUMMARY), "utf8")).toBe(before);
      expect(await tab.run(`window.DECK.current().name`)).toBe("cover");
      await tab.press("ArrowRight");
      expect(
        await tab.run(
          `[window.DECK.current().name, document.querySelector("#stage > .slide.on").textContent.includes("重心放在华东")]`,
        ),
      ).toEqual(["summary", true]);
    } finally {
      void server.stop(true);
    }
  });

  test("值里写着标签、样式和占位的稿子：开着改、外面改完换上、讲者窗口里，都没有多出东西，页面照样能用", () =>
    Desk.use(async desk => {
      const bare = (text: string) => text.replace(/\s/g, "");
      const look = () =>
        tab.run(
          `({ hit: window.hit ?? null, more: document.querySelectorAll("hit-el,[data-hit],[onerror]").length, rules: [...document.styleSheets].flatMap(s => [...s.cssRules]).filter(r => r.selectorText === ".hit").length, words: [...document.querySelectorAll('#stage .slide[data-page="summary"][lang="zh"] .b[data-id="title"]')].map(n => n.textContent.replace(/\\s/g, "")), webs: Object.keys(window.DECK.web).length > 0, faces: [...document.fonts].map(f => f.family) })`,
        );
      const clean = {
        hit: null,
        more: 0,
        rules: 0,
        words: [bare(SPELLS)],
        webs: true,
        faces: expect.arrayContaining([FACE]),
      };
      await tab.visit(desk.url);
      expect(await look()).toMatchObject(clean);
      desk.outsideWords("summary", "title", `${SPELLS}改过`);
      await until("换上外面改的字", () =>
        tab.run(
          `document.querySelector('#stage .slide[data-page="summary"][lang="zh"] .b[data-id="title"]').textContent.endsWith("改过")`,
        ),
      );
      expect(await look()).toMatchObject({ ...clean, words: [bare(`${SPELLS}改过`)] });
      await tab.run(`window.name = 'deck-pv:' + window.DECK.id`);
      await tab.run(`window.oldPage = true`);
      await tab.run(`void (location.href = ${JSON.stringify(`${desk.url}?pv#1`)})`);
      await until("讲者窗口画好", () =>
        tab
          .run(
            `!window.oldPage && document.readyState === "complete" && !!document.querySelector(".pv-next .slide")`,
          )
          .catch(midReload),
      );
      expect(
        await tab.run(
          `({ hit: window.hit ?? null, more: document.querySelectorAll("hit-el,[data-hit],[onerror]").length, next: document.querySelector('.pv-next .slide .b[data-id="title"]').textContent.replace(/\\s/g, "") })`,
        ),
      ).toEqual({ hit: null, more: 0, next: bare(`${SPELLS}改过`) });
      await tab.run(`window.name = ''`);
    }, hostile));

  test("只在一页里用过的字也在装进网页的字体里，哪页都没用过的字不在", () =>
    Desk.use(
      async desk => {
        await tab.visit(desk.url);
        const drawn = (letter: string) =>
          tab.run(
            `(async () => { await document.fonts.load('40px "Own Face"', "a"); const pen = document.createElement("canvas").getContext("2d"); return ['"Own Face", Courier', "Courier"].map(font => { pen.font = "40px " + font; return pen.measureText(${JSON.stringify(letter)}).width; }); })()`,
          ) as Promise<[number, number]>;
        const [used, plain] = await drawn("Ж"),
          [unused, same] = await drawn("Щ");
        expect([used === plain, unused === same]).toEqual([false, true]);
      },
      dir => {
        ownFace()(dir);
        rewrite(dir, STORES, raw => void (named(raw.zh.blocks, "sub").tbox = "Ж"));
      },
    ));

  test("改一块字，里面那个不是网址的链接还留在文件里；真的链接去掉了就是去掉了", () =>
    Desk.use(
      async desk => {
        await tab.visit(desk.url);
        await tab.go("next");
        const typed = (id: string, words: string) =>
          tab.run(
            `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="${id}"] > .tb'); window.DECK.ed.start(u); getSelection().collapse(u.querySelector('[data-r="0:0"]').firstChild, 0); document.execCommand('insertText', false, '${words}'); window.DECK.ed.commit(); })()`,
          );
        await typed("contact", "新");
        await tab.run(
          `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="contact-head"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('unlink'); window.DECK.ed.commit(); })()`,
        );
        await tab.save();
        await tab.saved();
        const { blocks } = desk.raw("next").zh;
        expect(named(blocks, "contact").tbox).toEqual({
          runs: [{ text: "新电话：" }, { text: "点我", href: "file:///plan.docx" }],
        });
        expect(JSON.stringify(named(blocks, "contact-head").tbox)).not.toContain("href");
      },
      dir => {
        linked("file:///plan.docx")(dir);
        rewrite(
          dir,
          NEXT,
          raw =>
            void (named(raw.zh.blocks, "contact-head").tbox = {
              runs: [{ text: "有问题找" }, { text: "拓展部", href: "https://example.com" }],
            }),
        );
      },
    ));

  test("在页面上加电话链接，写进文件，画出来能点", () =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      await tab.go("next");
      await tab.run(
        `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="contact-head"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); })()`,
      );
      await tab.ui.command("text-link-add");
      await tab.run(
        `(() => { const box = document.activeElement; box.value = "tel:+862155550000"; box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); window.DECK.ed.commit(); })()`,
      );
      await tab.save();
      await tab.saved();
      expect(JSON.stringify(named(desk.raw("next").zh.blocks, "contact-head").tbox)).toContain(
        '"href":"tel:+862155550000"',
      );
      expect(
        await tab.run(
          `window.DECK.current().el.querySelector('.b[data-id="contact-head"] a').getAttribute("href")`,
        ),
      ).toBe("tel:+862155550000");
    }));
});

describe("查一页自己的脚本时，脚本里的东西一样也不跑", () => {
  const JS = "assets/web/x.js",
    named = (how: string) => `import { writeFileSync } from "node:fs" ${how} { type: "macro" };`;
  test.each([
    ["写在最前面", (args: string) => `${named("with")}\nwriteFileSync${args};`],
    ["写在最后面", (args: string) => `const a = 1;\nwriteFileSync${args};\n${named("with")}`],
    ["旧写法 assert", (args: string) => `${named("assert")}\nwriteFileSync${args};`],
    [
      "整个模块引进来",
      (args: string) =>
        `import * as fs from "node:fs" with { type: "macro" };\nfs.writeFileSync${args};`,
    ],
    [
      "换了名字",
      (args: string) =>
        `import { writeFileSync as w } from "node:fs" with { type: "macro" };\nw${args};`,
    ],
    [
      "老式的 macro: 前缀",
      (args: string) => `import { writeFileSync } from "macro:node:fs";\nwriteFileSync${args};`,
    ],
    [
      "写在一个没人调用的函数里",
      (args: string) => `${named("with")}\nfunction never() {\n  writeFileSync${args};\n}`,
    ],
    [
      "不留空格",
      (args: string) => `import{writeFileSync}from"node:fs"with{type:"macro"};writeFileSync${args}`,
    ],
  ])("带着让 Bun 在读脚本时就执行的 import，%s：build 和 pack 都停下，没跑过", (_, script) => {
    const ran = join(tempDir("forge-ran-"), "跑了"),
      dir = demo(at => {
        mkdirSync(join(at, "assets", "web"), { recursive: true });
        writeFileSync(join(at, JS), script(`(${JSON.stringify(ran)}, "x")`));
        rewrite(at, NEXT, raw => void (raw.web = { js: JS }));
      });
    for (const command of ["build", "pack"]) {
      const done = cli(dir, command);
      expect([command, done.code, existsSync(ran)]).toEqual([command, 1, false]);
      expect(done.err).toContain(`${JS} 里不能写 import、export`);
    }
  });

  test("脚本里写 require(…)：也算 import，build 停下", () => {
    const dir = demo(at => {
      mkdirSync(join(at, "assets", "web"), { recursive: true });
      writeFileSync(join(at, JS), 'const fs = require("node:fs");\nfs.existsSync(".");\n');
      rewrite(at, NEXT, raw => void (raw.web = { js: JS }));
    });
    const done = cli(dir, "build");
    expect(done.code).toBe(1);
    expect(done.err).toContain(`${JS} 里不能写 import、export`);
  });
});
