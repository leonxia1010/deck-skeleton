import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  builtConfig,
  EN,
  locate,
  newDeck,
  stamped,
  until,
  ZH,
  type At,
  type Deck,
  type Server,
} from "./harness.ts";

const LINE = "不用图片或符号字符冒充项目符号";
const FIRST = "列表用 ul 和 li 写，转出来是带项目符号的段落";
const FOOT = "页脚带放出处和口径。";
const NOTES =
  "讲者备注写在这里：这页怎么讲、停在哪、要问对方什么。放映时按 N 看，按 P 开讲者视图。交付版不带。";
const UL = '    <ul style="position:absolute;left:0;top:240px;width:100%">';
const TABLE = '<table style="position:absolute;left:0;top:0;width:100%">';
const PAGES = ["cover", "text", "table", "chart", "group", "backup"];

type Edit = Record<string, unknown>;
type More = { tag?: string; nth?: number; at?: At; by?: string };

const sections = (html: string): string[] => html.match(/<section\b[\s\S]*?<\/section>/g) ?? [];
const records = (deck: Deck): any[] =>
  deck.has("review/changes.json") ? deck.json("review/changes.json") : [];
const last = (deck: Deck) => records(deck).at(-1);
const listing = async (s: Server) => (await s.get("/api/changes")).body;
const sameTwice = (deck: Deck) => {
  deck.swap("table", "<td>表格</td>", "<td>一样</td>");
  deck.swap("table", "<td>看着也像表格</td>", "<td>一样</td>");
};

async function change(
  s: Server,
  deck: Deck,
  page: string,
  lang: string,
  text: string,
  html: string,
  more: More = {},
) {
  const at = more.at ?? (await s.at(page, lang, { text, tag: more.tag, nth: more.nth }));
  const out = await s.save([{ page, lang, at, html }], more.by ?? "");
  return { out, entry: last(deck) };
}

async function notes(s: Server, page: string, lang: string, text: string, html: string) {
  return s.save([{ page, lang, notes: true, text, html }], "");
}

async function byNumber(s: Server, page: string, lang: string, e: number) {
  const section = await s.section(page, lang);
  const all = stamped(section);
  const me = all.find(x => x.e === e)!;
  return locate(section, {
    tag: me.tag,
    text: me.text,
    nth: all.filter(x => x.e < e && x.tag === me.tag && x.text === me.text).length,
  });
}

const undo = (s: Server, body: Record<string, unknown>) => s.post("/api/undo", body);

function built(deck: Deck, ...args: string[]): string {
  const said = deck.runOk("build", ...args);
  const file = said.match(/^已拼好 (.+?)：/m)?.[1];
  if (!file) throw new Error(`拼装输出里没有文件名：\n${said}`);
  return deck.read(file);
}

async function rebuilt(s: Server, token: string) {
  return until("后台重拼", async () => {
    const now = (await s.get("/api/mtime")).body;
    return (now.tokens ?? []).includes(token) && now;
  });
}

describe("Stamp", () => {
  test("页面和服务折叠空白的办法一样", async () => {
    await using deck = newDeck();
    const body = deck
      .read("index.html")
      .match(/function norm\(s\) \{\s*(return [^\n]*?;)\s*\}/)?.[1];
    expect(body).toBeDefined();
    const pageNorm = new Function("s", body!) as (s: string) => string;
    const s = await deck.serve();
    const blanks = [" ", "\t", "\n", "\f", "\v", " ", "　", " ", "​", " ", "﻿", "\u0085"];
    let was = LINE;
    for (const [k, c] of blanks.entries()) {
      const raw = `${c}甲${c}${c}乙${c}`;
      deck.swap("text", `<li>${was}</li>`, `<li>${raw}</li>`);
      const { at } = locate(await s.section("text", ZH), { tag: "li", nth: 1 });
      const stale = await s.save([
        { page: "text", lang: ZH, at: { ...at, text: "页面上看到的旧字" }, html: "x" },
      ]);
      const told = stale.failed[0]?.current?.at;
      expect([JSON.stringify(c), told?.e, told?.text]).toEqual([
        JSON.stringify(c),
        at.e,
        pageNorm(raw),
      ]);
      const out = await s.save([
        { page: "text", lang: ZH, at: { ...told, text: pageNorm(raw) }, html: `第${k}个` },
      ]);
      expect([JSON.stringify(c), out.saved, out.failed]).toEqual([JSON.stringify(c), [0], []]);
      was = `第${k}个`;
      expect(deck.page("text")).toContain(`<li>${was}</li>`);
    }
  });

  test("工作版给元素编号，对外版不编", async () => {
    await using deck = newDeck();
    const work = built(deck);
    const final = built(deck, "--final");
    expect(work).toContain('<h2 class="ttl" data-e="0" data-t>');
    expect(final).not.toContain("data-e=");
    expect(final.split("<body>")[1]!.split("<script>")[0]).not.toMatch(/\sdata-t[\s>]/);
  });

  test("改稿的外壳只在工作版里", async () => {
    await using deck = newDeck();
    const work = built(deck);
    const final = built(deck, "--final");
    for (const mark of ["sh-top", "deck:dirty", "api/save", "sh-dlg", "rv-card", "rv-pins"]) {
      expect(work).toContain(mark);
      expect(final).not.toContain(mark);
    }
    expect(final).toContain("D.viewport");
  });

  test("哪些算一段字", async () => {
    await using deck = newDeck();
    const chart = deck
      .page("chart")
      .match(/<div class="chart[^"]*" data-chart='[^']*'><\/div>/)?.[0];
    expect(chart).toBeDefined();
    deck.write("assets/a.png", "png");
    const zh =
      '<section class="slide" lang="zh-Hans"><h2>标题</h2><div class="tags"><span>甲</span><span>乙</span></div><div class="lead">散字 <b>加粗</b></div>' +
      '<ul><li>一条</li><li>外层<ul><li>里层</li></ul></li></ul><p>图 <img src="assets/a.png"> 后</p><p></p>' +
      `<svg><text>图里的字</text></svg>${chart}<p>没写结束<aside class="notes"><p>讲稿</p></aside></section>`;
    deck.write(deck.pageFile("text"), zh + "\n\n" + sections(deck.page("text"))[1] + "\n");
    const s = await deck.serve();
    const els = stamped(await s.section("text", ZH));
    expect(els.filter(n => n.unit).map(n => [n.tag, n.text])).toEqual([
      ["h2", "标题"],
      ["span", "甲"],
      ["span", "乙"],
      ["div", "散字 加粗"],
      ["li", "一条"],
      ["li", "里层"],
    ]);
    expect(els.some(n => n.inNotes)).toBe(false);
    expect(els.some(n => n.text === "讲稿")).toBe(false);
  });

  test("母版、页码和画出来的图表不编号", async () => {
    await using deck = newDeck();
    deck.write(
      "master.html",
      `<section lang="${ZH}"><p data-m="tag">母版的字</p></section>\n<section lang="${EN}"><p data-m="tag">Master</p></section>\n`,
    );
    deck.setConfig({ pageNumber: true });
    const s = await deck.serve();
    const chart = await s.section("chart", ZH);
    expect(chart).toContain('<p data-m="tag">母版的字</p>');
    expect(chart).toMatch(/<p class="pgno">\d+<\/p>/);
    const drawn = chart.match(
      /data-chart='[^']*'[^>]*>([\s\S]*?)<\/div>\s*<div class="chart c2"/,
    )![1]!;
    expect(drawn.trim()).not.toBe("");
    expect(drawn).not.toContain("data-e=");
    const { out } = await change(
      s,
      deck,
      "chart",
      ZH,
      "来源：示例数据，2026 年 11 月",
      "来源：内部统计",
    );
    expect(out.token).toBeTruthy();
    expect(deck.page("chart")).toContain('<p class="src">来源：内部统计</p>');
  });
});

describe("EditText", () => {
  test("只换那个元素里面", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const { out, entry } = await change(s, deck, "text", ZH, LINE, "不拿图片冒充项目符号");
    expect([out.saved, out.failed]).toEqual([[0], []]);
    expect(out.token).toBeTruthy();
    expect(deck.page("text")).toBe(
      before.replace(`<li>${LINE}</li>`, "<li>不拿图片冒充项目符号</li>"),
    );
    expect([entry.old, entry.new]).toEqual([`<li>${LINE}</li>`, "<li>不拿图片冒充项目符号</li>"]);
    expect([entry.kind, entry.page, entry.lang, entry.sync]).toEqual(["text", "text", ZH, [EN]]);
    expect(entry.id).toStartWith("e");
  });

  test("没动的内容什么都不写", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const units = stamped(await s.section("text", ZH)).filter(n => n.unit);
    expect(units.length).toBeGreaterThan(3);
    for (const n of units) {
      const { at, inner } = await byNumber(s, "text", ZH, n.e);
      const out = await s.save([{ page: "text", lang: ZH, at, html: inner }]);
      expect([n.e, out.saved, out.failed, out.token]).toEqual([n.e, [0], [], null]);
    }
    expect(deck.page("text")).toBe(before);
    expect(deck.has("review/changes.json")).toBe(false);
  });

  test("两块一样的字，改点的那一块", async () => {
    await using deck = newDeck();
    sameTwice(deck);
    const s = await deck.serve();
    const before = deck.page("table");
    await change(s, deck, "table", ZH, "一样", "第二个", { nth: 1 });
    expect(deck.page("table")).toBe(
      before.replace(
        "<td>一堆小方块拼的</td><td>一样</td>",
        "<td>一堆小方块拼的</td><td>第二个</td>",
      ),
    );
  });

  test("文件别处改过，照样落在对的那一块", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const at = await s.at("text", ZH, { text: LINE });
    deck.swap("text", UL, `    <p>AI 后来在前面插了一段。</p>\n${UL}`);
    deck.swap("text", "<p>这一段是一个独立的 p", "<p>AI 改过的 p");
    const { out } = await change(s, deck, "text", ZH, LINE, "改到了对的那一条", { at });
    expect(out.token).toBeTruthy();
    expect(deck.page("text")).toContain("<li>改到了对的那一条</li>");
    expect(deck.page("text")).toContain(`<li>${FIRST}</li>`);
  });

  test("挪过以后，一样的两块靠前后的字分开", async () => {
    await using deck = newDeck();
    sameTwice(deck);
    const s = await deck.serve();
    const at = await s.at("table", ZH, { text: "一样", nth: 0 });
    deck.swap("table", TABLE, `<p>插进来的一段</p>\n    ${TABLE}`);
    const before = deck.page("table");
    await change(s, deck, "table", ZH, "一样", "第一个", { at });
    expect(deck.page("table")).toBe(
      before.replace("<td>table 标签</td><td>一样</td>", "<td>table 标签</td><td>第一个</td>"),
    );
  });

  test("就是这一块被改过，什么都不写，回现在的内容", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const at = await s.at("text", ZH, { text: LINE });
    deck.swap("text", `<li>${LINE}</li>`, "<li>AI 把这一条<b>改了</b></li>");
    const before = deck.page("text");
    const { out } = await change(s, deck, "text", ZH, LINE, "我打的字", { at });
    expect([out.saved, out.failed.length]).toEqual([[], 1]);
    expect(deck.page("text")).toBe(before);
    expect(out.failed[0].current.html).toBe("AI 把这一条<b>改了</b>");
    await change(s, deck, "text", ZH, LINE, "我打的字", { at: out.failed[0].current.at });
    expect(deck.page("text")).toContain("<li>我打的字</li>");
  });

  test("这一块删掉了，算对不上，不回现在的内容", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const at = await s.at("text", ZH, { text: FOOT });
    deck.swap("text", `  <p class="foot">${FOOT}</p>\n`, "");
    const { out } = await change(s, deck, "text", ZH, FOOT, "新页脚", { at });
    expect([out.saved, out.failed.length]).toEqual([[], 1]);
    expect(out.failed[0].current).toBeNull();
  });

  test("全角空格、转义字符和折行都找得到", async () => {
    await using deck = newDeck();
    deck.swap(
      "text",
      `<li>${LINE}</li>`,
      "<li>A&amp;B　全角空格\n        换了行，缩进很深&nbsp;&lt;尖括号&gt;</li>",
    );
    const before = deck.page("text");
    const s = await deck.serve();
    const want = "A&B　全角空格 换了行，缩进很深 <尖括号>";
    expect(stamped(await s.section("text", ZH)).filter(n => n.text === want)).toHaveLength(1);
    const { at, inner } = await s.find("text", ZH, { text: want });
    const out = await s.save([
      { page: "text", lang: ZH, at, html: inner.replace("缩进很深", "缩进不深") },
    ]);
    expect(out.token).toBeTruthy();
    expect(deck.page("text")).toBe(before.replace("缩进很深", "缩进不深"));
  });

  test("只写进约定里的标签", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await change(
      s,
      deck,
      "text",
      ZH,
      LINE,
      '<strong>粗</strong><i>斜</i><span style="color: var(--accent);">主色</span><span style="color:var(--nope)">没定义的颜色</span>' +
        '<span style="color:#f00">随手填的色</span><sup>1</sup><a href="https://example.com/a?b=1&amp;c=2">链</a><a href="javascript:alert(1)">坏链</a>' +
        '<script>alert(1)</script><font color="red">红</font><div onclick="x()">块</div><img src="x" onerror="x()">换行<br>后面<b></b><br>',
    );
    expect(deck.page("text")).toContain(
      '<li><b>粗</b>斜<span style="color:var(--accent)">主色</span>没定义的颜色随手填的色<sup>1</sup>' +
        '<a href="https://example.com/a?b=1&amp;c=2">链</a>坏链红块换行<br>后面</li>',
    );
  });

  test("原有的元素照原样留着", async () => {
    await using deck = newDeck();
    deck.swap(
      "text",
      `<li>${LINE}</li>`,
      '<li>前 <em class="k" data-x="1">原有的</em> <span data-for="internal">只给内部</span><br/>后</li>',
    );
    const s = await deck.serve();
    const { at, inner } = await s.find("text", ZH, { text: "前 原有的 只给内部后" });
    expect(inner).toContain("data-e=");
    await s.save([{ page: "text", lang: ZH, at, html: inner.replace("前 ", "前面 ") }]);
    expect(deck.page("text")).toContain(
      '<li>前面 <em class="k" data-x="1">原有的</em> <span data-for="internal">只给内部</span><br/>后</li>',
    );
  });

  test("改成空的不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const { out } = await change(s, deck, "text", ZH, LINE, " <br> ");
    expect([out.saved, out.failed.length]).toEqual([[], 1]);
    expect(deck.page("text")).toBe(before);
  });

  test("不是一段字的不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const { at } = await byNumber(s, "text", ZH, 1);
    const out = await s.save([{ page: "text", lang: ZH, at, html: "整块换掉" }]);
    expect([out.saved, out.failed.length]).toEqual([[], 1]);
    expect(out.failed[0].error).toContain("不是单独的一段字");
    expect(deck.page("text")).toBe(before);
  });

  test("另一种语言不动", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await change(
      s,
      deck,
      "text",
      EN,
      "Do not fake bullets with images or symbol characters",
      "No fake bullets",
    );
    expect(deck.page("text")).toContain("<li>No fake bullets</li>");
    expect(deck.page("text")).toContain(`<li>${LINE}</li>`);
  });
});

describe("Undo", () => {
  test("撤销让文件逐字回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const { entry: first } = await change(s, deck, "text", ZH, LINE, "改一");
    const { entry: second } = await change(s, deck, "text", ZH, FOOT, "改二");
    expect((await undo(s, { id: first.id })).status).toBe(200);
    expect(deck.page("text")).toContain(`<li>${LINE}</li>`);
    expect(deck.page("text")).toContain('<p class="foot">改二</p>');
    expect((await undo(s, { id: second.id })).status).toBe(200);
    expect(deck.page("text")).toBe(before);
    expect((await listing(s)).changes).toEqual([]);
  });

  test("那一块又改过就不撤", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const { entry } = await change(s, deck, "text", ZH, LINE, "改一");
    deck.swap("text", "<li>改一</li>", "<li>AI 又改了</li>");
    const before = deck.page("text");
    expect((await undo(s, { id: entry.id })).status).toBe(409);
    expect(deck.page("text")).toBe(before);
    expect((await listing(s)).changes).toHaveLength(1);
  });

  test("两块一样的字，撤对的那一块", async () => {
    await using deck = newDeck();
    sameTwice(deck);
    const s = await deck.serve();
    const before = deck.page("table");
    const { entry: a } = await change(s, deck, "table", ZH, "一样", "同一个字", { nth: 1 });
    const { entry: b } = await change(s, deck, "table", ZH, "一样", "同一个字", { nth: 0 });
    await undo(s, { id: a.id });
    expect(deck.page("table")).toBe(
      before.replace("<td>table 标签</td><td>一样</td>", "<td>table 标签</td><td>同一个字</td>"),
    );
    await undo(s, { id: b.id });
    expect(deck.page("table")).toBe(before);
  });

  test("同一块再改只留一条记录，改回原样记录就没了", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const { entry: a } = await change(s, deck, "text", ZH, LINE, "改一");
    await change(s, deck, "text", ZH, "改一", "改二");
    expect((await listing(s)).changes.map((c: any) => [c.id, c.old, c.new])).toEqual([
      [a.id, `<li>${LINE}</li>`, "<li>改二</li>"],
    ]);
    const { out } = await change(s, deck, "text", ZH, "改二", LINE);
    expect(out.token).toBeTruthy();
    expect(deck.page("text")).toBe(before);
    expect((await listing(s)).changes).toEqual([]);
  });

  test("一步步撤退一次，整条撤回到最早", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const { entry: a } = await change(s, deck, "text", ZH, LINE, "改一");
    await change(s, deck, "text", ZH, "改一", "改<b>二</b>");
    await change(s, deck, "text", ZH, "改二", "改三");
    const step = await undo(s, { id: a.id, step: true });
    expect(deck.page("text")).toContain("<li>改<b>二</b></li>");
    expect([step.body.name, step.body.change.new, step.body.change.old]).toEqual([
      "text",
      "<li>改<b>二</b></li>",
      `<li>${LINE}</li>`,
    ]);
    await undo(s, { id: a.id, step: true });
    expect(deck.page("text")).toContain("<li>改一</li>");
    await change(s, deck, "text", ZH, "改一", "改四");
    const whole = await undo(s, { id: a.id });
    expect(whole.body.change).toBeNull();
    expect(deck.page("text")).toBe(before);
    expect((await listing(s)).changes).toEqual([]);
  });
});

describe("SaveMany", () => {
  const edits = async (s: Server, ...items: [string, string, string][]): Promise<Edit[]> => {
    const out: Edit[] = [];
    for (const [lang, text, html] of items)
      out.push({ page: "text", lang, at: await s.at("text", lang, { text }), html });
    return out;
  };

  test("相邻的几块和一页里的两种语言，各记各的", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const was = deck.sources();
    const list = await edits(
      s,
      [ZH, FIRST, "第一条改长了很多很多很多很多很多很多很多很多"],
      [ZH, LINE, "第二条"],
      [EN, "Do not fake bullets with images or symbol characters", "Second"],
    );
    list.unshift({ page: "text", lang: ZH, notes: true, html: "", text: NOTES });
    const out = await s.save(list);
    expect([out.saved, out.failed]).toEqual([[0, 1, 2, 3], []]);
    expect(out.token).toBeTruthy();
    const now = deck.sources();
    expect(Object.keys(now).filter(k => !was[k]?.equals(now[k]!))).toEqual([deck.pageFile("text")]);
    const text = deck.page("text");
    for (const want of [
      "<li>第一条改长了很多很多很多很多很多很多很多很多</li>",
      "<li>第二条</li>",
      "<li>Second</li>",
    ])
      expect(text).toContain(want);
    expect(text).not.toContain("讲者备注写在这里");
    expect(text).toContain("Speaker notes go here");
    const changes = (await listing(s)).changes;
    expect(changes.map((c: any) => c.what).sort()).toEqual(["改字", "改字", "改字", "改讲稿"]);
    for (const c of changes) expect((await undo(s, { id: c.id })).status).toBe(200);
    expect(deck.page("text")).toBe(before);
  });

  test("对不上的那条不写，别的照写", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const list = await edits(s, [ZH, FIRST, "第一条"], [ZH, LINE, "我打的字"]);
    deck.swap("text", `<li>${LINE}</li>`, "<li>AI 改了</li>");
    const out = await s.save(list);
    expect(out.saved).toEqual([0]);
    expect([out.failed[0].i, out.failed[0].current.html]).toEqual([1, "AI 改了"]);
    expect(deck.page("text")).toContain("<li>第一条</li>");
    expect(deck.page("text")).toContain("<li>AI 改了</li>");
  });

  test("什么都没变就什么都不写", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const out = await s.save(await edits(s, [ZH, LINE, LINE]));
    expect([out.saved, out.failed, out.token]).toEqual([[0], [], null]);
    expect(deck.page("text")).toBe(before);
    expect(deck.has("review/changes.json")).toBe(false);
  });

  test("同一块交了两次，只写前一次", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const out = await s.save(await edits(s, [ZH, LINE, "甲"], [ZH, LINE, "乙"]));
    expect([out.saved, out.failed.map((f: any) => f.i)]).toEqual([[0], [1]]);
    expect(deck.page("text")).toContain("<li>甲</li>");
  });
});

describe("Notes", () => {
  test("改讲稿", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const out = await notes(
      s,
      "text",
      ZH,
      NOTES,
      "<p>第一段</p><div>第二段<b>重点</b></div><ul><li>一条</li></ul>散字",
    );
    expect(out.token).toBeTruthy();
    expect(deck.page("text")).toBe(
      before.replace(
        `    <p>${NOTES}</p>\n`,
        "    <p>第一段</p>\n    <p>第二段<b>重点</b></p>\n    <ul><li>一条</li></ul>\n    <p>散字</p>\n",
      ),
    );
    await undo(s, { id: last(deck).id });
    expect(deck.page("text")).toBe(before);
  });

  test("从没有讲稿写起，再清空", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("table");
    const out = await notes(s, "table", ZH, "", "<p>新写的讲稿</p>");
    expect(out.token).toBeTruthy();
    const [zh, en] = sections(deck.page("table"));
    expect(
      zh!.endsWith('  <aside class="notes">\n    <p>新写的讲稿</p>\n  </aside>\n</section>'),
    ).toBe(true);
    expect(en).not.toContain("aside");
    await rebuilt(s, out.token);
    expect(builtConfig(deck.read("index.html")).notes.table).toEqual({ [ZH]: "<p>新写的讲稿</p>" });
    const cleared = await notes(s, "table", ZH, "新写的讲稿", "<p><br></p>");
    expect(cleared.token).toBeTruthy();
    expect(deck.page("table")).toBe(before);
    expect((await listing(s)).changes).toEqual([]);
  });

  test("清空原有的讲稿，再撤销", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const out = await notes(s, "text", ZH, NOTES, "");
    expect(out.token).toBeTruthy();
    const zh = sections(deck.page("text"))[0]!;
    expect(zh).not.toContain("aside");
    expect(zh.endsWith(`<p class="foot">${FOOT}</p>\n</section>`)).toBe(true);
    expect(deck.page("text")).toContain("Speaker notes go here");
    await undo(s, { id: last(deck).id });
    expect(deck.page("text")).toBe(before);
  });

  test("讲稿没动就什么都不写", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const out = await notes(s, "text", ZH, NOTES, `<p>${NOTES}</p>`);
    expect([out.saved, out.failed, out.token]).toEqual([[0], [], null]);
    expect(deck.page("text")).toBe(before);
    expect(deck.has("review/changes.json")).toBe(false);
  });

  test("文件里的讲稿改过，算对不上", async () => {
    await using deck = newDeck();
    deck.swap("text", "讲者备注写在这里", "AI 改过的讲稿");
    const before = deck.page("text");
    const s = await deck.serve();
    const out = await notes(s, "text", ZH, NOTES, "<p>我打的</p>");
    expect([out.saved, out.failed.length]).toEqual([[], 1]);
    expect(deck.page("text")).toBe(before);
    expect(out.failed[0].current.html).toContain("AI 改过的讲稿");
  });

  test("标了给谁看的段落标记留着", async () => {
    await using deck = newDeck();
    deck.swap(
      "text",
      "    <p>讲者备注写在这里",
      '    <p data-for="internal">底价 40 万</p>\n    <p>讲者备注写在这里',
    );
    const s = await deck.serve();
    await notes(
      s,
      "text",
      ZH,
      "底价 40 万 " + NOTES,
      `<p data-for="internal">底价 45 万</p><p>${NOTES}</p>`,
    );
    expect(deck.page("text")).toContain(
      `    <p data-for="internal">底价 45 万</p>\n    <p>${NOTES}</p>\n`,
    );
  });
});

describe("ReplaceAll", () => {
  const prepared = () => {
    const deck = newDeck();
    deck.swap("text", "讲者备注写在这里", "讲者备注写在这里，PPT 也提一句");
    deck.swap(
      "text",
      UL,
      `    <div class="mix">散在外面的 PPT<p>里面一段</p></div>\n    <!-- 注释里的 PPT -->\n${UL}`,
    );
    deck.swap(
      "text",
      `<p class="foot">${FOOT}</p>`,
      `<p class="foot" title="PPT">${FOOT}<!-- PPT --></p>`,
    );
    return deck;
  };
  const replace = async (s: Server, body: Record<string, unknown>) => {
    const r = await s.post("/api/replace", body);
    expect(r.status).toBe(200);
    return r.body;
  };
  const all = (deck: Deck) => Object.fromEntries(PAGES.map(n => [n, deck.page(n)]));

  test("列出来的就是改掉的，整批撤回原样", async () => {
    await using deck = prepared();
    const s = await deck.serve();
    const before = all(deck);
    const listed = await replace(s, { find: "PPT", to: "幻灯片", langs: [ZH] });
    expect(all(deck)).toEqual(before);
    expect(deck.has("review/changes.json")).toBe(false);
    const done = await replace(s, {
      find: "PPT",
      to: "幻灯片",
      langs: [ZH],
      by: "测试的人",
      write: true,
    });
    expect(done.hits).toEqual(listed.hits);
    expect(done.skipped).toEqual(listed.skipped);
    expect(listed.hits.length).toBeGreaterThan(0);
    const zhNow = PAGES.map(n => sections(deck.page(n))[0]).join("");
    const zhWas = PAGES.map(n => sections(before[n]!)[0]).join("");
    expect(zhNow.split("PPT")).toHaveLength(5);
    expect(zhNow).toContain('<div class="mix">散在外面的 PPT<p>里面一段</p></div>');
    expect(zhNow).toContain("<!-- 注释里的 PPT -->");
    expect(zhNow).toContain(`<p class="foot" title="PPT">${FOOT}<!-- PPT --></p>`);
    expect(done.skipped.map((x: any) => x.text)).toEqual(["散在外面的 PPT"]);
    expect(zhNow.split("幻灯片").length - 1).toBe(zhWas.split("PPT").length - 1 - 4);
    expect(zhNow).toContain("讲者备注写在这里，幻灯片 也提一句");
    for (const n of PAGES) expect(sections(deck.page(n))[1]).toBe(sections(before[n]!)[1]);
    const changes = (await listing(s)).changes;
    expect(changes).toHaveLength(done.hits.length);
    expect(new Set(changes.map((c: any) => c.batch))).toEqual(new Set([done.batch]));
    expect(new Set(changes.map((c: any) => c.by))).toEqual(new Set(["测试的人"]));
    const back = await undo(s, { batch: done.batch });
    expect([back.body.undone, back.body.left]).toEqual([changes.length, []]);
    expect(all(deck)).toEqual(before);
  });

  test("一批里能单撤一处", async () => {
    await using deck = prepared();
    const s = await deck.serve();
    await replace(s, { find: "PPT", to: "幻灯片", langs: [ZH], write: true });
    const changes = (await listing(s)).changes;
    const one = changes.find(
      (c: any) => c.page === "table" && c.old.includes("原生表格") && c.at.tag === "h2",
    );
    expect((await undo(s, { id: one.id })).status).toBe(200);
    expect(deck.page("table")).toContain(
      '<h2 class="ttl">表格用 table 标签写，转成 PPT 就是原生表格</h2>',
    );
    expect(deck.page("table")).toContain("<th>转成 幻灯片 以后</th>");
    expect((await listing(s)).changes).toHaveLength(changes.length - 1);
  });

  test("所有语言，转义字符", async () => {
    await using deck = prepared();
    deck.swap("table", "<td>表格</td>", "<td>A&amp;B</td>");
    const s = await deck.serve();
    const done = await replace(s, { find: "A&B", to: "C<D", write: true });
    expect(deck.page("table")).toContain("<td>C&lt;D</td>");
    expect(done.hits).toHaveLength(1);
    const both = await replace(s, { find: "PowerPoint", to: "Keynote" });
    expect(new Set(both.hits.map((h: any) => h.lang))).toEqual(new Set([EN]));
    expect(both.hits.length).toBeGreaterThan(0);
  });

  test("一处都没找到", async () => {
    await using deck = prepared();
    const s = await deck.serve();
    const out = await replace(s, { find: "稿子里没有的词", to: "x", write: true });
    expect([out.hits, out.batch]).toEqual([[], null]);
  });
});

describe("ChangesForAI", () => {
  test("changes.md 列出改动，done.json 里写了编号就清掉", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const { entry: a } = await change(s, deck, "text", ZH, LINE, "改一", { by: "小王" });
    await notes(s, "table", ZH, "", "<p>新讲稿</p>");
    const b = last(deck);
    let md = deck.read("review/changes.md");
    expect(md).toContain("## 待同步");
    expect(md).toContain(`- [改字] ${ZH}「${LINE}」→「改一」（待同步：en，编号 ${a.id}，小王 改，`);
    expect(md).toContain(`编号 ${b.id}`);
    expect(md.indexOf("页 text")).toBeLessThan(md.indexOf("页 table"));
    deck.write("review/done.json", JSON.stringify([a.id]));
    await listing(s);
    md = deck.read("review/changes.md");
    expect(md).not.toContain(a.id);
    expect(md).toContain(b.id);
  });

  test("后来又被改掉的改动不再等同步", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const { entry: a } = await change(s, deck, "text", ZH, LINE, "改一");
    deck.swap("text", "<li>改一</li>", "<li>AI 整句重写了</li>");
    expect((await listing(s)).gone).toEqual([a.id]);
    const md = deck.read("review/changes.md");
    expect(md).not.toContain("## 待同步");
    expect(md).toContain(`这一段后来又改过，以文件里现在的为准，编号 ${a.id}`);
  });

  test("只有一种语言的稿子不用回执", async () => {
    await using deck = newDeck();
    deck.setConfig({ langs: [ZH] });
    const s = await deck.serve();
    const { entry: a } = await change(s, deck, "text", ZH, LINE, "改一");
    expect(a.sync).toEqual([]);
    const md = deck.read("review/changes.md");
    expect(md).not.toContain("待同步");
    expect(md).toContain("不用处理");
    expect(md).toContain(a.id);
  });
});

describe("ReviewMarks", () => {
  let n = 0;
  const mark = async (s: Server, text: string, quote?: string) => ({
    id: `m${++n}`,
    lang: ZH,
    kind: "text",
    tag: "fix",
    quote: quote ?? text,
    at: await s.at("text", ZH, { text }),
    note: "",
  });
  const resolve = async (
    deck: Deck,
    s: Server,
    state: unknown,
  ): Promise<Record<string, number | null>> => {
    deck.write("review/comments.json", JSON.stringify(state));
    const r = await s.get("/api/review");
    expect(r.status).toBe(200);
    return r.body.where;
  };
  const where = (deck: Deck, s: Server, ...marks: unknown[]) =>
    resolve(deck, s, { deck: "", choices: {}, pages: { text: { status: "", note: "", marks } } });
  const textAt = async (s: Server, e: number | null | undefined) =>
    stamped(await s.section("text", ZH)).find(x => x.e === e)?.text;

  test("挪了位置，批注跟着那句话走", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const m1 = await mark(s, LINE);
    const m2 = await mark(s, FOOT);
    deck.swap("text", UL, `    <p>在前面插一段</p>\n${UL}`);
    const text = deck.page("text");
    const ul = text.match(
      /    <ul style="position:absolute;left:0;top:240px;width:100%">[\s\S]*?<\/ul>\n/,
    )![0];
    deck.write(
      deck.pageFile("text"),
      text.replace(ul, "").replace('  <div class="body">\n', () => '  <div class="body">\n' + ul),
    );
    const got = await where(deck, s, m1, m2);
    expect(await textAt(s, got[m1.id])).toBe(LINE);
    expect(await textAt(s, got[m2.id])).toBe(FOOT);
    expect(got[m1.id]).not.toBe(m1.at.e);
  });

  test("那句话删了，批注就找不到位置", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const m = await mark(s, LINE);
    deck.swap("text", `      <li>${LINE}</li>\n`, "");
    expect(await where(deck, s, m)).toEqual({ [m.id]: null });
  });

  test("改过的字还留着引的那几个字，批注还在", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const m = await mark(s, LINE, "冒充项目符号");
    await change(s, deck, "text", ZH, LINE, "别拿图片冒充项目符号");
    expect(await textAt(s, (await where(deck, s, m))[m.id])).toBe("别拿图片冒充项目符号");
    await change(s, deck, "text", ZH, "别拿图片冒充项目符号", "整句换掉");
    expect(await where(deck, s, m)).toEqual({ [m.id]: null });
  });

  test("旧版的意见文件照样读", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const old = {
      id: "mold1",
      lang: ZH,
      kind: "text",
      tag: "fix",
      quote: "冒充",
      selector: "div:nth-of-type(1) > ul:nth-of-type(1) > li:nth-of-type(2)",
      note: "旧版记的",
      ts: "2026-11-01T00:00:00.000Z",
    };
    expect(await where(deck, s, old)).toEqual({});
    const gonePage = {
      deck: "",
      choices: {},
      pages: { 稿子里没有的页: { status: "", note: "", marks: [await mark(s, FOOT)] } },
    };
    expect(Object.values(await resolve(deck, s, gonePage))).toEqual([null]);
  });
});

describe("Lint", () => {
  test("每种写法问题都点出文件和行号", async () => {
    await using deck = newDeck();
    deck.swap(
      "text",
      UL,
      '    <div class="mix">散在外面的字<p>里面一段</p></div>\n    <p>用了<font color="red">老标签</font></p>\n' +
        `    <p style="line-height: normal">行高没写数值</p>\n    <p>合计 undefined 万，同比 NaN%</p>\n${UL}`,
    );
    deck.swap("table", "<td>表格</td>", '<td colspan="2">合并的格子</td>');
    deck.swap("text", `<li>${LINE}</li>`, "<li>没写结束标签的一条");
    deck.write("theme.css", deck.read("theme.css") + "\n.body p{line-height:normal}\n");
    const said = deck
      .runOk("build")
      .split("\n")
      .filter(l => l.startsWith("注意，") && l.includes("行"));
    const text = said.join("\n");
    const line =
      deck
        .page("text")
        .split("\n")
        .indexOf('    <div class="mix">散在外面的字<p>里面一段</p></div>') + 1;
    expect(text).toContain(
      `注意，02-text.html 第 ${line} 行：<div>「散在外面的字里面一段」 里字和别的块混在一起`,
    );
    expect(text).toContain(
      `02-text.html 第 ${line + 1} 行：<p>「用了老标签」 里的 <font> 不是约定里的行内标签`,
    );
    expect(text).toContain(
      `02-text.html 第 ${line + 2} 行：<p>「行高没写数值」 的行高写成了 normal`,
    );
    expect(text).toContain(
      `02-text.html 第 ${line + 3} 行：<p>「合计 undefined 万，同…」 里有 undefined`,
    );
    expect(text).toContain("没写结束标签，这一段在页面上改不了");
    expect(text).toContain("03-table.html 第 6 行：<td>「合并的格子」 合并了格子");
    expect(text).toContain("注意，theme.css 里有行高写成了 normal");
    expect(said.filter(l => l.includes("02-text.html"))).toHaveLength(5);
  });

  test("干净的示范页什么都不报", async () => {
    await using deck = newDeck();
    expect(deck.runOk("build")).not.toContain(" 行：");
  });

  test("标了给谁看的元素没闭合、图表写错，拼装停下并点名文件", async () => {
    await using deck = newDeck();
    const good = deck.page("text");
    deck.swap("text", `<li>${FIRST}</li>`, '<li data-for="internal">只给内部的一条，没闭合');
    const open = deck.run("build");
    expect(open.code).not.toBe(0);
    expect(open.err).toContain("02-text.html");
    deck.write(deck.pageFile("text"), good);
    deck.swap("chart", '"type":"column"', '"type":"柱子"');
    const chart = deck.run("build");
    expect(chart.code).not.toBe(0);
    expect(chart.err).toContain("04-chart.html");
  });

  test("改一处只报这次新带进来的问题", async () => {
    await using deck = newDeck();
    deck.swap("text", UL, `    <p>原来就有 undefined</p>\n${UL}`);
    const s = await deck.serve();
    const { out } = await change(s, deck, "text", ZH, LINE, "合计 NaN 万");
    expect(out.warn).toEqual(["<li>「合计 NaN 万」 里有 NaN，多半是生成页面时漏了数"]);
  });
});

const ARIAL = "/System/Library/Fonts/Supplemental/Arial.ttf";

describe.skipIf(!existsSync(ARIAL))("FontCache", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap(f =>
      statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)],
    );
  const fontData = (html: string) => html.match(/src:url\(data:font\/woff2;base64,([^)]+)\)/)![1]!;

  test("同样的字不截第二次", async () => {
    await using deck = newDeck();
    deck.write("assets/fonts/Arial.ttf", readFileSync(ARIAL));
    deck.setConfig({ fonts: [{ family: "Arial", file: "assets/fonts/Arial.ttf" }] });
    const first = fontData(built(deck));
    const bytes = Buffer.from(first, "base64");
    const cached = files(join(deck.tmp, "t")).filter(f => {
      const got = readFileSync(f);
      return got.toString("latin1") === first || got.equals(bytes);
    });
    expect(cached).toHaveLength(1);
    const marker = Buffer.from("又截了一次");
    writeFileSync(
      cached[0]!,
      readFileSync(cached[0]!).equals(bytes) ? marker : marker.toString("base64"),
    );
    expect(fontData(built(deck))).toBe(marker.toString("base64"));
    expect(deck.read("index.html")).not.toContain("鑫");
    deck.swap("text", `<li>${LINE}</li>`, `<li>${LINE}鑫</li>`);
    const fresh = fontData(built(deck));
    expect(fresh).not.toBe(marker.toString("base64"));
    expect(Buffer.from(fresh, "base64").subarray(0, 4).toString("latin1")).toBe("wOF2");
  });
});

const lanAddress = Object.values(networkInterfaces())
  .flat()
  .some(a => a && a.family === "IPv4" && !a.internal);

describe("Served", () => {
  const payload = async (s: Server, html: string) => ({
    by: "小王",
    edits: [{ page: "text", lang: ZH, at: await s.at("text", ZH, { text: LINE }), html }],
  });

  test("保存当场换掉这一页，整份在后台重拼", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const first = (await s.get("/api/mtime")).body;
    expect(first.tokens).toBeNull();
    const r = await s.post("/api/save", await payload(s, "页面上改的"));
    expect(r.status).toBe(200);
    const out = r.body;
    expect([out.saved, out.failed]).toEqual([[0], []]);
    const change = (await listing(s)).changes[0];
    expect(change.by).toBe("小王");
    expect(out.pages.text.secs[ZH]).toContain("data-t>页面上改的</li>");
    expect(deck.page("text")).toContain("<li>页面上改的</li>");
    const now = await until("后台重拼", async () => {
      const got = (await s.get("/api/mtime")).body;
      return got.mtime !== first.mtime && got;
    });
    expect(now.tokens).toEqual([out.token]);
    expect(now.error).toBe("");
    expect(deck.read("index.html")).toContain("data-t>页面上改的</li>");
    expect((await undo(s, { id: change.id })).status).toBe(200);
    expect(deck.page("text")).toContain(`<li>${LINE}</li>`);
    expect((await listing(s)).changes).toEqual([]);
  });

  test("批注和回复分开存", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const at = await s.at("text", ZH, { text: LINE });
    const thread = {
      id: "mabc",
      kind: "el",
      lang: ZH,
      quote: "",
      at,
      msgs: [{ by: "小王", ts: "2026-01-01T00:00:00Z", text: "换个说法" }],
    };
    const state = { v: 2, deck: "", choices: {}, all: [], pages: { text: { marks: [thread] } } };
    const replies = { mabc: [{ by: "AI", ts: "2026-01-01T01:00:00Z", text: "改了" }] };
    deck.write("review/replies.json", JSON.stringify(replies));
    expect((await s.put("/api/review", { state, md: "# 批注\n" })).status).toBe(200);
    const r = await s.get("/api/review");
    expect(r.status).toBe(200);
    expect(r.body.state).toEqual(state);
    expect(r.body.replies).toEqual(replies);
    expect(r.body.where).toEqual({ mabc: at.e });
    expect(deck.json("review/replies.json")).toEqual(replies);
  });

  test("拿着旧批注的标签页盖不掉新的", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const state = (...ids: string[]) => ({
      v: 2,
      deck: "",
      choices: {},
      all: ids.map(id => ({ id, kind: "deck", msgs: [] })),
      pages: {},
    });
    const put = (st: unknown, rev: string) => s.put("/api/review", { state: st, md: "", rev });
    const opened = (await s.get("/api/review")).body.rev;
    expect((await s.get("/api/mtime")).body.review).toBe(opened);
    const a = await put(state("a"), opened);
    expect(a.status).toBe(200);
    expect((await s.get("/api/mtime")).body.review).toBe(a.body.rev);
    expect(a.body.rev).not.toBe(opened);
    expect((await put(state("b"), opened)).status).toBe(409);
    expect((await s.get("/api/review")).body.state).toEqual(state("a"));
    expect((await put(state("a", "b"), a.body.rev)).status).toBe(200);
    expect((await s.get("/api/review")).body.state).toEqual(state("a", "b"));
  });

  test("页面改写旧意见文件时留一份旧的", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const put = async (state: unknown) =>
      expect((await s.put("/api/review", { state, md: "" })).status).toBe(200);
    await put({ v: 2, deck: "", choices: {}, all: [], pages: {} });
    expect(deck.has("review/comments.v1.json")).toBe(false);
    const old =
      '{"deck": "整体意见", "choices": {}, "pages": {"text": {"status": "revise", "note": "", "marks": []}}}';
    deck.write("review/comments.json", old);
    await put({ deck: "整体意见改了", choices: {}, pages: {} });
    expect(deck.has("review/comments.v1.json")).toBe(false);
    deck.write("review/comments.json", old);
    await put({ v: 2, deck: "", choices: {}, all: [{ id: "m1" }], pages: {} });
    expect(deck.read("review/comments.v1.json")).toBe(old);
    await put({ v: 2, deck: "", choices: {}, all: [], pages: {} });
    expect(deck.read("review/comments.v1.json")).toBe(old);
  });

  test("对不上时回现在的内容", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const body = await payload(s, "我打的字");
    deck.swap("text", `<li>${LINE}</li>`, "<li>AI 改了</li>");
    const r = await s.post("/api/save", body);
    expect(r.status).toBe(200);
    expect(r.body.saved).toEqual([]);
    expect([r.body.failed[0].i, r.body.failed[0].current.html]).toEqual([0, "AI 改了"]);
    expect(r.body.token).toBeNull();
    expect(r.body.pages.text.secs[ZH]).toContain("data-t>AI 改了</li>");
    expect(deck.page("text")).toContain("<li>AI 改了</li>");
  });

  test("一次保存写好几页的好几处", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const first = await s.at("text", ZH, { text: LINE });
    const cell = await s.at("table", ZH, { text: "表格" });
    const gone = { ...first, text: "文件里早就没有的一段", before: "", after: "" };
    const r = await s.post("/api/save", {
      by: "小王",
      edits: [
        { page: "text", lang: ZH, at: first, html: "第一处" },
        { page: "table", lang: ZH, at: cell, html: "第二处" },
        { page: "table", lang: ZH, notes: true, text: "", html: "<p>新讲稿</p>" },
        { page: "text", lang: ZH, at: gone, html: "写不进去的" },
        { page: "没有这一页", lang: ZH, at: first, html: "x" },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.saved).toEqual([0, 1, 2]);
    expect(r.body.failed.map((f: any) => f.i)).toEqual([3, 4]);
    expect(Object.keys(r.body.pages).sort()).toEqual(["table", "text"]);
    expect(deck.page("text")).toContain("<li>第一处</li>");
    expect(deck.page("table")).toContain("第二处");
    expect(deck.page("table")).toContain("<p>新讲稿</p>");
    expect((await listing(s)).changes.map((c: any) => c.what).sort()).toEqual([
      "改字",
      "改字",
      "改讲稿",
    ]);
  });

  test("别人触发的重拼不算我们的", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await s.get("/api/mtime");
    deck.swap("table", "<td>表格</td>", "<td>AI 改的</td>");
    const first = (await s.get("/api/mtime")).body;
    expect((await s.post("/api/save", await payload(s, "页面上改的"))).status).toBe(200);
    const now = await until("后台重拼", async () => {
      const got = (await s.get("/api/mtime")).body;
      return got.mtime !== first.mtime && got;
    });
    expect(now.tokens).toBeNull();
  });

  test("外面改了 tokens.css，接着在页面上存，页面要整个刷新拿新配色", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await s.get("/api/mtime");
    deck.write("tokens.css", deck.read("tokens.css") + "\n:root{--accent:#00aa55}\n");
    const first = (await s.get("/api/mtime")).body;
    expect((await s.post("/api/save", await payload(s, "页面上改的"))).status).toBe(200);
    const now = await until("后台重拼", async () => {
      const got = (await s.get("/api/mtime")).body;
      return got.mtime !== first.mtime && got;
    });
    expect(now.tokens).toBeNull();
    expect(deck.read("index.html")).toContain("--accent:#00aa55");
  });

  test.skipIf(!lanAddress)("别的设备能看不能改", async () => {
    await using deck = newDeck();
    const s = await deck.serve({ lan: true });
    const lan = s.log().match(/其他设备：http:\/\/([\d.]+):\d+\//)?.[1];
    expect(lan).toBeDefined();
    expect(lan).not.toStartWith("127.");
    const host = { host: lan! };
    const before = deck.page("text");
    expect((await s.get("/api/mtime", host)).status).toBe(200);
    expect((await s.get("/api/changes", host)).body.local).toBe(false);
    expect((await s.get("/api/changes")).body.local).toBe(true);
    const tries: [string, unknown][] = [
      ["/api/save", await payload(s, "别的设备改的")],
      ["/api/undo", { id: "e1" }],
      ["/api/replace", { find: "PPT", to: "x", write: true }],
    ];
    for (const [path, body] of tries)
      expect([path, (await s.post(path, body, host)).status]).toEqual([path, 403]);
    expect(deck.page("text")).toBe(before);
    const own = {
      ...host,
      headers: { Origin: `http://${lan}:${s.port}`, "Sec-Fetch-Site": "same-origin" },
    };
    expect(
      (await s.put("/api/review", { state: {}, md: "# 别的设备写的批注\n" }, own)).status,
    ).toBe(200);
    expect(deck.read("review/review.md")).toBe("# 别的设备写的批注\n");
  });

  test("别的网页能发的请求不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    expect(
      (await s.post("/api/save", await payload(s, "别的网页发来的"), { kind: "text/plain" }))
        .status,
    ).toBe(415);
    expect(deck.page("text")).toBe(before);
  });

  const pagesNow = (deck: Deck) =>
    readdirSync(deck.path("pages"))
      .filter(f => f.endsWith(".html"))
      .sort();
  const addPage = (deck: Deck) => {
    const base = pagesNow(deck);
    const was = base.map(f => ({
      name: f.replace(/^\d+[-_]/, "").slice(0, -".html".length),
      hidden: deck.read(`pages/${f}`).split("<section")[0]!.includes("<!-- hidden -->"),
      for: null,
      from: null,
    }));
    return {
      edits: [],
      pages: {
        base,
        was,
        want: [...was, { name: "外来", hidden: false, for: null, from: { blank: true } }],
      },
    };
  };

  test("别的网站在这台电脑的浏览器里发来的改稿、撤销、页面操作、出血线、母版、批注都回 403，文件不动；本页发的照常", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const page = deck.page("text"),
      cfg = deck.read("deck.json"),
      pages = pagesNow(deck);
    const body = await payload(s, "别的网站改的");
    const sites: Record<string, string>[] = [
      { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
      { Origin: "https://evil.example" },
      { "Sec-Fetch-Site": "same-site" },
    ];
    for (const headers of sites) {
      for (const kind of ["text/plain", "application/json"]) {
        const how = { kind, headers };
        const got = {
          save: (await s.post("/api/save", body, how)).status,
          undo: (await s.post("/api/undo", { id: "e1" }, how)).status,
          pages: (await s.post("/api/save", addPage(deck), how)).status,
          replace: (await s.post("/api/replace", { find: "PPT", to: "x", write: true }, how))
            .status,
          grid: (await s.put("/api/grid", { name: "bleed-x", value: 77 }, how)).status,
          master: (await s.put("/api/master", { name: "logo", box: { x: 1, y: 2, w: 3 } }, how))
            .status,
          review: (await s.put("/api/review", { state: {}, md: "别的网站写的" }, how)).status,
        };
        expect([headers, kind, got]).toEqual([
          headers,
          kind,
          { save: 403, undo: 403, pages: 403, replace: 403, grid: 403, master: 403, review: 403 },
        ]);
      }
    }
    expect(deck.page("text")).toBe(page);
    expect(deck.read("deck.json")).toBe(cfg);
    expect(pagesNow(deck)).toEqual(pages);
    expect(deck.has("review/review.md")).toBe(false);
    const own = { headers: { Origin: s.url, "Sec-Fetch-Site": "same-origin" } };
    expect((await s.post("/api/save", body, own)).status).toBe(200);
    expect((await s.put("/api/review", { state: {}, md: "# 批注\n" }, own)).status).toBe(200);
    expect((await s.put("/api/grid", { name: "bleed-x", value: 50 }, own)).status).toBe(200);
    expect(deck.page("text")).toContain("别的网站改的");
    expect(deck.read("review/review.md")).toBe("# 批注\n");
  });

  test("开了 --lan，网址不是 127.0.0.1、localhost、[::1]：改稿、撤销、页面操作、出血线、导出回 403，文件不动；局域网里的名字能写批注，外面的域名不能", async () => {
    await using deck = newDeck();
    const s = await deck.serve({ lan: true });
    const page = deck.page("text"),
      cfg = deck.read("deck.json"),
      pages = pagesNow(deck);
    const body = await payload(s, "换了网址改的");
    const via = (host: string) => ({
      headers: { Host: host, Origin: `http://${host}`, "Sec-Fetch-Site": "same-origin" },
    });
    for (const host of [`evil.example:${s.port}`, `notes.local:${s.port}`, "evil.example"]) {
      const how = via(host);
      const got = {
        save: (await s.post("/api/save", body, how)).status,
        undo: (await s.post("/api/undo", { id: "e1" }, how)).status,
        pages: (await s.post("/api/save", addPage(deck), how)).status,
        replace: (await s.post("/api/replace", { find: "PPT", to: "x", write: true }, how)).status,
        export: (
          await s.post("/api/export", { version: "external", format: "html", lang: ZH }, how)
        ).status,
        grid: (await s.put("/api/grid", { name: "bleed-x", value: 77 }, how)).status,
        master: (await s.put("/api/master", { name: "logo", box: { x: 1, y: 2, w: 3 } }, how))
          .status,
      };
      expect([host, got]).toEqual([
        host,
        { save: 403, undo: 403, pages: 403, replace: 403, export: 403, grid: 403, master: 403 },
      ]);
      expect((await s.get("/api/changes", how)).body.local).toBe(
        host.startsWith("notes.local") ? false : undefined,
      );
      expect((await s.put("/api/review", { state: {}, md: `# ${host}\n` }, how)).status).toBe(
        host.startsWith("notes.local") ? 200 : 403,
      );
    }
    expect(deck.page("text")).toBe(page);
    expect(deck.read("deck.json")).toBe(cfg);
    expect(pagesNow(deck)).toEqual(pages);
    expect(deck.has("review/changes.json")).toBe(false);
    expect(deck.read("review/review.md")).toBe(`# notes.local:${s.port}\n`);
    let text = LINE;
    for (const host of [`127.0.0.1:${s.port}`, `localhost:${s.port}`, `[::1]:${s.port}`]) {
      expect((await s.get("/api/changes", via(host))).body.local).toBe(true);
      const edits = [{ page: "text", lang: ZH, at: await s.at("text", ZH, { text }), html: host }];
      expect([host, (await s.post("/api/save", { by: "小王", edits }, via(host))).status]).toEqual([
        host,
        200,
      ]);
      text = host;
    }
  });

  test("请求头里的地址写坏了：说地址不对，不是出错", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    for (const host of [`127.0.0.1:${s.port}@evil.com`, "a b", "127.0.0.1:99999"]) {
      const how = { headers: { Host: host } };
      for (const path of ["/", "/api/mtime"])
        expect([host, path, await s.get(path, how)]).toEqual([
          host,
          path,
          { status: 400, body: { error: expect.stringContaining("地址不对") } },
        ]);
      expect((await s.post("/api/save", {}, how)).status).toBe(400);
    }
  });

  test("assets/ 里有断了的链接，服务照样起来；换图时不顺着链接往稿子外面写，说出是哪个文件夹", async () => {
    await using deck = newDeck();
    const outside = join(deck.tmp, "outside");
    mkdirSync(outside);
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    writeFileSync(join(outside, "theirs.png"), Buffer.from(png, "base64"));
    symlinkSync(join(outside, "none.png"), deck.path("assets/gone.png"));
    deck.write("assets/away/theirs.png", Buffer.from(png, "base64"));
    deck.swap("text", UL, `    <img src="assets/away/theirs.png" alt="">\n${UL}`);
    const s = await deck.serve(),
      at = await s.at("text", ZH, { tag: "img" });
    deck.remove("assets/away");
    symlinkSync(outside, deck.path("assets/away"));
    const before = deck.page("text");
    const got = await s.post("/api/save", {
      by: "",
      edits: [
        {
          page: "text",
          lang: ZH,
          at,
          image: { data: `data:image/png;base64,${png}`, name: "新图.png" },
        },
      ],
    });
    expect(JSON.stringify(got.body)).toMatch(/assets\/away.*指到稿子目录外面/);
    expect([deck.page("text"), readdirSync(outside)]).toEqual([before, ["theirs.png"]]);
  });

  test("全部替换先列出来，再写", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const listed = await s.post("/api/replace", { find: "PPT", to: "幻灯片", langs: [ZH] });
    expect(listed.status).toBe(200);
    expect(listed.body.hits.length).toBeGreaterThan(0);
    expect(listed.body.mtime).toBeNull();
    expect(deck.page("table")).toContain("转成 PPT 就是原生表格");
    const done = (
      await s.post("/api/replace", { find: "PPT", to: "幻灯片", langs: [ZH], write: true })
    ).body;
    expect(done.hits).toEqual(listed.body.hits);
    expect(done.mtime).toBe((await s.get("/api/mtime")).body.mtime);
    expect(deck.read("index.html")).toContain("转成 幻灯片 就是原生表格");
    const back = (await undo(s, { batch: done.batch })).body;
    expect([back.undone, back.left]).toEqual([done.hits.length, []]);
    expect(deck.page("table")).toContain("转成 PPT 就是原生表格");
  });
});
