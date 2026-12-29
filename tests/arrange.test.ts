import { describe, expect, test } from "bun:test";
import { isElement, tree, walk } from "../src/deck/html.ts";
import { EN, locate, newDeck, ZH, type At, type Deck, type Server } from "./harness.ts";

const FIRST = "列表用 ul 和 li 写，转出来是带项目符号的段落";
const SECOND = "不用图片或符号字符冒充项目符号";
const UL = '    <ul style="position:absolute;left:0;top:240px;width:100%">\n';
const LIST = `${UL}      <li>${FIRST}</li>\n      <li>${SECOND}</li>\n    </ul>\n`;
const FOOT = "页脚带放出处和口径。";

const once = (text: string, old: string, now: string) => text.replace(old, () => now);
const zhPart = (html: string) => html.split('lang="en"')[0]!;
const enPart = (html: string) => html.split('lang="en"')[1]!;
const changes = (deck: Deck): any[] => deck.json("review/changes.json");
const last = (deck: Deck) => changes(deck).at(-1);
const changesMd = (deck: Deck) => deck.read("review/changes.md");

async function allOf(s: Server, page: string, tag: string, lang = ZH): Promise<At[]> {
  const section = await s.section(page, lang);
  const top = tree(section).children.find(isElement)!;
  const count = [...walk(top)].filter(
    n => n.tag === tag && n.attrs.some(([k]) => k === "data-e"),
  ).length;
  return Array.from({ length: count }, (_, nth) => locate(section, { tag, nth }).at);
}

function exactly<T>(n: number, list: T[]): T[] {
  expect(list).toHaveLength(n);
  return list;
}

const kids = async (
  s: Server,
  page: string,
  parentTag: string,
  order: unknown[],
  lang = ZH,
  nth = 0,
) => ({ page, lang, at: (await allOf(s, page, parentTag, lang))[nth], kids: order });
const items = async (s: Server, lang = ZH) =>
  (await allOf(s, "text", "li", lang)).map(at => ({ at }));
const rows = async (s: Server) => (await allOf(s, "table", "tr")).map(at => ({ at }));
const save = (s: Server, ...edits: unknown[]) => s.save(edits);
const gone = async (s: Server): Promise<string[]> => (await s.get("/api/changes")).body.gone;

async function undo(s: Server, id: string) {
  const r = await s.post("/api/undo", { id });
  expect(r.status).toBe(200);
}

async function undoRefused(s: Server, id: string) {
  expect((await s.post("/api/undo", { id })).status).toBe(409);
}

async function undoAll(s: Server, deck: Deck) {
  for (const c of [...changes(deck)].reverse()) await undo(s, c.id);
}

async function marksAt(s: Server, state?: unknown): Promise<Record<string, number>> {
  if (state !== undefined) expect((await s.put("/api/review", { state, md: "" })).status).toBe(200);
  return (await s.get("/api/review")).body.where;
}

describe("Arrange", () => {
  test("新加的一条跟在邻居后面，缩进一样，别处不动", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const [first, second] = exactly(2, await items(s));
    const out = await save(
      s,
      await kids(s, "text", "ul", [first, { like: first!.at, html: "新加的<b>一条</b>" }, second]),
    );
    expect([out.saved, out.failed]).toEqual([[0], []]);
    expect(deck.page("text")).toBe(
      once(
        before,
        `      <li>${FIRST}</li>\n`,
        `      <li>${FIRST}</li>\n      <li>新加的<b>一条</b></li>\n`,
      ),
    );
    const c = last(deck);
    expect([c.kind, c.what, c.label, c.sync]).toEqual(["kids", "加一条", "加「新加的一条」", [EN]]);
    await undo(s, c.id);
    expect(deck.page("text")).toBe(before);
  });

  test("删掉第一条连它那一行一起删，撤销能放回来", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const out = await save(s, await kids(s, "text", "ul", (await items(s)).slice(1)));
    expect(out.failed).toEqual([]);
    expect(deck.page("text")).toBe(
      once(before, LIST, `${UL}      <li>${SECOND}</li>\n    </ul>\n`),
    );
    const c = last(deck);
    expect([c.what, c.label]).toEqual(["删一条", `删「${FIRST.slice(0, 20)}…」`]);
    await undo(s, c.id);
    expect(deck.page("text")).toBe(before);
  });

  test("两种语言都删了的，不留着待同步", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const zh = { ...(await kids(s, "text", "ul", (await items(s)).slice(1))), synced: [EN] };
    const en = {
      ...(await kids(s, "text", "ul", (await items(s, EN)).slice(1), EN)),
      synced: [ZH],
    };
    expect((await save(s, zh, en)).failed).toEqual([]);
    const got = changes(deck)
      .map(c => [c.lang, c.what, c.sync])
      .sort((a, b) => a[0].localeCompare(b[0]));
    expect(got).toEqual([
      [EN, "删一条", []],
      [ZH, "删一条", []],
    ]);
  });

  test("两条换位置只换这两行", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    await save(s, await kids(s, "text", "ul", (await items(s)).reverse()));
    expect(deck.page("text")).toBe(
      once(before, LIST, `${UL}      <li>${SECOND}</li>\n      <li>${FIRST}</li>\n    </ul>\n`),
    );
    expect([last(deck).what, last(deck).label]).toEqual(["调顺序", "调了顺序"]);
  });

  test("列表不能删空，顺序没变什么都不写", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    expect((await save(s, await kids(s, "text", "ul", []))).failed).toHaveLength(1);
    const same = await save(s, await kids(s, "text", "ul", await items(s)));
    expect([same.saved, same.failed, same.token]).toEqual([[0], [], null]);
    expect(deck.page("text")).toBe(before);
    expect(deck.has("review/changes.json")).toBe(false);
  });

  test("新加空的一条不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first, second] = exactly(2, await items(s));
    const out = await save(
      s,
      await kids(s, "text", "ul", [first, second, { like: second!.at, html: " <br>" }]),
    );
    expect(out.failed).toHaveLength(1);
    expect(out.failed[0].error).toContain("空的");
  });

  test("只能加列表项、段落和表格行", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const paragraphs = (await allOf(s, "text", "p"))
      .filter(at => at.text !== FOOT)
      .map(at => ({ at }));
    const blocks = [
      { at: (await allOf(s, "text", "div"))[1] },
      { at: (await allOf(s, "text", "ul"))[0] },
    ];
    expect(
      (await save(s, await kids(s, "text", "div", [...blocks, { like: blocks[1]!.at, html: "x" }])))
        .failed,
    ).toHaveLength(1);
    expect(deck.page("text")).toBe(before);
    expect(
      (
        await save(
          s,
          await kids(
            s,
            "text",
            "div",
            [paragraphs[0], { like: paragraphs[0]!.at, html: "中间加一段" }],
            ZH,
            1,
          ),
        )
      ).failed,
    ).toEqual([]);
    const after = deck.page("text");
    expect(after).toContain("自己折行。</p>\n      <p>中间加一段</p>\n    </div>");
    expect(zhPart(after)).not.toContain("要在固定位置断行");
    expect(last(deck).what).toBe("改段落");
  });

  test("整块删掉连同它的几行，撤销能放回来", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const block = before.split('  <div class="body">\n')[1]!.split(LIST)[0]!;
    const out = await save(
      s,
      await kids(s, "text", "div", [{ at: (await allOf(s, "text", "ul"))[0] }]),
    );
    expect(out.failed).toEqual([]);
    expect(deck.page("text")).toBe(once(before, block, ""));
    expect(enPart(deck.page("text"))).toBe(enPart(before));
    const c = last(deck);
    expect([c.what, c.label.slice(0, 13), c.sync]).toEqual([
      "删一样",
      "删「这一段是一个独立的 p",
      [EN],
    ]);
    await undo(s, c.id);
    expect(deck.page("text")).toBe(before);
  });

  test("一次删两张卡片，留下的那张照原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const cards = (await allOf(s, "group", "div")).slice(1).map(at => ({ at }));
    const zh = zhPart(before);
    let kept = zh.slice(
      zh.indexOf('    <div class="card" data-ppt="group" style="position:absolute;left:603px'),
    );
    kept = kept.slice(0, kept.indexOf("</div>\n") + 7);
    expect((await save(s, await kids(s, "group", "div", cards.slice(1, 2)))).failed).toEqual([]);
    const after = deck.page("group");
    expect(enPart(after)).toBe(enPart(before));
    expect(zhPart(after)).toContain('  <div class="body">\n' + kept + "  </div>");
    expect(zhPart(after).split('class="card"')).toHaveLength(2);
    expect(last(deck).what).toBe("删 2 样");
  });

  test("内容区能删空，撤销全放回来", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    expect((await save(s, await kids(s, "group", "div", []))).failed).toEqual([]);
    const after = deck.page("group");
    expect(zhPart(after)).toContain('  <div class="body">\n  </div>');
    expect(enPart(after)).toBe(enPart(before));
    expect(last(deck).what).toBe("删 3 样");
    await undo(s, last(deck).id);
    expect(deck.page("group")).toBe(before);
  });

  test("自己一个框的图记作一张图", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      LIST,
      LIST +
        '    <div style="position:absolute;left:0;top:400px;width:200px"><img src="assets/mark.svg" alt=""></div>\n',
    );
    const before = deck.page("text");
    const divs = await allOf(s, "text", "div");
    const keep = [{ at: divs[1] }, { at: (await allOf(s, "text", "ul"))[0] }];
    expect((await save(s, { page: "text", lang: ZH, at: divs[0], kids: keep })).failed).toEqual([]);
    expect(zhPart(deck.page("text"))).not.toContain("assets/mark.svg");
    expect(last(deck).label).toBe("删「一张图」");
    await undo(s, last(deck).id);
    expect(deck.page("text")).toBe(before);
  });

  test("图表页上删图表或旁边的一行，挪图表", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("chart");
    let [body, column, ring] = exactly(3, await allOf(s, "chart", "div"));
    const [cap, src] = exactly(3, await allOf(s, "chart", "p"));
    expect([body!.text.split(/\s+/).filter(Boolean), column!.text]).toEqual([
      ["销量，单位：万件", "来源：示例数据，2026", "年", "11", "月"],
      "",
    ]);
    expect(
      (await save(s, await kids(s, "chart", "div", [{ at: cap }, { at: ring }, { at: src }])))
        .failed,
    ).toEqual([]);
    expect(deck.page("chart")).toBe(before.replace(/\n    <div class="chart c1"[^\n]*/, ""));
    const c = last(deck);
    expect([c.what, c.label, c.sync]).toEqual(["删一样", "删「一张图表」", [EN]]);
    await undo(s, c.id);
    expect(deck.page("chart")).toBe(before);
    [body, column, ring] = exactly(3, await allOf(s, "chart", "div"));
    expect(
      (
        await save(
          s,
          await kids(s, "chart", "div", [
            { at: column },
            { at: ring },
            { at: (await allOf(s, "chart", "p"))[1] },
          ]),
        )
      ).failed,
    ).toEqual([]);
    expect(zhPart(deck.page("chart"))).not.toContain("销量，单位：万件");
    expect(last(deck).label).toBe("删「销量，单位：万件」");
    const out = await save(
      s,
      { page: "chart", lang: ZH, at: (await allOf(s, "chart", "div"))[1], box: { left: "40px" } },
      { page: "chart", lang: ZH, at: (await allOf(s, "chart", "p"))[0], html: "来源：内部统计" },
    );
    expect(out.failed).toEqual([]);
    const zh = zhPart(deck.page("chart"));
    expect(zh).toContain(
      `<div class="chart c1" data-chart='{"type":"column","categories":["甲","乙","丙"],"series":[{"name":"示例数据","values":[10,20,30]}],"highlight":["丙"]}' style="left:40px"></div>`,
    );
    expect(zh).toContain('<p class="src">来源：内部统计</p>');
    await undoAll(s, deck);
    expect(deck.page("chart")).toBe(before);
  });

  test("内容区里的讲稿不挡删卡片", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "group",
      "<h3>标了组的容器</h3>",
      '<h3>标了组的容器</h3>\n      <aside class="notes"><p>这张卡片的讲稿</p></aside>',
    );
    const before = deck.page("group");
    const [body, first, , third] = exactly(4, await allOf(s, "group", "div"));
    expect(body!.text).not.toContain("讲稿");
    expect(
      (await save(s, await kids(s, "group", "div", [{ at: first }, { at: third }]))).failed,
    ).toEqual([]);
    expect(zhPart(deck.page("group"))).not.toContain("胶囊和里面的字");
    expect(deck.page("group")).toContain("这张卡片的讲稿");
    await undo(s, last(deck).id);
    expect(deck.page("group")).toBe(before);
  });

  test("框不能删空，拒绝时说要选中整个框", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const out = await save(s, await kids(s, "group", "div", [], ZH, 1));
    expect(out.failed[0].error).toContain("选中整个框");
    expect(deck.page("group")).toBe(before);
  });

  test("不是这个框里的东西不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const foot = (await allOf(s, "text", "p")).find(at => at.text === FOOT);
    const out = await save(s, await kids(s, "text", "ul", [...(await items(s)), { at: foot }]));
    expect(out.failed).toHaveLength(1);
  });

  test("一次保存里改一条的字又调顺序，两样都落下，各自能撤", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const [first, second] = exactly(2, await items(s));
    const out = await save(
      s,
      { page: "text", lang: ZH, at: first!.at, html: "第一条改了" },
      await kids(s, "text", "ul", [second, first, { like: first!.at, html: "第三条" }]),
    );
    expect([out.saved, out.failed]).toEqual([[0, 1], []]);
    expect(deck.page("text")).toBe(
      once(
        before,
        LIST,
        `${UL}      <li>${SECOND}</li>\n      <li>第一条改了</li>\n      <li>第三条</li>\n    </ul>\n`,
      ),
    );
    const [text, moved] = exactly(2, [...changes(deck)]).sort(
      (a, b) => Number(a.kind === "kids") - Number(b.kind === "kids"),
    );
    expect([text.at.text, text.at.before.slice(-SECOND.length)]).toEqual(["第一条改了", SECOND]);
    await undo(s, moved.id);
    expect(deck.page("text")).toBe(once(before, FIRST, "第一条改了"));
    await undo(s, text.id);
    expect(deck.page("text")).toBe(before);
  });

  test("同一次保存里删掉的那条上打的字报失败，不写进去", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [first, second] = exactly(2, await items(s));
    const out = await save(
      s,
      { page: "text", lang: ZH, at: first!.at, html: "改了又删" },
      await kids(s, "text", "ul", [second]),
    );
    expect([out.saved, out.failed.map((f: any) => f.i)]).toEqual([[1], [0]]);
    expect(deck.page("text")).not.toContain("改了又删");
  });

  test("新加的行照邻居的样子，可以是空的", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("table");
    const [head, one, two] = exactly(3, await rows(s));
    await save(
      s,
      await kids(s, "table", "table", [
        head,
        one,
        { like: one!.at, cells: ["甲", "", "丙<i>斜</i>"] },
        two,
        { like: two!.at, cells: [] },
      ]),
    );
    expect(deck.page("table")).toBe(
      once(
        before,
        "<tr><td>一堆小方块拼的</td><td>看着也像表格</td><td>一堆散的文本框</td></tr>\n",
        "<tr><td>甲</td><td></td><td>丙斜</td></tr>\n      <tr><td>一堆小方块拼的</td><td>看着也像表格</td><td>一堆散的文本框</td></tr>\n      <tr><td></td><td></td><td></td></tr>\n",
      ),
    );
    const c = last(deck);
    expect([c.what, c.label]).toEqual(["加 2 行", "加「甲 丙斜」；加「空的一行」"]);
    await undo(s, c.id);
    expect(deck.page("table")).toBe(before);
  });

  test("空格子能打字，也能再删空", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const [head, one, two] = exactly(3, await rows(s));
    await save(s, await kids(s, "table", "table", [head, one, two, { like: two!.at, cells: [] }]));
    const empty = (await allOf(s, "table", "td")).filter(at => !at.text);
    expect(empty).toHaveLength(3);
    expect((await save(s, { page: "table", lang: ZH, at: empty[1], html: "补上" })).failed).toEqual(
      [],
    );
    expect(deck.page("table")).toContain("<tr><td></td><td>补上</td><td></td></tr>");
    const filled = (await allOf(s, "table", "td")).find(at => at.text === "补上");
    expect((await save(s, { page: "table", lang: ZH, at: filled, html: "" })).failed).toEqual([]);
    expect(deck.page("table")).toContain("<tr><td></td><td></td><td></td></tr>");
    expect(
      (await save(s, { page: "text", lang: ZH, at: (await items(s))[0]!.at, html: "" })).failed,
    ).toHaveLength(1);
  });

  test("照着一个里面有块的东西复制，取的是文件改完以后的样子", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      `<li>${SECOND}</li>`,
      '<li id="x" class="k"><span class="tag">标</span><ul>\n        <li>里面的</li>\n      </ul></li>',
    );
    const [first, outer, inner] = exactly(3, await allOf(s, "text", "li"));
    const out = await save(
      s,
      { page: "text", lang: ZH, at: inner, html: "里面改了" },
      await kids(s, "text", "ul", [{ at: first }, { at: outer }, { like: outer, html: null }]),
    );
    expect(out.failed).toEqual([]);
    const block = '<span class="tag">标</span><ul>\n        <li>里面改了</li>\n      </ul></li>';
    expect(deck.page("text")).toContain(
      `      <li id="x" class="k">${block}\n      <li class="k">${block}\n    </ul>`,
    );
  });

  test("子元素之间散着的字留给 AI", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap("text", `<li>${FIRST}</li>`, `散着的字<li>${FIRST}</li>`);
    const out = await save(s, await kids(s, "text", "ul", (await items(s)).reverse()));
    expect(out.failed[0].error).toContain("散着的字");
  });

  test("注释和空行跟着下面那一条走", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      `      <li>${SECOND}</li>`,
      `\n      <!-- 第二条的注 -->\n      <li>${SECOND}</li>`,
    );
    await save(s, await kids(s, "text", "ul", (await items(s)).reverse()));
    expect(deck.page("text")).toContain(
      `${UL}\n      <!-- 第二条的注 -->\n      <li>${SECOND}</li>\n      <li>${FIRST}</li>\n    </ul>`,
    );
  });

  test("另一种语言不动，文字版记录写明在哪", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const enBefore = enPart(deck.page("text"));
    const [first, second] = exactly(2, await items(s));
    await save(
      s,
      await kids(s, "text", "ul", [first, second, { like: second!.at, html: "第三条" }]),
    );
    expect(enPart(deck.page("text"))).toBe(enBefore);
    expect(changesMd(deck)).toContain(
      `- [加一条] ${ZH} 加「第三条」，在「${(FIRST + " " + SECOND).slice(0, 20)}…」里（待同步：en，`,
    );
  });

  test("后来又改了新加的那条，要先撤那次才能撤加的；改别处不挡", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const [first, second] = exactly(2, await items(s));
    await save(
      s,
      await kids(s, "text", "ul", [first, second, { like: second!.at, html: "第三条" }]),
    );
    const added = last(deck);
    await save(s, { page: "text", lang: ZH, at: (await items(s))[0]!.at, html: "后来改的" });
    expect(await gone(s)).not.toContain(added.id);
    await save(s, { page: "text", lang: ZH, at: (await items(s))[2]!.at, html: "第三条又改了" });
    await undoRefused(s, added.id);
    expect(await gone(s)).toContain(added.id);
    expect(changesMd(deck)).toContain(`（待同步：en，编号 ${added.id}`);
    await undo(s, last(deck).id);
    await undo(s, added.id);
    expect(deck.page("text")).toBe(once(before, FIRST, "后来改的"));
    await undo(s, last(deck).id);
    expect(deck.page("text")).toBe(before);
  });

  test("删掉的卡片在邻居改字、挪位置以后还待同步，也还能撤", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const [, first, , third] = exactly(4, await allOf(s, "group", "div"));
    await save(s, await kids(s, "group", "div", [{ at: first }, { at: third }]));
    const cut = last(deck);
    expect(
      (
        await save(s, {
          page: "group",
          lang: ZH,
          at: (await allOf(s, "group", "p"))[1],
          html: "后来改了第三张卡片的字",
        })
      ).failed,
    ).toEqual([]);
    expect(
      (
        await save(s, {
          page: "group",
          lang: ZH,
          at: (await allOf(s, "group", "div"))[2],
          box: { left: "900px" },
        })
      ).failed,
    ).toEqual([]);
    expect(await gone(s)).not.toContain(cut.id);
    const md = changesMd(deck);
    expect(md.split("## 别的改动")[0]).toContain(
      `- [删一样] ${ZH} 删「第二步 胶囊和里面的字 只含文字的色块会…」，在`,
    );
    expect(md).toContain(`（待同步：en，编号 ${cut.id}`);
    await undo(s, cut.id);
    expect(deck.page("group")).toBe(
      once(
        once(
          before,
          '<p>这页的 section 上写了 data-title="center"，别的页跟整稿的默认走。</p>',
          "<p>后来改了第三张卡片的字</p>",
        ),
        "left:1206px",
        "left:900px",
      ),
    );
    await undoAll(s, deck);
    expect(deck.page("group")).toBe(before);
  });

  test("挨着另一处删除的删除，要等那处撤了才能撤，也还待同步", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const [, first, , third] = exactly(4, await allOf(s, "group", "div"));
    await save(s, await kids(s, "group", "div", [{ at: first }, { at: third }]));
    const older = last(deck);
    const [, , thirdNow] = exactly(3, await allOf(s, "group", "div"));
    await save(s, await kids(s, "group", "div", [{ at: thirdNow }]));
    await undoRefused(s, older.id);
    const md = changesMd(deck);
    expect(md).not.toContain("## 别的改动");
    expect(md).toContain(`（待同步：en，编号 ${older.id}`);
    await undo(s, last(deck).id);
    await undo(s, older.id);
    expect(deck.page("group")).toBe(before);
  });

  test("一次保存里删卡片、改字、改填充、挪位置，从新往旧撤回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const [, , second, third] = exactly(4, await allOf(s, "group", "div"));
    const paragraphs = await allOf(s, "group", "p");
    const out = await save(
      s,
      await kids(s, "group", "div", [{ at: second }, { at: third }]),
      { page: "group", lang: ZH, at: paragraphs[1], html: "改过的第二张卡片的字" },
      { page: "group", lang: ZH, at: third, box: { background: "#ffffff" } },
      { page: "group", lang: ZH, at: second, box: { left: "500px" } },
    );
    expect(out.failed).toEqual([]);
    const zh = zhPart(deck.page("group"));
    expect(zh).not.toContain("标了组的容器");
    expect(zh).toContain("left:500px");
    expect(zh).toContain("<p>改过的第二张卡片的字</p>");
    expect(zh).toContain("height:360px;background:#ffffff");
    expect(changes(deck).map(c => c.what)).toEqual(["改填充", "挪位置", "改字", "删一样"]);
    await undoAll(s, deck);
    expect(deck.page("group")).toBe(before);
  });

  test("一次保存里调顺序又改一条的字，从新往旧撤回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const [first, second] = exactly(2, await items(s));
    await save(
      s,
      { page: "text", lang: ZH, at: first!.at, html: "第一条改了" },
      await kids(s, "text", "ul", [second, first]),
    );
    await undoAll(s, deck);
    expect(deck.page("text")).toBe(before);
  });

  test("前后加删了几条以后，批注还指着原来那句", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      `<li>${SECOND}</li>`,
      `<li>${SECOND}</li>\n      <li>第三条</li>\n      <li>${SECOND}</li>`,
    );
    const [, second, third, twin] = exactly(4, await allOf(s, "text", "li"));
    const state = {
      pages: {
        text: {
          marks: [
            { id: "m1", lang: ZH, kind: "element", at: third, quote: "第三条" },
            { id: "m2", lang: ZH, kind: "element", at: twin, quote: SECOND },
          ],
        },
      },
    };
    expect(await marksAt(s, state)).toEqual({ m1: third!.e, m2: twin!.e });
    await save(
      s,
      await kids(s, "text", "ul", [
        { at: second },
        { like: second, html: "插在前面的" },
        { at: third },
        { at: twin },
      ]),
    );
    const now = new Map((await allOf(s, "text", "li")).map(at => [at.e, at.text]));
    const found = await marksAt(s);
    expect([now.get(found.m1!), now.get(found.m2!)]).toEqual(["第三条", SECOND]);
    expect(found.m2).toBe(Math.max(...now.keys()));
  });
});
