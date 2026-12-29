import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, until } from "../harness.ts";
import { Desk } from "./desk.ts";
import { Hands, META, SHIFT } from "./hands.ts";
import { imported } from "./imported.ts";
import { DECK, idsOf, rewrite } from "./service.ts";

const SAMPLES = [
    "封面",
    "目录",
    "章节页",
    "结论加依据",
    "两栏对比",
    "三栏",
    "图表加结论",
    "图片加说明",
  ],
  PHOTO = "assets/photo-here.svg";
const CLI = join(REPO, "src", "forge", "cli.ts");
const COVER = Object.fromEntries(
  ["zh", "en"].map(l => [l, [{ id: "band", rect: "", bbox: [0, 0, 960, 20], fill: "#accent2" }]]),
);

let hands: Hands;
const run = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args, dir], dir);
const folder = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .sort()
      .filter(f => statSync(join(dir, f)).isFile())
      .map(f => [f, readFileSync(join(dir, f), "base64")]),
  );
const sources = (dir: string) =>
  Object.fromEntries(Object.entries(folder(dir)).filter(([f]) => f.endsWith(".forge")));
const inSample = (name: string, js: string) =>
  hands.run(
    `(() => { const pic = [...document.querySelectorAll('.fe-samples > button')].find(b => b.lastChild.textContent === ${JSON.stringify(name)}).firstChild, page = pic.querySelector('.slide'), block = id => page.querySelector('.b[data-id="' + id + '"]'), css = n => getComputedStyle(n); return ${js}; })()`,
  );
const drawnAll = (names: readonly string[] = SAMPLES) =>
  until("样页都画出来了", async () => (await hands.ui.samplesDrawn()).length === names.length, 40);

async function dialog(): Promise<void> {
  await hands.ui.command("page-new-dialog");
}
async function create(sample: string): Promise<void> {
  await hands.ui.command("page-new-dialog-sample", sample);
  await hands.ui.command("page-new-dialog-create");
  await hands.settled();
}
async function save(): Promise<void> {
  await hands.run(`window.DECK.ed.save()`);
  await hands.saved();
}

describe.skipIf(!hasChrome())("新建一页时挑样页（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
    await hands.size(1440, 900);
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  const withDesk = (body: (desk: Desk) => Promise<void>, prepare?: (dir: string) => void) =>
    Desk.use(async desk => {
      await hands.load(desk.url);
      try {
        await body(desk);
      } finally {
        await hands.run(`window.DECK.ed.discard()`);
      }
    }, prepare);

  test("挑「三栏」：当前页后面多出一页，两种语言都是样页的样子；开着对话框什么都不写；⌘Z 一次就没了；存过再在历史里撤掉，文件一个字节不差", () =>
    withDesk(async desk => {
      const before = folder(desk.dir);
      await hands.go("summary");
      await dialog();
      expect([await hands.ui.dialogChoices(), await hands.ui.sampleChoices()]).toEqual([
        ["复制这一页", "无 ✓"],
        ["空白 ✓", ...SAMPLES],
      ]);
      await drawnAll();
      expect([await hands.ui.dialogPicturesFit(), folder(desk.dir)]).toEqual([true, before]);
      expect(
        await inSample(
          "三栏",
          `[block('c1-head').innerText.trim(), css(block('c1-num').querySelector('[data-r]')).color, Math.round(page.getBoundingClientRect().width - pic.getBoundingClientRect().width)]`,
        ),
      ).toEqual(["第一件事", "rgb(47, 107, 79)", 0]);
      await hands.ui.command("page-new-dialog-sample", "三栏");
      expect([
        await hands.ui.dialogChoices(),
        (await hands.ui.sampleChoices()).filter(name => name.endsWith("✓")),
      ]).toEqual([["复制这一页", "无 ✓"], ["三栏 ✓"]]);
      await hands.key("Enter");
      await hands.settled();
      expect([
        await hands.here(),
        await hands.words("c2-head"),
        await hands.ui.tip(),
        await hands.unsaved(),
        folder(desk.dir),
      ]).toEqual(["page", "第二件事", "新建了一页「三栏」，⌘Z 能撤销", 1, before]);
      await hands.key("z", META);
      await hands.settled();
      expect([await hands.run(`window.DECK.list().length`), await hands.unsaved()]).toEqual([5, 0]);
      await hands.key("z", META | SHIFT);
      await hands.settled();
      await save();
      const kit = JSON.parse(
        spawn([process.execPath, CLI, "kit", "columns", desk.dir], desk.dir).out,
      );
      expect([desk.pages()[2], desk.raw("page")]).toEqual(["03-page.forge", kit]);
      expect(
        await hands.run(
          `[...document.querySelectorAll('#stage .slide[data-page=page]')].map(s => [s.lang, s.querySelector('.b[data-id=c3-head]').textContent])`,
        ),
      ).toEqual([
        ["zh", "第三件事"],
        ["en", "Third thing"],
      ]);
      await hands.ui.command("history-open");
      await until("历史列出来", () => hands.ui.historyHas("新建"));
      await hands.ui.command("history-undo-one", "新建");
      await until("文件回到原样", async () =>
        Bun.deepEquals(
          sources(desk.dir),
          Object.fromEntries(Object.entries(before).filter(([f]) => f.endsWith(".forge"))),
        ),
      );
    }));

  test("换了风格还没存，再开对话框就是新颜色，连图片样页里的图也是；图片样页没存时画布上就看得到图，稿子目录里还没有这张图", () =>
    withDesk(async desk => {
      const before = folder(desk.dir),
        picture = () =>
          inSample(
            "图片加说明",
            `atob(block('photo').querySelector('img').src.split(',')[1]).match(/fill="(#\\w+)"/)[1]`,
          );
      await dialog();
      await drawnAll();
      expect([
        await inSample("三栏", `css(block('c1-num').querySelector('[data-r]')).color`),
        await inSample("封面", `css(page).backgroundColor`),
        await picture(),
      ]).toEqual(["rgb(47, 107, 79)", "rgb(47, 107, 79)", "#5B6470"]);
      await hands.key("Escape");
      expect(await hands.ui.sampleChoices()).toEqual([]);
      await until("风格列出来", async () => (await hands.ui.styleSets()).length > 0);
      await hands.ui.putStyleSet("黑白");
      await hands.settled();
      await dialog();
      await drawnAll();
      expect([
        await inSample("三栏", `css(block('c1-num').querySelector('[data-r]')).color`),
        await inSample("封面", `css(page).backgroundColor`),
        await picture(),
      ]).toEqual(["rgb(200, 55, 45)", "rgb(38, 38, 38)", "#5E5E5E"]);
      await create("图片加说明");
      const shown = () =>
        hands.run(
          `(() => { const photo = window.DECK.current().el.querySelector('.b[data-id=photo]'); return [!!photo.querySelector('img'), !!photo.querySelector('.ph')]; })()`,
        );
      expect([await shown(), folder(desk.dir)]).toEqual([[true, false], before]);
      await save();
      expect([
        existsSync(join(desk.dir, PHOTO)),
        desk.blocks("page").find(b => b.id === "photo")!.image,
      ]).toEqual([true, PHOTO]);
      await until("存完还是有图", async () => Bun.deepEquals(await shown(), [true, false]));
    }));

  test("版式和样页能一起选，缩略图垫着选中的版式；「复制这一页」和样页只能选一个", () =>
    withDesk(
      async desk => {
        await hands.go("summary");
        await dialog();
        await drawnAll();
        const cover = () => inSample("封面", `[!!block('band'), css(page).backgroundColor]`),
          chosen = async () =>
            [...(await hands.ui.dialogChoices()), ...(await hands.ui.sampleChoices())].filter(
              name => name.endsWith("✓"),
            );
        expect(await cover()).toEqual([false, "rgb(47, 107, 79)"]);
        await hands.ui.command("page-new-dialog-sample", "封面");
        await hands.ui.command("page-new-dialog-layout", "客户封面");
        expect(await chosen()).toEqual(["客户封面 ✓", "封面 ✓"]);
        await until("垫上版式", async () =>
          Bun.deepEquals(await cover(), [true, "rgb(255, 255, 255)"]),
        );
        await hands.ui.command("page-new-dialog-copy");
        expect(await chosen()).toEqual(["复制这一页 ✓"]);
        await hands.ui.command("page-new-dialog-sample", "三栏");
        expect(await chosen()).toEqual(["无 ✓", "三栏 ✓"]);
        await hands.ui.command("page-new-dialog-layout", "客户封面");
        await create("封面");
        await save();
        const page = desk.raw("page");
        expect([page.layout, page.master, page.bg_color, idsOf(page.zh.blocks)]).toEqual([
          "客户封面",
          undefined,
          undefined,
          ["client", "title", "sub", "date"],
        ]);
      },
      dir => rewrite(dir, DECK, d => (d.layouts = { 客户封面: COVER })),
    ));

  test("页面换到英文，样页的名字和缩略图里的字都是英文", () =>
    withDesk(async () => {
      await hands.run(`window.DECK.show(1, 'en')`);
      await dialog();
      await drawnAll();
      expect(await hands.ui.sampleChoices()).toEqual([
        "Blank ✓",
        "Cover",
        "Agenda",
        "Section",
        "Point and reasons",
        "Two columns",
        "Three columns",
        "Chart and point",
        "Picture and text",
      ]);
      expect(await inSample("Three columns", `block('c1-head').innerText.trim()`)).toBe(
        "First thing",
      );
    }));

  test("服务还没答就能看到名字、能挑；答得晚的图不往关掉的对话框里画；图画不出来，照名字挑也建得出来", () =>
    withDesk(async desk => {
      const open = desk.shut("/api/preview");
      await dialog();
      expect([await hands.ui.sampleChoices(), await hands.ui.samplesDrawn()]).toEqual([
        ["空白 ✓", ...SAMPLES],
        [],
      ]);
      await hands.ui.command("page-new-dialog-sample", "目录");
      await hands.ui.command("page-new-dialog-create");
      open();
      await hands.settled();
      expect([await hands.here(), await hands.words("h1")]).toEqual(["page", "现在的情况"]);
      await hands.run(
        `(() => { window.trueFetch = window.fetch; window.asked = 0; window.fetch = (url, how) => (String(url).endsWith('api/preview') ? (window.asked++, Promise.reject(new TypeError('no'))) : window.trueFetch(url, how)); })()`,
      );
      await dialog();
      await until(
        "每一张都问过了",
        async () => (await hands.run(`window.asked`)) === SAMPLES.length,
      );
      expect([await hands.ui.samplesDrawn(), await hands.ui.sampleChoices()]).toEqual([
        [],
        ["空白 ✓", ...SAMPLES],
      ]);
      await hands.run(`window.fetch = window.trueFetch`);
      await create("三栏");
      expect([await hands.here(), await hands.words("c1-head")]).toEqual(["page-2", "第一件事"]);
    }));

  test("开页面时没拿到样页的名单，开对话框时再要一次", () =>
    Desk.use(async desk => {
      const open = desk.shut("/api/kit");
      await hands.load(desk.url);
      await dialog();
      expect([await hands.ui.dialogChoices(), await hands.ui.sampleChoices()]).toEqual([
        ["复制这一页", "无 ✓"],
        [],
      ]);
      open();
      await until(
        "样页补上了",
        async () => (await hands.ui.sampleChoices()).length === SAMPLES.length + 1,
      );
      await drawnAll();
      await hands.key("Escape");
    }));

  test("从 720×405 的 PPTX 导入的稿子：缩略图是这个形状，8 个样页各建一页，存完 check 除了占位的字没有别的要改", async () => {
    const small = imported(720, 405, "zh");
    await withDesk(
      async desk => {
        await dialog();
        await drawnAll();
        expect([
          await hands.ui.dialogPicturesFit(),
          await inSample(
            "三栏",
            `[page.offsetWidth / page.offsetHeight, Math.round(page.getBoundingClientRect().height - pic.getBoundingClientRect().height)]`,
          ),
        ]).toEqual([true, [720 / 405, 0]]);
        await hands.key("Escape");
        for (const name of SAMPLES) {
          await dialog();
          await create(name);
        }
        await save();
        expect(desk.pages()).toHaveLength(9);
        const said = run(desk.dir, "check").out.split("\n");
        expect([
          said.some(line => line.startsWith("版面查完")),
          said.filter(
            line => line.startsWith("注意，") && !/是占位的字|是占位的图|是样页里的例子/.test(line),
          ),
        ]).toEqual([true, []]);
      },
      dir => {
        for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true });
        cpSync(small, dir, { recursive: true });
      },
    );
  });
});
