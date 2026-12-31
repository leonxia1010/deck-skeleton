import { afterAll, describe, expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { folderOf } from "../../src/forge/stills.ts";
import { edited, textsOf } from "../../src/forge/webline.ts";
import { linesIn, withLine } from "../../src/forge/webtext.ts";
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
const words = (html: string, at: number, ...value: string[]) => ({
  id: "card",
  html: HTML,
  at,
  seen: textsOf(linesIn(html)),
  value,
});
const write = async (deck: Service, at: number, ...value: string[]) => {
  const { status, body } = await deck.change(
    SUMMARY,
    "web-text",
    words(deck.text(HTML), at, ...value),
  );
  expect([status, body.error]).toEqual([200, undefined]);
  return body.change.id as string;
};
const rewriteAll = async (deck: Service, value: string) => {
  const { sha } = await loaded(deck),
    { status, body } = await deck.change(SUMMARY, "web-source", {
      id: "card",
      html: HTML,
      was: sha,
      value,
    });
  expect([status, body.error]).toEqual([200, undefined]);
  return body.change.id as string;
};
const loaded = async (deck: Service) =>
  (await deck.call("GET", `/api/webs?raw&file=${encodeURIComponent(HTML)}`)).body;
const labels = async (deck: Service) => (await deck.call("GET", "/api/changes")).body;

const FIXTURES: Record<string, [html: string, lines: string[][]]> = {
  "转义过的字": [
    "<p>&nbsp; A&amp;B &lt;1&gt; &#20013; &nbsp;</p>\n<p>&nbsp;</p>",
    [["A&B <1> 中"]],
  ],
  "注释两边是一句": ["<p>前<!-- 不是字 -->后</p>", [["前", "后"]]],
  "pre 里的空行": ["<pre>\n  一\n    二  \n</pre>", [["一\n    二"]]],
  "svg 里的字": [
    '<svg><title>名</title><text x="1"> 图里 </text><title/><text>还<tspan>有</tspan></text></svg>',
    [["图里"], ["还"], ["有"]],
  ],
  "夹着标签的一句": ["<p> 一共 <b>1,280</b> 人 </p>", [["一共 ", "1,280", " 人"]]],
  "换行、图片、别的块断句": [
    "<p>甲<br>乙<img alt='<b>'>丙</p>丁<div>戊</p>己",
    [["甲"], ["乙"], ["丙"], ["丁"], ["戊"], ["己"]],
  ],
  "属性里的尖括号不算标签": [`<p>甲<b title="</p>">乙</b></p>`, [["甲", "乙"]]],
  "不是字的地方": [
    "<title>题</title><style>a{}</style><script>if (a < b) '<p>x</p>'</script><noscript><p>无</p></noscript><template><i>模</i></template>尾<svg><![CDATA[藏]]></svg>",
    [["尾"]],
  ],
  "标签外面、大于小于号、表情": [
    "\uFEFF开头\r\n<p title='属性'>1 < 2 😀</p\n>",
    [["开头"], ["1 < 2 😀"]],
  ],
};

function dice(seed: number) {
  let now = seed;
  const roll = (sides: number) => {
    now = (Math.imul(now, 1103515245) + 12345) >>> 0;
    return (now >>> 16) % sides;
  };
  return { roll, pick: <T>(from: readonly T[]): T => from[roll(from.length)]! };
}

describe("网页里的字", () => {
  for (const [name, [html, lines]] of Object.entries(FIXTURES))
    test(`${name}：读得出，改一段别处一个字节不动`, () => {
      expect(textsOf(linesIn(html))).toEqual(lines);
      lines.forEach((line, at) => {
        expect(withLine(html, at, line)).toBe(html);
        line.forEach((_, k) => {
          const changed = withLine(html, at, line.with(k, "@@")),
            [head, tail] = changed.split("@@") as [string, string];
          expect([html.startsWith(head), html.endsWith(tail)]).toEqual([true, true]);
          expect(textsOf(linesIn(changed))).toEqual(lines.with(at, line.with(k, "@@")));
        });
      });
    });

  test("哪几段自带样式：只算这一句里面的标签，包在整句外面的不算；两段中间单独的空格记下来", () => {
    expect(linesIn("<span class=card><p>一共 <b>12</b> <i>家</i></p></span>")).toEqual([
      [
        { text: "一共 ", styled: false, gap: false },
        { text: "12", styled: true, gap: false },
        { text: "家", styled: true, gap: true },
      ],
    ]);
    expect(linesIn("<span class=card><p>字</p></span>")).toEqual([
      [{ text: "字", styled: false, gap: false }],
    ]);
  });

  test("清空一段：标签留着，这一段不再列出来；整句清空，这一句就没了", () => {
    const html = "<p>一共 <b>12</b> 家</p><p>尾</p>",
      emptied = withLine(html, 0, ["一共 ", "", " 家"]);
    expect([emptied, textsOf(linesIn(emptied))]).toEqual([
      "<p>一共 <b></b> 家</p><p>尾</p>",
      [["一共 ", " 家"], ["尾"]],
    ]);
    expect(textsOf(linesIn(withLine(html, 0, ["", " ", ""])))).toEqual([["尾"]]);
  });

  test("打进去的标签当字，不当标签", () => {
    const typed = "<b>x</b><script>alert(1)</script> &amp;",
      html = withLine("<p> 旧 </p>", 0, [typed]);
    expect(html).toBe(
      "<p> &lt;b&gt;x&lt;/b&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; </p>",
    );
    expect(textsOf(linesIn(html))).toEqual([[typed]]);
  });

  test("前面的转义没写分号：打的第一个字不会被它吞掉", () => {
    for (const before of ["&#160", "&#xA0", "&nbsp"])
      for (const typed of ["5 元", "bc", ";", "#1", "元"])
        expect(textsOf(linesIn(withLine(`<p>${before}一</p>`, 0, [typed])))).toEqual([[typed]]);
  });

  test("随机的网页改成随机的字：读回来就是面板算的那样，没改的地方一个字节不动", () => {
    const bits =
        "<b>|</b>|<i class='x>y'>|</i>|<p>|</p>|<br>|<span>|</span>|<!-- 注 -->|<div>|</div>|<wbr>|一共 | 12 | |\r\n  |&nbsp;|&nbsp|&#160|&amp;|&lt;b&gt;|5|x;|a < b|&|<script>1</script>|<svg><title>名</title></svg>|\uFEFF|😀".split(
          "|",
        ),
      typings = "||| |\n|5|x|;|#|新 | 新| 两\r\n行 |<b>&amp;|&|\u00a0a".split("|");
    let tried = 0;
    for (let seed = 1; seed <= 4000; seed++) {
      const { roll, pick } = dice(seed),
        html = Array.from({ length: 1 + roll(14) }, () => pick(bits)).join(""),
        lines = linesIn(html);
      if (!lines.length) continue;
      const at = roll(lines.length),
        own = textsOf(lines)[at]!,
        typed = own.map(text => (roll(2) ? text : pick(typings))),
        after = withLine(html, at, typed);
      expect({ html, typed, lines: linesIn(after) }).toEqual({
        html,
        typed,
        lines: edited(lines, at, typed),
      });
      const around = withLine(
        html,
        at,
        own.map((text, k) => (typed[k] === text ? text : "@@")),
      ).split("@@");
      let from = 0;
      for (const kept of around) {
        const found = after.indexOf(kept, from);
        expect({ html, typed, kept, found: found >= 0 }).toEqual({
          html,
          typed,
          kept,
          found: true,
        });
        from = found + kept.length;
      }
      expect([after.startsWith(around[0]!), after.endsWith(around.at(-1)!)]).toEqual([true, true]);
      tried++;
    }
    expect(tried).toBeGreaterThan(2000);
  });
});

describe("在编辑页改网页块", () => {
  test("改一处字：文件里只有这处变，历史里写明，撤销换回来，重做再换上", () =>
    Service.use(async deck => {
      const { status, body } = await deck.change(
        SUMMARY,
        "web-text",
        words(CARD, 0, "三号店 <b>新</b>"),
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
      const text = await deck.change(SUMMARY, "web-text", words(CARD, 0, "新")),
        source = await deck.change(SUMMARY, "web-source", {
          id: "card",
          html: HTML,
          was: sha,
          value: "<p>新</p>",
        }),
        other = await deck.change(SUMMARY, "web-text", {
          ...words(CARD, 0, "新"),
          html: "../../etc/x.html",
        });
      for (const { status, body } of [text, source, other])
        expect([status, body.error]).toEqual([409, expect.stringContaining("在外面改过了，没写")]);
      expect(deck.text(HTML)).toBe(outside);
      const gbk = Buffer.from([0x3c, 0x70, 0x3e, 0xd6, 0xd0]);
      put(deck.dir, HTML, gbk);
      const old = await deck.change(SUMMARY, "web-text", words("<p>中</p>", 0, "新"));
      expect([old.status, old.body.error]).toEqual([409, expect.stringContaining("不是 UTF-8")]);
      expect(readFileSync(join(deck.dir, HTML)).equals(gbk)).toBe(true);
    }, withCard()));

  test("请求写得不对：说清楚要写什么，不写文件", () =>
    Service.use(async deck => {
      for (const [wrong, says] of [
        [{ at: 9 }, "at 要写第几句"],
        [{ at: "0" }, "at 要写第几句"],
        [{ value: "新" }, "value 要写改成什么"],
        [{ value: ["新", "的"] }, "value 要写改成什么"],
        [{ seen: ["一号店 & 二号店"] }, "改字要写 seen"],
      ] as const) {
        const { status, body } = await deck.change(SUMMARY, "web-text", {
          ...words(CARD, 0, "新"),
          ...wrong,
        });
        expect([status, body.error]).toEqual([400, expect.stringContaining(says)]);
      }
      expect(deck.text(HTML)).toBe(CARD);
    }, withCard()));

  const SENTENCE = `<p>一共 <b class="n">1,280</b> 人</p>`;
  test("一句三段一次改两段：标签和没改的那段原样，历史里是读得懂的字，撤销换回来", () =>
    Service.use(async deck => {
      const id = await write(deck, 0, "总共 ", "9 <千>", " 人");
      expect(deck.text(HTML)).toBe(`<p>总共 <b class="n">9 &lt;千&gt;</b> 人</p>`);
      const said = JSON.stringify(await labels(deck));
      expect([said.includes("总共 9 <千>"), said.includes("class=")]).toEqual([true, false]);
      await deck.post("/api/undo", { id });
      expect(deck.text(HTML)).toBe(SENTENCE);
    }, withCard(SENTENCE)));

  test("外面插了一行、同一个位置还是同样的字：不写，免得改错地方", () =>
    Service.use(async deck => {
      const seen = deck.text(HTML),
        outside = "<ul><li>5</li><li>10</li><li>10</li><li>20</li></ul>";
      put(deck.dir, HTML, outside);
      const { status, body } = await deck.change(SUMMARY, "web-text", words(seen, 1, "99"));
      expect([status, body.error]).toEqual([
        409,
        `${HTML} 在外面改过了，没写。等页面换上新内容再改`,
      ]);
      expect(deck.text(HTML)).toBe(outside);
    }, withCard("<ul><li>10</li><li>10</li><li>20</li></ul>")));

  test("这份 HTML 是指向另一份的链接：改字、改源码、撤销都不写，链接还是链接", () =>
    Service.use(async deck => {
      const real = "assets/web/real.html",
        path = join(deck.dir, HTML),
        id = await write(deck, 1, "一月"),
        after = deck.text(HTML);
      put(deck.dir, real, after);
      rmSync(path);
      symlinkSync("real.html", path);
      const { sha } = await loaded(deck),
        said = `${HTML} 是指向另一份文件的链接，在这里改不了。去改它指向的那一份`;
      for (const { status, body } of [
        await deck.change(SUMMARY, "web-text", words(after, 0, "新")),
        await deck.change(SUMMARY, "web-source", {
          id: "card",
          html: HTML,
          was: sha,
          value: "<p>新</p>",
        }),
        await deck.post("/api/undo", { id }),
      ])
        expect([status, body.error]).toEqual([409, said]);
      expect([lstatSync(path).isSymbolicLink(), deck.text(real)]).toEqual([true, after]);
    }, withCard()));

  test("先改两处，再单撤前一处：后一处还在，也还能撤；撤掉的那处能重做", () =>
    Service.use(async deck => {
      const first = await write(deck, 0, "长长长长长长长的店名"),
        both = await write(deck, 1, "一月").then(second => ({ second, html: deck.text(HTML) }));
      await deck.post("/api/undo", { id: first });
      expect(deck.text(HTML)).toBe(CARD.replace("十二月", "一月"));
      await deck.post("/api/redo", {});
      expect(deck.text(HTML)).toBe(both.html);
      await deck.post("/api/undo", { id: first });
      await deck.post("/api/undo", { id: both.second });
      expect(deck.text(HTML)).toBe(CARD);
    }, withCard()));

  const chains: Record<
    string,
    [
      from: string,
      first: (deck: Service) => Promise<string>,
      then: (deck: Service) => Promise<string>,
    ]
  > = {
    "源码改了又改": [
      "<style>p{width:100px}</style><p>字</p>",
      deck => rewriteAll(deck, "<style>p{width:200px}</style><p>字</p>"),
      deck => rewriteAll(deck, "<style>p{width:250px}</style><p>字</p>"),
    ],
    "面板清空了字，再到源码里写上新的": [
      "<p>旧字</p>",
      deck => write(deck, 0, ""),
      deck => rewriteAll(deck, "<p>新字</p>"),
    ],
    "先改源码，再在面板里改别处的字": [
      "<p>甲</p><p>乙</p>",
      deck => rewriteAll(deck, "<p>甲甲</p><p>乙</p>"),
      deck => write(deck, 1, "丙"),
    ],
  };
  for (const [name, [from, first, then]] of Object.entries(chains))
    test(`${name}：不能只撤前一条，历史里也标明撤不了；从后往前撤、再重做都对`, () =>
      Service.use(async deck => {
        const one = await first(deck),
          middle = deck.text(HTML),
          two = await then(deck),
          last = deck.text(HTML);
        const alone = await deck.post("/api/undo", { id: one });
        expect([alone.status, alone.body.error, deck.text(HTML)]).toEqual([
          409,
          `${HTML} 改过源码，要从最近的一条往回撤销。先撤销这一条后面的那几条`,
          last,
        ]);
        const { gone } = await labels(deck);
        expect([gone.includes(one), gone.includes(two)]).toEqual([true, false]);
        const steps: [string, string][] = [
          ["undo", middle],
          ["undo", from],
          ["redo", middle],
          ["redo", last],
        ];
        for (const [step, html] of steps) {
          expect((await deck.post(`/api/${step}`, {})).status).toBe(200);
          expect(deck.text(HTML)).toBe(html);
        }
      }, withCard(from)));

  test("改完又在外面改过：撤销不动文件，说清楚", () =>
    Service.use(async deck => {
      const id = await write(deck, 1, "一月");
      put(deck.dir, HTML, "<p>别处整份换了</p>");
      const undone = await deck.post("/api/undo", { id });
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
        await write(deck, 1, "一月");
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
          { op: "web-text", lang: "zh", ...words(CARD, 1, "一月") },
          { op: "web-text", lang: "zh", ...words(CARD.replace("十二月", "一月"), 1, "二月") },
        ],
      });
      expect([body.failed, body.web[HTML].includes("二月")]).toEqual([null, true]);
      expect(deck.text(HTML)).toBe(CARD);
    }, withCard()));
});
