import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { folderOf } from "../../src/forge/stills.ts";
import { textsIn, withText } from "../../src/forge/webtext.ts";
import { cleanUp, REPO } from "../harness.ts";
import { rewrite, Service, SUMMARY } from "./service.ts";

const HTML = "assets/web/card.html",
  CARD = `<!doctype html>\r\n<style>p{color:red}</style><p class='a'  id=big> 一号店 &amp; 二号店 </p><!-- 备注 --><p>十二月</p><script>const p = "<p>不是字</p>"</script>`;

afterAll(cleanUp);

const put = (dir: string, file: string, body: string | Uint8Array) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), body);
};
const withCard =
  (body: string | Uint8Array = CARD) =>
  (dir: string) => {
    put(dir, HTML, body);
    rewrite(dir, SUMMARY, raw => {
      raw.zh.blocks.push({ id: "card", html: HTML, bbox: [100, 120, 400, 200] });
    });
  };
const words = (at: number, was: string, value: string) => ({
  id: "card",
  html: HTML,
  at,
  was,
  value,
});
const loaded = async (deck: Service) =>
  (await deck.call("GET", `/api/webs?raw&file=${encodeURIComponent(HTML)}`)).body;
const labels = async (deck: Service) => (await deck.call("GET", "/api/changes")).body;

describe("网页里的字", () => {
  const FIXTURES: Record<string, [html: string, texts: string[]]> = {
    "转义过的字": [
      "<p>&nbsp; A&amp;B &lt;1&gt; &#20013; &nbsp;</p>\n<p>&nbsp;</p>",
      ["A&B <1> 中"],
    ],
    "注释两边": ["<p>前<!-- 不是字 -->后</p>", ["前", "后"]],
    "pre 里的空行": ["<pre>\n  一\n    二  \n</pre>", ["一\n    二"]],
    "svg 里的字": [
      '<svg><title>名</title><text x="1"> 图里 </text><title/><text>还有</text></svg>',
      ["图里", "还有"],
    ],
    "夹着标签的一句": ["<p>一共 <b>12</b> 家</p>", ["一共", "12", "家"]],
    "不是字的地方": [
      "<title>题</title><style>a{}</style><script>if (a < b) '<p>x</p>'</script><noscript><p>无</p></noscript><template><i>模</i></template>尾",
      ["尾"],
    ],
    "标签外面、大于小于号、表情": [
      "\uFEFF开头\r\n<p title='属性'>1 < 2 😀</p\n>",
      ["开头", "1 < 2 😀"],
    ],
  };
  for (const [name, [html, texts]] of Object.entries(FIXTURES))
    test(`${name}：读得出，改一处别处一个字节不动`, () => {
      expect(textsIn(html)).toEqual(texts);
      texts.forEach((own, at) => {
        expect(textsIn(withText(html, at, own))).toEqual(texts);
        const changed = withText(html, at, "@@"),
          [head, tail] = changed.split("@@") as [string, string];
        expect([html.startsWith(head), html.endsWith(tail)]).toEqual([true, true]);
        expect(textsIn(changed)).toEqual(texts.with(at, "@@"));
      });
    });

  test("打进去的标签当字，不当标签", () => {
    const typed = "<b>x</b><script>alert(1)</script> &amp;",
      html = withText("<p> 旧 </p>", 0, typed);
    expect(html).toBe(
      "<p> &lt;b&gt;x&lt;/b&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; </p>",
    );
    expect(textsIn(html)).toEqual([typed]);
  });
});

describe("在编辑页改网页块", () => {
  test("改一处字：文件里只有这处变，历史里写明，撤销换回来，重做再换上", () =>
    Service.use(async deck => {
      const { status, body } = await deck.change(
        SUMMARY,
        "web-text",
        words(0, "一号店 & 二号店", "三号店 <b>新</b>"),
      );
      expect([status, body.error]).toEqual([200, undefined]);
      const after = CARD.replace("一号店 &amp; 二号店", "三号店 &lt;b&gt;新&lt;/b&gt;");
      expect(deck.text(HTML)).toBe(after);
      expect(JSON.stringify(await labels(deck))).toContain("改了网页块里的字");
      const undone = await deck.post("/api/undo", { id: body.change.id });
      expect([undone.status, deck.text(HTML)]).toEqual([200, CARD]);
      const redone = await deck.post("/api/redo", {});
      expect([redone.status, deck.text(HTML)]).toEqual([200, after]);
    }, withCard()));

  test("改源码：整份换掉，换行照原来的写，能撤销", () =>
    Service.use(async deck => {
      const { sha, html } = await loaded(deck);
      expect(html).toBe(CARD);
      const typed = "<!doctype html>\n<p>整份新的</p>\n",
        { status, body } = await deck.change(SUMMARY, "web-source", {
          id: "card",
          html: HTML,
          was: sha,
          value: typed,
        });
      expect([status, body.error]).toEqual([200, undefined]);
      expect(deck.text(HTML)).toBe(typed.replaceAll("\n", "\r\n"));
      expect(JSON.stringify(await labels(deck))).toContain("改了网页块的源码");
      await deck.post("/api/undo", { id: body.change.id });
      expect(deck.text(HTML)).toBe(CARD);
    }, withCard()));

  test("外面改过、路径对不上、不是 UTF-8：不写，说清楚", () =>
    Service.use(async deck => {
      const { sha } = await loaded(deck),
        outside = CARD.replace("一号店", "别处改的");
      put(deck.dir, HTML, outside);
      const text = await deck.change(SUMMARY, "web-text", words(0, "一号店 & 二号店", "新")),
        gone = await deck.change(SUMMARY, "web-text", words(9, "一号店 & 二号店", "新")),
        source = await deck.change(SUMMARY, "web-source", {
          id: "card",
          html: HTML,
          was: sha,
          value: "<p>新</p>",
        }),
        other = await deck.change(SUMMARY, "web-text", {
          ...words(0, "一号店 & 二号店", "新"),
          html: "../../etc/x.html",
        });
      for (const { status, body } of [text, gone, source, other])
        expect([status, body.error]).toEqual([409, expect.stringContaining("在外面改过了，没写")]);
      expect(deck.text(HTML)).toBe(outside);
      const gbk = Buffer.from([0x3c, 0x70, 0x3e, 0xd6, 0xd0]);
      put(deck.dir, HTML, gbk);
      const old = await deck.change(SUMMARY, "web-text", words(0, "中", "新"));
      expect([old.status, old.body.error]).toEqual([409, expect.stringContaining("不是 UTF-8")]);
      expect(readFileSync(join(deck.dir, HTML)).equals(gbk)).toBe(true);
    }, withCard()));

  test("先改两处，再单撤前一处：后一处还在，也还能撤", () =>
    Service.use(async deck => {
      const first = await deck.change(
          SUMMARY,
          "web-text",
          words(0, "一号店 & 二号店", "长长长长长长长的店名"),
        ),
        second = await deck.change(SUMMARY, "web-text", words(1, "十二月", "一月"));
      await deck.post("/api/undo", { id: first.body.change.id });
      expect(deck.text(HTML)).toBe(CARD.replace("十二月", "一月"));
      await deck.post("/api/undo", { id: second.body.change.id });
      expect(deck.text(HTML)).toBe(CARD);
    }, withCard()));

  test("改完又在外面改过：撤销不动文件，说清楚", () =>
    Service.use(async deck => {
      const { body } = await deck.change(SUMMARY, "web-text", words(1, "十二月", "一月"));
      put(deck.dir, HTML, "<p>别处整份换了</p>");
      const undone = await deck.post("/api/undo", { id: body.change.id });
      expect([undone.status, undone.body.error]).toEqual([
        409,
        expect.stringContaining("在这之后又改过了，撤销不了"),
      ]);
      expect(deck.text(HTML)).toBe("<p>别处整份换了</p>");
    }, withCard()));

  test("改完自动重截静止图", async () => {
    const was = process.env.CHROME;
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
    try {
      await Service.use(async deck => {
        const stills = async () => {
          await deck.call("GET", `/api/page?file=${encodeURIComponent(SUMMARY)}`);
          return readdirSync(folderOf(deck.dir)).filter(name => name.endsWith(".png"));
        };
        const before = await stills();
        await deck.change(SUMMARY, "web-text", words(1, "十二月", "一月"));
        const after = await stills();
        expect([before.length, after.length, after[0] === before[0]]).toEqual([1, 1, false]);
      }, withCard());
    } finally {
      if (was === undefined) delete process.env.CHROME;
      else process.env.CHROME = was;
    }
  });

  test("没保存的改动只在预览里，文件不动", () =>
    Service.use(async deck => {
      const { body } = await deck.post("/api/preview", {
        file: SUMMARY,
        ops: [
          { op: "web-text", lang: "zh", ...words(1, "十二月", "一月") },
          { op: "web-text", lang: "zh", ...words(1, "一月", "二月") },
        ],
      });
      expect([body.failed, body.web[HTML].includes("二月")]).toEqual([null, true]);
      expect(deck.text(HTML)).toBe(CARD);
    }, withCard()));
});
