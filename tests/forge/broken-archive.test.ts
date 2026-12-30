import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, spawn, tempDir, until } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { type Desk as Folder, SUMMARY, team } from "./desks.ts";
import { CLI } from "./parcels.ts";
import { type Block, ownRepo, Service } from "./service.ts";
import { midReload } from "./ui.ts";

const LINE = "refs/deck-archive/main",
  js = JSON.stringify;

const git = (dir: string, ...args: string[]) => spawn(["git", ...args], dir).out.trim();
const loses = (dir: string, what: string) => {
  const id = git(dir, "rev-parse", what);
  rmSync(join(dir, ".git", "objects", id.slice(0, 2), id.slice(2)));
};
const writes = (file: string, words: string) => (dir: string) =>
  writeFileSync(join(dir, ".git", file), words);

type Break = readonly [what: string, breaks: (dir: string) => void, git: RegExp];
const BREAKS: readonly Break[] = [
  ["最新一份存档不见了", dir => loses(dir, LINE), /^fatal: bad object refs\/deck-archive\/main$/],
  [
    "最新一份存档里的目录不见了",
    dir => loses(dir, `${LINE}^{tree}`),
    /^fatal: unable to read tree \([0-9a-f]{40}\)$/,
  ],
  [
    "记着最新一份的地方指着不存在的东西",
    writes(LINE, `${"1".repeat(40)}\n`),
    /^fatal: bad object refs\/deck-archive\/main$/,
  ],
  ["记着最新一份的地方是空的", writes(LINE, ""), /^broken ref refs\/deck-archive\/main$/],
  ["HEAD 写坏了", writes("HEAD", "garbage\n"), /^fatal: not a git repository: /],
  ["config 写坏了", writes("config", "[[[\n"), /^fatal: bad config line 1 in file /],
];

const built = (dir: string) => {
  ownRepo(dir);
  expect(spawn([process.execPath, CLI, "build", dir], dir).code).toBe(0);
};
const aside = (dir: string) => {
  const copy = join(tempDir("forge-git-copy-"), "git");
  cpSync(join(dir, ".git"), copy, { recursive: true });
  return () => {
    rmSync(join(dir, ".git"), { recursive: true });
    cpSync(copy, join(dir, ".git"), { recursive: true });
  };
};

afterAll(cleanUp);

describe("存档的记录坏了，服务怎么答", () => {
  test.each(BREAKS)("%s：改稿和存档列表都说读不出来，后面是 git 的原话", (_, breaks, said) =>
    Service.use(async deck => {
      const putBack = aside(deck.dir);
      breaks(deck.dir);
      for (const path of ["/api/edit", "/api/archives"]) {
        const { status, body } = await deck.call("GET", path);
        expect([path, status]).toEqual([path, 409]);
        expect(body.git).toMatch(said);
        expect(body.error).toBe(`这份稿子的存档读不出来：${body.git}`);
      }
      putBack();
      expect((await deck.call("GET", "/api/edit")).status).toBe(200);
      expect((await deck.call("GET", "/api/archives")).body.timeline).toHaveLength(1);
    }, built),
  );

  test("本来就不是 git 仓库的稿子：照样能改，照样说怎么才留得了存档", () =>
    Service.use(async deck => {
      const { status, body } = await deck.call("GET", "/api/edit");
      expect([status, body.git]).toEqual([200, undefined]);
      expect((await deck.call("GET", "/api/archives")).body.unavailable).toBe(
        "稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了",
      );
    }));

  const received = (): { put: (dir: string) => void } => {
    const { li, wang } = team(),
      folder: Folder = li;
    wang.writes(SUMMARY, "小王改的三件事");
    expect(li.take(wang.back(li)).code).toBe(0);
    return {
      put: dir => {
        rmSync(dir, { recursive: true });
        cpSync(folder.dir, dir, { recursive: true });
      },
    };
  };
  test("坏的时候在开着的页面上改过一处，再把 .git 换回来：服务不用重开，存档列表读得出来，起名也留得下", () =>
    Service.use(async deck => {
      const putBack = aside(deck.dir);
      writes(LINE, `${"1".repeat(40)}\n`)(deck.dir);
      const { rev } = (await deck.call("GET", `/api/page?file=${SUMMARY}`)).body;
      expect(
        (
          await deck.post("/api/edit", {
            file: SUMMARY,
            rev,
            lang: "zh",
            op: "text",
            id: "title",
            value: "坏的时候改的",
          })
        ).status,
      ).toBe(200);
      await deck.call("GET", "/api/mtime");
      putBack();
      const { status, body } = await deck.call("GET", "/api/archives");
      expect([status, body.error, body.received?.length]).toEqual([200, undefined, 1]);
      expect(await deck.post("/api/archive/name", { name: "换回来以后" })).toEqual({
        status: 200,
        body: { id: git(deck.dir, "rev-parse", LINE), name: "换回来以后" },
      });
    }, received().put));
});

describe.skipIf(!hasChrome())("存档的记录坏了，页面怎么说（真浏览器）", () => {
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-broken-archive-chrome-"));
    tab = await Tab.open(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  const zh = (said: string) =>
    `这份稿子的存档读不出来，现在改了可能留不下存档。页面都没动，照样能看。把这段话发给你的 AI：${said}`;
  const en = (said: string) =>
    `The snapshots of this deck cannot be read, so a change made now might leave no snapshot. The slides are untouched and you can still look at them. Give this message to your AI: ${said}`;
  const visits = async (url: string) => {
    await tab.run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, tab["session"]);
    await until("页面开好", () =>
      tab
        .run(`!window.oldPage && !!window.DECK?.ed && document.readyState === 'complete'`)
        .catch(midReload),
    );
  };
  const banner = () => until("横条说了话", () => tab.ui.warning());
  const opensHistory = async (label: string, title: string) => {
    if (!(await tab.run(`document.body.classList.contains('rv-open')`)))
      await tab.run(`document.querySelector('#fe-bar [data-cmd=comment-panel-toggle]').click()`);
    await tab.run(`document.querySelector('.fe-side-head [title=${js(title)}]').click()`);
    await tab.run(
      `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.textContent === ${js(label)}).click()`,
    );
  };
  const hints = () =>
    tab.run(`[...document.querySelectorAll('#rv .rv-hint')].map(n => n.textContent)`) as Promise<
      string[]
    >;
  const answered = async (desk: Desk): Promise<Block> =>
    (await fetch(`${desk.url}api/edit`)).json();
  const speaks = (lang: string) =>
    tab.run(`window.DECK.show(window.DECK.current().index, ${js(lang)})`);

  test.each([BREAKS[0]!, BREAKS[2]!, BREAKS[4]!])(
    "%s，这时打开页面：横条和改动历史都说存档读不出来，中英文都是，不叫人去启动服务；修好了刷新就能改",
    (_, breaks) =>
      Desk.use(async desk => {
        const putBack = aside(desk.dir);
        breaks(desk.dir);
        await visits(desk.url);
        const said = await banner(),
          { git } = await answered(desk);
        expect(said).toBe(`改稿打不开，${zh(git)}`);
        expect(await tab.run(`!!window.DECK.current().el.offsetParent`)).toBe(true);
        await opensHistory("改动历史", "更多");
        expect(await hints()).toEqual([`改稿打不开，${zh(git)}`]);
        await speaks("en");
        await until("换成英文", async () => (await hints()).join().startsWith("Editing"));
        expect(await hints()).toEqual([`Editing is off. ${en(git)}`]);
        expect(await banner()).toBe(`Editing is off. ${en(git)}`);
        await speaks("zh");
        putBack();
        await tab.visit(desk.url);
        expect(await tab.ui.warning()).toBe(null);
        await tab.ui.openPanel("history");
        await until("存档回来了", () => tab.run(`!!document.querySelector('#rv .fe-kept')`));
        expect(await hints()).toEqual([]);
      }, built),
  );

  test("先开着页面，后来才坏：改动历史自己换上那句话，不写改稿打不开；修好了自己回来", () =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      await tab.ui.openPanel("history");
      await until("有存档", () => tab.run(`!!document.querySelector('#rv .fe-kept')`));
      const putBack = aside(desk.dir);
      BREAKS[2]![1](desk.dir);
      await until("说读不出来", async () => (await hints()).length > 0, 3);
      const { git } = await answered(desk);
      expect(await hints()).toEqual([zh(git)]);
      await tab.ui.command("language", "EN");
      await until("换成英文", async () => (await hints()).join() === en(git));
      await tab.ui.command("language", "中文");
      putBack();
      await until("存档回来了", () => tab.run(`!!document.querySelector('#rv .fe-kept')`), 3);
      expect(await hints()).toEqual([]);
    }, built));

  test("开着改动历史时坏了，再刷新页面：改动历史和横条说的是同一句，不叫人去启动服务", () =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      await tab.ui.openPanel("history");
      await until("有存档", () => tab.run(`!!document.querySelector('#rv .fe-kept')`));
      BREAKS[2]![1](desk.dir);
      await visits(desk.url);
      const said = await banner(),
        { git } = await answered(desk);
      expect([said, await hints()]).toEqual([`改稿打不开，${zh(git)}`, [`改稿打不开，${zh(git)}`]]);
    }, built));

  test("改动记录写坏了，这时打开页面：改动历史说的是同一句，也不叫人去启动服务", () =>
    Desk.use(
      async desk => {
        await visits(desk.url);
        const said = await banner();
        expect(said).toStartWith("改稿打不开，review/changes.json 写坏了");
        await opensHistory("改动历史", "更多");
        expect(await hints()).toEqual([said]);
      },
      dir => {
        built(dir);
        expect(existsSync(join(dir, "review"))).toBe(false);
        cpSync(join(dir, "pages"), join(dir, "review"), { recursive: true });
        writeFileSync(join(dir, "review", "changes.json"), `{"applied": 1}`);
      },
    ));
});
