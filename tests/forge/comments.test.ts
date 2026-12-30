import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { plainMessage } from "../../src/deck/error.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, tempDir, until } from "../harness.ts";
import { run } from "./parcels.ts";
import { named, rewrite } from "./service.ts";

type Message = { text: string };
type Thread = {
  id: string;
  kind: string;
  msgs: Message[];
  at?: { e: string };
  variant?: number;
  resolved?: boolean;
};
type State = { v: number; all: Thread[]; pages: Record<string, { marks: Thread[] }> };
type Tab = {
  run: (js: string) => Promise<any>;
  comment: (id: string, text: string) => Promise<void>;
  reply: (first: string, text: string) => Promise<void>;
  remove: (first: string) => Promise<void>;
  seen: () => Promise<string[]>;
  toast: () => Promise<string>;
};
type Desk = {
  dir: string;
  stop: () => void;
  again: () => Promise<void>;
  state: () => State;
  tabs: Tab[];
};

const HELPERS = `(() => {
  const D = window.DECK;
  const enter = text => {
    const box = document.querySelector('.fe-cbox.open textarea') || document.querySelector('#rv .fe-cc.on textarea');
    box.value = text;
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  };
  const card = first => {
    if (!document.body.classList.contains('rv-open')) document.querySelector('#fe-bar [data-cmd=comment-panel-toggle]').click();
    const row = [...document.querySelectorAll('#rv .fe-cc')].find(row => row.textContent.includes(first));
    if (!row.classList.contains('on')) row.querySelector('.fe-cc-main').click();
  };
  window.C = {
    comment(id, text) {
      D.show(D.list('zh').findIndex(s => s.dataset.page === 'summary'), 'zh');
      D.shell.select(D.current().el.querySelector('.b[data-id="' + id + '"]:not([data-master])'));
      dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }));
      enter(text);
    },
    reply(first, text) { card(first); enter(text); },
    remove(first) {
      card(first);
      document.querySelector('#rv .fe-cc.on .fe-acts [title="更多"]').click();
      const button = () => document.querySelector('#fe-pop.open .fe-danger');
      button().click();
      button().click();
    },
    seen() {
      D.show(D.list('zh').findIndex(s => s.dataset.page === 'summary'), 'zh');
      return [...document.querySelectorAll('.fe-pins .fe-pin')].map(pin => pin.title).sort();
    },
  };
})()`;

describe.skipIf(!hasChrome())("forge 版的批注：几个标签同时写、旧批注（真浏览器）", () => {
  let chrome: Chrome;
  beforeAll(() => {
    chrome = Chrome.open(tempDir("forge-comments-chrome-"));
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  async function openTab(url: string): Promise<Tab> {
    const session = await openPage(chrome);
    const run = (js: string) => evaluate(chrome, session, js);
    await chrome.call("Page.navigate", { url }, session);
    await until("网页拿到改稿状态", () =>
      run(`!!window.DECK && !!window.DECK.ed && document.body.classList.contains('sh')`),
    );
    await run(HELPERS);
    return {
      run,
      comment: (id, text) => run(`C.comment(${JSON.stringify(id)}, ${JSON.stringify(text)})`),
      reply: (first, text) => run(`C.reply(${JSON.stringify(first)}, ${JSON.stringify(text)})`),
      remove: first => run(`C.remove(${JSON.stringify(first)})`),
      seen: () => run(`C.seen()`),
      toast: () =>
        run(
          `(t => t && t.classList.contains('open') ? t.textContent : '')(document.getElementById('toast'))`,
        ),
    };
  }

  async function withTabs(
    count: number,
    body: (desk: Desk) => Promise<void>,
    old?: object,
  ): Promise<void> {
    const dir = tempDir("forge-comments-"),
      file = join(dir, "review", "comments.json");
    copyDemo(dir);
    if (old) {
      mkdirSync(join(dir, "review"), { recursive: true });
      writeFileSync(file, JSON.stringify(old));
    }
    const pages = async (): Promise<string[]> =>
      (await chrome.call("Target.getTargets")).targetInfos
        .filter((t: { type: string }) => t.type === "page")
        .map((t: { targetId: string }) => t.targetId);
    const serve = async (port: number) => {
      const service = new ForgeService(dir);
      await service.start();
      return Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch: req => service.handle(req, "127.0.0.1"),
        error: e => new Response(plainMessage(e) ?? "出错了", { status: 500 }),
      });
    };
    const had = await pages();
    let server = await serve(0);
    const port = server.port!;
    try {
      const tabs: Tab[] = [];
      for (let k = 0; k < count; k++) tabs.push(await openTab(`http://127.0.0.1:${server.port}/`));
      await body({
        dir,
        tabs,
        stop: () => void server.stop(true),
        again: async () => void (server = await serve(port)),
        state: () =>
          existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { v: 2, all: [], pages: {} },
      });
    } finally {
      void server.stop(true);
      for (const id of await pages())
        if (!had.includes(id)) await chrome.call("Target.closeTarget", { targetId: id });
    }
  }

  const marks = (state: State) => state.pages.summary?.marks ?? [];
  const said = (thread: Thread | undefined) => (thread?.msgs ?? []).map(m => m.text).sort();

  test("两个标签同时各写一条：两条都进文件，两个标签上都看得到", () =>
    withTabs(2, async ({ tabs: [one, two], state }) => {
      await one!.comment("title", "标题短一点");
      await two!.comment("sub", "副标题换一句");
      await until("两条都存进文件", async () => marks(state()).length === 2);
      expect(
        marks(state())
          .map(th => [th.at!.e, said(th)])
          .sort(),
      ).toEqual([
        ["sub", ["副标题换一句"]],
        ["title", ["标题短一点"]],
      ]);
      for (const { id } of marks(state())) expect(id).toMatch(/^m[0-9a-z]{12}$/);
      for (const tab of [one!, two!])
        await until("标签上两条都在", async () => (await tab.seen()).length === 2);
      expect(await one!.seen()).toEqual(["标题短一点", "副标题换一句"].sort());
      expect(await two!.seen()).toEqual(["标题短一点", "副标题换一句"].sort());
    }));

  test("网页开着的时候用命令收稿：同事的批注自己出现，我接着写的和他的都在", () =>
    withTabs(1, async ({ dir, tabs: [tab], state }) => {
      const up = tempDir("forge-comments-wang-"),
        wang = join(up, "拷贝"),
        given = join(up, "给同事.deck"),
        back = join(up, "发回.deck");
      const does = (at: string, ...args: string[]) => {
        const { code, err } = run(at, args);
        expect({ code, err }, args.join(" ")).toEqual({ code: 0, err: "" });
      };
      await tab!.comment("title", "标题短一点");
      await until("我的一条存进文件", async () => marks(state()).length === 1);
      does(dir, "pack", "--by", "小李", "-o", given);
      does(up, "new", wang, "--from", given);
      const file = join(wang, "review", "comments.json"),
        his = JSON.parse(readFileSync(file, "utf8"));
      his.pages.summary.marks.push({
        id: "m9",
        kind: "el",
        lang: "zh",
        quote: "",
        at: { e: "sub", tag: "div", text: "" },
        msgs: [{ by: "小王", ts: new Date().toISOString(), text: "副标题换一句" }],
      });
      writeFileSync(file, JSON.stringify(his));
      does(wang, "pack", "--back", "--by", "小王", "-o", back);
      does(dir, "take", back);
      const both = ["标题短一点", "副标题换一句"].sort();
      await until("他的一条出现在网页上", async () => (await tab!.seen()).length === 2);
      expect(await tab!.seen()).toEqual(both);
      await tab!.reply("标题短一点", "再短一点");
      await until("我的回复存进文件", async () => said(marks(state())[0]).length === 2);
      expect(marks(state()).map(th => said(th))).toEqual([
        ["再短一点", "标题短一点"].sort(),
        ["副标题换一句"],
      ]);
    }));

  const does = (at: string, ...args: string[]) => {
    const { code, err } = run(at, args);
    expect({ code, err }, args.join(" ")).toEqual({ code: 0, err: "" });
  };
  function bothVaried(dir: string): string {
    const up = tempDir("forge-comments-wang-"),
      wang = join(up, "拷贝"),
      [given, back] = ["给同事.deck", "发回.deck"].map(name => join(up, name)) as [string, string];
    does(dir, "pack", "--by", "小李", "-o", given);
    does(up, "new", wang, "--from", given);
    for (const [at, words] of [
      [dir, "小李的方案"],
      [wang, "小王的方案"],
    ] as const) {
      does(at, "variant", "add", "summary");
      rewrite(at, "pages/summary~2.forge", raw => {
        named(raw.zh.blocks, "title").tbox = words;
      });
    }
    does(wang, "pack", "--back", "--by", "小王", "-o", back);
    return back;
  }

  test("服务停着的时候我在方案 2 上新写了一条，这时用命令收稿，那个方案变成 3：服务再开，那一条在方案 3 上", () =>
    withTabs(1, async ({ dir, tabs: [tab], state, stop, again }) => {
      const back = bothVaried(dir);
      does(dir, "variant", "use", "summary", "2");
      await until("网页上是方案 2", () =>
        tab!.run(
          `[...document.querySelectorAll('[data-page="summary"]')].some(s => s.textContent.includes("小李的方案"))`,
        ),
      );
      await tab!.comment("title", "先说一句");
      await until("先说的存进文件", async () => marks(state()).length > 0);
      stop();
      await tab!.comment("title", "这个标题再短一点");
      await until("说没存上", async () => (await tab!.toast()).includes("本地服务停了"));
      does(dir, "take", back, "summary", "--theirs", "--by", "小李");
      await again();
      await until("新写的存进文件", async () => marks(state()).length > 1);
      expect(marks(state()).map(one => [said(one), one.variant])).toEqual([
        [["先说一句"], 3],
        [["这个标题再短一点"], 3],
      ]);
    }));

  test("服务停着的时候我回了一句，这时用命令收稿，我的方案从 2 变成 3：服务再开，那一串在方案 3 上，回复也在", () =>
    withTabs(
      1,
      async ({ dir, tabs: [tab], state, stop, again }) => {
        const seat = () => marks(state()).map(({ variant }) => variant),
          back = bothVaried(dir);
        stop();
        await tab!.reply("我这个方案再短一点", "也换张图");
        await until("说没存上", async () => (await tab!.toast()).includes("本地服务停了"));
        does(dir, "take", back, "summary", "--theirs", "--by", "小李");
        expect(seat()).toEqual([3]);
        await again();
        await until("回复存进文件", async () =>
          marks(state()).some(one => said(one).includes("也换张图")),
        );
        const mine = marks(state()).find(({ id }) => id === "mv")!;
        expect([mine.variant, said(mine)]).toEqual([3, ["也换张图", "我这个方案再短一点"].sort()]);
      },
      {
        v: 2,
        deck: "",
        all: [],
        choices: {},
        pages: {
          summary: {
            marks: [
              {
                id: "mv",
                kind: "page",
                lang: "zh",
                quote: "",
                variant: 2,
                msgs: [{ by: "小李", ts: "2026-12-20T01:01:00.000Z", text: "我这个方案再短一点" }],
              },
            ],
          },
        },
      },
    ));

  test("存批注的地方是指到稿子外面的链接：页面说出是哪个、怎么办，不说服务停了；外面什么都没写", () =>
    withTabs(1, async ({ dir, tabs: [tab] }) => {
      const away = tempDir("forge-comments-away-");
      rmSync(join(dir, "review"), { recursive: true, force: true });
      symlinkSync(away, join(dir, "review"));
      await tab!.comment("title", "标题短一点");
      await until("说一句", async () => (await tab!.toast()).includes("没存上"));
      expect(await tab!.toast()).toBe(
        "没存上：review/comments.json 是个链接，或者在链接里，指到稿子目录外面。把链接换成真的文件或文件夹，再试一次",
      );
      expect([await tab!.seen(), readdirSync(away)]).toEqual([["标题短一点"], []]);
    }));

  test("批注文件写坏了：页面说是哪个文件，不说服务停了", () =>
    withTabs(1, async ({ dir, tabs: [tab] }) => {
      mkdirSync(join(dir, "review"), { recursive: true });
      writeFileSync(join(dir, "review/comments.json"), "{");
      await tab!.comment("title", "标题短一点");
      await until("说一句", async () => (await tab!.toast()).includes("没存上"));
      expect(await tab!.toast()).toMatch(/^没存上：.*review\/comments\.json/);
    }));

  test("本地服务真的停了：照旧说服务停了", () =>
    withTabs(1, async ({ tabs: [tab], stop }) => {
      stop();
      await tab!.comment("title", "标题短一点");
      await until("说一句", async () => (await tab!.toast()).includes("本地服务停了"));
    }));

  test("两个标签同时回同一条：两句回复都留着", () =>
    withTabs(2, async ({ tabs: [one, two], state }) => {
      await one!.comment("title", "标题短一点");
      await until("另一个标签也看到这一条", async () => (await two!.seen()).length === 1);
      await one!.reply("标题短一点", "改到十个字以内");
      await two!.reply("标题短一点", "别丢了数字");
      await until("两句回复都存进文件", async () => marks(state())[0]!.msgs.length === 3);
      expect(marks(state())).toHaveLength(1);
      expect(said(marks(state())[0])).toEqual(
        ["别丢了数字", "改到十个字以内", "标题短一点"].sort(),
      );
    }));

  test("一个标签删掉一条，另一个标签同时写新的：删掉的不回来，新写的留着", () =>
    withTabs(2, async ({ tabs: [one, two], state }) => {
      await one!.comment("title", "标题短一点");
      await until("另一个标签也看到这一条", async () => (await two!.seen()).length === 1);
      await one!.remove("标题短一点");
      await two!.comment("sub", "副标题换一句");
      await until(
        "只剩新写的那条",
        async () => marks(state()).length === 1 && said(marks(state())[0])[0] === "副标题换一句",
      );
      for (const tab of [one!, two!])
        await until("标签上也只剩新写的", async () => (await tab.seen()).join() === "副标题换一句");
      expect(marks(state()).map(th => said(th))).toEqual([["副标题换一句"]]);
    }));

  test("旧格式的批注读得进来：整份的、整页的、挂在块上的都变成新格式存回去，也写进 review.md", () =>
    withTabs(
      1,
      async ({ dir, tabs: [tab], state }) => {
        await until("存回新格式", async () => state().v === 2);
        const { all, pages } = state();
        expect(all.map(th => [th.kind, said(th)])).toEqual([["deck", ["整体再紧凑些"]]]);
        expect(pages.summary!.marks.map(th => [th.kind, th.at?.e, said(th)])).toEqual([
          ["page", undefined, ["要改：这一页太满"]],
          ["el", "title", ["有疑问：数字对吗"]],
        ]);
        expect(await tab!.seen()).toEqual(["有疑问：数字对吗", "要改：这一页太满"].sort());
        const md = readFileSync(join(dir, "review", "review.md"), "utf8");
        for (const text of ["整体再紧凑些", "要改：这一页太满", "有疑问：数字对吗"])
          expect(md).toContain(text);
      },
      {
        deck: "整体再紧凑些",
        pages: {
          summary: {
            status: "revise",
            note: "这一页太满",
            marks: [
              {
                id: "k1",
                tag: "ask",
                lang: "zh",
                quote: "",
                note: "数字对吗",
                at: { e: "title", tag: "div", text: "2027 年开 12 家店，重心放在华东" },
              },
            ],
          },
        },
      },
    ));
});
