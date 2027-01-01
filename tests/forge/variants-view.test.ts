import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, blockIn, Hands, META, outside, read } from "./hands.ts";
import { ownRepo } from "./service.ts";

let hands: Hands,
  hereUrl = "";
const ALT = 1,
  PAGE = "03-stores",
  SECOND = "stores~2",
  FIRST = "stores~1",
  LOOKS = { css: "assets/web/looks.css", js: "assets/web/looks.js" };
const at = (dir: string, page: string) => join(dir, "pages", `${page}.forge`);
const file = (dir: string, page: string) => readFileSync(at(dir, page), "utf8");
const click = (css: string, text?: string) =>
  hands.run(
    `[...document.querySelectorAll(${JSON.stringify(css)})].find(n => ${text === undefined ? "true" : `n.textContent === ${JSON.stringify(text)}`}).click()`,
  );
const texts = (css: string): Promise<string[]> =>
  hands.run(`[...document.querySelectorAll(${JSON.stringify(css)})].map(n => n.textContent)`);
const words = (dir: string, page: string, id = "title") => block(dir, page, id).tbox;
const marks = () => texts("#fe-ths .fe-takes");
const sides = () => texts("#fe-strip .fe-side-name");
const looking = (): Promise<string | null> =>
  hands.run(`document.querySelector('#fe-strip .fe-side.on .fe-side-name')?.textContent ?? null`);
const inUse = (): Promise<string | null> =>
  hands.run(
    `document.querySelector('#fe-strip .fe-side:has(.fe-using) .fe-side-name')?.textContent ?? null`,
  );
const sees = (name: string, id: string, text: string) =>
  until(`看到${name}`, async () => (await looking()) === name && (await hands.words(id)) === text);
const railWords = (page: string, id: string): Promise<string> =>
  hands.run(
    `[...document.querySelectorAll('#fe-ths .fe-fr .slide')].find(s => s.dataset.page === '${page}').querySelector('.b[data-id="${id}"]').textContent.replace(/[\\u200b\\n]/g, "")`,
  );
const told = (said: string) => until(said, async () => (await hands.ui.toast()).startsWith(said));
const retype = async (id: string, text: string) => {
  await hands.run(
    `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="${id}"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(text)}); window.DECK.ed.commit(); })()`,
  );
  await hands.settled();
};
const typing = (id: string, text: string) =>
  hands.run(
    `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="${id}"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`,
  );
const stillTyping = (): Promise<boolean> =>
  hands.run(`!!document.querySelector('#stage [contenteditable=true]')`);
const looks = (): Promise<number> =>
  hands.run(
    `performance.getEntriesByType('resource').filter(e => e.name.includes('api/since')).length`,
  );
const byAI = async (op: string, n?: number) => {
  const before = await looks();
  expect(
    (
      await fetch(`${await hands.run("location.origin")}/api/edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: `pages/${PAGE}.forge`,
          op,
          by: "AI",
          ...(n === undefined ? {} : { n }),
        }),
      })
    ).status,
  ).toBe(200);
  await until("网页问过外面改了什么", async () => (await looks()) > before);
};
const beside =
  (change: (raw: any) => void, page = SECOND) =>
  (dir: string) => {
    const raw = read(dir, PAGE);
    change(raw);
    writeFileSync(at(dir, page), JSON.stringify(raw, null, 2) + "\n");
  };
const titled = (text: string) => (raw: any) =>
  void (raw.zh.blocks.find((b: any) => b.id === "title").tbox = text);
const menu = async (label: string) => {
  await hands.run(
    `document.querySelector('#fe-ths .fe-th.cur').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 300 }))`,
  );
  await hands.run(
    `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === ${JSON.stringify(label)}).click()`,
  );
};
const onCard = async (n: number, label: string) => {
  await click(`#fe-strip .fe-side[data-n="${n}"] .fe-side-more`);
  await hands.run(
    `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === ${JSON.stringify(label)}).click()`,
  );
};
const offered = async (n: number): Promise<string[]> => {
  await click(`#fe-strip .fe-side[data-n="${n}"] .fe-side-more`);
  const rows = (await hands.run(
    `[...document.querySelectorAll('#fe-pop.open .fe-mi')].map(n => n.querySelector('.fe-ml').textContent + (n.disabled ? '（灰）' : ''))`,
  )) as string[];
  await click(`#fe-strip .fe-side[data-n="${n}"] .fe-side-more`);
  return rows;
};
const tiles = () =>
  hands.run(
    `[...document.querySelectorAll('#fe-over .fe-take')].map(n => [n.querySelector('.fe-tile-name').textContent, n.querySelector('.b[data-id="title"]')?.textContent.replace(/[\\u200b\\n]/g, "") ?? null, [...n.querySelectorAll('.fe-b, .fe-using')].map(b => b.textContent).join()])`,
  ) as Promise<[string, string | null, string][]>;
const board = async (rows: [string, string, string][]) => {
  let seen: unknown;
  await until(
    "并排都画好",
    async () => JSON.stringify((seen = await tiles())) === JSON.stringify(rows),
  ).catch(() => expect(seen).toEqual(rows));
};
const waiting = {
    id: "w",
    kind: "el",
    lang: "zh",
    quote: "",
    at: { e: "only-his", text: "他那个方案里的一块" },
    to: "people",
    waits: "0123456789abcdef 小王/2",
    msgs: [{ by: "小王", ts: "2026-12-20T01:02:00.000Z", text: "这一块去掉" }],
  },
  talk = (thread: object) => ({
    v: 2,
    deck: "",
    pages: { stores: { marks: [thread] } },
    all: [],
    choices: {},
  });
const onTile = (n: number, css: string, text?: string) =>
  click(`#fe-over .fe-take[data-n="${n}"] ${css}`, text);

describe.skipIf(!hasChrome())("网页上的方案（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test(
    "从页的菜单加两个方案，改第二个的字存好，用这个：页面文件换成它；换回来，页面文件一个字节都不差；每一步都能撤",
    () =>
      hands.withDeck(async dir => {
        const before = file(dir, PAGE),
          old = words(dir, PAGE);
        await hands.go("stores");
        expect([await marks(), await sides()]).toEqual([[], []]);
        await menu("加一个方案");
        await sees("方案 2", "title", old);
        expect([await marks(), await sides()]).toEqual([["1/2"], ["方案 1", "方案 2"]]);
        await retype("title", "第二版的标题");
        expect([await hands.unsaved(), await railWords("stores", "title")]).toEqual([1, old]);
        await hands.key("s", META);
        await hands.saved();
        expect([words(dir, SECOND), file(dir, PAGE)]).toEqual(["第二版的标题", before]);
        await onCard(2, "用这个方案");
        await told("第 3 页换成了方案 2");
        expect([words(dir, PAGE), words(dir, FIRST), await looking(), await marks()]).toEqual([
          "第二版的标题",
          old,
          "方案 2",
          ["2/2"],
        ]);
        await until(
          "缩略图换成它",
          async () => (await railWords("stores", "title")) === "第二版的标题",
        );
        await click("#fe-strip .fe-side-name", "方案 1");
        await sees("方案 1", "title", old);
        await onCard(1, "用这个方案");
        await until("换回原来的", async () => file(dir, PAGE) === before);
        await told("第 3 页换成了方案 1");
        await click("#toast .fe-way", "撤销");
        await told("撤掉了");
        expect([words(dir, PAGE), words(dir, FIRST)]).toEqual(["第二版的标题", old]);
        expect(
          await hands.run(
            `fetch('api/changes').then(r => r.json()).then(j => j.changes.map(c => c.op))`,
          ),
        ).toEqual(["variant-add", "text", "variant-use"]);
      }),
    60_000,
  );

  test(
    "页面下方的方案带：一个方案一张小图，画的是它自己，正在用的那张右下角打着钩；点小图、按 Option 加左右键换着看；每张小图有省略号，点开能用这个方案、照这个再加一个、删除，正在用的不能删；加号再加一个；没有方案的页和母版里没有这一条，页面不被它盖住",
    () =>
      hands.withDeck(async dir => {
        const old = words(dir, PAGE),
          cards = () =>
            hands.run(
              `[...document.querySelectorAll('#fe-strip .fe-side')].map(n => [n.querySelector('.fe-side-name').textContent, n.querySelector('.fe-fr .b[data-id="title"]')?.textContent.replace(/[\\u200b\\n]/g, '') ?? null, n.querySelector('.fe-using .fe-i') ? '钩' : '没钩'].join('|'))`,
            ) as Promise<string[]>,
          room = () =>
            hands.run(
              `(() => { const strip = document.querySelector('#fe-strip').getBoundingClientRect(), page = window.DECK.current().el.getBoundingClientRect(); return [strip.height > 0, strip.height === 0 || page.bottom <= strip.top]; })()`,
            ) as Promise<[boolean, boolean]>;
        await hands.go("stores");
        expect(await room()).toEqual([false, true]);
        await menu("加一个方案");
        await sees("方案 2", "title", old);
        await retype("title", "第二版");
        await hands.key("s", META);
        await hands.saved();
        await until(
          "小图跟着改",
          async () => (await cards()).join("；") === `方案 1|${old}|钩；方案 2|第二版|没钩`,
        );
        expect(await room()).toEqual([true, true]);
        expect([await offered(1), await offered(2)]).toEqual([
          [
            "正在用这个方案（灰）",
            "写说明",
            "照这个再加一个",
            "移动",
            "并排看方案",
            "删除方案（灰）",
          ],
          ["用这个方案", "写说明", "照这个再加一个", "移动", "并排看方案", "删除方案"],
        ]);
        await hands.key("ArrowRight", ALT);
        await sees("方案 1", "title", old);
        expect(await cards()).toEqual([`方案 1|${old}|钩`, "方案 2|第二版|没钩"]);
        await hands.key("ArrowLeft", ALT);
        await sees("方案 2", "title", "第二版");
        await click("#fe-strip .fe-side-add");
        await sees("方案 3", "title", old);
        await onCard(2, "照这个再加一个");
        await sees("方案 4", "title", "第二版");
        await onCard(2, "删除方案");
        await told("删掉了第 3 页的方案 2");
        await until(
          "带子上少了它",
          async () =>
            (await cards()).join("；") ===
            `方案 1|${old}|钩；方案 3|${old}|没钩；方案 4|第二版|没钩`,
        );
        await onCard(3, "用这个方案");
        await told("第 3 页换成了方案 3");
        await until(
          "钩跟着换",
          async () =>
            (await cards()).join("；") ===
            `方案 1|${old}|没钩；方案 3|${old}|钩；方案 4|第二版|没钩`,
        );
        await onCard(4, "删除方案");
        await told("删掉了第 3 页的方案 4");
        await hands.go("summary");
        expect([await room(), await sides()]).toEqual([[false, true], []]);
        await hands.go("stores");
        await until("回来还在", async () => (await sides()).join() === "方案 1,方案 3");
        expect(await inUse()).toBe("方案 3");
        await hands.key("m");
        await until("母版里没有", async () => !(await room())[0]);
      }),
    60_000,
  );

  test(
    "每个方案下面写着它是什么：有说明写说明，没有就写谁、几时加的，都没有的留一个「写一句说明」的位置；点这一行直接写，回车存、能撤销，Esc 不存；并排看里都写全；这一行在带子里，页面不被盖住",
    () =>
      hands.withDeck(async () => {
        const lines = () =>
            hands.run(
              `[...document.querySelectorAll('#fe-strip .fe-side')].map(n => { const line = n.querySelector('.fe-side-note'); return line.classList.contains('fe-empty') ? '' : line.textContent + '|' + line.title.split('\\n').slice(0, -1).join('/'); })`,
            ) as Promise<string[]>,
          fits = () =>
            hands.run(
              `(() => { const strip = document.querySelector('#fe-strip').getBoundingClientRect(), page = window.DECK.current().el.getBoundingClientRect(); return page.bottom <= strip.top + 1 && [...document.querySelectorAll('#fe-strip .fe-side-note')].every(n => n.getBoundingClientRect().bottom <= strip.bottom + 1); })()`,
            ) as Promise<boolean>,
          shows = async (what: string, want: string[]) => {
            let seen: string[] = [];
            await until(
              what,
              async () => (seen = await lines()).join("；") === want.join("；"),
            ).catch(() => expect(seen).toEqual(want));
          },
          write = async (card: number, words: string, key: string) => {
            await click(`#fe-strip .fe-side:nth-child(${card}) .fe-side-note`);
            await until("出输入框", () =>
              hands.run(`document.activeElement.classList.contains('fe-side-note-in')`),
            );
            await hands.run(
              `(document.activeElement.select(), document.execCommand('insertText', false, ${JSON.stringify(words)}))`,
            );
            await hands.key(key);
          };
        await hands.go("stores");
        const origin = await hands.run("location.origin"),
          add = (by: string, note?: string) =>
            fetch(`${origin}/api/edit`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                file: `pages/${PAGE}.forge`,
                op: "variant-add",
                by,
                ...(note ? { note } : {}),
              }),
            });
        expect((await add("小王", "标题改成问句，图放左边")).status).toBe(200);
        expect((await add("小李")).status).toBe(200);
        const noted = "标题改成问句，图放左边|标题改成问句，图放左边/小王 刚刚";
        await shows("带子上写着说明", ["", noted, "小李 刚刚|小李 刚刚"]);
        expect(await fits()).toBe(true);
        await write(3, "只留三座城市", "Enter");
        await told("方案 3 的说明改了");
        await shows("改的说明写上了", ["", noted, "只留三座城市|只留三座城市/小李 刚刚"]);
        await click("#toast .fe-way", "撤销");
        await shows("撤销退回去", ["", noted, "小李 刚刚|小李 刚刚"]);
        await write(1, "不想存的", "Escape");
        await write(1, "原来的表格版", "Enter");
        await shows("原来那个也能写", ["原来的表格版|原来的表格版", noted, "小李 刚刚|小李 刚刚"]);
        expect(
          await hands.run(
            `[document.body.classList.contains('fe-overview'), !!document.querySelector('.fe-side-note-in')]`,
          ),
        ).toEqual([false, false]);
        await click("#fe-strip .fe-sides > .fe-b", "并排看");
        const shown = (await until("并排画好", async () => {
          const rows = (await hands.run(
            `[...document.querySelectorAll('#fe-over .fe-take')].map(n => [n.querySelector('.fe-tile-note')?.textContent ?? null, n.querySelector('.fe-tile-made')?.textContent ?? null])`,
          )) as (string | null)[][];
          return rows.length === 3 && rows;
        })) as (string | null)[][];
        expect(shown).toEqual([
          ["原来的表格版", null],
          ["标题改成问句，图放左边", "小王 刚刚"],
          [null, "小李 刚刚"],
        ]);
      }),
    60_000,
  );

  test(
    "拖小图换方案的顺序：拖的时候出一条插入线，放下以后顺序换了、方案的号不变、看着的还是原来那个；省略号里也能往前往后挪；按键换方案、左边的「几/几」、并排看都跟着新顺序；能撤销",
    () =>
      hands.withDeck(async () => {
        await hands.go("stores");
        const origin = await hands.run("location.origin");
        for (const _ of [2, 3])
          expect(
            (
              await fetch(`${origin}/api/edit`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ file: `pages/${PAGE}.forge`, op: "variant-add" }),
              })
            ).status,
          ).toBe(200);
        const order = async (want: string) => {
            let seen = "";
            await until(
              `顺序是 ${want}`,
              async () => (seen = (await sides()).join()) === want,
            ).catch(() => expect(seen).toBe(want));
          },
          card = (n: number, fx = 0.5) => hands.on(`#fe-strip .fe-side[data-n="${n}"] .fe-fr`, fx);
        await order("方案 1,方案 2,方案 3");
        const from = await card(3),
          to = await card(2, 0.2);
        await hands.mouse("mousePressed", from);
        await hands.mouse("mouseMoved", [(from[0] + to[0]) / 2, from[1] + 4]);
        await hands.mouse("mouseMoved", to);
        expect(
          await hands.run(
            `[!!document.querySelector('#fe-strip .fe-side-line:not([hidden])'), document.querySelector('#fe-strip .fe-side[data-n="3"]').classList.contains('fe-moving')]`,
          ),
        ).toEqual([true, true]);
        await hands.mouse("mouseReleased", to);
        await told("方案 3 挪到了第 2 个");
        await order("方案 1,方案 3,方案 2");
        expect([await looking(), await inUse(), await marks()]).toEqual([
          "方案 1",
          "方案 1",
          ["1/3"],
        ]);
        expect(await hands.run(`!!document.querySelector('#fe-strip .fe-side-line')`)).toBe(false);
        await hands.key("ArrowRight", ALT);
        await until("按键走到方案 3", async () => (await looking()) === "方案 3");
        await click("#fe-strip .fe-sides > .fe-b", "并排看");
        await until(
          "并排也是新顺序",
          async () => (await tiles()).map(([name]) => name).join() === "方案 1,方案 3,方案 2",
        );
        await hands.key("Escape");
        await order("方案 1,方案 3,方案 2");
        await click(`#fe-strip .fe-side[data-n="3"] .fe-side-more`);
        await hands.run(
          `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === '移动').onpointerenter()`,
        );
        await hands.run(
          `[...document.querySelectorAll('#fe-sub.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === '往前一格').click()`,
        );
        await told("方案 3 挪到了第 1 个");
        await order("方案 3,方案 1,方案 2");
        await until("左边写着第 2 个在用", async () => (await marks()).join() === "2/3");
        await click("#toast .fe-way", "撤销");
        await order("方案 1,方案 3,方案 2");
        await until("左边跟着退回", async () => (await marks()).join() === "1/3");
        await hands.ui.openPanel("history");
        await until("历史里有挪方案那一条", () =>
          hands.run(
            `[...document.querySelectorAll('#rv .fe-change')].some(n => n.textContent.includes('方案 3 挪到第 2 个'))`,
          ),
        );
        await hands.run(
          `[...[...document.querySelectorAll('#rv .fe-change')].find(n => n.textContent.includes('方案 3 挪到第 2 个')).querySelectorAll('button')].find(b => b.textContent === '撤掉').click()`,
        );
        await order("方案 1,方案 2,方案 3");
      }),
    60_000,
  );

  test(
    "并排看：每个方案都画出来，点图进去看，用这个、删掉都在图下面；点缩略图上的记号也能打开",
    () =>
      hands.withDeck(
        async dir => {
          const old = words(dir, PAGE),
            before = file(dir, PAGE);
          await hands.go("cover");
          await until("记号", async () => (await marks()).join() === "1/3");
          await click("#fe-ths .fe-takes");
          await board([
            ["方案 1", old, "正在用"],
            ["方案 2", "第二版", "用这个,删掉"],
            ["方案 3", "第三版", "用这个,删掉"],
          ]);
          await onTile(3, ".fe-b", "用这个");
          await board([
            ["方案 1", old, "用这个,删掉"],
            ["方案 2", "第二版", "用这个,删掉"],
            ["方案 3", "第三版", "正在用"],
          ]);
          expect([words(dir, PAGE), await marks()]).toEqual(["第三版", ["3/3"]]);
          await onTile(1, ".fe-b", "删掉");
          await board([
            ["方案 2", "第二版", "用这个,删掉"],
            ["方案 3", "第三版", "正在用"],
          ]);
          await told("删掉了第 3 页的方案 1");
          expect(existsSync(at(dir, FIRST))).toBe(false);
          await click("#toast .fe-way", "撤销");
          await board([
            ["方案 1", old, "用这个,删掉"],
            ["方案 2", "第二版", "用这个,删掉"],
            ["方案 3", "第三版", "正在用"],
          ]);
          expect(file(dir, FIRST)).toBe(before);
          await click("#fe-over .fe-add-take");
          await board([
            ["方案 1", old, "用这个,删掉"],
            ["方案 2", "第二版", "用这个,删掉"],
            ["方案 3", "第三版", "正在用"],
            ["方案 4", "第三版", "用这个,删掉"],
          ]);
          await onTile(2, ".fe-fr");
          await sees("方案 2", "title", "第二版");
          expect([await hands.here(), await hands.ui.overviewShown()]).toEqual(["stores", false]);
        },
        dir => {
          beside(titled("第二版"))(dir);
          beside(titled("第三版"), "stores~3")(dir);
        },
      ),
    60_000,
  );

  test(
    "总览、放映、翻到别的页，都是正在用的那个；在方案上没保存的改动留着，撤销会跳回那个方案",
    () =>
      hands.withDeck(
        async dir => {
          const old = words(dir, PAGE);
          await hands.go("stores");
          await until("有方案", async () => (await sides()).length === 2);
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await hands.pick("sub");
          await hands.key("ArrowRight");
          await until("挪了一下", async () => (await hands.unsaved()) === 1);
          await hands.settled();
          expect(await hands.ui.unsavedPages()).toEqual([3]);
          await hands.run(`window.DECK.shell.set("over")`);
          await until("总览", async () => (await texts("#fe-over .fe-tile")).length > 4);
          expect(
            await hands.run(
              `[...document.querySelectorAll('#fe-over .slide')].find(s => s.dataset.page === 'stores').querySelector('.b[data-id="title"]').textContent.replace(/[\\u200b\\n]/g, "")`,
            ),
          ).toBe(old);
          await hands.run(`window.DECK.shell.set("edit")`);
          await hands.go("next");
          await hands.go("stores");
          expect([await looking(), await hands.words("title"), await hands.unsaved()]).toEqual([
            "方案 1",
            old,
            1,
          ]);
          await hands.go("next");
          await hands.key("z", META);
          await sees("方案 2", "title", "第二版");
          expect([await hands.here(), await hands.unsaved()]).toEqual(["stores", 0]);
          await hands.run(`window.DECK.shell.set("show")`);
          await until("放映", async () => !(await hands.ui.editing()));
          expect([await hands.here(), await hands.words("title")]).toEqual(["stores", old]);
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "方案上能拖、加、删、改属性，都写进那个方案的文件；没保存时先问，不直接换",
    () =>
      hands.withDeck(
        async dir => {
          const page = file(dir, PAGE),
            was = block(dir, SECOND, "sub").bbox;
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await hands.pick("sub");
          await hands.key("ArrowRight");
          await hands.settled();
          await hands.key("Escape");
          await hands.pick("title");
          await hands.key("Backspace");
          await until("两处没保存", async () => (await hands.unsaved()) === 2);
          await hands.settled();
          await onCard(2, "用这个方案");
          await told("先保存或放弃没保存的改动");
          expect(file(dir, PAGE)).toBe(page);
          await click("#toast .fe-way", "保存");
          await hands.saved();
          expect([
            block(dir, SECOND, "sub").bbox[0] > was[0],
            block(dir, SECOND, "title"),
            file(dir, PAGE),
          ]).toEqual([true, null, page]);
          expect(await looking()).toBe("方案 2");
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "AI 在外面加方案、改方案、换方案、删方案：开着的网页都跟上，没有重新加载",
    () =>
      hands.withDeck(async dir => {
        const old = words(dir, PAGE);
        await hands.go("stores");
        beside(titled("AI 写的"))(dir);
        await until("记号出来", async () => (await marks()).join() === "1/2");
        await told("外面写了第 3 页的方案");
        await click("#fe-strip .fe-side-name", "方案 2");
        await sees("方案 2", "title", "AI 写的");
        outside(dir, SECOND, titled("AI 又改了"));
        await sees("方案 2", "title", "AI 又改了");
        const post = (body: object) =>
          fetch(`${hereUrl}api/edit`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
        hereUrl = await hands.run("location.origin + '/'");
        expect(
          (await post({ file: "pages/03-stores.forge", op: "variant-use", n: 2, by: "AI" })).status,
        ).toBe(200);
        await until("换了", async () => (await marks()).join() === "2/2");
        await sees("方案 2", "title", "AI 又改了");
        await until(
          "只说换了用的方案，不说写了方案",
          async () => (await hands.ui.toast()) === "外面换了第 3 页用的方案",
        );
        await click("#fe-strip .fe-side-name", "方案 1");
        await sees("方案 1", "title", old);
        expect(
          (await post({ file: "pages/03-stores.forge", op: "variant-del", n: 1, by: "AI" })).status,
        ).toBe(200);
        await until("没有别的方案了", async () => (await marks()).length === 0);
        expect([await hands.words("title"), await sides(), await hands.reloaded()]).toEqual([
          "AI 又改了",
          [],
          false,
        ]);
      }),
    60_000,
  );

  test(
    "在方案 1 上字还没打完，外面换成了方案 2：存下来的字在方案 1 里，方案 2 不动；停手以后还留在方案 1 上，下面的带子写着方案 2 正在用，点一下就过去",
    () =>
      hands.withDeck(
        async dir => {
          await hands.go("stores");
          await typing("title", "在方案一上打的字");
          await byAI("variant-use", 2);
          expect([await stillTyping(), await hands.words("title")]).toEqual([
            true,
            "在方案一上打的字",
          ]);
          await hands.key("s", META);
          await told("保存了 1 处");
          expect([words(dir, FIRST), words(dir, PAGE), await hands.unsaved()]).toEqual([
            "在方案一上打的字",
            "第二版",
            0,
          ]);
          await hands.key("Escape");
          await told("外面换了第 3 页用的方案");
          await sees("方案 1", "title", "在方案一上打的字");
          expect(await inUse()).toBe("方案 2");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "方案 2 看过，回到方案 1 上打字，外面换成了方案 2：存完接着打，还是在方案 1 上，再存也写进方案 1",
    () =>
      hands.withDeck(
        async dir => {
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await click("#fe-strip .fe-side-name", "方案 1");
          await sees("方案 1", "title", words(dir, PAGE));
          await typing("title", "先打一句");
          await byAI("variant-use", 2);
          await hands.key("s", META);
          await until(
            "第一句存进方案 1",
            async () => existsSync(at(dir, FIRST)) && words(dir, FIRST) === "先打一句",
          );
          await sees("方案 1", "title", "先打一句");
          expect(await stillTyping()).toBe(true);
          await hands.run(`document.execCommand('insertText', false, "，再打一句")`);
          await hands.key("s", META);
          await until("第二句也存进方案 1", async () => words(dir, FIRST) === "先打一句，再打一句");
          expect([words(dir, PAGE), await marks()]).toEqual(["第二版", ["2/2"]]);
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "在方案 2 上字还没打完，外面正好换成用它：字存得上，在页面文件里",
    () =>
      hands.withDeck(
        async dir => {
          const old = words(dir, PAGE);
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await typing("title", "在方案二上打的字");
          await byAI("variant-use", 2);
          await hands.key("s", META);
          await told("保存了 1 处");
          expect([
            words(dir, PAGE),
            words(dir, FIRST),
            await hands.unsaved(),
            await looking(),
            await hands.words("title"),
          ]).toEqual(["在方案二上打的字", old, 0, "方案 2", "在方案二上打的字"]);
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "页面原来只有一个方案，字还没打完，外面加了方案 2 又换成用它：字还是存在原来那个方案里",
    () =>
      hands.withDeck(async dir => {
        const old = words(dir, PAGE);
        await hands.go("stores");
        await typing("title", "在原来那版上打的字");
        await byAI("variant-add");
        expect(await stillTyping()).toBe(true);
        await fetch(`${await hands.run("location.origin")}/api/edit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: `pages/${PAGE}.forge`, op: "variant-use", n: 2, by: "AI" }),
        });
        await hands.key("s", META);
        await told("保存了 1 处");
        expect([words(dir, FIRST), words(dir, PAGE), await hands.unsaved()]).toEqual([
          "在原来那版上打的字",
          old,
          0,
        ]);
        await hands.key("Escape");
        await sees("方案 2", "title", old);
      }),
    60_000,
  );

  for (const [how, leave] of [
    ["按保存", () => hands.key("s", META)],
    ["点到别处", () => hands.key("Escape")],
  ] as const)
    test(
      `在方案 2 上字还没打完，外面把它删了，再${how}：说清没保存的改动没了，页面回到方案 1，没有剩下的未保存`,
      () =>
        hands.withDeck(
          async dir => {
            const before = file(dir, PAGE);
            await hands.go("stores");
            await click("#fe-strip .fe-side-name", "方案 2");
            await sees("方案 2", "title", "第二版");
            await typing("title", "在方案二上打的字");
            await byAI("variant-del", 2);
            expect([await stillTyping(), await hands.words("title")]).toEqual([
              true,
              "在方案二上打的字",
            ]);
            await leave();
            await told("外面删了第 3 页的方案，你在那上面没保存的改动也没了");
            expect([
              await hands.unsaved(),
              await hands.words("title"),
              await stillTyping(),
              existsSync(at(dir, SECOND)),
              file(dir, PAGE),
            ]).toEqual([0, words(dir, PAGE), false, false, before]);
          },
          beside(titled("第二版")),
        ),
      60_000,
    );

  const TYPED = "在方案一上打的字",
    goneFirst = async (dir: string, leave: () => Promise<void>) => {
      await hands.go("stores");
      await typing("title", TYPED);
      await byAI("variant-use", 2);
      await byAI("variant-del", 1);
      expect([await stillTyping(), await hands.words("title")]).toEqual([true, TYPED]);
      await leave();
      expect([
        await hands.words("title"),
        await hands.unsaved(),
        words(dir, PAGE),
        existsSync(at(dir, FIRST)),
      ]).toEqual([TYPED, 1, "第二版", false]);
    },
    ends = async (dir: string, title: string) => {
      await until("没有没保存的了", async () => (await hands.unsaved()) === 0);
      await hands.settled();
      expect([
        await hands.words("title"),
        words(dir, PAGE),
        existsSync(at(dir, FIRST)),
        existsSync(at(dir, SECOND)),
        await hands.ui.clashShown(),
        await hands.ui.saveButton(),
      ]).toEqual([title, title, false, false, false, null]);
    },
    asks = async () => {
      await told("外面删了第 3 页的方案");
      expect(await texts("#fe-banner.open .fe-said")).toEqual([
        "第 3 页你改了还没保存，外面也改了",
      ]);
    };

  test(
    "在方案 1 上字还没打完，外面换成方案 2 又删了方案 1，再点到别处：打的字还在，没存，问选留哪份；选用外面的，就是方案 2 的字",
    () =>
      hands.withDeck(
        async dir => {
          await goneFirst(dir, () => hands.key("Escape"));
          await asks();
          await hands.ui.command("both-choose");
          await hands.ui.command("both-theirs");
          await ends(dir, "第二版");
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "在方案 1 上字还没打完，外面换成方案 2 又删了方案 1，再点到别处，选都留着：保存时再问，用我的就写进现在这一页",
    () =>
      hands.withDeck(
        async dir => {
          await goneFirst(dir, () => hands.key("Escape"));
          await asks();
          await hands.ui.command("both-choose");
          await hands.ui.command("both-keep");
          await hands.settled();
          expect([await hands.words("title"), await hands.unsaved()]).toEqual([TYPED, 1]);
          await hands.key("s", META);
          await until("问留哪份", () => hands.ui.clashShown());
          expect(words(dir, PAGE)).toBe("第二版");
          await hands.ui.command("clash-mine");
          await ends(dir, TYPED);
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  for (const [label, choice, title] of [
    ["用文件里的，就是方案 2 的字", "clash-theirs", "第二版"],
    ["用我的，就写进现在这一页", "clash-mine", TYPED],
  ] as const)
    test(
      `在方案 1 上字还没打完，外面换成方案 2 又删了方案 1，直接按保存：打的字还在，没存，当场问留哪份；${label}`,
      () =>
        hands.withDeck(
          async dir => {
            await goneFirst(dir, () => hands.key("s", META));
            await until("问留哪份", () => hands.ui.clashShown());
            await hands.ui.command(choice);
            await ends(dir, title);
          },
          beside(titled("第二版")),
        ),
      60_000,
    );

  test(
    "在方案 2 上字还没打完，外面把整页删了，再按保存：说清删了页，没保存的改动没了",
    () =>
      hands.withDeck(
        async dir => {
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await typing("title", "在方案二上打的字");
          for (const page of [PAGE, SECOND]) rmSync(at(dir, page));
          await hands.key("s", META);
          await told("外面删了 1 页，你在那上面没保存的改动也没了");
          expect([
            await hands.unsaved(),
            await hands.run("window.DECK.pages.includes('stores')"),
          ]).toEqual([0, false]);
        },
        beside(titled("第二版")),
      ),
    60_000,
  );

  test(
    "在方案 2 上讲稿还没写完，外面把它删了，再按保存：说清没保存的改动没了，没有剩下的未保存",
    () =>
      hands.withDeck(
        async dir => {
          const before = file(dir, PAGE);
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await until(
            "讲稿是方案 2 的",
            async () => (await hands.ui.noteTexts())[0] === "第二版的讲稿",
          );
          await hands.clickAt(await hands.ui.noteCentre(0));
          await hands.ui.selectNote();
          await hands.run(`document.execCommand('insertText', false, '写到一半的讲稿')`);
          await byAI("variant-del", 2);
          await hands.key("s", META);
          await told("外面删了第 3 页的方案，你在那上面没保存的改动也没了");
          await hands.key("Escape");
          await hands.settled();
          expect([await hands.unsaved(), file(dir, PAGE), await hands.ui.noteTexts()]).toEqual([
            0,
            before,
            (read(dir, PAGE).zh.notes ?? []).map((n: any) => n.text),
          ]);
        },
        beside(raw => {
          titled("第二版")(raw);
          raw.zh.notes = [{ text: "第二版的讲稿" }];
        }),
      ),
    60_000,
  );

  test(
    "删页、撤销，复制页：方案跟着；页在方案上看着的时候删也一样",
    () =>
      hands.withDeck(
        async dir => {
          const { length } = await hands.run(`window.DECK.pages`);
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await hands.ui.command("page-delete");
          await until(
            "页少了一张",
            async () => (await hands.run(`window.DECK.pages.length`)) === length - 1,
          );
          await hands.key("s", META);
          await hands.saved();
          expect([existsSync(at(dir, SECOND)), await marks()]).toEqual([false, []]);
          await hands.run(
            `fetch('api/changes').then(r => r.json()).then(j => fetch('api/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: j.changes.at(-1).id }) }))`,
          );
          await until("页回来了，方案也回来了", async () => (await marks()).join() === "1/2");
          expect(words(dir, SECOND)).toBe("第二版");
          await hands.go("stores");
          await hands.ui.command("page-duplicate");
          await until(
            "复制了一页",
            async () => (await hands.run(`window.DECK.pages.length`)) === length + 1,
          );
          await hands.key("s", META);
          await hands.saved();
          await until("复制的页也有方案", async () => (await marks()).join() === "1/2,1/2");
          expect(words(dir, "stores-2~2")).toBe("第二版");
        },
        dir => {
          ownRepo(dir);
          beside(titled("第二版"))(dir);
        },
      ),
    60_000,
  );

  const seconds = (dir: string) => {
    ownRepo(dir);
    beside(titled("头一批只开两家"))(dir);
    outside(dir, "02-summary", titled("头一批的总结"));
  };
  const watchErrors = () =>
    hands.run(
      `(() => { window.errors = []; addEventListener('error', e => errors.push(e.message)); addEventListener('unhandledrejection', e => errors.push(String(e.reason))); })()`,
    );
  const deletePage = async () => {
    const { length } = await hands.run(`window.DECK.pages`);
    await hands.ui.command("page-delete");
    await until(
      "页少了一张",
      async () => (await hands.run(`window.DECK.pages.length`)) === length - 1,
    );
    await hands.settled();
  };

  test(
    "有方案的页删了还没保存：查找不列它的方案，全部替换照样换掉别的页，说清换了几处，存得上",
    () =>
      hands.withDeck(async dir => {
        await watchErrors();
        await hands.go("stores");
        await deletePage();
        await hands.ui.command("find-open");
        await until("查找卡打开", () => hands.ui.findShown());
        await hands.ui.fillFind("头一批", "第一批");
        await until("查到", async () => (await hands.ui.findHits()).length > 0);
        expect(await hands.ui.findHits()).toEqual(["第 2 页　头一批的总结"]);
        await hands.click("#fe-find [data-cmd=find-replace-all]");
        await told("换了 1 处");
        await hands.key("Escape");
        await hands.key("s", META);
        await hands.saved();
        expect([
          words(dir, "02-summary"),
          existsSync(at(dir, PAGE)),
          existsSync(at(dir, SECOND)),
          await hands.run("window.errors"),
        ]).toEqual(["第一批的总结", false, false, []]);
      }, seconds),
    60_000,
  );

  test(
    "查到的方案，页刚删掉就点它：说清那里删掉了，重新查一遍，页面不出错",
    () =>
      hands.withDeck(async () => {
        await watchErrors();
        await hands.go("stores");
        await deletePage();
        await hands.run("window.DECK.ed.undo()");
        await until("页回来了", async () => (await marks()).join() === "1/2");
        await hands.ui.command("find-open");
        await until("查找卡打开", () => hands.ui.findShown());
        await hands.ui.fillFind("头一批", "第一批");
        await until("两处都查到", async () => (await hands.ui.findHits()).length === 2);
        await hands.run(
          `(() => { const hit = [...document.querySelectorAll('#fe-find .fe-hit')].find(n => n.textContent.includes('方案 2')); window.DECK.ed.redo(); hit.click(); })()`,
        );
        await told("那里刚删掉，重新查了一遍");
        await until(
          "只剩别的页的",
          async () => (await hands.ui.findHits()).join() === "第 2 页　头一批的总结",
        );
        expect(await hands.run("window.errors")).toEqual([]);
      }, seconds),
    60_000,
  );

  for (const [how, back] of [
    ["撤销删除", "undo"],
    ["放弃改动", "discard"],
  ] as const)
    test(
      `有方案的页删了还没保存，外面改了它的方案 2，再${how}：看方案 2，是外面改过的`,
      () =>
        hands.withDeck(async dir => {
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "头一批只开两家");
          await click("#fe-strip .fe-side-name", "方案 1");
          await sees("方案 1", "title", words(dir, PAGE));
          await deletePage();
          outside(dir, SECOND, titled("外面又写了"));
          outside(dir, "05-next", titled("外面也改了这页"));
          await until("外面改的到了页面上", async () =>
            (
              await hands.run(
                `window.DECK.list().find(s => s.dataset.page === 'next')?.textContent ?? ''`,
              )
            ).includes("外面也改了这页"),
          );
          await hands.settled();
          await hands.run(`(window.DECK.ed.${back}(), true)`);
          await until("页回来了", async () => (await marks()).join() === "1/2");
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "外面又写了");
        }, seconds),
      60_000,
    );

  test(
    "自己复制一页有方案的页再保存：提示说保存了几处，不说是外面写的方案",
    () =>
      hands.withDeck(async dir => {
        await hands.go("stores");
        await hands.ui.command("page-duplicate");
        await until(
          "复制了一页",
          async () =>
            (await hands.run(`window.DECK.pages.filter(p => p.startsWith('stores')).length`)) === 2,
        );
        await hands.settled();
        await hands.run(
          `(() => { const toast = document.getElementById('toast'); window.said = []; new MutationObserver(() => said.push(toast.textContent)).observe(toast, { childList: true, characterData: true, subtree: true }); })()`,
        );
        const before = await looks();
        await hands.key("s", META);
        await told("保存了 1 处");
        await until("网页问过外面改了什么", async () => (await looks()) > before);
        outside(dir, "02-summary", titled("外面改的"));
        await told("外面改了第 2 页");
        expect([
          (await hands.run("window.said")).filter((said: string) => said.includes("方案")),
          words(dir, "stores-2~2"),
          await marks(),
        ]).toEqual([[], "头一批只开两家", ["1/2", "1/2"]]);
      }, seconds),
    60_000,
  );

  test(
    "画不出来的方案说清为什么，留在原来那个",
    () =>
      hands.withDeck(async dir => {
        await hands.go("stores");
        writeFileSync(
          at(dir, SECOND),
          JSON.stringify({ ...read(dir, PAGE), layout: "没有的版式" }),
        );
        await until("记号出来", async () => (await marks()).join() === "1/2");
        await click("#fe-strip .fe-side-name", "方案 2");
        await told("方案 2 画不出来");
        expect([await looking(), await hands.words("title")]).toEqual(["方案 1", words(dir, PAGE)]);
      }),
    60_000,
  );

  test(
    "只有没在用的方案 2 写了网页效果：放映时从改动历史点到方案 2，样式和脚本都跑起来，不重新加载；翻走就停，正在用的那个没有；外面改了那份样式，再点到它是新的样式",
    () =>
      hands.withDeck(
        async dir => {
          const outline = () =>
              hands.run(
                `(s => [s.dataset.file, getComputedStyle(s).outlineColor, getComputedStyle(s).outlineStyle])(window.DECK.current().el)`,
              ),
            ran = () => hands.run(`(window.ran || []).join()`),
            row = () => hands.run(`document.querySelector('#rv .fe-change').click()`);
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await retype("title", "在方案二上改的");
          await hands.key("s", META);
          await until("存进方案 2", async () => words(dir, SECOND) === "在方案二上改的");
          expect([await outline(), await ran()]).toEqual([
            [`pages/${SECOND}.forge`, expect.any(String), "none"],
            "",
          ]);
          await hands.ui.setView("show");
          expect([(await outline())[0], await ran()]).toEqual([`pages/${PAGE}.forge`, ""]);
          await click("#fe-bar [data-cmd=comment-panel-toggle]");
          await click(".fe-side-head .fe-square[title=更多]");
          await click("#fe-pop.open .fe-mi .fe-ml", "改动历史");
          await until("历史里有这一条", () =>
            hands.run(`!!document.querySelector('#rv .fe-change')`),
          );
          await row();
          await until("方案 2 的效果跑起来", async () => (await ran()) === "in");
          expect(await outline()).toEqual([`pages/${SECOND}.forge`, "rgb(1, 2, 3)", "solid"]);
          await hands.run(`window.DECK.go(1)`);
          await until("翻走就停", async () => (await ran()) === "in,out");
          await hands.run(`window.DECK.go(-1)`);
          expect([(await outline())[0], (await outline())[2], await ran()]).toEqual([
            `pages/${PAGE}.forge`,
            "none",
            "in,out",
          ]);
          await hands.ui.setView("edit");
          writeFileSync(join(dir, LOOKS.css), `:scope { outline: 3px solid rgb(4, 5, 6) }`);
          await until("网页拿到新的样式", () =>
            hands.run(`window.DECK.web["${LOOKS.css}"].includes("4, 5, 6")`),
          );
          await hands.ui.setView("show");
          await row();
          await until("新的样式", async () => (await outline())[1] === "rgb(4, 5, 6)");
          expect(await hands.reloaded()).toBe(false);
        },
        dir => {
          mkdirSync(join(dir, "assets", "web"), { recursive: true });
          writeFileSync(join(dir, LOOKS.css), `:scope { outline: 3px solid rgb(1, 2, 3) }`);
          writeFileSync(
            join(dir, LOOKS.js),
            `page.when("title", () => { (window.ran ??= []).push("in"); return () => ran.push("out"); });`,
          );
          beside(raw => {
            titled("第二版")(raw);
            raw.web = LOOKS;
          })(dir);
        },
      ),
    60_000,
  );

  test(
    "查找面板有「没在用的方案」这一项，默认勾着：方案里的字查得到，写明是方案几；去掉勾只查正在用的。看着方案 2 写的批注记下是方案 2，别的方案上没有那一块也不说找不到",
    () =>
      hands.withDeck(
        async dir => {
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "只有方案里有");
          await hands.key("f", META);
          await hands.run(
            `(() => { const i = document.querySelector('#fe-find input'); i.value = "只有方案里有"; i.dispatchEvent(new Event('input')); })()`,
          );
          await until("查到方案里的", async () => (await hands.ui.findHits()).length === 1);
          expect([await texts("#fe-find label:not([hidden])"), await hands.ui.findHits()]).toEqual([
            ["所有语言", "没在用的方案"],
            ["第 3 页，方案 2　只有方案里有"],
          ]);
          await click("#fe-find label", "没在用的方案");
          await until("去掉勾就查不到", async () => (await hands.ui.findSaid()) === "没找到");
          await hands.key("Escape");
          await hands.run(
            `(() => { const D = window.DECK, node = D.current().el.querySelector('.b[data-id="extra"]'); D.shell.select([node]); })()`,
          );
          await hands.key("c");
          await until("写批注的框", () =>
            hands.run(`!!document.querySelector('.fe-cbox.open textarea, .fe-cbox textarea')`),
          );
          await hands.run(
            `(() => { const area = document.querySelector('.fe-cbox textarea'); area.focus(); document.execCommand('insertText', false, '这块不要'); })()`,
          );
          await hands.key("Enter");
          const saved = () =>
            existsSync(join(dir, "review/comments.json"))
              ? JSON.parse(readFileSync(join(dir, "review/comments.json"), "utf8")).pages?.stores
                  ?.marks?.[0]
              : undefined;
          await until("批注存下来", async () => !!saved());
          expect([saved().variant, saved().at.e]).toEqual([2, "extra"]);
          await click("#fe-strip .fe-side-name", "方案 1");
          await sees("方案 1", "title", words(dir, PAGE));
          await hands.ui.openPanel("comments");
          await hands.settled();
          expect(await texts("#rv .fe-cc .fe-bad")).toEqual([]);
          expect(await hands.run(`document.querySelector('#rv .fe-cc-top em').textContent`)).toBe(
            "第 3 页，方案 2",
          );
        },
        dir =>
          beside(raw => {
            titled("只有方案里有")(raw);
            raw.zh.blocks.push({ id: "extra", tbox: "多出来的一块", bbox: [100, 600, 300, 60] });
          })(dir),
      ),
    60_000,
  );

  test(
    "批注说的方案不在稿子里：卡片只写第几页，不写方案几，也不说找不到；看哪个方案它都在。方案来了才写上",
    () =>
      hands.withDeck(
        async dir => {
          const cards = () => texts("#rv .fe-cc-top em"),
            bad = () => texts("#rv .fe-cc .fe-bad");
          await hands.go("stores");
          await hands.ui.openPanel("comments");
          await hands.run(`document.querySelector('.fe-tab[data-tab=people]').click()`);
          await until("卡片画好", async () => (await cards()).length === 1);
          for (const [side, title] of [
            ["方案 1", words(dir, PAGE)],
            ["方案 2", "我的方案 2"],
          ] as const) {
            await click("#fe-strip .fe-side-name", side);
            await sees(side, "title", title);
            await hands.settled();
            expect([await cards(), await bad()]).toEqual([["第 3 页"], []]);
          }
          const { waits: _, ...rest } = waiting;
          writeFileSync(
            join(dir, "review/comments.json"),
            JSON.stringify(talk({ ...rest, variant: 2 })),
          );
          await until("写上方案几", async () => (await cards())[0] === "第 3 页，方案 2");
        },
        dir => {
          beside(titled("我的方案 2"))(dir);
          mkdirSync(join(dir, "review"), { recursive: true });
          writeFileSync(join(dir, "review/comments.json"), JSON.stringify(talk(waiting)));
        },
      ),
    60_000,
  );

  test(
    "全部替换连没在用的方案一起换，存好以后字在方案的文件里；点方案里的那一条，页面换成看那个方案",
    () =>
      hands.withDeck(
        async dir => {
          await hands.go("stores");
          expect(await looking()).toBe("方案 1");
          await hands.ui.command("find-open");
          await until("查找卡打开", () => hands.ui.findShown());
          await hands.ui.fillFind("头一批", "第一批");
          await until("两处都查到", async () => (await hands.ui.findHits()).length === 2);
          expect(await hands.ui.findHits()).toEqual([
            "第 3 页　头一批先开四家",
            "第 3 页，方案 2　头一批只开两家",
          ]);
          await click("#fe-find .fe-hit", "第 3 页，方案 2　头一批只开两家");
          await sees("方案 2", "title", "头一批只开两家");
          await hands.click("#fe-find [data-cmd=find-replace-all]");
          await told("换了 2 处");
          await hands.key("s", META);
          await hands.saved();
          expect([words(dir, PAGE), words(dir, SECOND)]).toEqual([
            "第一批先开四家",
            "第一批只开两家",
          ]);
        },
        dir => {
          beside(titled("头一批只开两家"))(dir);
          const raw = read(dir, PAGE);
          titled("头一批先开四家")(raw);
          writeFileSync(at(dir, PAGE), JSON.stringify(raw, null, 2) + "\n");
        },
      ),
    60_000,
  );

  test(
    "没有方案的稿子，查找面板不出「没在用的方案」这一项",
    () =>
      hands.withDeck(async () => {
        await hands.go("stores");
        await hands.ui.command("find-open");
        await until("查找卡打开", () => hands.ui.findShown());
        expect(await texts("#fe-find label:not([hidden])")).toEqual(["所有语言"]);
      }),
    60_000,
  );

  test(
    "方案有自己的讲稿：在方案 2 上改的写进方案 2；外面改了母版，看着的方案也跟着换",
    () =>
      hands.withDeck(
        async dir => {
          const before = file(dir, PAGE);
          await hands.go("stores");
          await click("#fe-strip .fe-side-name", "方案 2");
          await sees("方案 2", "title", "第二版");
          await until(
            "讲稿是方案 2 的",
            async () => (await hands.ui.noteTexts())[0] === "第二版的讲稿",
          );
          await hands.clickAt(await hands.ui.noteCentre(0));
          await hands.ui.selectNote();
          await hands.run(`document.execCommand('insertText', false, '改过的讲稿')`);
          await hands.key("s", META);
          await until("存好", async () => read(dir, SECOND).zh.notes[0].text === "改过的讲稿");
          expect(file(dir, PAGE)).toBe(before);
          await hands.key("Escape");
          const deck = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
          blockIn(deck.master.zh, "foot").tbox = "外面改的页脚";
          writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck, null, 2) + "\n");
          await until("页脚换了", async () =>
            (await hands.run(`document.querySelector('#stage .slide.on').textContent`)).includes(
              "外面改的页脚",
            ),
          );
          expect([await looking(), await hands.words("title")]).toEqual(["方案 2", "第二版"]);
        },
        beside(raw => {
          titled("第二版")(raw);
          raw.zh.notes = [{ text: "第二版的讲稿" }];
        }),
      ),
    60_000,
  );
});
