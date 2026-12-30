import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, spawn, tempDir, until } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { type Desk as Folder, SUMMARY, team } from "./desks.ts";
import { CLI } from "./parcels.ts";
import { ownRepo, Service } from "./service.ts";

const DONE = "review/done.json",
  js = JSON.stringify;

const cli = (dir: string, ...args: string[]) => {
  const done = spawn([process.execPath, CLI, ...args], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
};
const newPicture = (dir: string, name = "new.svg") => {
  writeFileSync(
    join(dir, "assets", name),
    `<svg xmlns="http://www.w3.org/2000/svg" id="${name}"/>`,
  );
  cli(dir, "build", dir);
};
const folder = ({ dir }: Folder) => ({
  put: (into: string) => {
    rmSync(into, { recursive: true });
    cpSync(dir, into, { recursive: true });
  },
});
const sentBack = () => {
  const { li, wang } = team();
  wang.writes(SUMMARY, "小王改的三件事");
  return { file: wang.back(li), put: folder(li).put };
};

afterAll(cleanUp);

describe("每秒问的那一句带着的记号", () => {
  const asked = async (deck: Service) =>
    (await deck.call("GET", "/api/mtime?listed")).body.listed as string;
  const answers = async (deck: Service) => {
    const { listed, ...archives } = (await deck.call("GET", "/api/archives")).body;
    return { listed, said: js([archives, (await deck.call("GET", "/api/changes")).body]) };
  };

  test("列表里会变的每一样都让它变；什么都没变，问多少次都一样，和列表的回答带着的是同一个", async () => {
    const { file, put } = sentBack();
    await Service.use(async deck => {
      let [mark, said] = [await asked(deck), (await answers(deck)).said];
      const turns = async (what: string, act: () => unknown) => {
        await act();
        const next = await asked(deck),
          now = await answers(deck);
        expect({ what, mark: next !== mark, said: now.said !== said }).toEqual({
          what,
          mark: true,
          said: true,
        });
        await Bun.sleep(700);
        const rested = await asked(deck);
        for (let again = 0; again < 3; again++) {
          await answers(deck);
          expect([what, await asked(deck), (await answers(deck)).listed]).toEqual([
            what,
            rested,
            rested,
          ]);
        }
        [mark, said] = [rested, (await answers(deck)).said];
      };
      const changes = async () => (await deck.call("GET", "/api/changes")).body.changes;
      const newest = async () => (await deck.call("GET", "/api/archives")).body.timeline[0].id;

      await turns("留了一份存档", () => newPicture(deck.dir));
      await turns("起了名", () => deck.post("/api/archive/name", { name: "第一版" }));
      await turns("拿掉名字", async () =>
        deck.post("/api/archive/name", { id: await newest(), name: "" }),
      );
      await turns("页面上改了一处", () =>
        deck.change(SUMMARY, "text", { id: "title", value: "改过的标题" }),
      );
      await turns("AI 同步好了", async () =>
        writeFileSync(join(deck.dir, DONE), js([(await changes())[0].id])),
      );
      await turns("撤掉了", () => deck.post("/api/undo"));
      await turns("收到一份", () => cli(deck.dir, "take", file));
      await turns("定了一样", () => cli(deck.dir, "take", file, "summary", "--mine"));
      await turns("页写坏了，拼不出来", async () => {
        await deck.change(SUMMARY, "text", { id: "title", value: "又改了" });
        await Bun.sleep(700);
        mark = await asked(deck);
        said = (await answers(deck)).said;
        writeFileSync(join(deck.dir, SUMMARY), "{");
      });
    }, put);
  });

  test("别的电脑上的页面问，不告诉它", () =>
    Service.use(
      async deck => {
        expect(await asked(deck)).toBeUndefined();
      },
      ownRepo,
      "192.168.1.20",
    ));
});

describe.skipIf(!hasChrome())("开着改动历史，别处动了什么（真浏览器）", () => {
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-open-history-chrome-"));
    tab = await Tab.open(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  const rows = () =>
    tab.run(
      `[...document.querySelectorAll('#rv .fe-changes > *')].map(n => [...n.querySelectorAll(':scope > .fe-called, :scope > .fe-by b, :scope > .fe-words, :scope > .fe-at')].map(x => x.textContent).filter(Boolean).join('｜'))`,
    ) as Promise<string[]>;
  const opened = (body: (desk: Desk) => Promise<void>, prepare: (dir: string) => void = ownRepo) =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      await tab.ui.openPanel("history");
      await until("历史里有存档", async () => (await rows()).some(row => row.includes("存档")));
      await body(desk);
    }, prepare);
  const shows = async (what: string, ...now: string[]) => {
    let last: string[] = [];
    await until(what, async () => js((last = await rows())) === js(now), 3).catch(() => {});
    expect(last, what).toEqual(now);
  };
  const FIRST = "存档｜第一份｜拼装时留的";

  test("命令行里拼了一次，只多了一张没用上的图：那份存档自己出来", () =>
    opened(async desk => {
      await shows("只有第一份", FIRST);
      newPicture(desk.dir);
      await shows("新的一份出来了", "存档｜改了图｜拼装时留的");
    }));

  test("AI 同步好了页面上改的一处：那一行自己换成「AI 同步好了」", () =>
    opened(async desk => {
      const file = "pages/02-summary.forge",
        { revs } = await (await fetch(`${desk.url}api/edit`)).json();
      await desk.post("edit", {
        file,
        rev: revs[file],
        lang: "zh",
        op: "text",
        id: "title",
        value: "刚改的",
      });
      await until("等着同步", async () => (await rows()).join().includes("等着同步"));
      const { changes } = await (await fetch(`${desk.url}api/changes`)).json();
      writeFileSync(join(desk.dir, DONE), js([changes[0].id]));
      await until("同步好了", async () => (await rows()).join().includes("AI 同步好了"), 3);
      expect((await rows()).join()).not.toContain("等着同步");
    }));

  const HIS = "小王发回的";
  const given = () => {
    const { file, put } = sentBack();
    return { file, put, held: (dir: string) => (put(dir), cli(dir, "take", file)) };
  };

  test("收到同事发回的：另一个页面收的、命令行里收的，都自己出来；另一个页面拿掉，也自己没了", () => {
    const { file, put } = given();
    return opened(async desk => {
      await shows("还没收", FIRST);
      const got = await fetch(`${desk.url}api/receive`, {
        method: "POST",
        body: new Uint8Array(readFileSync(join(desk.dir, file))),
      });
      expect(got.status).toBe(200);
      await shows("收到的出来了", HIS, FIRST);
      const { received } = await (await fetch(`${desk.url}api/archives`)).json();
      expect((await desk.post("received/drop", { id: received[0].id })).status).toBe(200);
      await shows("收到的没了", FIRST);
      cli(desk.dir, "take", file);
      await shows("又收到了", HIS, FIRST);
    }, put);
  });

  test("命令行里定了「留我的」：收到的那一行自己没了，多一条改动", () => {
    const { file, held } = given();
    return opened(async desk => {
      await shows("收到了一份", HIS, FIRST);
      cli(desk.dir, "take", file, "summary", "--mine");
      await until("那一行没了", async () => !(await rows()).includes(HIS), 3);
      expect((await rows()).join()).toContain("第 2 页");
    }, held);
  });

  test("改名的框开着时别处留了一份存档：框和写的字不动，关上以后列表跟上", () =>
    opened(async desk => {
      const field = () => tab.run(`document.querySelector('#rv .fe-changes input')?.value ?? null`);
      await tab.run(`document.querySelector('#rv .fe-rename').click()`);
      await chrome.call("Input.insertText", { text: "一半" }, tab["session"]);
      newPicture(desk.dir);
      await Bun.sleep(2500);
      expect([await field(), (await rows()).length]).toEqual(["一半", 1]);
      await tab.press("Escape");
      await shows("跟上了", "存档｜改了图｜拼装时留的");
      expect(await field()).toBe(null);
    }));

  test("往下翻着看时别处留了一份存档：列表换上，不翻回上次点过的那一行", () =>
    opened(
      async desk => {
        const at = () => tab.run(`Math.round(document.querySelector('#rv').scrollTop)`);
        await tab.run(
          `(b => (b.focus(), b.click()))(document.querySelector('#rv .fe-changes > .fe-kept .fe-rename'))`,
        );
        await tab.press("Escape");
        await tab.run(`document.querySelector('#rv').scrollTop = 600`);
        const before = [await at(), (await rows())[0]];
        expect(before).toEqual([600, "存档｜和上一份一样｜拼装时留的"]);
        newPicture(desk.dir);
        await until("换上了", async () => (await rows())[0] !== before[1], 3);
        expect(await at()).toBe(600);
      },
      dir => {
        ownRepo(dir);
        cli(dir, "build", dir);
        const line = "refs/deck-archive/main",
          git = (args: string[], minutesAgo = 0) => {
            const date = new Date(Date.now() - minutesAgo * 60_000).toISOString();
            return spawn(["git", "-c", "user.name=a", "-c", "user.email=a@b", ...args], dir, {
              ...process.env,
              GIT_AUTHOR_DATE: date,
              GIT_COMMITTER_DATE: date,
            }).out.trim();
          };
        let last = git(["commit-tree", `${line}^{tree}`, "-m", "build"], 1000);
        for (let k = 0; k < 30; k++)
          last = git(["commit-tree", `${line}^{tree}`, "-p", last, "-m", "build"], (30 - k) * 20);
        git(["update-ref", line, last]);
      },
    ));

  test("收到了一份、留过存档，之后什么都不动：页面每秒只问一句有没有变", () => {
    const { held } = given();
    return opened(async () => {
      await Bun.sleep(1200);
      await tab.run(`performance.clearResourceTimings()`);
      await Bun.sleep(4200);
      const asked = (await tab.run(
        `performance.getEntriesByType('resource').map(e => new URL(e.name).pathname)`,
      )) as string[];
      expect([...new Set(asked)]).toEqual(["/api/mtime"]);
    }, held);
  });
});
