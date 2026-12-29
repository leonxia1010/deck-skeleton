import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { formatForge } from "../../src/forge/format.ts";
import { cleanUp, spawn } from "../harness.ts";
import { type Block, DECK, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const use = (run: (deck: Service) => Promise<void>, prepare: (dir: string) => void = () => {}) =>
  Service.use(run, dir => {
    prepare(dir);
    expect(spawn(["git", "init", "-q"], dir).code).toBe(0);
  });
const PIC = "assets/pic.svg",
  SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;
const PICTURE = { image: PIC, bbox: [10, 10, 50, 50] };
const UNSEEN = "撤销以后有的内容哪个版本都看不到，没撤销。先把里面或外面标的那一处改掉";

const pages = (deck: Service) =>
  readdirSync(join(deck.dir, "pages"))
    .sort()
    .map(f => `pages/${f}`);
const all = (deck: Service) =>
  Object.fromEntries(
    [...pages(deck), DECK, "deck.json", ...(existsSync(join(deck.dir, PIC)) ? [PIC] : [])].map(
      f => [f, deck.text(f)],
    ),
  );
const seen = (deck: Service) => deck.call("GET", "/api/mtime");
const put = (deck: Service, file: string, body: string) =>
  writeFileSync(join(deck.dir, file), body);
const drop = (deck: Service, file: string) => rmSync(join(deck.dir, file));

async function keptNow(deck: Service): Promise<string> {
  await seen(deck);
  return (await deck.call("GET", "/api/archives")).body.timeline[0].id;
}

async function did(asked: Promise<{ status: number; body: Block }>): Promise<string> {
  const { status, body } = await asked;
  expect([status, body.error]).toEqual([200, undefined]);
  return body.change.id;
}

const undo = (deck: Service, id?: string) =>
  deck.post("/api/undo", id === undefined ? undefined : { id });

async function refused(deck: Service, id: string, why: string): Promise<void> {
  const before = all(deck),
    { status, body } = await undo(deck, id);
  expect([status, body.error]).toEqual([409, why]);
  expect(all(deck)).toEqual(before);
}

describe("撤销以后整份稿子要站得住，站不住就不撤、说原因、文件不动", () => {
  test("撤掉退回会拿掉正在用的图", () =>
    use(
      async deck => {
        const id = await keptNow(deck);
        drop(deck, PIC);
        await seen(deck);
        const back = await did(deck.post("/api/archive/restore", { id }));
        deck.outside(STORES, raw => raw.zh.blocks.push({ id: "pic", ...PICTURE }));
        await refused(
          deck,
          back,
          `撤销以后 stores 这一页里用的 ${PIC} 就没了，没撤销。先把用它的地方换掉，或者把这个文件放回来`,
        );
        deck.outside(STORES, raw => raw.zh.blocks.pop());
        expect((await undo(deck, back)).status).toBe(200);
        expect(existsSync(join(deck.dir, PIC))).toBe(false);
      },
      dir => writeFileSync(join(dir, PIC), SVG),
    ));

  test.each([PIC, `./${PIC}`])(
    "撤掉退回一页会拿掉它带回来、后来别的页也用上的图，那一页写的是 %s",
    image =>
      use(
        async deck => {
          const id = await keptNow(deck);
          deck.outside(SUMMARY, raw => raw.zh.blocks.pop());
          drop(deck, PIC);
          await seen(deck);
          const back = await did(deck.post("/api/archive/restore", { id, page: "summary" }));
          deck.outside(STORES, raw => raw.zh.blocks.push({ id: "pic", ...PICTURE, image }));
          await refused(
            deck,
            back,
            `撤销以后 stores 这一页里用的 ${image} 就没了，没撤销。先把用它的地方换掉，或者把这个文件放回来`,
          );
          deck.outside(STORES, raw => raw.zh.blocks.pop());
          expect((await undo(deck, back)).status).toBe(200);
          expect(existsSync(join(deck.dir, PIC))).toBe(false);
        },
        dir => {
          writeFileSync(join(dir, PIC), SVG);
          rewrite(dir, SUMMARY, raw => raw.zh.blocks.push({ id: "pic", ...PICTURE }));
        },
      ),
  );

  const WEB = "assets/web",
    HTML = `${WEB}/x.html`,
    CSS = `${WEB}/look/a.css`,
    JS = `${WEB}/a.js`;
  const lively = (dir: string) => {
    mkdirSync(join(dir, WEB, "look"), { recursive: true });
    for (const [file, body] of [
      [PIC, SVG],
      [HTML, `<link rel="stylesheet" href="look/a.css"><p>一</p>`],
      [CSS, "p { color: red }"],
      [JS, "page.when"],
    ] as const)
      writeFileSync(join(dir, file), body);
    rewrite(dir, SUMMARY, raw => {
      raw.web = { js: JS };
      raw.zh.blocks.push({ id: "live", html: HTML, poster: PIC, bbox: [10, 10, 50, 50] });
    });
  };
  const lost = (page: string, path: string) =>
    `撤销以后 ${page} 这一页里用的 ${path} 就没了，没撤销。先把用它的地方换掉，或者把这个文件放回来`;

  test("撤掉删网页块，它的 HTML 引的样式已经没了", () =>
    use(async deck => {
      const gone = await did(deck.change(SUMMARY, "delete", { id: "live" }));
      drop(deck, CSS);
      await refused(deck, gone, lost("summary", CSS));
      put(deck, CSS, "p { color: red }");
      expect((await undo(deck, gone)).status).toBe(200);
      expect((await seen(deck)).body.error).toBe("");
    }, lively));

  test("撤掉删页，这一页的脚本在这期间写坏了", () =>
    use(async deck => {
      const gone = await did(deck.change(SUMMARY, "page-del", { pages: pages(deck) }));
      put(deck, JS, "if (");
      await refused(
        deck,
        gone,
        `撤销以后稿子拼不出来，没撤销：${SUMMARY} 的 web：${JS} 写坏了：第 1 行，Unexpected end of file`,
      );
    }, lively));

  test("撤掉退回一页会拿掉它带回来、后来别的页的网页也引上的样式", () =>
    use(async deck => {
      const id = await keptNow(deck),
        other = `${WEB}/y.html`;
      deck.outside(SUMMARY, raw => void raw.zh.blocks.pop());
      drop(deck, CSS);
      await seen(deck);
      const back = await did(deck.post("/api/archive/restore", { id, page: "summary" }));
      expect(existsSync(join(deck.dir, CSS))).toBe(true);
      put(deck, other, deck.text(HTML));
      deck.outside(STORES, raw =>
        raw.zh.blocks.push({ id: "live", html: other, poster: PIC, bbox: [10, 10, 50, 50] }),
      );
      await refused(deck, back, lost("stores", CSS));
    }, lively));

  test("撤掉退回一页会让对外的版本一页都不剩", () =>
    use(async deck => {
      const id = await keptNow(deck);
      await did(deck.change(SUMMARY, "page-for", { value: ["internal"] }));
      await seen(deck);
      const back = await did(deck.post("/api/archive/restore", { id, page: "summary" }));
      for (const file of pages(deck))
        if (file !== SUMMARY) await did(deck.change(file, "page-for", { value: ["internal"] }));
      await refused(deck, back, "这样「对外」就一页都不剩了，没做");
    }));

  test("撤掉删块会放回一块哪个版本都看不到的", () =>
    use(async deck => {
      await did(deck.change(SUMMARY, "for", { id: "c1-body", value: ["internal"] }));
      const gone = await did(deck.change(SUMMARY, "delete", { id: "c1-body" }));
      await did(deck.change(SUMMARY, "page-for", { value: ["external"] }));
      await refused(deck, gone, UNSEEN);
    }));

  test("撤掉删块会放回一块用着没了的样式的，拼不出来", () =>
    use(
      async deck => {
        const gone = await did(deck.change(SUMMARY, "delete", { id: "c1-body" }));
        deck.outside(DECK, raw => delete raw.styles.mine);
        const { status, body } = await undo(deck, gone);
        expect([status, body.error]).toEqual([
          409,
          expect.stringContaining("撤销以后稿子拼不出来，没撤销："),
        ]);
        expect(deck.block(SUMMARY, "zh", "c1-body")).toBeUndefined();
      },
      dir => {
        rewrite(dir, DECK, raw => void (raw.styles = { ...raw.styles, mine: "20pt" }));
        rewrite(dir, SUMMARY, raw => void (named(raw.zh.blocks, "c1-body").st = "@mine"));
      },
    ));

  test("整份退回带走了给合作方的版本，撤掉以后又会有只给他们看、哪个版本都没有的块", () =>
    use(async deck => {
      const versions = {
        internal: { name: "对内", audience: "internal" },
        external: { name: "对外", audience: "external" },
      };
      const old = JSON.parse(deck.text("deck.json"));
      put(
        deck,
        "deck.json",
        JSON.stringify({
          ...old,
          versions: { ...versions, partner: { name: "合作方", audience: "partner" } },
        }),
      );
      const id = await keptNow(deck);
      put(deck, "deck.json", JSON.stringify({ ...old, versions }));
      await seen(deck);
      const back = await did(deck.post("/api/archive/restore", { id }));
      await did(deck.change(SUMMARY, "for", { id: "c1-body", value: ["partner"] }));
      await refused(deck, back, UNSEEN);
    }));
});

describe("本来就有毛病的稿子，刚做的一步总能撤回去、再重做", () => {
  const round = async (deck: Service, file: string, op: string, more: Record<string, unknown>) => {
    const before = all(deck);
    await did(deck.change(file, op, more));
    const after = all(deck);
    expect([(await undo(deck)).body.error, all(deck)]).toEqual([undefined, before]);
    expect([(await deck.post("/api/redo")).body.error, all(deck)]).toEqual([undefined, after]);
  };
  const dress = (run: (raw: Block) => void) => (dir: string) => {
    rewrite(dir, SUMMARY, run);
    writeFileSync(
      join(dir, SUMMARY),
      formatForge(JSON.parse(readFileSync(join(dir, SUMMARY), "utf8"))),
    );
  };

  test("页里有一张早就找不到的图：删掉这一页", () =>
    use(
      async deck => {
        await round(deck, SUMMARY, "page-del", { pages: pages(deck) });
      },
      dress(raw => raw.zh.blocks.push({ id: "pic", ...PICTURE })),
    ));

  test("页里有一块早就哪个版本都看不到：把它改成都能看，把它删掉", () =>
    use(
      async deck => {
        await round(deck, SUMMARY, "for", { id: "c1-body", value: null });
        await undo(deck);
        await round(deck, SUMMARY, "delete", { id: "c1-body" });
      },
      dress(raw => {
        raw.for = ["external"];
        for (const lang of ["zh", "en"]) named(raw[lang].blocks, "c1-body").for = ["internal"];
      }),
    ));

  test("页的脚本早就写坏了：删掉这一页", () =>
    use(
      async deck => {
        put(deck, "assets/web/a.js", "if (");
        expect((await seen(deck)).body.error).toContain("写坏了");
        await round(deck, SUMMARY, "page-del", { pages: pages(deck) });
      },
      dir => {
        mkdirSync(join(dir, "assets/web"), { recursive: true });
        writeFileSync(join(dir, "assets/web/a.js"), "page.when");
        dress(raw => void (raw.web = { js: "assets/web/a.js" }))(dir);
      },
    ));

  test("那一份里有一页隐藏着、和另一页同名：整份退回和撤销都行", () =>
    use(async deck => {
      const id = await keptNow(deck);
      deck.outside(SUMMARY, raw => (raw.hidden = true));
      put(deck, "pages/07-summary.forge", deck.text(STORES));
      await seen(deck);
      const before = all(deck);
      await did(deck.post("/api/archive/restore", { id }));
      const after = all(deck);
      expect([(await undo(deck)).body.error, all(deck)]).toEqual([undefined, before]);
      expect([(await deck.post("/api/redo")).body.error, all(deck)]).toEqual([undefined, after]);
    }));
});

describe("改动历史按页名认页，不按文件号", () => {
  test("页换了号删掉、又被整份退回带回来，以前对它的改动照样能单独撤", () =>
    use(async deck => {
      const edited = await did(deck.change(STORES, "text", { id: "title", value: "改过" }));
      renameSync(join(deck.dir, STORES), join(deck.dir, "pages/09-stores.forge"));
      const id = await keptNow(deck);
      drop(deck, "pages/09-stores.forge");
      await seen(deck);
      await did(deck.post("/api/archive/restore", { id }));
      const { status, body } = await undo(deck, edited);
      expect([status, body.error, body.file]).toEqual([200, undefined, "pages/09-stores.forge"]);
      expect(deck.block("pages/09-stores.forge", "zh", "title")!.tbox).not.toBe("改过");
    }));
});

describe("退回那一条在改动历史里被改坏", () => {
  const HISTORY = "review/changes.json",
    SALES = "pages/04-sales.forge";
  type Pages = { bodies: Record<string, string> };

  test.each([
    [
      "bodies 空了",
      (patch: Block) => (patch.pages.bodies = {}),
      "的 restore 的 patch 的 pages 的 bodies 的 sales 没写，要写成这一页的源文件：一整段合法的 JSON {…}",
    ],
    [
      "bodies 里不是合法的 JSON",
      ({ pages }: { pages: Pages }) => (pages.bodies.sales = "{ 坏的"),
      "的 restore 的 patch 的 pages 的 bodies 的 sales 不对，要写成这一页的源文件：一整段合法的 JSON {…}",
    ],
  ])("%s：撤销说清哪一条、哪里不对，文件不动", (_name, spoil, says) =>
    use(async deck => {
      const id = await keptNow(deck);
      drop(deck, SALES);
      await seen(deck);
      await did(deck.post("/api/archive/restore", { id }));
      deck.outside(HISTORY, raw => void spoil(raw.applied[0].restore.patch));
      const before = all(deck),
        { status, body } = await undo(deck);
      expect([status, body.error]).toEqual([
        409,
        `${HISTORY} 写坏了：applied 里第 1 条${says}。把这一条改好再试；改不好就删掉这一条，那处改动以后不能撤销，稿子不变`,
      ]);
      expect(all(deck)).toEqual(before);
    }),
  );

  test("删页那一条的 body 不是合法的 JSON，也一样", () =>
    use(async deck => {
      await did(deck.change(SALES, "page-del", { pages: pages(deck) }));
      deck.outside(HISTORY, raw => void (raw.applied[0].pages.body = "{ 坏的"));
      const before = all(deck),
        { status, body } = await undo(deck);
      expect([status, body.error]).toEqual([
        409,
        expect.stringContaining(
          "applied 里第 1 条的 pages 的 body 不对，要写成这一页的源文件：一整段合法的 JSON {…}",
        ),
      ]);
      expect(all(deck)).toEqual(before);
    }));

  test("cuts 指向没有的页：说这一页不在了，文件不动", () =>
    use(async deck => {
      const id = await keptNow(deck);
      await did(deck.change(SUMMARY, "text", { id: "title", value: "改过" }));
      await seen(deck);
      const back = await did(deck.post("/api/archive/restore", { id }));
      deck.outside(
        HISTORY,
        raw =>
          void (raw.applied[1].restore.patch.cuts = [
            { page: "没有的页", cut: { at: 0, old: "", new: "" } },
          ]),
      );
      await refused(deck, back, "没有的页 这一页已经不在了，撤销不了");
    }));
});
