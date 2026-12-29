import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isElement, marks, Section, stamp, tree, walk, type Element } from "../src/deck/html.ts";
import { at, norm } from "../src/deck/text.ts";
import { expectedFromPython, snapshot, type Snapshot } from "../scripts/parser-snapshot.ts";
import { PINNED_RANDOM, randomPages } from "../scripts/random-html.ts";
import { CASES } from "./parser-cases.ts";

const root = join(import.meta.dir, "..");
const pinned = JSON.parse(
  readFileSync(join(import.meta.dir, "parser-expected.json"), "utf8"),
) as Snapshot[];

const elements = (src: string) => [...walk(tree(src))];
const only = (src: string, tag: string) => elements(src).find(n => n.tag === tag)!;
const span = (n: Element) => [n.start, n.openEnd, n.closeStart, n.end];

describe("和 Python 3.12 的 htmltree、_Marks 给出一样的结果", () => {
  const texts = [
    ...Object.entries(CASES),
    ...randomPages(PINNED_RANDOM.count, PINNED_RANDOM.seed).map(
      (t, k) => [`随机 #${k}`, t] as const,
    ),
  ];
  test("钉住的例子和 Python 当时给的结果条数一样", () => expect(pinned.length).toBe(texts.length));
  texts.forEach(([name, text], k) =>
    test(name, () => expect(snapshot(text)).toEqual(expectedFromPython(pinned[k]!))),
  );
});

describe("位置", () => {
  test("按 JS 字符串的单位数，表情符号占两个", () => {
    expect(span(only("<p>😀</p>", "p"))).toEqual([0, 3, 5, 9]);
  });

  test("仓库里每一页的每个元素，开标签和闭标签都落在源文件对应的字上", () => {
    const pages = ["tests/fixtures", "skill/template"].flatMap(dir =>
      [...new Bun.Glob("**/*.html").scanSync({ cwd: join(root, dir) })].map(f =>
        readFileSync(join(root, dir, f), "utf8"),
      ),
    );
    expect(pages.length).toBeGreaterThan(5);
    for (const src of pages) {
      for (const n of elements(src)) {
        expect(src.slice(n.start, n.openEnd)).toBe(n.raw);
        if (n.end > n.closeStart)
          expect(src.slice(n.closeStart, n.end).toLowerCase()).toStartWith(`</${n.tag}`);
      }
    }
  });

  test("没写结束标签的元素，闭标签开始和结束都在下一个兄弟开始的地方", () => {
    const [first, second] = elements("<ul><li>一<li>二</ul>").filter(n => n.tag === "li");
    expect(span(first!)).toEqual([4, 8, 9, 9]);
    expect(span(second!)).toEqual([9, 13, 14, 14]);
  });

  test("段落碰到块元素就算结束，后面多出来的 </p> 不理", () => {
    const src = "<p>a<div>b</div></p>";
    expect(span(only(src, "p"))).toEqual([0, 3, 4, 4]);
    expect(
      tree(src)
        .children.filter(isElement)
        .map(n => n.tag),
    ).toEqual(["p", "div"]);
  });
});

describe("字", () => {
  test("实体照 Python 的规矩转：缺分号的老实体、最长前缀、Windows-1252 区和非法码点", () => {
    const text = (src: string) => only(`<p>${src}</p>`, "p").children.join("");
    expect(text("&amp; &amp &notit; &notin; &#x80; &#1;x &#xD800; &#65")).toBe(
      "& & ¬it; ∉ € x \ufffd A",
    );
  });

  test("属性值里的实体也转", () => {
    expect(only(`<a href="?a=1&amp;b=2" title='&lt;'>x</a>`, "a").attrs).toEqual([
      ["href", "?a=1&b=2"],
      ["title", "<"],
    ]);
  });

  test("脚本和样式里的字原样留着，不当标签读", () => {
    const script = only("<script>if (a<b) {}</div></script><p>x</p>", "script");
    expect(script.children).toEqual(["if (a<b) {}</div>"]);
  });

  test("空白压缩只认空格、制表、换行、回车、换页", () => {
    expect(norm("  a \n\t b\u3000c  ")).toBe("a b\u3000c");
  });
});

describe("改字定位", () => {
  test("讲稿不编号，编号跳过它", () => {
    const sec = new Section(
      `<section><h1>标题</h1><aside class="notes"><p>讲稿</p></aside><p>正文</p></section>`,
    );
    expect(sec.els.map(n => n.tag)).toEqual(["h1", "p"]);
    expect(sec.notes().map(n => n.tag)).toEqual(["aside"]);
  });

  test("前后文各截 30 个单位，和浏览器 edit.js 的 slice 一样", () => {
    const sec = new Section(
      `<section><p>${"😀".repeat(20)}</p><b>中</b><p>${"字".repeat(40)}</p></section>`,
    );
    const k = sec.els.findIndex(n => n.tag === "b");
    expect(at(sec, k)).toEqual({
      e: k,
      tag: "b",
      text: "中",
      before: "😀".repeat(15),
      after: "字".repeat(30),
    });
  });

  test("盖章：每个元素加编号，能改字的再加 data-t", () => {
    expect(stamp(`<section><div><p>a</p><br/></div></section>`)).toBe(
      `<section><div data-e="0"><p data-e="1" data-t>a</p><br data-e="2"/></div></section>`,
    );
  });
});

describe("版本标记", () => {
  test("找出标了 data-for 的元素，到它自己的结束标签为止", () => {
    const src = `<div><p data-for="internal">a</p><img data-for="external" src=x></div>`;
    expect(marks(src)).toEqual({
      found: [
        { start: 5, end: 33, tagEnd: 28, value: "internal", tag: "p" },
        { start: 33, end: 64, tagEnd: 64, value: "external", tag: "img" },
      ],
      unclosed: [],
    });
  });

  test("标了 data-for 却没写结束标签的，报出来", () => {
    expect(marks(`<div><p data-for="internal">a</div><span data-for="x">`).unclosed).toEqual([
      "p",
      "span",
    ]);
  });
});

test("Python 会崩的坏标记段，这里也报错", () => {
  expect(() => tree("<p><![x </p>")).toThrow();
});
