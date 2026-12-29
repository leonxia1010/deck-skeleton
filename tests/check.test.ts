import { describe, expect, test } from "bun:test";
import { hasChrome, newDeck, skipping, type Deck } from "./harness.ts";
import { MADE, madePage } from "./made.ts";

const CLEAN = "版面查完：没有叠住、超出、没写位置的";
const LIFTED =
  '<span class="pill" style="position:absolute;left:36px;top:37px;width:106px">第二步</span>\n' +
  '      <h3 style="position:absolute;left:36px;top:82px;width:490px">胶囊和里面的字</h3>\n' +
  '      <p style="position:absolute;left:36px;top:158px;width:490px">只含文字的色块会合成一个带字的形状，不用另外标。</p>';

const opened = () => newDeck({ title: "示范稿", name: "deck" });
const said = (deck: Deck) => deck.runOk("check");
const liftSecondCard = (deck: Deck) =>
  deck.swap(
    "group",
    '<span class="pill">第二步</span>\n      <h3>胶囊和里面的字</h3>\n      <p>只含文字的色块会合成一个带字的形状，不用另外标。</p>',
    LIFTED,
  );

const SKIP = skipping("check.test.ts", { Check: hasChrome() ? "" : "没有 Chrome" });

describe.skipIf(!!SKIP.Check)("Check", () => {
  test("示范页两种语言都干净", async () => {
    await using deck = opened();
    expect(said(deck).trim()).toBe(CLEAN);
  });

  test("两段字叠在一起时点名", async () => {
    await using deck = opened();
    deck.swap("text", "top:240px", "top:120px");
    const out = said(deck);
    expect(out).toContain(
      "注意，text（zh-Hans）：<div>「这一段是一个独立的 p，里面只放…」 和 <ul>「列表用 ul 和 li 写，转出…」 叠在一起了",
    );
    expect(out).not.toContain("text（en）");
    expect(out).toContain("版面查完：1 处要看");
  });

  test("留在正文里随排的块会点名", async () => {
    await using deck = opened();
    deck.swap("table", '<table style="position:absolute;left:0;top:0;width:100%">', "<table>");
    expect(said(deck)).toContain(
      "注意，table（zh-Hans）：<table>「写法网页上的样子转成 PPT 以…」 没写位置",
    );
  });

  test("超出正文下沿的块和装不下字的块都点名", async () => {
    await using deck = opened();
    deck.swap(
      "group",
      "left:0;top:0;width:564px;height:360px",
      "left:0;top:0;width:564px;height:160px",
    );
    deck.swap("group", "left:603px;top:0;", "left:603px;top:500px;");
    const out = said(deck);
    expect(out).toContain(
      "<div.card>「第一步 标了组的容器 这张卡片转…」 里面的东西比框大，露到框外面了",
    );
    expect(out).toContain("<div.card>「第二步 胶囊和里面的字 只含文字…」 超出内容区下沿 159 像素");
  });

  test("刚把里面的块定住位置的卡片是干净的", async () => {
    await using deck = opened();
    liftSecondCard(deck);
    expect(said(deck).trim()).toBe(CLEAN);
  });

  test("定住位置的标题变长压到下面的段落会点名", async () => {
    await using deck = opened();
    liftSecondCard(deck);
    deck.swap(
      "group",
      ">胶囊和里面的字</h3>",
      ">胶囊和里面的字，再加长到要折成好几行才放得下的一个小标题</h3>",
    );
    const out = said(deck);
    expect(out).toContain(
      "注意，group（zh-Hans）：<h3>「胶囊和里面的字，再加长到要折成好…」 和 <p>「只含文字的色块会合成一个带字的形…」 叠在一起了",
    );
    expect(out).toContain("版面查完：1 处要看");
  });

  test("字被截断、超出画布、字压着字、字太小、页码不对都点名", async () => {
    await using deck = opened();
    madePage(deck, "made", MADE);
    const out = said(deck);
    expect(out).toContain(
      "注意，made（zh-Hans）：<p.cut>「这一段字写得很长很长，框只有一行…」 里面的东西比框大，露到框外面了",
    );
    expect(out).toContain(
      "注意，made（zh-Hans）：<p.under>「下面这段字」 的字压着 <p.over>「上面这段字压在下面那段字上」 的字",
    );
    expect(out).toContain(
      "注意，made（zh-Hans）：<p.wide>「这一行字伸到画布右边外面去了」 的字有一部分在画布外面",
    );
    expect(out).toContain(
      "注意，made（zh-Hans）：<span.tiny>「小字」 字号 12px（6 磅），小于 16px（8 磅）",
    );
    expect(out).toContain("注意，made（zh-Hans）：<p.num>「9」 页码印的是 9，这是第 6 页");
    expect(out).not.toContain("叠在色块上的字");
    expect(out).toContain("版面查完：10 处要看");
  });

  test("自己印的页码对得上的不报", async () => {
    await using deck = opened();
    madePage(deck, "made", '<p style="position:absolute;right:75px;top:1010px;margin:0">6</p>');
    expect(said(deck).trim()).toBe(CLEAN);
  });

  test("页码写成第 N 页、p.N、N/总数也认得，号和总数对不上都报", async () => {
    await using deck = opened();
    madePage(
      deck,
      "made",
      [
        '<p class="zh" style="position:absolute;left:75px;top:1010px;margin:0">第 9 页</p>',
        '<p class="en" style="position:absolute;left:600px;top:1010px;margin:0">p. 6</p>',
        '<p class="of" style="position:absolute;right:75px;top:1010px;margin:0">06 / 9</p>',
      ].join("\n"),
    );
    const out = said(deck);
    expect(out).toContain("注意，made（zh-Hans）：<p.zh>「第 9 页」 页码印的是 9，这是第 6 页");
    expect(out).toContain("注意，made（zh-Hans）：<p.of>「06 / 9」 印的总页数是 9，这一版有 6 页");
    expect(out).not.toContain("<p.en>");
    expect(out).toContain("版面查完：4 处要看");
  });

  test("开了页码，隐藏页和只给自己人的页不占号，印的页码都对", async () => {
    await using deck = opened();
    deck.setConfig({ pageNumber: true });
    deck.write("pages/03-table.html", "<!-- for: internal -->\n" + deck.page("table"));
    expect(said(deck).trim()).toBe(CLEAN);
  });

  test("压在图上的字不报", async () => {
    await using deck = opened();
    deck.swap(
      "text",
      '    <ul style="position:absolute;left:0;top:240px;width:100%">',
      '    <img src="assets/mark.svg" alt="" style="position:absolute;left:0;top:0;width:400px;height:400px">\n    <ul style="position:absolute;left:0;top:240px;width:100%">',
    );
    expect(said(deck)).not.toContain("text（zh-Hans）");
  });
});
