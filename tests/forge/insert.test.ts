import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { type ButtonId, editing, midReload, Ui } from "./ui.ts";

const PAGE = "02-summary.forge";
const KEYS: Record<string, [string, number]> = {
  Escape: ["Escape", 27],
  Enter: ["Enter", 13],
  Backspace: ["Backspace", 8],
};
const SHIFT = 8,
  META = 4;

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const settled = () => until("画完", () => run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
const typing = () => run(`!!document.querySelector('.ed-cur')`) as Promise<boolean>;
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
const speak = (lang: string) => run(`window.DECK.show(window.DECK.current().index, '${lang}')`);
const drawn = (id: string) =>
  run(
    `(() => { const n = window.DECK.current().el.querySelector('.b[data-id="${id}"]'); return n && n.textContent; })()`,
  ) as Promise<string | null>;
const look = (id: string, css: string, attribute: string) =>
  run(
    `window.DECK.current().el.querySelector('.b[data-id="${id}"] ${css}').getAttribute('${attribute}')`,
  ) as Promise<string | null>;
const styled = (id: string, css: string, name: string) =>
  run(
    `getComputedStyle(window.DECK.current().el.querySelector('.b[data-id="${id}"] ${css}'))['${name}']`,
  ) as Promise<string>;
const pick = (id: string) =>
  run(`window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="${id}"]'))`);

async function key(k: string, modifiers = 0): Promise<void> {
  const [code, vk] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key: k, code, windowsVirtualKeyCode: vk, modifiers },
      session,
    );
  await settled();
}
const type = (text: string) => chrome.call("Input.insertText", { text }, session);
async function twice(id: string, entered: () => Promise<boolean> = typing): Promise<void> {
  const [x, y] = (await run(
    `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="${id}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
  )) as [number, number];
  for (const clickCount of [1, 2])
    for (const type of ["mousePressed", "mouseReleased"])
      await chrome.call(
        "Input.dispatchMouseEvent",
        { type, x, y, button: "left", clickCount },
        session,
      );
  await until("进到字里", entered);
}
async function add(id: ButtonId): Promise<string> {
  await ui.command(id);
  await settled();
  return (await ui.picked())!;
}
async function choose(file: string): Promise<void> {
  const { result } = (await chrome.call(
    "Runtime.evaluate",
    { expression: `document.querySelector('input[type=file]')` },
    session,
  )) as { result: { objectId: string } };
  await chrome.call("DOM.setFileInputFiles", { files: [file], objectId: result.objectId }, session);
}
async function save(): Promise<void> {
  await run(`window.DECK.ed.save()`);
  await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
}
const menu = (label: string) =>
  run(
    `[...document.querySelectorAll('#fe-pop.open :is(.fe-mi, .fe-swatch)')].find(b => (b.querySelector('.fe-ml')?.textContent ?? b.title) === '${label}').click()`,
  );
async function pickIn(id: ButtonId, label: string): Promise<void> {
  await ui.command(id);
  await menu(label);
  await settled();
}
async function fill(field: Parameters<Ui["fieldValue"]>[0], value: string): Promise<void> {
  await ui.focusField(field);
  await type(value);
  await key("Enter");
}
const segment = (row: string, title: string) =>
  run(
    `[...document.querySelectorAll('#rv .fe-row')].find(r => r.firstElementChild.textContent === '${row}').querySelector('[title="${title}"]').click()`,
  ).then(settled);

type Block = Record<string, any>;
const source = (dir: string, file = PAGE) => readFileSync(join(dir, "pages", file), "utf8");
const blocks = (dir: string, lang = "zh"): Block[] => JSON.parse(source(dir))[lang].blocks;
const block = (dir: string, id: string, lang = "zh") => blocks(dir, lang).find(b => b.id === id)!;

async function withDeck(
  body: (dir: string) => Promise<void>,
  prep: (dir: string) => void = () => {},
): Promise<void> {
  const dir = tempDir("forge-insert-");
  copyDemo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  await run(`window.oldPage = true`);
  await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
  await until("页面开好", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload),
  );
  await go("summary");
  try {
    await body(dir);
  } finally {
    await run(`window.DECK.ed.discard()`);
    void server.stop(true);
  }
}

describe.skipIf(!hasChrome())("forge 版往页面里加东西、改它的样子（真浏览器）", () => {
  const browser = process.env.CHROME;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-insert-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });

  test("加方形、圆角方形、圆形、线、表格：加完就选中，每种语言都有一块，改动历史里各有一条；⌘Z 撤掉、⇧⌘Z 又回来", () =>
    withDeck(async dir => {
      const before = source(dir),
        had = blocks(dir).length;
      const ids: string[] = [];
      for (const id of [
        "insert-rect",
        "insert-round",
        "insert-circle",
        "insert-line",
        "insert-table",
      ] as const) {
        const added = await add(id);
        expect(await ui.selectionShown()).toBe(true);
        ids.push(added);
      }
      expect(new Set(ids).size).toBe(5);
      expect(source(dir)).toBe(before);
      await save();
      for (const lang of ["zh", "en"]) {
        const [rect, round, circle, line, table] = blocks(dir, lang).slice(had);
        expect([
          rect!.rect,
          round!.corner_radius,
          circle!.circle,
          line!.line,
          table!.table.length,
        ]).toEqual(["", 16, "", "0,0->300,0", 3]);
      }
      await ui.openPanel("history");
      for (const what of ["加形状", "加线", "加表格"])
        await until(`历史里有${what}`, () => ui.historyHas(what));
      const third = await add("insert-rect");
      expect(await drawn(third)).toBe("");
      await key("z", META);
      expect([await drawn(third), await run(`window.DECK.unsaved()`)]).toEqual([null, 0]);
      await key("z", META | SHIFT);
      expect([await drawn(third), await ui.picked()]).toEqual(["", third]);
      await key("z", META);
      expect(blocks(dir)).toHaveLength(had + 5);
    }));

  test("存过的新东西，在改动历史里撤掉，文件和加之前一样", () =>
    withDeck(async dir => {
      const before = JSON.parse(source(dir));
      const id = await add("insert-table");
      await save();
      expect(block(dir, id, "en").table).toHaveLength(3);
      await ui.openPanel("history");
      await until("历史里有加表格", () => ui.historyHas("加表格"));
      await run(`document.querySelector('#rv .fe-change .fe-back').click()`);
      await until("文件里没有这张表了", async () => !blocks(dir).some(b => b.id === id));
      expect(JSON.parse(source(dir))).toEqual(before);
      await until("页面上也没有了", async () => (await drawn(id)) === null);
    }));

  test("加文字：光标直接在里面，打的字存进当前语言；另一种语言那块空着、点得中、双击就能打字；一个字没打就只留一个空框", () =>
    withDeck(async dir => {
      await ui.command("insert-text");
      await until("进到字里", typing);
      const id = (await ui.picked())!;
      await type("新加的一段字");
      await key("Escape");
      expect([await drawn(id), await ui.picked()]).toEqual(["新加的一段字", id]);
      await key("z", META);
      expect(await drawn(id)).toBe("");
      await key("z", META);
      expect(await drawn(id)).toBe(null);
      await key("z", META | SHIFT);
      await key("z", META | SHIFT);
      expect(await drawn(id)).toBe("新加的一段字");
      await speak("en");
      expect(await styled(id, "", "outlineStyle")).toBe("dashed");
      await twice(id);
      await key("Escape");
      expect(await drawn(id)).toBe("");
      await twice(id);
      await type("New words");
      await key("Escape");
      expect(await drawn(id)).toBe("New words");
      await save();
      expect([block(dir, id).tbox, block(dir, id, "en").tbox]).toEqual([
        "新加的一段字",
        "New words",
      ]);
    }));

  test("还没字的矩形双击就能打字，打的字和存下来画的一样", () =>
    withDeck(async dir => {
      const id = await add("insert-rect");
      await twice(id);
      expect([await styled(id, "[data-r]", "color"), await styled(id, ".p", "textAlign")]).toEqual([
        "rgb(255, 255, 255)",
        "center",
      ]);
      await type("定了");
      await key("Escape");
      await save();
      expect([await drawn(id), block(dir, id).rect]).toEqual(["定了", "定了"]);
    }));

  test("新表格的空格子：在表头里打字，一边打就是表头的白色粗体；存下来只有字，再加一行还在", () =>
    withDeck(async dir => {
      const id = await add("insert-table");
      await run(
        `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="${id}"] [data-cell="0,0"]').closest('td').getBoundingClientRect(); window.cellAt = [r.left + r.width / 2, r.top + r.height / 2]; })()`,
      );
      const [x, y] = (await run(`window.cellAt`)) as [number, number];
      for (const clickCount of [1, 2])
        for (const type of ["mousePressed", "mouseReleased"])
          await chrome.call(
            "Input.dispatchMouseEvent",
            { type, x, y, button: "left", clickCount },
            session,
          );
      await until("进到格子里", typing);
      await type("城市");
      expect([
        await styled(id, '[data-cell="0,0"] .p', "color"),
        await styled(id, '[data-cell="0,0"] .p', "fontWeight"),
      ]).toEqual(["rgb(255, 255, 255)", "700"]);
      await key("Escape");
      await ui.command("table-row-add-typing");
      await settled();
      await save();
      const { table } = block(dir, id);
      expect([table.length, table[0].tr]).toEqual([4, ["城市", "", ""]]);
    }));

  test("带样式的表格：选中整张加一行，加在合计行上面，条纹接着排；在合计行的空格里打字，一边打就是合计的写法", () =>
    withDeck(
      async dir => {
        await pick("styled");
        await settled();
        await ui.command("table-row-add-typing");
        await settled();
        expect(
          await run(
            `[...window.DECK.current().el.querySelectorAll('.b[data-id="styled"] td:first-child')].map(td => getComputedStyle(td).backgroundColor)`,
          ),
        ).toEqual(["rgb(1, 1, 1)", "rgb(3, 3, 3)", "rgb(2, 2, 2)", "rgb(4, 4, 4)"]);
        await twice("styled");
        const [x, y] = (await run(
          `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="styled"] [data-cell="3,1"]').closest('td').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
        )) as [number, number];
        for (const clickCount of [1, 2])
          for (const kind of ["mousePressed", "mouseReleased"])
            await chrome.call(
              "Input.dispatchMouseEvent",
              { type: kind, x, y, button: "left", clickCount },
              session,
            );
        await until(
          "进到合计行里",
          () =>
            run(
              `!!document.querySelector('[data-cell="3,1"] .ed-cur, [data-cell="3,1"].ed-cur')`,
            ) as Promise<boolean>,
        );
        await type("9");
        expect([
          await styled("styled", '[data-cell="3,1"] .p', "color"),
          await styled("styled", '[data-cell="3,1"] .p', "fontWeight"),
        ]).toEqual(["rgb(255, 0, 0)", "700"]);
        await key("Escape");
        await save();
        const { table } = block(dir, "styled");
        expect([table.length, table[0], table[1], table[3]]).toEqual([
          4,
          ["城市", "新店"],
          ["上海", "4"],
          ["合计", "9"],
        ]);
      },
      dir => {
        const page = JSON.parse(source(dir)),
          table_style = {
            all: { fill: "#020202" },
            odd_rows: { fill: "#030303" },
            first_row: { fill: "#010101" },
            last_row: { fill: "#040404", st: "bold, #FF0000" },
          };
        page.zh.blocks.push({
          id: "styled",
          table: [
            ["城市", "新店"],
            ["上海", "4"],
            ["合计", ""],
          ],
          bbox: [60, 300, 300, 90],
          col_widths: [150, 150],
          row_heights: [30, 30, 30],
          st: "14pt",
          table_style,
        });
        writeFileSync(join(dir, "pages", PAGE), JSON.stringify(page));
      },
    ));

  test("从电脑里挑一张图：存进 assets，按原比例放在页面中间；撤掉就没有了；不是图片的文件不收", () =>
    withDeck(async dir => {
      const mine = join(tempDir("forge-insert-pick-"), "门店.svg"),
        before = readdirSync(join(dir, "assets"));
      writeFileSync(
        mine,
        `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="red"/></svg>`,
      );
      await ui.command("insert-image");
      await choose(mine);
      await until("图加进来", async () => (await ui.picked()) !== null);
      await settled();
      const id = (await ui.picked())!;
      expect(readdirSync(join(dir, "assets")).filter(f => !before.includes(f))).toEqual([
        "门店.svg",
      ]);
      await save();
      await until("提示补来源", async () =>
        (await ui.toast()).includes("记得在 assets/来源.md 补上它的来源"),
      );
      expect(["zh", "en"].map(lang => block(dir, id, lang)).map(b => [b.image, b.bbox])).toEqual(
        Array(2).fill(["assets/门店.svg", [330, 232.5, 300, 75]]),
      );
      await ui.command("insert-image");
      await choose(mine);
      await until("又加一张", async () => (await ui.picked()) !== id);
      await settled();
      const next = (await ui.picked())!;
      await key("z", META);
      expect(await drawn(next)).toBe(null);
      const words = join(tempDir("forge-insert-words-"), "说明.txt");
      copyFileSync(join(dir, "deck.forge"), words);
      await ui.command("insert-image");
      await choose(words);
      await until("说明不收", async () => (await ui.toast()).includes("图片只能是"));
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
    }));

  test("加网页块：菜单里列着 assets/ 里的网页，点一个就放在页面中间、选中；还没存时框里写着缺静止图，面板里说清 PPTX 和 PDF 里会怎样；存完有自动截的图，放映就活，撤掉文件和之前一样", () =>
    withDeck(
      async dir => {
        const before = source(dir),
          page = `window.DECK.current().el`;
        await go("summary");
        await ui.command("insert-web-menu");
        await until("网页列出来", async () => (await ui.menuWords()).length > 0);
        expect(await ui.menuWords()).toEqual(["broken.html", "web/demo.html"]);
        await menu("broken.html");
        await settled();
        expect([await ui.toast(), await ui.saveState(), await ui.picked()]).toEqual([
          expect.stringContaining("assets/broken.html 引的 gone.js 找不到"),
          "已保存",
          null,
        ]);
        await ui.command("insert-web-menu");
        await until("网页列出来", async () => (await ui.menuWords()).length > 0);
        await menu("web/demo.html");
        await settled();
        const id = (await ui.picked())!;
        expect([await drawn(id), await ui.saveState()]).toEqual([
          "缺静止图：demo.html",
          "有 1 处没保存",
        ]);
        await ui.openPanel("format");
        const inSight = () => run(`document.querySelector('#rv .fe-facts').innerText`);
        expect([await ui.sections(), await inSight()]).toEqual([
          ["网页块", "位置和大小", "给谁看"],
          expect.stringMatching(
            /demo\.html[^]*挑一张图[^]*存好后自动截一张。截不成，PPTX 和 PDF 里是一个虚线框/,
          ),
        ]);
        const alive = () =>
          run(
            `!!${page}.querySelector('.b[data-id="${id}"] .fz-web').shadowRoot?.querySelector('iframe.up')`,
          );
        await ui.setView("show");
        await until("没存就放映，也活", alive);
        await ui.setView("edit");
        await run(`window.oldPage = true`);
        await run(`window.DECK.ed.save()`);
        await until("存完，截好静止图", () =>
          run(
            `window.DECK.unsaved() === 0 && !window.DECK.ed.waiting() && !!${page}.querySelector('.b[data-id="${id}"] img')`,
          ),
        );
        const said = await ui.toast();
        await Bun.sleep(2500);
        expect([await run(`window.oldPage`), said, await ui.toast()]).toEqual([
          true,
          "保存了 1 处",
          "保存了 1 处",
        ]);
        for (const lang of ["zh", "en"])
          expect(blocks(dir, lang).at(-1)).toEqual({
            id,
            html: "assets/web/demo.html",
            bbox: [240, 135, 480, 270],
          });
        expect(await run(`${page}.dataset.page`)).toBe("summary");
        expect(await alive()).toBe(false);
        expect(await run(`!!${page}.querySelector('.b[data-id="${id}"] img')`)).toBe(true);
        await ui.setView("show");
        await until("放映时活起来", alive);
        await ui.setView("edit");
        await ui.command("history-open");
        await until("历史列出来", () => ui.historyHas("加网页块"));
        await ui.command("history-undo-one", "加网页块");
        await until("撤完", async () => (await ui.toast()) === "撤掉了 1 处");
        expect(source(dir)).toBe(before);
      },
      dir => {
        mkdirSync(join(dir, "assets", "web"));
        writeFileSync(join(dir, "assets", "web", "demo.html"), "<!doctype html><p>活的</p>");
        writeFileSync(
          join(dir, "assets", "broken.html"),
          `<!doctype html><script src="gone.js"></script>`,
        );
      },
    ));

  test("assets/ 里没有网页时，菜单里一行灰字说清楚", () =>
    withDeck(async () => {
      await ui.command("insert-web-menu");
      await until("菜单开了", async () => (await ui.menuWords()).length > 0);
      expect(
        await run(
          `[...document.querySelectorAll('#fe-pop.open .fe-mi')].map(b => [b.textContent, b.disabled])`,
        ),
      ).toEqual([["assets 文件夹里还没有网页（.html）", true]]);
    }));

  test("给网页块换静止图：没配时是自动截的，挑一张就用挑的，去掉又回到自动截的；图存在网页旁边，位置和大小不变；一下 ⌘Z 撤一样，两种语言一起", () =>
    withDeck(
      async dir => {
        const still = () =>
            run(`window.DECK.current().el.querySelector('.b[data-id="live"] img')?.src`),
          posters = () => ["zh", "en"].map(lang => block(dir, "live", lang).poster);
        const box = (lang: string) => block(dir, "live", lang).bbox;
        await go("summary");
        await pick("live");
        await ui.openPanel("format");
        const taken = await still();
        expect([
          taken.startsWith("data:image/png"),
          (await ui.facts()).includes("自动截的"),
          (await ui.facts()).includes("虚线框"),
        ]).toEqual([true, true, false]);
        await ui.command("image-replace-button");
        await choose(join(dir, "wide.svg"));
        await until("换上图", async () => (await still()) !== taken);
        await settled();
        expect([
          await ui.saveState(),
          await ui.picked(),
          (await ui.facts()).includes("自己挑的"),
        ]).toEqual(["有 1 处没保存", "live", true]);
        const own = await still();
        await save();
        expect([posters(), box("zh"), box("en")]).toEqual([
          ["assets/web/wide.svg", "assets/web/wide.svg"],
          [100, 120, 400, 200],
          [100, 120, 400, 200],
        ]);
        await ui.command("web-still-remove");
        await settled();
        expect([(await still()) === taken, (await ui.facts()).includes("自动截的")]).toEqual([
          true,
          true,
        ]);
        await key("z", META);
        expect((await still()) === own).toBe(true);
        await key("z", META | SHIFT);
        await save();
        expect(posters()).toEqual([undefined, undefined]);
      },
      dir => {
        mkdirSync(join(dir, "assets", "web"));
        writeFileSync(join(dir, "assets", "web", "demo.html"), "<!doctype html><p>活的</p>");
        writeFileSync(
          join(dir, "wide.svg"),
          `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="200"><rect width="1200" height="200" fill="red"/></svg>`,
        );
        const file = join(dir, "pages", PAGE),
          raw = JSON.parse(readFileSync(file, "utf8"));
        for (const lang of ["zh", "en"])
          raw[lang].blocks.push({
            id: "live",
            html: "assets/web/demo.html",
            bbox: [100, 120, 400, 200],
          });
        writeFileSync(file, JSON.stringify(raw, null, 2) + "\n");
      },
    ));

  const CARD = "assets/web/card.html",
    card = `<!doctype html><style>p{color:red}</style><p>十二月 &amp; 一月</p><p>两地</p>`;
  const putCard =
    (html = card) =>
    (dir: string) => {
      mkdirSync(join(dir, "assets", "web"));
      writeFileSync(join(dir, CARD), html);
      for (const [file, id] of [
        [PAGE, "card"],
        ["03-stores.forge", "again"],
      ] as const) {
        const raw = JSON.parse(source(dir, file));
        raw.zh.blocks.push({ id, html: CARD, bbox: [100, 120, 400, 200] });
        writeFileSync(join(dir, "pages", file), JSON.stringify(raw, null, 2) + "\n");
      }
    };
  const inWeb = () => run(`!!document.activeElement?.matches('.fe-web-words')`) as Promise<boolean>,
    webWords = () =>
      run(`[...document.querySelectorAll('#rv .fe-web-words')].map(a => a.textContent)`) as Promise<
        string[]
      >,
    presented = () => run(`window.DECK.web?.[${JSON.stringify(CARD)}] ?? ""`) as Promise<string>;
  const retype = async (css: string, text: string) => {
    await run(`(() => { const a = document.querySelector('${css}'); a.focus(); a.select(); })()`);
    await type(text);
  };
  type Spot = readonly [part: number, letter: number];
  const mark = (line: number, from: Spot, to: Spot = from) =>
    run(`(() => {
      const field = document.querySelectorAll('#rv .fe-web-words')[${line}],
        at = ([part, letter]) => [field.querySelector('[data-k="' + part + '"]').firstChild, letter];
      field.focus();
      getSelection().setBaseAndExtent(...at(${JSON.stringify(from)}), ...at(${JSON.stringify(to)}));
    })()`);
  const markLine = (line: number) =>
    run(`(() => {
      const field = document.querySelectorAll('#rv .fe-web-words')[${line}];
      field.focus();
      getSelection().selectAllChildren(field);
    })()`);
  const rewriteLine = async (line: number, text: string) => {
    await markLine(line);
    await type(text);
    await key("Enter");
  };
  const lineBreak = async () => {
    for (const [type, text] of [
      ["keyDown", "\r"],
      ["keyUp", ""],
    ])
      await chrome.call(
        "Input.dispatchKeyEvent",
        { type, text, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: SHIFT },
        session,
      );
  };

  test("双击网页块，光标进到第一句；改完放映马上是新字，⌘Z 换回来；存了只改这几个字，不说是外面改的；历史里能撤", () =>
    withDeck(async dir => {
      const file = () => readFileSync(join(dir, CARD), "utf8");
      await twice("card", inWeb);
      expect([await webWords(), await ui.facts()]).toEqual([
        ["十二月 & 一月", "两地"],
        expect.stringContaining("这份网页有 2 处在用，一起变"),
      ]);
      await rewriteLine(0, "<b>二月</b>");
      expect([await webWords(), await ui.saveState()]).toEqual([
        ["<b>二月</b>", "两地"],
        "有 1 处没保存",
      ]);
      expect([(await presented()).includes("&lt;b&gt;二月"), file()]).toEqual([true, card]);
      await key("z", META);
      await until("放映也换回来", async () => (await presented()).includes("十二月"));
      expect((await webWords())[0]).toBe("十二月 & 一月");
      await markLine(0);
      await type("二月");
      await key("s", META);
      await until("存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
      expect(file()).toBe(card.replace("十二月 &amp; 一月", "二月"));
      await Bun.sleep(3000);
      expect([await ui.toast(), await webWords()]).toEqual(["保存了 1 处", ["二月", "两地"]]);
      await ui.command("history-open");
      await until("历史列出来", () => ui.historyHas("二月"));
      await ui.command("history-undo-one", "二月");
      await until("撤完", async () => (await ui.toast()) === "撤掉了 1 处");
      expect(file()).toBe(card);
      await ui.openPanel("format");
      await until("面板也换回来", async () => (await webWords())[0] === "十二月 & 一月");
    }, putCard()));

  const SENTENCE = `<!doctype html><p>一共 <b class="n">1,280</b> 人</p>`;
  const sentence = (dir: string) => readFileSync(join(dir, CARD), "utf8"),
    tinted = () =>
      run(
        `[...document.querySelectorAll('#rv .fe-web-words .fe-own')].map(a => a.textContent)`,
      ) as Promise<string[]>;

  test("一句一个框，自带样式的字有底色；选中这几个字打新的，标签还包着新字；在旁边打字只改旁边", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      expect([await webWords(), await tinted()]).toEqual([["一共 1,280 人"], ["1,280"]]);
      await mark(0, [1, 0], [1, 5]);
      await type("九千");
      await key("Enter");
      expect([await webWords(), await tinted()]).toEqual([["一共 九千 人"], ["九千"]]);
      await mark(0, [2, 2]);
      await type("次");
      await key("Enter");
      await save();
      expect(sentence(dir)).toBe(`<!doctype html><p>一共 <b class="n">九千</b> 人次</p>`);
    }, putCard(SENTENCE)));

  test("先删掉自带样式的字，再打新的：新字还在标签里；用输入法换掉也一样", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      await mark(0, [1, 0], [1, 5]);
      await key("Backspace");
      expect(await webWords()).toEqual(["一共  人"]);
      await type("九千");
      await key("Enter");
      await mark(0, [1, 0], [1, 2]);
      await chrome.call(
        "Input.imeSetComposition",
        { text: "wan", selectionStart: 3, selectionEnd: 3 },
        session,
      );
      await run(
        `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))`,
      );
      expect(await inWeb()).toBe(true);
      await type("万");
      await key("Enter");
      await save();
      expect(sentence(dir)).toBe(`<!doctype html><p>一共 <b class="n">万</b> 人</p>`);
    }, putCard(SENTENCE)));

  test("整句选中重打：字都归第一段，别的段清空；换行、贴带样式的字，都只留字", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      await markLine(0);
      await type("全新一句");
      await lineBreak();
      await run(`(() => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/html', '<b style="color:red">粗</b>体');
        clipboardData.setData('text/plain', '粗体\\n下一行');
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      })()`);
      await key("Enter");
      expect(await webWords()).toEqual(["全新一句\n粗体\n下一行"]);
      await save();
      expect(sentence(dir)).toBe(`<!doctype html><p>全新一句\n粗体\n下一行<b class="n"></b></p>`);
    }, putCard(SENTENCE)));

  test("两段中间单独的空格：在它后面按退格删不掉，光标越过去；接着打的字归前一段", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      expect(await webWords()).toEqual(["甲 乙"]);
      await mark(0, [1, 0]);
      await key("Backspace");
      expect(await webWords()).toEqual(["甲 乙"]);
      await type("丙");
      expect(await webWords()).toEqual(["甲丙 乙"]);
      await key("Enter");
      await save();
      expect(sentence(dir)).toBe("<p><b>甲丙</b> <i>乙</i></p>");
    }, putCard("<p><b>甲</b> <i>乙</i></p>")));

  test("打了一半：Escape 换回原来的字，不算改动；框里没打过时 ⌘Z 撤上一处", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      await rewriteLine(0, "新的");
      await markLine(0);
      await type("不要了");
      await key("Escape");
      expect([await webWords(), await ui.saveState()]).toEqual([["新的"], "有 1 处没保存"]);
      await markLine(0);
      await key("z", META);
      expect([await webWords(), await tinted()]).toEqual([["一共 1,280 人"], ["1,280"]]);
      expect([await run(`window.DECK.unsaved()`), sentence(dir)]).toEqual([0, SENTENCE]);
    }, putCard(SENTENCE)));

  test("两页用同一份网页：在这页改了没存，到那页接着改同一句、再改另一句，都在；存了都写进文件", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      await rewriteLine(0, "AAA");
      await go("stores");
      await twice("again", inWeb);
      expect(await webWords()).toEqual(["AAA", "two"]);
      await rewriteLine(0, "BBB");
      expect([await webWords(), await ui.saveState()]).toEqual([["BBB", "two"], "有 2 处没保存"]);
      await rewriteLine(1, "CCC");
      expect(await webWords()).toEqual(["BBB", "CCC"]);
      const shown = await presented();
      expect([shown.includes("BBB"), shown.includes("CCC")]).toEqual([true, true]);
      await key("z", META);
      expect(await webWords()).toEqual(["BBB", "two"]);
      await until("放映也退回一步", async () => (await presented()).includes("two"));
      expect(await presented()).toContain("BBB");
      await save();
      expect(sentence(dir)).toBe("<p>BBB</p><p>two</p>");
    }, putCard("<p>one</p><p>two</p>")));

  test("改了没存，外面在前面插了一行：不写进别的字里，说没写，框里换成文件里的新字", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      await rewriteLine(1, "99");
      expect(await webWords()).toEqual(["10", "99", "20"]);
      const outside = "<ul><li>5</li><li>10</li><li>10</li><li>20</li></ul>";
      writeFileSync(join(dir, CARD), outside);
      await key("s", META);
      await until("框里换成新的", async () => (await webWords()).join() === "5,10,10,20");
      expect(await ui.toast()).toContain("在外面改过了，没写");
      await save();
      expect(sentence(dir)).toBe(outside);
    }, putCard("<ul><li>10</li><li>10</li><li>20</li></ul>")));

  test("正打着字，外面改了这份网页：打完按 Enter 也不写进别的字里，说没写", () =>
    withDeck(async dir => {
      await twice("card", inWeb);
      await markLine(1);
      await type("99");
      const outside = "<ul><li>5</li><li>10</li><li>10</li><li>20</li></ul>";
      writeFileSync(join(dir, CARD), outside);
      await Bun.sleep(3000);
      expect(await webWords()).toEqual(["10", "99", "20"]);
      await key("Enter");
      await until("框里换成新的", async () => (await webWords()).join() === "5,10,10,20");
      expect([await ui.toast(), await run(`window.DECK.unsaved()`), sentence(dir)]).toEqual([
        expect.stringContaining("在外面改过了，没写"),
        0,
        outside,
      ]);
    }, putCard("<ul><li>10</li><li>10</li><li>20</li></ul>")));

  test("这页刚加的网页块还没存，改了里面的字；到别的页改同一份网页，两处都在", () =>
    withDeck(async dir => {
      await ui.command("insert-web-menu");
      await until("网页列出来", async () => (await ui.menuWords()).length > 0);
      await menu("web/card.html");
      await settled();
      await twice((await ui.picked())!, inWeb);
      await rewriteLine(0, "AAA");
      await go("stores");
      await twice("again", inWeb);
      await rewriteLine(1, "BBB");
      expect([await webWords(), await ui.saveState()]).toEqual([["AAA", "BBB"], "有 3 处没保存"]);
      await save();
      expect(sentence(dir)).toBe("<p>AAA</p><p>BBB</p>");
    }, putCard("<p>one</p><p>two</p>")));

  test("改源码：没有字的网页双击就开；改了一半按 Escape、点旁边都不丢；外面改过就不写，打的还在；重开再存就写进文件", () =>
    withDeck(async dir => {
      const file = () => readFileSync(join(dir, CARD), "utf8"),
        open = () => run(`!!document.querySelector('.fe-code')`) as Promise<boolean>,
        code = () => run(`document.querySelector('.fe-code')?.value`) as Promise<string>,
        said = () =>
          run(`document.querySelector('.fe-web-source .fe-wrong').textContent`) as Promise<string>;
      const press = (label: string) =>
        run(
          `[...document.querySelectorAll('#fe-modal .fe-foot button')].find(b => b.textContent === '${label}').click()`,
        );
      await twice("card", open);
      await retype(".fe-code", "<p>新写的</p>");
      await key("Escape");
      await run(
        `document.querySelector('#fe-modal').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`,
      );
      expect([await code(), await said()]).toEqual([
        "<p>新写的</p>",
        expect.stringContaining("改了还没保存"),
      ]);
      writeFileSync(join(dir, CARD), "<p>别处改的</p>");
      await press("保存");
      await until("说没写", async () => (await said()).includes("在外面改过了，没写"));
      expect([await code(), file()]).toEqual(["<p>新写的</p>", "<p>别处改的</p>"]);
      await press("取消");
      await ui.command("web-source-edit");
      await until("再开", open);
      expect(await code()).toBe("<p>别处改的</p>");
      await retype(".fe-code", "<p>新写的</p>");
      await key("s", META);
      await until("存完关上", async () => !(await open()));
      expect(file()).toBe("<p>新写的</p>");
      await until("面板里有字了", async () => (await webWords())[0] === "新写的");
    }, putCard("<svg><rect/></svg>")));

  test("把图片文件拖到空白处加一张，落在松手的地方；拖到已有的图上还是换图", () =>
    withDeck(async dir => {
      const drop = (x: number, y: number) =>
        run(`(() => {
        const page = window.DECK.current().el.getBoundingClientRect(), k = page.width / 960, at = { clientX: page.left + ${x} * k, clientY: page.top + ${y} * k };
        const files = new DataTransfer();
        files.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"></svg>'], '拖来的.svg', { type: 'image/svg+xml' }));
        document.elementFromPoint(at.clientX, at.clientY).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files, ...at }));
      })()`);
      await drop(700, 470);
      await until("图加进来", async () => (await ui.picked()) !== null);
      await settled();
      const id = (await ui.picked())!;
      await go("cover");
      await drop(84, 92);
      await until("换好了图", async () => (await ui.picked()) === "mark");
      await save();
      const [x, y, w, h] = block(dir, id).bbox;
      expect([Math.abs(x - 550) < 1, Math.abs(y - 340) < 1, w, h]).toEqual([true, true, 300, 200]);
      const cover = JSON.parse(source(dir, "01-cover.forge")).zh.blocks;
      expect([cover.length, cover.find((b: Block) => b.id === "mark").image]).toEqual([
        5,
        "assets/拖来的.svg",
      ]);
    }));

  test("在面板里改字号、对齐、行距：打过还没存的字留着，两种语言一起变，能撤销；填的数超出范围就退回去", () =>
    withDeck(async dir => {
      await pick("title");
      await twice("title");
      await run(`document.querySelector('.ed-cur').textContent = ''`);
      await type("改过的标题");
      await key("Escape");
      await ui.openPanel("format");
      expect([await ui.fieldValue("font_size"), await ui.fieldValue("line_spacing")]).toEqual([
        "24",
        "1",
      ]);
      await fill("font_size", "40");
      expect([
        await drawn("title"),
        await styled("title", "[data-r]", "fontSize"),
        await ui.fieldValue("font_size"),
      ]).toEqual(["改过的标题", "80px", "40"]);
      await segment("对齐", "居中");
      await fill("line_spacing", "1.25");
      expect([
        await styled("title", ".p", "textAlign"),
        await styled("title", ".p", "lineHeight"),
      ]).toEqual(["center", "120px"]);
      await fill("font_size", "0");
      expect(await ui.fieldValue("font_size")).toBe("40");
      await key("z", META);
      expect([
        await styled("title", ".p", "lineHeight"),
        await ui.fieldValue("line_spacing"),
      ]).toEqual(["96px", "1"]);
      await save();
      const [zh, en] = ["zh", "en"].map(lang => block(dir, "title", lang));
      expect([
        zh!.tbox,
        zh!.st,
        zh!.alignment,
        en!.st,
        en!.alignment,
        "line_spacing" in zh!,
      ]).toEqual(["改过的标题", "@title, 40pt", "center", "@title, 40pt", "center", false]);
    }));

  test("一块里几种字号：字号那格空着，填一个数就都变成它", () =>
    withDeck(
      async dir => {
        await pick("sub");
        await ui.openPanel("format");
        expect(await ui.fieldValue("font_size")).toBe("");
        await fill("font_size", "18");
        expect(await ui.fieldValue("font_size")).toBe("18");
        await save();
        expect(JSON.stringify(block(dir, "sub"))).not.toContain("30pt");
      },
      dir => {
        const page = JSON.parse(source(dir));
        for (const lang of ["zh", "en"])
          page[lang].blocks.find((b: Block) => b.id === "sub").tbox = {
            runs: [{ text: "小" }, { text: "大", st: "30pt" }],
          };
        writeFileSync(join(dir, "pages", PAGE), JSON.stringify(page));
      },
    ));

  test("改圆角、透明度、边线：页面跟着变，一次撤一样；没有边线时改粗细会先给它一个颜色", () =>
    withDeck(async dir => {
      await pick("c1");
      await ui.openPanel("format");
      const outline = await look("c1", "path", "d");
      await fill("corner_radius", "20");
      expect(await look("c1", "path", "d")).not.toBe(outline);
      await fill("opacity", "40");
      expect(await look("c1", "path", "fill")).toContain("40%");
      await fill("line_width", "3");
      expect([
        await look("c1", "path", "stroke"),
        await look("c1", "path", "stroke-width"),
      ]).toEqual([expect.stringContaining("tx1"), "3"]);
      await segment("虚实", "虚线");
      expect(await look("c1", "path", "stroke-dasharray")).not.toBe(null);
      await pickIn("stroke-menu", "accent4");
      expect(await look("c1", "path", "stroke")).toContain("accent4");
      await key("z", META);
      expect(await look("c1", "path", "stroke")).toContain("tx1");
      await key("z", META);
      expect(await look("c1", "path", "stroke-dasharray")).toBe(null);
      await key("z", META);
      expect(await look("c1", "path", "stroke")).toBe("none");
      await key("z", META | SHIFT);
      await save();
      for (const lang of ["zh", "en"])
        expect(block(dir, "c1", lang)).toMatchObject({
          corner_radius: 20,
          opacity: 0.4,
          stroke: "#tx1",
          line_width: 3,
        });
    }));

  test("浮动工具条里换样式、列表、文字对齐、圆角：两种语言一起变，一次撤回；换成没写加粗的样式就不加粗", () =>
    withDeck(async dir => {
      await pick("title");
      await pickIn("text-style-menu", "subtitle");
      expect([
        await styled("title", "[data-r]", "fontSize"),
        await styled("title", "[data-r]", "fontWeight"),
      ]).toEqual(["28px", "400"]);
      await pickIn("text-list-menu", "圆点");
      expect(
        await run(`window.DECK.current().el.querySelectorAll('.b[data-id="title"] .bu').length`),
      ).toBe(1);
      await key("z", META);
      await key("z", META);
      expect([
        await styled("title", "[data-r]", "fontSize"),
        await run(`window.DECK.unsaved()`),
      ]).toEqual(["48px", 0]);
      await key("z", META | SHIFT);
      await key("z", META | SHIFT);
      await pickIn("text-align-menu", "靠右");
      await save();
      for (const lang of ["zh", "en"])
        expect(block(dir, "title", lang)).toMatchObject({
          tbox: { list: "ul" },
          alignment: "right",
        });
      await speak("en");
      expect(await styled("title", "[data-r]", "fontSize")).toBe("28px");
      await pick("c1");
      await pickIn("corner-menu", "中");
      await save();
      expect(block(dir, "c1").corner_radius).toBe(16);
      await ui.openPanel("history");
      await until("换样式和列表各是一条", async () =>
        (await ui.historyBatch())?.includes("bulleted list"),
      );
    }));

  test("母版视图里加的东西加到母版上，回来用这个母版的每一页都看得到，不用母版的封面没有", () =>
    withDeck(async dir => {
      await key("m");
      expect(await ui.inMaster()).toBe(true);
      const id = await add("insert-circle");
      await save();
      await key("Escape");
      await key("Escape");
      expect(await ui.inMaster()).toBe(false);
      const seen: string[] = [];
      for (const page of ["cover", "summary", "stores", "sales", "next"]) {
        await go(page);
        if (
          await run(`!!window.DECK.current().el.querySelector('.b[data-master][data-id="${id}"]')`)
        )
          seen.push(page);
      }
      expect(seen).toEqual(["summary", "stores", "sales", "next"]);
      const { master } = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
      expect(["zh", "en"].map(lang => master[lang].at(-1).id)).toEqual([id, id]);
    }));
});
