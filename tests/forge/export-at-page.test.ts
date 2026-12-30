import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { readPptx } from "../pptx.ts";
import { Desk, Tab } from "./desk.ts";
import { type Block, ownRepo, rewrite, SUMMARY } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  FIRST = "给客户的第一版",
  THEN = "2027 年开 12 家店，重心放在华东",
  ROW = "#rv .fe-changes > .fe-kept",
  js = JSON.stringify;

const forge = (dir: string, ...args: string[]) => {
  const done = spawn([process.execPath, CLI, ...args], dir);
  expect([args, done.code, done.err]).toEqual([args, 0, ""]);
};
const builds = (dir: string, minutesAgo: number) =>
  expect(
    spawn([process.execPath, CLI, "build"], dir, {
      ...process.env,
      GIT_COMMITTER_DATE: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    }).code,
  ).toBe(0);
const retitle = (dir: string, text: string) =>
  rewrite(
    dir,
    SUMMARY,
    raw => void (raw.zh.blocks.find((b: Block) => b.id === "title").tbox = text),
  );
const twoKept = (dir: string) => {
  ownRepo(dir);
  forge(dir, "name", FIRST);
  retitle(dir, "后来的");
  forge(dir, "name", "第二版");
  retitle(dir, "现在的");
};
const threeUnnamed = (dir: string) => {
  ownRepo(dir);
  builds(dir, 12);
  retitle(dir, "后来的");
  builds(dir, 8);
  retitle(dir, "现在的");
};

describe.skipIf(!hasChrome())("在改动历史里导出一份存档（真浏览器）", () => {
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-at-chrome-"));
    tab = await Tab.open(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });
  const withDeck = (body: (desk: Desk) => Promise<void>, prepare = twoKept) =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      try {
        await tab.ui.openPanel("history");
        await until("历史里有存档", async () => (await names()).length > 0);
        await body(desk);
      } finally {
        await tab.run(
          `window.DECK.ed.discard().then(() => (window.DECK.setVersion('internal'), Object.keys(sessionStorage).filter(k => k.startsWith('deck-forge-name:')).forEach(k => sessionStorage.removeItem(k))))`,
        );
        await tab.speak("zh");
      }
    }, prepare);

  const names = () =>
    tab.run(
      `[...document.querySelectorAll(${js(ROW)})].map(n => n.querySelector('.fe-called')?.innerText ?? '')`,
    ) as Promise<string[]>;
  const nth = (row: number, label: string) =>
    `[...document.querySelectorAll(${js(ROW)})[${row}].querySelectorAll('.fe-back')].find(n => n.textContent === ${js(label)})`;
  const kept = async (desk: Desk): Promise<{ id: string; name?: string }[]> =>
    (await (await fetch(`${desk.url}api/archives`)).json()).timeline;
  const at = (name: string, label: string) =>
    `[...[...document.querySelectorAll(${js(ROW)})].find(n => (n.querySelector('.fe-called')?.innerText ?? '') === ${js(name)})?.querySelectorAll('.fe-back') ?? []].find(n => n.textContent === ${js(label)})`;
  const mouse = async (node: string) => {
    const [x, y] = (await tab.run(
      `(n => (n.scrollIntoView({ block: 'center' }), (({ left, top, width, height }) => [left + width / 2, top + height / 2])(n.getBoundingClientRect())))(${node})`,
    )) as [number, number];
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount: 1 },
        tab["session"],
      );
  };
  const menu = () =>
    tab.run(
      `[...document.querySelectorAll('#fe-pop.open .fe-mi')].map(n => n.textContent)`,
    ) as Promise<string[]>;
  const opensMenu = async (name: string, label = "导出") => {
    await mouse(at(name, label));
    return until("菜单开了", async () => {
      const said = await menu();
      return said.length > 0 && said;
    });
  };
  const chooses = async (name: string, kind: string, label?: string) => {
    await opensMenu(name, label);
    await mouse(
      `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.textContent === ${js(kind)})`,
    );
    return panel();
  };
  const panel = () => until("面板开了", () => tab.ui.exportDialog());
  const from = () =>
    tab.run(`document.querySelector('.fe-export > .fe-from')?.textContent`) as Promise<string>;
  const picksOf = () =>
    tab.run(
      `[...document.querySelectorAll('.fe-export select')].map(n => [n.value, ...[...n.options].map(o => o.textContent)])`,
    );
  const go = () => tab.ui.command("export-go");
  const enter = async () => {
    const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    for (const more of [{ type: "keyDown", text: "\r" }, { type: "keyUp" }])
      await chrome.call("Input.dispatchKeyEvent", { ...key, ...more }, tab["session"]);
  };
  const focused = () =>
    tab.run(
      `(n => [n.closest('.fe-kept')?.querySelector('.fe-called')?.innerText ?? '', n.textContent])(document.activeElement)`,
    );
  const ended = () =>
    until(
      "导出完",
      async () => {
        const said = await tab.ui.exportEnd();
        return said.length > 0 && said;
      },
      90,
    );
  const titleIn = (file: string) =>
    readPptx(file).slides[1]!.shapes.find(s => s.name === "title")!.text;

  test("每一行都有「导出」，在「对比」和「退回」中间；点开的三种和上面的导出菜单一样", () =>
    withDeck(async () => {
      expect(
        await tab.run(
          `[...document.querySelectorAll(${js(ROW)})].map(n => [...n.querySelectorAll('.fe-back')].map(b => b.textContent).slice(0, 4))`,
        ),
      ).toEqual(Array.from({ length: 3 }, () => ["看", "对比", "导出", "退回"]));
      const mine = await opensMenu(FIRST);
      await tab.press("Escape");
      await tab.ui.command("menu-export");
      expect((await menu()).slice(0, 3)).toEqual(mine);
      expect(mine).toEqual(["导出 PPTX", "导出 PDF", "导出网页"]);
      await tab.press("Escape");
    }));

  test("有没保存的改动也不提、不存；写出来的是那时的字；卡片说从哪一份来的，再导出一次还是那一份；焦点回到那一行的「导出」", () =>
    withDeck(async desk => {
      const file = join(desk.dir, `${basename(desk.dir)}-${FIRST}-internal.pptx`),
        page = readFileSync(join(desk.dir, SUMMARY), "utf8"),
        said = new RegExp(
          `^导出的是存档「${FIRST}」（\\d\\d-\\d\\d \\d\\d:\\d\\d），不是现在的样子$`,
        );
      await tab.retype("summary", "title", "没保存的");
      const box = await chooses(FIRST, "导出 PPTX");
      expect([box, await from()]).toEqual([
        {
          title: "导出 PPTX",
          facts: ["版本对内", "语言中文"],
          notes: false,
          said: [],
          go: "导出",
        },
        expect.stringMatching(said),
      ]);
      await go();
      const card = await ended();
      expect(card.slice(0, 3)).toEqual([
        basename(file),
        expect.stringMatching(said),
        expect.stringContaining("只给自己人"),
      ]);
      expect([
        await focused(),
        titleIn(file),
        readFileSync(join(desk.dir, SUMMARY), "utf8"),
      ]).toEqual([[FIRST, "导出"], THEN, page]);
      await mouse(at("第二版", "导出"));
      await until("菜单开了", async () => (await menu()).length > 0);
      await tab.press("Escape");
    }));

  test("没导成：卡片说清楚，「再导出一次」还是那一份", () =>
    withDeck(async desk => {
      const browser = process.env.CHROME;
      process.env.CHROME = "/usr/bin/false";
      try {
        await chooses(FIRST, "导出 PDF");
        await go();
        const card = await ended();
        expect(card.slice(0, 2)).toEqual([
          "PDF 没导出来",
          expect.stringContaining(`导出的是存档「${FIRST}」`),
        ]);
      } finally {
        if (browser === undefined) delete process.env.CHROME;
        else process.env.CHROME = browser;
      }
      await tab.run(
        `[...document.querySelectorAll('#fe-exported button')].find(n => n.textContent === '再导出一次').click()`,
      );
      expect([(await panel())!.title, await from()]).toEqual([
        "导出 PDF",
        expect.stringContaining(FIRST),
      ]);
      await go();
      expect((await ended())[0]).toContain(`${basename(desk.dir)}-${FIRST}-internal.pdf`);
    }));

  test("那一份没有正在看的版本和语言：从它有的里面挑，挑哪个导哪个；开面板只问一次", () =>
    withDeck(
      async desk => {
        await tab.run(`window.DECK.setVersion('partner')`);
        await tab.speak("en");
        const box = await chooses(FIRST, "导出 PPTX", "Export");
        expect([box!.facts.length, await picksOf()]).toEqual([
          2,
          [
            ["external", "对内", "对外"],
            ["zh", "中文"],
          ],
        ]);
        expect(
          await tab.run(
            `performance.getEntriesByType('resource').filter(r => r.name.includes('/api/archive/cuts')).length`,
          ),
        ).toBe(1);
        expect(box!.notes).toBe(true);
        await tab.run(
          `(n => (n.value = 'internal', n.dispatchEvent(new Event('change'))))(document.querySelector('.fe-export select'))`,
        );
        expect((await panel())!.notes).toBe(false);
        await go();
        await ended();
        expect(existsSync(join(desk.dir, `${basename(desk.dir)}-${FIRST}-internal.pptx`))).toBe(
          true,
        );
      },
      dir => {
        ownRepo(dir);
        rewrite(dir, "deck.forge", raw => void (raw.langs = ["zh"]));
        forge(dir, "name", FIRST);
        rewrite(dir, "deck.forge", raw => void (raw.langs = ["zh", "en"]));
        rewrite(dir, "deck.json", raw => {
          raw.versions = {
            internal: { audience: "internal", notes: "internal" },
            external: { audience: "external", notes: false },
            partner: { name: "伙伴", audience: "partner", notes: false },
          };
        });
      },
    ));

  test("用键盘：和「退回」一样按 Tab 走到、按回车点开；关掉面板焦点回到「导出」", () =>
    withDeck(async () => {
      await tab.run(`${at(FIRST, "对比")}.focus()`);
      await tab.press("Tab");
      expect(await focused()).toEqual([FIRST, "导出"]);
      await enter();
      await until("菜单开了", async () => (await menu()).length === 3);
      await enter();
      await panel();
      await tab.press("Escape");
      expect([await tab.ui.exportDialog(), await focused()]).toEqual([null, [FIRST, "导出"]]);
      await tab.press("Tab");
      expect(await focused()).toEqual([FIRST, "退回"]);
    }));

  describe("改名的框开着时点别的行上的按钮，跟点别处一样", () => {
    const renames = async (text: string) => {
      await mouse(at(FIRST, "改名"));
      await until("框开了", () => tab.run(`!!document.querySelector('#rv .fe-changes input')`));
      await tab.run(`document.querySelector('#rv .fe-changes input').select()`);
      if (text) await chrome.call("Input.insertText", { text }, tab["session"]);
      else await tab.press("Backspace");
    };
    const open = () => tab.run(`document.querySelectorAll('#rv .fe-changes input').length`);
    const DOES = {
      看: () => tab.run(`window.looked === true`),
      对比: () => tab.run(`document.body.innerText.includes('的存档对比')`),
      导出: async () => (await menu())[0] === "导出 PPTX",
      退回: async () => (await menu()).some(text => text.includes("整份")),
    } as const;
    test.each(["看", "对比", "导出", "退回"] as const)(
      "「%s」：写的记下了，框关了，按钮照样管用",
      label =>
        withDeck(async desk => {
          await tab.run(
            `window.open = () => void (window.looked = navigator.userActivation.isActive)`,
          );
          await renames("改到一半");
          await mouse(at("第二版", label));
          await until("记下了", async () => (await names()).includes("改到一半"));
          await until(`「${label}」管用`, () => DOES[label]());
          expect(await open()).toBe(0);
          await tab.visit(desk.url);
          await tab.ui.openPanel("history");
          await until("重开还在", async () => (await names()).includes("改到一半"));
        }),
    );
    test("对比那一条上的「退回」也一样", () =>
      withDeck(async () => {
        await mouse(at("第二版", "对比"));
        await until("在对比", () => DOES.对比());
        await renames("改到一半");
        await mouse(
          `[...document.querySelectorAll('button')].find(n => n.textContent === '退回' && !n.closest('.fe-kept'))`,
        );
        await until("记下了", async () => (await names()).includes("改到一半"));
        await until("菜单开了", () => DOES.退回());
      }));
    const typing = () =>
      tab.run(
        `(n => n && [n.value, n === document.activeElement, [...document.querySelectorAll(${js(ROW)})].indexOf(n.closest('.fe-kept'))])(document.querySelector('#rv .fe-changes input'))`,
      ) as Promise<[string, boolean, number] | null>;
    const refusedThenOpen = async (desk: Desk) => {
      await until("说了为什么", async () =>
        ((await tab.ui.shownToast()) || "").includes("已经有一份叫「第二版」的存档了"),
      );
      await until("框又开了", async () => (await typing())?.[0] === "第二版");
      await Bun.sleep(400);
      expect([await typing(), (await kept(desk)).map(k => k.name ?? "").toSorted()]).toEqual([
        ["第二版", true, 2],
        ["", FIRST, "第二版"].toSorted(),
      ]);
    };
    test.each(["对比", "导出", "退回"] as const)(
      "名字被拒了再点「%s」：说了为什么，框又开着、写的字还在里面，这个按钮这一次不动",
      label =>
        withDeck(async desk => {
          await renames("第二版");
          await mouse(at("第二版", label));
          await refusedThenOpen(desk);
          expect([await DOES[label](), await menu()]).toEqual([false, []]);
          await tab.press("Escape");
          expect([await open(), (await names()).toSorted()]).toEqual([
            0,
            ["", FIRST, "第二版"].toSorted(),
          ]);
        }),
    );
    test.each(["对比", "导出", "退回"] as const)(
      "名字被拒了、框又开着，一个字没动再点一次「%s」：不再存一次，这个按钮照做",
      label =>
        withDeck(async desk => {
          await renames("第二版");
          await mouse(at("第二版", label));
          await refusedThenOpen(desk);
          const before = desk.times("/api/archive/name");
          await mouse(at("第二版", label));
          await until(`「${label}」管用`, () => DOES[label]());
          expect([
            await open(),
            desk.times("/api/archive/name") - before,
            (await names()).toSorted(),
          ]).toEqual([0, 0, ["", FIRST, "第二版"].toSorted()]);
        }),
    );
    test("名字被拒了再点对比那一条上的「退回」：也一样，菜单不开", () =>
      withDeck(async desk => {
        await mouse(at("第二版", "对比"));
        await until("在对比", () => DOES.对比());
        await renames("第二版");
        await mouse(
          `[...document.querySelectorAll('button')].find(n => n.textContent === '退回' && !n.closest('.fe-kept'))`,
        );
        await refusedThenOpen(desk);
        expect(await menu()).toEqual([]);
        await tab.press("Escape");
      }));
    test("起的名字让点的那一行折进了别的行：那一组自己展开，菜单开在这个按钮旁边", () =>
      withDeck(async desk => {
        const oldest = (await kept(desk)).at(-1)!.id;
        expect(await names()).toEqual(["", ""]);
        await mouse(nth(0, "起名"));
        await until("框开了", () => tab.run(`!!document.querySelector('#rv .fe-changes input')`));
        await chrome.call("Input.insertText", { text: "改到一半" }, tab["session"]);
        await mouse(nth(1, "导出"));
        await until("记下了", async () => (await names()).includes("改到一半"));
        await until("菜单开了", () => DOES.导出());
        expect(
          await tab.run(
            `((b, m) => b ? [Math.min(Math.abs(m.top - b.bottom), Math.abs(m.bottom - b.top)) < 12, m.left < b.right && b.left < m.right] : '这一行没画出来')(document.querySelector('#rv .fe-kept[data-kept="${oldest}"] .fe-export-kept')?.getBoundingClientRect(), document.querySelector('#fe-pop.open').getBoundingClientRect())`,
          ),
        ).toEqual([true, true]);
        await tab.press("Escape");
      }, threeUnnamed));
    describe("列表已经画满 200 行，起的名字又多出一行", () => {
      const threeAndOne = (dir: string) => {
        ownRepo(dir);
        for (const [k, minutesAgo] of [60, 33, 31, 30].entries()) {
          retitle(dir, `第 ${k} 次`);
          builds(dir, minutesAgo);
        }
      };
      const ROWS = "#rv .fe-changes > :is(.fe-kept, .fe-change)",
        rowCount = () => tab.run(`document.querySelectorAll(${js(ROWS)}).length`);
      const earlier = () =>
        tab.run(
          `document.querySelector('#rv .fe-changes > .fe-older')?.textContent ?? ''`,
        ) as Promise<string>;
      const row = (id: string) => `document.querySelector('#rv .fe-kept[data-kept="${id}"]')`;
      const button = (id: string, label: string) =>
        `[...${row(id)}.querySelectorAll(':scope > .fe-by .fe-back')].find(n => n.textContent === ${js(label)})`;
      const changes = async (desk: Desk, count: number, drawn: string) => {
        let rev = (await (await fetch(`${desk.url}api/edit`)).json()).revs[SUMMARY];
        for (let k = 0; k < count; k++) {
          const { status, body } = await desk.post("edit", {
            file: SUMMARY,
            rev,
            lang: "zh",
            op: "text",
            id: "title",
            value: `改 ${k}`,
          });
          expect(status).toBe(200);
          rev = body.rev ?? body.revs[SUMMARY];
        }
        await tab.visit(desk.url);
        await tab.ui.openPanel("history");
        await until("画满了", async () => (await rowCount()) === 200);
        expect(await earlier()).toBe(drawn);
      };
      const writes = async (id: string, text: string) => {
        await mouse(button(id, "起名"));
        await until("框开了", () => tab.run(`!!document.querySelector('#rv .fe-changes input')`));
        await chrome.call("Input.insertText", { text }, tab["session"]);
      };
      const inSight = (node: string) =>
        tab.run(
          `(b => (at => at === b || b.contains(at))(document.elementFromPoint(...(({ left, top, width, height }) => [left + width / 2, top + height / 2])(b.getBoundingClientRect()))))(${node})`,
        );
      const besideMenu = (node: string) =>
        tab.run(
          `((b, m) => [Math.min(Math.abs(m.top - b.bottom), Math.abs(m.bottom - b.top)) < 12, m.left < b.right && b.left < m.right])(${node}.getBoundingClientRect(), document.querySelector('#fe-pop.open').getBoundingClientRect())`,
        );

      test.each(["对比", "导出", "退回"] as const)(
        "给上面的一份起名，点的最后一行被挤到「更早的」后面：「%s」照样做在这一行上",
        label =>
          withDeck(async desk => {
            const unnamed = (await kept(desk)).slice(-4).map(k => k.id),
              [newest, , , oldest] = unnamed as [string, string, string, string];
            await changes(desk, 197, "");
            await writes(newest, "改到一半");
            await mouse(button(oldest, label));
            await until("记下了", async () => (await names()).includes("改到一半"));
            await until(`「${label}」管用`, () => DOES[label]());
            expect(await inSight(button(oldest, label))).toBe(true);
            if (label !== "对比")
              expect(await besideMenu(button(oldest, label))).toEqual([true, true]);
            await tab.press("Escape");
          }, threeAndOne),
      );

      test.each(["对比", "导出", "退回"] as const)(
        "给折在最后一行里的一份起名，接着点它自己的「%s」：它自己被挤到「更早的」后面，照样做在它上面",
        label =>
          withDeck(async desk => {
            const [newest, middle] = (await kept(desk)).slice(-4).map(k => k.id) as [
              string,
              string,
            ];
            await changes(desk, 198, "更早的 1 条");
            await mouse(`${row(newest)}.querySelector('.fe-older')`);
            await writes(middle, "改到一半");
            await mouse(button(middle, label));
            await until("记下了", async () => (await kept(desk)).some(k => k.name === "改到一半"));
            await until(`「${label}」管用`, () => DOES[label]());
            expect(await inSight(button(middle, label))).toBe(true);
            if (label !== "对比")
              expect(await besideMenu(button(middle, label))).toEqual([true, true]);
            await tab.press("Escape");
          }, threeAndOne),
      );

      test("给折在最后一行里的一份起名，按回车：起了名的那一行还在列表里，焦点在它的「改名」上", () =>
        withDeck(async desk => {
          const [newest, middle] = (await kept(desk)).slice(-4).map(k => k.id) as [string, string];
          await changes(desk, 198, "更早的 1 条");
          await mouse(`${row(newest)}.querySelector('.fe-older')`);
          await writes(middle, "终稿");
          await tab.press("Enter");
          await until("记下了", async () => (await kept(desk)).some(k => k.name === "终稿"));
          await until("名字在列表里", async () => (await names()).includes("终稿"));
          expect(await focused()).toEqual(["终稿", "改名"]);
        }, threeAndOne));

      test("给最后一行起名，字还没写完别处给上面折着的一份起了名：按回车，起了名的那一行还在列表里，焦点在它的「改名」上", () =>
        withDeck(async desk => {
          const [, middle, , oldest] = (await kept(desk)).slice(-4).map(k => k.id) as [
            string,
            string,
            string,
            string,
          ];
          await changes(desk, 197, "");
          await writes(oldest, "终稿");
          expect((await desk.post("archive/name", { id: middle, name: "别处起的" })).status).toBe(
            200,
          );
          await tab.press("Enter");
          await until("记下了", async () => (await kept(desk)).some(k => k.name === "终稿"));
          await until("名字在列表里", async () => (await names()).includes("终稿"));
          expect(await focused()).toEqual(["终稿", "改名"]);
        }, threeAndOne));

      test("起完名往上翻着看，别处又起了一个名：列表停在翻到的地方，不跳回刚才那一行", () =>
        withDeck(async desk => {
          const [newest, middle, , oldest] = (await kept(desk)).slice(-4).map(k => k.id) as [
            string,
            string,
            string,
            string,
          ];
          const scroller = `(n => { while (n && !(n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY))) n = n.parentElement; return n; })(document.querySelector('#rv .fe-changes'))`,
            scrolled = () => tab.run(`${scroller}.scrollTop`);
          await changes(desk, 198, "更早的 1 条");
          await mouse(`${row(newest)}.querySelector('.fe-older')`);
          await writes(middle, "终稿");
          await tab.press("Enter");
          await until("名字在列表里", async () => (await names()).includes("终稿"));
          expect(await focused()).toEqual(["终稿", "改名"]);
          await tab.run(`void (${scroller}.scrollTop = 600)`);
          expect(await scrolled()).toBe(600);
          expect((await desk.post("archive/name", { id: oldest, name: "别处起的" })).status).toBe(
            200,
          );
          await until("别处起的名字在列表里", async () => (await names()).includes("别处起的"), 5);
          expect([await scrolled(), await focused()]).toEqual([600, ["终稿", "改名"]]);
        }, threeAndOne));
    });
    test("清空了再点「导出」：名字不变，菜单照开", () =>
      withDeck(async () => {
        await renames("");
        await mouse(at("第二版", "导出"));
        await until("菜单开了", () => DOES.导出());
        expect([await open(), (await names()).toSorted()]).toEqual([
          0,
          ["", FIRST, "第二版"].toSorted(),
        ]);
      }));
  });
});
