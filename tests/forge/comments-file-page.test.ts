import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtConfig, cleanUp, hasChrome, tempDir, until } from "../harness.ts";
import type { Tab } from "./desk.ts";
import { Desk } from "./desks.ts";
import { deck, GIVEN, put, refs, TITLE } from "./parcels.ts";
import { receiving } from "./receiving.ts";
import type { Block } from "./service.ts";
import { midReload } from "./ui.ts";

const FILE = `${TITLE}-写批注.html`,
  js = JSON.stringify;
const CATCH = `(() => {
  const real = URL.createObjectURL.bind(URL), blobs = new Map();
  window.sent = [];
  URL.createObjectURL = blob => { const url = real(blob); blobs.set(url, blob); return url; };
  HTMLAnchorElement.prototype.click = function () { if (this.download) blobs.get(this.href).text().then(text => window.sent.push({ name: this.download, text })); };
})()`;

afterAll(cleanUp);

const said = (id: string, minute: number, text: string, more: Block = {}): Block => ({
  id,
  kind: "page",
  lang: "zh",
  quote: "",
  msgs: [{ by: "王总", ts: new Date(Date.UTC(2026, 11, 29, 2, minute)).toISOString(), text }],
  to: "people",
  ...more,
});
const FIVE = {
  v: 2,
  deck: "",
  pages: {
    summary: {
      marks: [
        said("m1", 1, "标题短一点", {
          kind: "el",
          at: { e: "title", tag: "div", text: "2027 年开 12 家店，重心放在华东" },
          quote: "2027 年开 12 家店，重心放在华东",
        }),
        said("m2", 2, "数对吗"),
      ],
    },
    next: { marks: [said("m3", 3, "加一行联系人"), said("m4", 4, "日期错了")] },
  },
  all: [said("m5", 5, "整体很好", { kind: "deck" })],
  choices: {},
};

describe.skipIf(!hasChrome())("给只有浏览器的人，收他发回来的（真浏览器）", () => {
  let tab: Tab;
  const { site, bar, says, picks, still } = receiving(opened => (tab = opened));

  const dialog = async () => {
    await tab.ui.command("export-review");
    return until("面板开了", () => tab.ui.exportDialog());
  };
  const exports = async () => {
    await tab.ui.command("export-go");
    return until("导出完", async () => {
      const lines = await tab.ui.exportEnd();
      return lines.length > 0 && lines;
    });
  };
  const reads = (li: Desk) => (path: string) =>
    path === "/reader"
      ? new Response(readFileSync(join(li.dir, FILE)), {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        })
      : null;

  test("菜单里导出：和「导出网页」同一个面板，版本默认是对外的，能换；带讲稿时说对方看得到讲稿；出来的文件写着是谁导出的", () =>
    site(async ({ li }) => {
      await tab.run(`document.querySelector('#fe [data-cmd=menu-export]').click()`);
      expect((await tab.ui.menuWords()).map(row => row.replace(/ [⌘⇧].*$/, ""))).toEqual([
        "导出 PPTX",
        "导出 PDF",
        "导出网页",
        "导出能写批注的网页",
        "-",
        "打包给同事",
        "-",
        "打印，或存成 PDF",
      ]);
      await tab.run(`document.querySelector('#fe [data-cmd=menu-export]').click()`);
      const versions = () =>
        tab.run(
          `(menu => menu && [menu.value, [...menu.options].map(one => one.textContent)])(document.querySelector('#fe-modal.open .fe-fact select'))`,
        );
      expect(await tab.run(`window.DECK.version()`), "页面上看着的是对内版").toBe("internal");
      expect(await dialog()).toMatchObject({
        title: "导出能写批注的网页",
        notes: true,
        said: [],
        go: "导出",
      });
      expect(await versions()).toEqual(["external", ["对内", "对外"]]);
      const HOW = "发给对方，用浏览器打开就能写批注。发回来的文件，在「⋯」里点「收稿」收";
      expect(await exports()).toEqual([FILE, HOW, "在访达里显示"]);
      const { review } = builtConfig(readFileSync(join(li.dir, FILE), "utf8"));
      expect(review.by).toBe("小李");
      expect(refs(li.dir)).toContain(GIVEN + review.base);

      await dialog();
      await tab.run(
        `(menu => { menu.value = "internal"; menu.dispatchEvent(new Event("change")); })(document.querySelector('#fe-modal.open .fe-fact select'))`,
      );
      expect(await tab.ui.exportDialog()).toMatchObject({ notes: false, said: [] });
      const ours = `${TITLE}-internal-写批注.html`;
      expect(await exports()).toEqual([
        ours,
        HOW,
        `${ours} 里带着讲稿，对方按 N 就能看到。不想让对方看讲稿，就用不带讲稿的。这一份带着只给对内看的内容，不要发给客户`,
        "在访达里显示",
      ]);

      await tab.retype("summary", "title", "还没保存的");
      await dialog();
      await tab.ui.command("export-notes");
      expect(await tab.ui.exportDialog()).toMatchObject({
        said: [
          "讲稿也在文件里，对方按 N 就能看到。不想让对方看讲稿，就用不带讲稿的",
          "有 1 处没保存",
        ],
        go: "保存并导出",
      });
      const name = `${TITLE}-with-notes-写批注.html`;
      expect(await exports()).toEqual([
        name,
        HOW,
        `${name} 里带着讲稿，对方按 N 就能看到。不想让对方看讲稿，就用不带讲稿的`,
        "在访达里显示",
      ]);
      expect(readFileSync(join(li.dir, name), "utf8")).toContain("还没保存的");
    }));

  test("读者存下来的文件，用「收稿」收：说几条、在哪几页，「去看」翻到第一处，每一串在它的页上、都在留言里；再收一次没有新的", () => {
    const li = new Desk(deck(), "小李");
    li.does("build", "--review", "--by", "小李");
    const { base } = builtConfig(readFileSync(join(li.dir, FILE), "utf8")).review;
    return site(
      async ({ url }) => {
        await tab.run(
          `localStorage.setItem(${js(`deck-review:${base}`)}, ${js(js(FIVE))}), localStorage.setItem("deck-editor-name", "王总"), window.oldPage = true, location.href = ${js(`${url}reader`)}`,
        );
        await until("读者的网页开好", () =>
          tab
            .run(
              `!window.oldPage && !!window.DECK?.review && !!document.querySelector('#fe-banner .fe-main')`,
            )
            .catch(midReload),
        );
        await tab.run(`${CATCH}, document.querySelector('#fe-banner .fe-main').click()`);
        await tab.run(
          `[...document.querySelectorAll('#fe-modal .fe-foot button')].find(b => b.textContent === '存成文件').click()`,
        );
        const saved = (await until("存了文件", () => tab.run(`window.sent[0]`))) as {
          name: string;
          text: string;
        };
        expect(saved.name).toBe(`${TITLE}-王总的批注.deck`);
        writeFileSync(join(li.dir, saved.name), saved.text);
        await tab.run(
          `localStorage.removeItem(${js(`deck-review:${base}`)}), localStorage.setItem("deck-editor-name", "小李")`,
        );
        await tab.visit(url);

        const before = li.sources();
        await picks(join(li.dir, saved.name));
        const notice = await says("收到王总的 5 条批注，在第 2、5 页");
        expect(notice).toBe("收到王总的 5 条批注，在第 2、5 页去看");
        expect(await bar(), "没有页要收，不进对比").toEqual([]);
        await tab.run(`document.querySelector('#toast .fe-way').click()`);
        const cards = () =>
          tab.run(
            `[...document.querySelectorAll('#rv .fe-cc')].map(n => [n.querySelector('em').textContent, n.querySelector('b').textContent, n.querySelector('.fe-cc-text').textContent].join('｜')).sort()`,
          ) as Promise<string[]>;
        await until("五串都列出来", async () => (await cards()).length === 5);
        expect(
          await tab.run(
            `[document.querySelector('.fe-tab.on').dataset.tab, window.DECK.current().name]`,
          ),
        ).toEqual(["people", "summary"]);
        expect(await cards()).toEqual(
          [
            "｜王总｜整体很好",
            "第 2 页｜王总｜数对吗",
            "第 2 页｜王总｜标题短一点",
            "第 5 页｜王总｜加一行联系人",
            "第 5 页｜王总｜日期错了",
          ].sort(),
        );
        expect(await tab.run(`document.querySelectorAll('.fe-pins .fe-pin').length`)).toBe(2);
        expect(li.sources()).toEqual(before);

        await still(li, "再收一次", async () => {
          await picks(join(li.dir, saved.name));
          expect(await says("王总发回的文件里没有新的批注")).toBe("王总发回的文件里没有新的批注");
        });
        await tab.speak("en");
        await picks(join(li.dir, saved.name));
        await says("Nothing new in the file from 王总");
      },
      { li, wang: li, chen: li },
      reads(li),
    );
  });

  test("写在别的稿子的网页上的批注：说收不了和去哪儿收，什么都没写", () =>
    site(async ({ li }) => {
      const other = new Desk(deck(), "小张");
      other.does("build", "--review", "--by", "小张");
      const { base, title, skeleton, by } = builtConfig(
          readFileSync(join(other.dir, FILE), "utf8"),
        ).review,
        file = join(tempDir("forge-comments-file-"), "王总的批注.deck");
      writeFileSync(
        file,
        js({
          header: {
            v: 1,
            kind: "comments",
            ts: new Date().toISOString(),
            by: "王总",
            title,
            skeleton,
            base,
            baseBy: by,
            after: [],
          },
          tree: {},
          comments: FIVE,
        }),
      );
      await still(li, "别的稿子的批注", async () => {
        await picks(file);
        await says(
          "这些批注不是写在这份稿子导出的网页上的，没收。在当初导出那个网页的那份稿子里收",
        );
      });
    }));

  const toPeople = async () => {
    await tab.ui.openPanel("comments");
    await tab.run(`document.querySelector('.fe-tab[data-tab=people]')?.click()`);
  };
  test("很长的一条：先写开头，点「看后面的」接着往下写，点到底就没有这个钮了；回复也一样", () => {
    const li = new Desk(deck(), "小李"),
      long = (name: string) => `${name}开头${"字".repeat(15_000)}${name}结尾`,
      first = said("m1", 1, long("批注"));
    (first.msgs as Block[]).push({
      by: "小李",
      ts: "2026-12-29T02:09:00.000Z",
      text: long("回复"),
    });
    put(
      li.dir,
      "review/comments.json",
      js({ v: 2, deck: "", all: [], choices: {}, pages: { cover: { marks: [first] } } }),
    );
    return site(
      async () => {
        await toPeople();
        const texts = () =>
          tab.run(
            `[...document.querySelectorAll('#rv .fe-cc-text, #rv .fe-said-text')].map(n => [n.textContent.slice(0, 4), n.textContent.slice(-4), n.textContent.length])`,
          ) as Promise<[string, string, number][]>;
        const more = () =>
          tab.run(
            `(n => (n[0]?.click(), n.length))([...document.querySelectorAll('#rv button')].filter(n => n.textContent === '看后面的'))`,
          ) as Promise<number>;
        await until("留言列出来", async () => (await texts()).length === 1);
        const [[start, end, size]] = (await texts()) as [[string, string, number]];
        expect([start, end, size < 15_000]).toEqual(["批注开头", "字字字…", true]);
        await tab.run(`document.querySelector('#rv .fe-cc-main').click()`);
        await until("回复也列出来", async () => (await texts()).length === 2);
        expect([await more(), await more(), await more()]).toEqual([2, 1, 0]);
        expect(await texts()).toEqual([
          ["批注开头", "批注结尾", long("批注").length],
          ["回复开头", "回复结尾", long("回复").length],
        ]);
      },
      { li, wang: li, chen: li },
    );
  }, 60_000);

  const LOST = "这个浏览器存不下批注，关掉页面就没了。写完马上复制出来";
  const writes = (text: string) =>
    tab.run(
      `(at => { at.value = ${js(text)}; at.dispatchEvent(new Event("input")); at.parentElement.querySelector(".fe-send").click(); })(document.querySelector('#rv .fe-whole'))`,
    );

  test("没开本地服务的稿子，浏览器不让存批注：条上和留言里都写着存不下，能一下全复制出来；存得下了，条上回到原来那一句", () => {
    const li = new Desk(deck(), "小李"),
      { out } = li.does("build"),
      html = readFileSync(join(li.dir, /已拼好 (\S+)：/.exec(out)![1]!), "utf8");
    return site(
      async ({ url }) => {
        const opens = async () => {
          await tab.run(`window.oldPage = true, location.href = ${js(`${url}alone/deck`)}`);
          await until("单独打开的稿子开好", () =>
            tab
              .run(`!window.oldPage && !!window.DECK?.shell && document.readyState === "complete"`)
              .catch(midReload),
          );
          await tab.run(
            `document.querySelector('#fe-bar [data-cmd=comment-panel-toggle]').click()`,
          );
        };
        const panel = () => tab.run(`document.querySelector('#rv').textContent`) as Promise<string>;
        await opens();
        await writes("存得下的");
        await until("存进浏览器", () =>
          tab.run(`(localStorage.getItem("deck-review:/alone/deck") ?? "").includes("存得下的")`),
        );
        const notice = () =>
          tab.run(
            `document.querySelector('#fe-banner.open')?.textContent ?? ""`,
          ) as Promise<string>;
        const started = await notice(),
          full = `Storage.prototype.setItem = () => { throw new DOMException('no room', 'QuotaExceededError'); }`;
        expect(started).toContain("没开本地服务");
        expect(`${started}${await panel()}`).not.toContain("存不下");
        await tab.run(
          `window.keeps = Storage.prototype.setItem, ${full}, Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } })`,
        );
        await writes("存不下的一条");
        await until("说了存不下", async () => (await notice()).startsWith(LOST));
        expect(await panel()).toContain(LOST);
        await writes("第二条");
        await until("第二条写上了", async () => (await panel()).includes("第二条"));
        await tab.run(
          `[...document.querySelectorAll('#fe-banner button')].find(n => n.textContent === "复制全部批注").click()`,
        );
        await until("两条都复制出来了", () =>
          tab.run(`["存不下的一条", "第二条"].every(text => (window.copied ?? "").includes(text))`),
        );
        expect(await notice(), "还存不下，就一直写着").toStartWith(LOST);
        await tab.run(`Storage.prototype.setItem = window.keeps`);
        await writes("又存得下了");
        await until("存得下了，条上回到原来那一句", async () => (await notice()) === started);
        expect(await panel()).not.toContain(LOST);
        await tab.run(full);
        await writes("又存不下了");
        await until("又说存不下", async () => (await notice()).startsWith(LOST));
        await tab.speak("en");
        expect(await panel()).toContain("This browser cannot keep your comments");
        await opens();
        await tab.run(`localStorage.removeItem("deck-review:/alone/deck")`);
        await tab.visit(url);
      },
      { li, wang: li, chen: li },
      path =>
        path === "/alone/deck"
          ? new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })
          : path.startsWith("/alone/")
            ? new Response("", { status: 404 })
            : null,
    );
  }, 60_000);

  test(
    "右栏先在中文页上打开，再翻到英文页：对整份稿子说一句、回复两个输入框的提示都换成英文，写了一半的字还在",
    () =>
      site(async () => {
        await toPeople();
        const hints = async () =>
          (
            (await tab.run(
              `[...document.querySelectorAll('#rv textarea')].map(n => [n.placeholder, n.parentElement.querySelector('.fe-send').title, n.value])`,
            )) as string[][]
          ).toSorted();
        await writes("整体很好");
        await until("写上了", () => tab.run(`!!document.querySelector('#rv .fe-cc')`));
        await tab.run(
          `document.querySelector('#rv .fe-cc.on') || document.querySelector('#rv .fe-cc-main').click()`,
        );
        await until("回复的框开了", async () => (await hints()).length === 2);
        await tab.run(
          `(at => { at.value = "写了一半"; at.dispatchEvent(new Event("input")); })(document.querySelector('#rv .fe-whole'))`,
        );
        expect(await hints()).toEqual([
          ["回复", "发出（回车）", ""],
          ["对整份稿子说一句", "发出（回车）", "写了一半"],
        ]);
        await tab.speak("en");
        await Bun.sleep(300);
        expect(await hints()).toEqual([
          ["About the whole deck", "Send (Enter)", "写了一半"],
          ["Reply", "Send (Enter)", ""],
        ]);
      }),
    60_000,
  );
});
