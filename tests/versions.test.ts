import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { builtConfig, newDeck, ZH, type Deck } from "./harness.ts";

const DEFAULT_VERSIONS = {
  internal: { name: { zh: "对内", en: "Internal" }, audience: "internal", notes: "internal" },
  external: { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
  presenter: { name: { zh: "讲者", en: "Presenter" }, audience: "external", notes: "internal" },
};
const SECRETS = [
  "成本价 30 万",
  "内部口径",
  "底价是 40 万",
  "内部备忘",
  "讲者备注写在这里",
  "data-for",
  "只画横线",
];

function mark(deck: Deck) {
  deck.write("pages/03-table.html", "<!-- for: internal -->\n" + deck.page("table"));
  deck.swap(
    "text",
    "<p>要在固定位置断行",
    '<p data-for="internal">成本价 30 万</p>\n    <p data-for="external">报价 50 万</p>\n    <!-- 内部备忘 -->\n    <p>要在固定位置断行',
  );
  deck.swap(
    "text",
    "冒充项目符号</li>",
    '冒充项目符号<span data-for="internal">（内部口径）</span></li>',
  );
  deck.swap(
    "text",
    "<p>讲者备注写在这里",
    '<p data-for="internal">底价是 40 万</p>\n    <p>讲者备注写在这里',
  );
}

function hide(deck: Deck, file: string) {
  deck.write(`pages/${file}`, "<!-- hidden -->\n" + deck.read(`pages/${file}`));
}

function dropEnglish(deck: Deck, file: string) {
  const text = deck.read(`pages/${file}`);
  deck.write(
    `pages/${file}`,
    text.slice(0, text.indexOf('<section class="slide" lang="en"')).trimEnd() + "\n",
  );
}

function built(deck: Deck, ...args: string[]): { html: string; said: string } {
  const said = deck.runOk("build", ...args);
  const file = said.match(/^已拼好 (.+?)：/m)?.[1];
  if (!file) throw new Error(`拼装输出里没有文件名：\n${said}`);
  return { html: deck.read(file), said };
}

const shown = (html: string): string[] => builtConfig(html).pages;
const byVersion = (html: string, field: string) =>
  Object.fromEntries(builtConfig(html).versions.map((v: any) => [v.id, v[field]]));

function refused(deck: Deck, ...args: string[]): string {
  const done = deck.run("build", ...args);
  expect(done.code).not.toBe(0);
  return done.err;
}

describe("NoMarks", () => {
  test("对内版和讲者版一样", async () => {
    await using deck = newDeck();
    const { html } = built(deck);
    expect(byVersion(html, "same")).toEqual({
      internal: "internal",
      external: "external",
      presenter: "internal",
    });
    expect(new Set(Object.values(byVersion(html, "body")))).toEqual(new Set(["internal"]));
  });

  test("对外版就是不带讲稿的外部版", async () => {
    await using deck = newDeck();
    const { html, said } = built(deck, "--version", "external");
    expect(said).toContain("版本：对外，不带讲稿");
    expect(builtConfig(html)).not.toHaveProperty("notes");
    expect(html).not.toContain("讲者备注写在这里");
    expect(html).not.toContain('"versions"');
    expect(html).not.toContain('id="verb"');
  });

  test("工作版带切换版本的按钮", async () => {
    await using deck = newDeck();
    const { html } = built(deck);
    expect(html).toContain('"versions"');
    expect(html).toContain("deck-version:");
    expect(html).toContain('body[data-aud="external"] [data-for]:not([data-for~="external"])');
  });
});

describe("WithMarks", () => {
  test("对外版里没有一点内部的东西", async () => {
    await using deck = newDeck();
    mark(deck);
    deck.setConfig({ pageNumber: true });
    const { html, said } = built(deck, "--version", "external");
    for (const secret of SECRETS) expect(html).not.toContain(secret);
    expect(html).toContain("报价 50 万");
    expect(shown(html)).toEqual(["cover", "text", "chart", "group"]);
    expect(said).toContain("别的版本才有的页没进来：table\n");
    expect(html).toContain('"pages": ["cover", "text", "chart", "group"]');
    expect(html).toContain('<p class="pgno">4</p>');
    expect(html).not.toContain('<p class="pgno">5</p>');
  });

  test("讲者版是对外的页加上全部讲稿", async () => {
    await using deck = newDeck();
    mark(deck);
    const { html } = built(deck, "--version", "presenter");
    expect(html).toContain("报价 50 万");
    expect(html).not.toContain("成本价 30 万");
    expect(html).toContain("底价是 40 万");
    expect(html).toContain("讲者备注写在这里");
    expect(html).not.toContain("data-for");
    expect(shown(html)).toEqual(["cover", "text", "chart", "group"]);
  });

  test("对内版只有对内的说法", async () => {
    await using deck = newDeck();
    mark(deck);
    const { html } = built(deck, "--version", "internal");
    expect(html).toContain("成本价 30 万");
    expect(html).toContain("内部口径");
    expect(html).not.toContain("报价 50 万");
    expect(html).not.toContain("data-for");
    expect(shown(html)).toHaveLength(5);
  });

  test("工作版什么都留着，标记也在", async () => {
    await using deck = newDeck();
    mark(deck);
    const { html } = built(deck);
    for (const word of ["成本价 30 万", "报价 50 万", "内部口径", "底价是 40 万"])
      expect(html).toContain(word);
    expect(html).toMatch(/<section[^>]*data-page-for="internal"[^>]*data-page="table"/);
    expect(html).not.toMatch(/<section[^>]*\sdata-for=/);
    expect(byVersion(html, "same")).toEqual({
      internal: "internal",
      external: "external",
      presenter: "presenter",
    });
    expect(byVersion(html, "count")).toEqual({ internal: 5, external: 4, presenter: 4 });
  });

  test("自己加的版本按客户筛讲稿", async () => {
    await using deck = newDeck();
    mark(deck);
    deck.setConfig({
      output: "a.html",
      versions: {
        ...DEFAULT_VERSIONS,
        handout: { name: "客户讲者", audience: "external", notes: "external" },
      },
    });
    const { html } = built(deck, "--version", "handout");
    expect(html).toContain("讲者备注写在这里");
    expect(html).not.toContain("底价是 40 万");
    expect(deck.has("a-handout.html")).toBe(true);
    deck.runOk("build", "--version", "external");
    expect(deck.has("a.html")).toBe(true);
  });

  test("output 写成路径：对外版停下，稿子外面没多出文件；自己看的那份照样拼", async () => {
    await using deck = newDeck();
    deck.setConfig({ output: "../../outside.html" });
    expect(refused(deck, "--version", "external")).toContain(
      'deck.json 的 output 要写成文件名，不带文件夹，如 "store-plan"。改好再导出',
    );
    expect(existsSync(join(deck.dir, "..", "..", "outside.html"))).toBe(false);
    deck.runOk("build");
  });

  test("不认识的给谁看会报出来", async () => {
    await using deck = newDeck();
    mark(deck);
    deck.swap(
      "text",
      '<p data-for="external">报价 50 万</p>',
      '<p data-for="partner">给合作方</p>',
    );
    expect(built(deck).said).toContain('data-for="partner"');
  });

  test("命令行", async () => {
    await using deck = newDeck();
    mark(deck);
    for (const [args, name] of [
      [["--final"], "稿子.html"],
      [["--presenter"], "稿子-presenter.html"],
      [["--version", "internal"], "稿子-internal.html"],
    ] as const) {
      const done = deck.run("build", ...args);
      expect(done.code).toBe(0);
      expect(deck.has(name)).toBe(true);
    }
    expect(deck.read("稿子.html")).not.toContain("成本价 30 万");
    expect(refused(deck, "--version", "nope")).toContain("没有叫 nope 的版本");
  });
});

describe("BadMarks", () => {
  test("标了版本的元素没写结束标签", async () => {
    await using deck = newDeck();
    deck.swap(
      "text",
      "<li>列表用 ul 和 li 写，转出来是带项目符号的段落</li>",
      '<li data-for="internal">没写结束标签',
    );
    expect(refused(deck)).toContain("没写结束标签");
  });

  test("空的标记", async () => {
    await using deck = newDeck();
    deck.swap("text", "<p>要在固定位置断行", '<p data-for="">要在固定位置断行');
    expect(refused(deck)).toContain("data-for 是空的");
  });

  test("标在 section 上", async () => {
    await using deck = newDeck();
    deck.swap(
      "text",
      '<section class="slide" lang="zh-Hans">',
      '<section class="slide" lang="zh-Hans" data-for="internal">',
    );
    expect(refused(deck)).toContain("<!-- for: internal -->");
  });

  test("整页标记写错", async () => {
    await using deck = newDeck();
    deck.write("pages/03-table.html", "<!-- for internal -->\n" + deck.page("table"));
    expect(refused(deck)).toContain("<!-- for: internal -->");
  });

  test("某个版本一页都没有", async () => {
    await using deck = newDeck();
    for (const name of ["cover", "text", "table", "chart", "group", "backup"])
      deck.write(deck.pageFile(name), "<!-- for: internal -->\n" + deck.page(name));
    expect(refused(deck)).toContain("一页都没有");
  });

  test("deck.json 里的版本写错", async () => {
    await using deck = newDeck();
    deck.setConfig({ versions: { a: { notes: false } } });
    expect(refused(deck)).toContain("audience");
    deck.setConfig({ versions: { "对 外": { audience: "external" } } });
    expect(refused(deck)).toContain("版本名不对");
  });
});

describe("HiddenPages", () => {
  test("工作版里隐藏页留在原处，带记号", async () => {
    await using deck = newDeck();
    hide(deck, "03-table.html");
    deck.setConfig({ pageNumber: true });
    const { html, said } = built(deck);
    expect(shown(html)).toEqual(["cover", "text", "table", "chart", "group", "backup"]);
    expect(said).toContain("\n隐藏：table  backup\n");
    expect(html).toContain(
      '"files": ["01-cover.html", "02-text.html", "03-table.html", "04-chart.html", "05-group.html", "06-backup.html"]',
    );
    expect(html).toMatch(/<section[^>]*data-hidden[^>]*data-page="table"/);
    expect(html).not.toMatch(/<section[^>]*data-hidden[^>]*data-page="text"/);
    expect(said).toContain("3=table（隐藏）");
  });

  test("出去的版本不带隐藏页，页号也不算它", async () => {
    await using deck = newDeck();
    hide(deck, "02-text.html");
    deck.setConfig({ pageNumber: true });
    const { html, said } = built(deck, "--version", "external");
    expect(shown(html)).toEqual(["cover", "table", "chart", "group"]);
    expect(said).not.toContain("别的版本才有的页没进来");
    expect(html).not.toContain("data-hidden");
    expect(html).toContain('<p class="pgno">4</p>');
    expect(html).not.toContain('<p class="pgno">5</p>');
  });

  test("只给一类人看的整页在工作版里不会变空白", async () => {
    await using deck = newDeck();
    mark(deck);
    const { html } = built(deck);
    expect(html).toContain(
      'body[data-aud="external"] [data-for]:not([data-for~="external"]){display:none !important}',
    );
    expect(html).toMatch(/<section[^>]*data-page-for="internal"[^>]*data-page="table"/);
    expect(html).not.toMatch(/<section[^>]*\sdata-for=/);
  });

  test("隐藏页缺一种语言只提醒，照样拼", async () => {
    await using deck = newDeck();
    dropEnglish(deck, "06-backup.html");
    const { html, said } = built(deck);
    expect(html).toMatch(
      /<section[^>]*lang="en"[^>]*data-broken="这一页没有英文"[^>]*data-page="backup"/,
    );
    expect(said).toContain("这一页没有英文");
    expect(shown(built(deck, "--version", "external").html)).not.toContain("backup");
  });

  test("显示的页缺一种语言还是停下", async () => {
    await using deck = newDeck();
    dropEnglish(deck, "02-text.html");
    refused(deck);
  });

  test("隐藏页撞名只提醒，两个显示的页撞名还是停下", async () => {
    await using deck = newDeck();
    deck.write("pages/07-text.html", deck.read("pages/06-backup.html"));
    const { html, said } = built(deck);
    expect(said).toContain("第 2 页和第 7 页都叫 text");
    expect(shown(html).filter(n => n === "text")).toHaveLength(2);
    deck.write("pages/08-text.html", deck.read("pages/02-text.html"));
    expect(refused(deck)).toContain("页面名字重复");
  });

  test("隐藏页的标记坏了只提醒，不停下", async () => {
    await using deck = newDeck();
    hide(deck, "02-text.html");
    deck.swap("text", "<p>要在固定位置断行", '<p data-for="">要在固定位置断行');
    expect(built(deck).said).toContain("data-for 是空的");
    expect(shown(built(deck, "--version", "external").html)).not.toContain("text");
  });

  test("一个版本的页全隐藏了就停下", async () => {
    await using deck = newDeck();
    for (const name of ["cover", "text", "table", "chart", "group"])
      hide(deck, deck.pageFile(name).slice("pages/".length));
    expect(refused(deck)).toContain("一页都没有");
  });
});

describe("OnlyFor", () => {
  const PARTNER = { partner: { name: "合作方", audience: "partner", notes: false } };

  async function filtered(
    html: string,
    audiences: readonly ("internal" | "external" | "partner")[],
  ): Promise<Record<string, string>> {
    await using deck = newDeck({ langs: ZH });
    deck.setConfig({ versions: { ...DEFAULT_VERSIONS, ...PARTNER } });
    deck.write(
      "pages/02-text.html",
      `<section class="slide" lang="zh-Hans">\n<i id="from"></i>${html}<i id="to"></i>\n</section>\n`,
    );
    const out: Record<string, string> = {};
    for (const who of audiences) {
      const page = built(deck, "--version", who).html;
      const start = page.indexOf('<i id="from"></i>') + '<i id="from"></i>'.length;
      out[who] = page.slice(start, page.indexOf('<i id="to"></i>', start));
    }
    return out;
  }

  test("标记套着标记", async () => {
    const html = '<div data-for="internal"><p data-for="external">甲</p><p>乙</p></div><p>丙</p>';
    expect(await filtered(html, ["external", "internal"])).toEqual({
      external: "<p>丙</p>",
      internal: "<div><p>乙</p></div><p>丙</p>",
    });
  });

  test("一个标记里写几类人", async () => {
    expect(
      await filtered("<p data-for='internal partner'>甲</p>", ["partner", "external"]),
    ).toEqual({ partner: "<p>甲</p>", external: "" });
  });

  test("没有结束标签的元素", async () => {
    const html =
      '<p>甲<img data-for="internal" src="a.png"><br>乙</p><svg><polygon data-for="external" points="0,0 1,1"/><path d="M0 0"/></svg>';
    expect(await filtered(html, ["external", "internal"])).toEqual({
      external: '<p>甲<br>乙</p><svg><polygon points="0,0 1,1"/><path d="M0 0"/></svg>',
      internal: '<p>甲<img src="a.png"><br>乙</p><svg><path d="M0 0"/></svg>',
    });
  });

  test("标了的元素里面套着同名元素", async () => {
    expect(
      await filtered('<div data-for="internal"><div>里</div></div><div>外</div>', ["external"]),
    ).toEqual({ external: "<div>外</div>" });
  });

  test("什么都没标的原样不动", async () => {
    const html = "<p>甲 &amp; 乙\n  <b>丙</b></p>";
    expect(await filtered(html, ["external"])).toEqual({ external: html });
  });
});
