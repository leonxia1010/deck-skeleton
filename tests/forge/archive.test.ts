import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cleanUp, REPO, spawn, tempDir } from "../harness.ts";
import { type Block, DECK, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  SALES = "pages/04-sales.forge",
  NEXT = "pages/05-next.forge";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;

const git = (dir: string, ...args: string[]) => {
  const done = spawn(["git", "-c", "core.quotepath=false", ...args], dir);
  expect(done.code).toBe(0);
  return done.out;
};
const init = (dir: string) => void git(dir, "init", "-q");
const layered = (dir: string) => {
  init(dir);
  rewrite(dir, DECK, raw => void (raw.layouts = { 封底: { zh: [], en: [] } }));
  rewrite(dir, SUMMARY, raw => void (raw.layout = "封底"));
};
const use = (
  run: (deck: Service) => Promise<void>,
  prepare: (dir: string) => void = init,
  ip?: string,
) => Service.use(run, prepare, ip);
const lent = (run: (deck: Service) => Promise<void>) =>
  Service.use(run, init, undefined, undefined, true);
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);

function sources(dir: string): Record<string, string> {
  const inside = ["pages", "assets"].flatMap(d =>
    existsSync(join(dir, d))
      ? readdirSync(join(dir, d), { recursive: true }).map(f => join(d, String(f)))
      : [],
  );
  return Object.fromEntries(
    [DECK, "deck.json", ...inside]
      .filter(f => existsSync(join(dir, f)) && statSync(join(dir, f)).isFile())
      .sort()
      .map(f => [f, readFileSync(join(dir, f)).toString("base64")]),
  );
}

const kept = async (deck: Service): Promise<Block[]> =>
  (await deck.call("GET", "/api/archives")).body.timeline;
const newest = async (deck: Service) => (await kept(deck))[0]!;
const first = async (deck: Service): Promise<string> => (await kept(deck)).at(-1)!.id;
const seen = (deck: Service) => deck.call("GET", "/api/mtime");
const history = async (deck: Service): Promise<Block[]> =>
  (await deck.call("GET", "/api/changes")).body.changes;
const compare = async (deck: Service, id: string) =>
  (await deck.call("GET", `/api/archive/compare?id=${id}`)).body;
const title = (text: string) => (raw: Block) => void (named(raw.zh.blocks, "title").tbox = text);
const retitled = (deck: Service, file: string, value: string) =>
  deck.change(file, "text", { id: "title", value });
async function restore(deck: Service, body: object): Promise<Block> {
  const res = await deck.post("/api/archive/restore", body);
  expect(res).toMatchObject({ status: 200 });
  return res.body;
}
const refused = async (deck: Service, body: object): Promise<string> => {
  const before = sources(deck.dir),
    res = await deck.post("/api/archive/restore", body);
  expect(res.status).toBe(409);
  expect(sources(deck.dir)).toEqual(before);
  return res.body.error;
};
async function mess(deck: Service): Promise<void> {
  await retitled(deck, SUMMARY, "改过的标题");
  rmSync(join(deck.dir, STORES));
  writeFileSync(join(deck.dir, "pages", "06-extra.forge"), deck.text(SALES));
  renameSync(join(deck.dir, NEXT), join(deck.dir, "pages", "00-next.forge"));
  deck.outside(DECK, raw => void (raw.theme.colors.accent1 = "#123456"));
  deck.outside("deck.json", raw => void (raw.title = "另一个名字"));
  mkdirSync(join(deck.dir, "assets"), { recursive: true });
  writeFileSync(join(deck.dir, "assets", "新图.svg"), SVG);
  await seen(deck);
}

describe("留存档", () => {
  test("图的名字里有控制字符：照样留得住，图也在里面", () => {
    const dir = join(tempDir("forge-kept-"), "deck"),
      odd = "assets/a\u0007\u001f\\b.svg";
    expect(cli(REPO, "new", dir).code).toBe(0);
    writeFileSync(join(dir, odd), SVG);
    expect(cli(dir, "build", dir).out).toContain("存档：源文件和上一份不一样，留了一份");
    expect(git(dir, "show", `refs/deck-archive/main:${odd}`)).toBe(SVG);
  });

  test("新建稿子就有第一份，源文件没变时重拼不多留，发出去的版本不留", () => {
    const dir = join(tempDir("forge-kept-"), "deck"),
      line = () => git(dir, "log", "--format=%s", "refs/deck-archive/main").trim().split("\n");
    expect(cli(REPO, "new", dir).code).toBe(0);
    expect(line()).toEqual(["build"]);
    const log = git(dir, "log", "--oneline");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(cli(dir, "build", dir).out).not.toContain("留了一份");
    rewrite(dir, SUMMARY, title("换一句"));
    expect(cli(dir, "build", "--final", dir).code).toBe(0);
    expect(line()).toHaveLength(1);
    expect(cli(dir, "build", dir).out).toContain("存档：源文件和上一份不一样，留了一份");
    expect(line()).toEqual(["build", "build"]);
    expect(git(dir, "log", "--oneline")).toBe(log);
    expect(git(dir, "diff", "--cached", "--name-only")).toBe("");
    expect(git(dir, "branch", "--format=%(refname)").trim().split("\n")).toHaveLength(1);
    git(dir, "checkout", "--", ".");
    git(dir, "clean", "-fdq", "--exclude=pages");
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  test("页面上存的、外面改的，历史里按时间都看得到，各写着什么时候留的、动了什么", () =>
    use(async deck => {
      await retitled(deck, SUMMARY, "页面上改的");
      await seen(deck);
      deck.outside(STORES, title("外面改的"));
      await seen(deck);
      const [outside, page, start] = await kept(deck);
      expect([start!.first, start!.kept_at]).toEqual([true, "build"]);
      expect([page!.kept_at, page!.pages, page!.other]).toEqual(["page-save", ["summary"], []]);
      expect([outside!.kept_at, outside!.pages]).toEqual(["build", ["stores"]]);
      await seen(deck);
      expect(await kept(deck)).toHaveLength(3);
    }));

  test("动了母版、版式、主题、图、设置，写得出是哪一样；只挪了页写成调过顺序", () =>
    use(async deck => {
      deck.outside(DECK, raw => {
        raw.theme.colors.accent1 = "#123456";
        raw.layouts.封底.bg_color = "#FFFFFF";
        raw.master.bg_color = "#FFFFFE";
      });
      deck.outside("deck.json", raw => void (raw.title = "另一个名字"));
      mkdirSync(join(deck.dir, "assets"), { recursive: true });
      writeFileSync(join(deck.dir, "assets", "a.svg"), SVG);
      await seen(deck);
      expect((await newest(deck)).other.sort()).toEqual(
        ["图", "主题", "母版", "设置", "版式「封底」"].sort(),
      );
      renameSync(join(deck.dir, NEXT), join(deck.dir, "pages", "00-next.forge"));
      await seen(deck);
      expect(await newest(deck)).toMatchObject({ pages: [], other: [], reordered: true });
    }, layered));

  test("稿子写坏的时候不留，也不把旧的弄丢", () =>
    use(async deck => {
      const good = deck.text(SUMMARY);
      writeFileSync(join(deck.dir, SUMMARY), good.slice(0, 200));
      expect((await seen(deck)).body.error).toContain("02-summary");
      expect(await kept(deck)).toHaveLength(1);
    }));

  test("服务开着时 .git 被挪走：历史里说不是 git 仓库；跑过 git init 就又有存档，不用重开服务", () =>
    use(async deck => {
      const archives = async () => (await deck.call("GET", "/api/archives")).body;
      expect((await archives()).unavailable).toBeFalsy();
      renameSync(join(deck.dir, ".git"), join(dirname(deck.dir), "挪走的.git"));
      expect(await archives()).toMatchObject({
        unavailable: expect.stringContaining("git init"),
        timeline: [],
      });
      init(deck.dir);
      expect((await retitled(deck, SUMMARY, "又留得住了")).status).toBe(200);
      const again = await archives();
      expect(again.unavailable).toBeFalsy();
      expect(again.timeline.length).toBeGreaterThan(0);
    }));

  test.each([["不是 git 仓库", () => {}, "git init"]] as [string, (dir: string) => void, string][])(
    "%s：照样能改，历史里说为什么没有存档",
    (_, prepare, why) =>
      use(async deck => {
        expect((await retitled(deck, SUMMARY, "照样能改")).status).toBe(200);
        expect((await deck.call("GET", "/api/archives")).body).toMatchObject({
          unavailable: expect.stringContaining(why),
          timeline: [],
        });
        expect(await refused(deck, { id: "0".repeat(40) })).toContain(why);
      }, prepare),
  );
});

describe("看那时的样子、和现在对比", () => {
  test("看到的是那一份的内容，只能看", () =>
    use(async deck => {
      const id = await first(deck),
        was = deck.block(SUMMARY, "zh", "title")!.tbox as string;
      await retitled(deck, SUMMARY, "后来的标题");
      const res = await fetch(`${deck.base}/api/archive/view?id=${id}`),
        html = await res.text();
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(html).toContain(was);
      expect(html).not.toContain("后来的标题");
      expect(html).not.toContain("api/edit");
    }));

  test("对比列出退回会动的全部东西，再给出那时那一页的画面", () =>
    use(async deck => {
      const id = await first(deck),
        was = deck.block(SUMMARY, "zh", "title")!.tbox as string;
      expect(await compare(deck, id)).toMatchObject({
        pages: [],
        other: [],
        reordered: false,
        then: ["cover", "summary", "stores", "sales", "next"],
      });
      await mess(deck);
      const now = await compare(deck, id);
      expect(now.pages.sort()).toEqual(["extra", "stores", "summary"]);
      expect(now.other.sort()).toEqual(["主题", "图", "设置"].sort());
      expect(now.reordered).toBe(true);
      const page = (await deck.call("GET", `/api/archive/page?id=${id}&name=summary`)).body;
      expect(page.secs).toHaveLength(2);
      expect(page.secs[0]).toContain(was);
      expect(page.look).not.toContain("123456");
      expect((await deck.call("GET", `/api/archive/page?id=${id}&name=extra`)).body.error).toBe(
        "那一份存档里没有这一页",
      );
    }));

  test("别的电脑看不了存档，也退不了", () =>
    use(
      async deck => {
        for (const path of [
          "/api/archives",
          "/api/archive/view?id=x",
          "/api/archive/compare?id=x",
          "/api/archive/page?id=x&name=y",
        ])
          expect((await deck.call("GET", path)).status).toBe(403);
        expect((await deck.post("/api/archive/restore", { id: "x" })).status).toBe(403);
      },
      init,
      "192.168.1.9",
    ));

  test("开了 --lan，这台电脑上用局域网里的名字来问，也看不了存档；用 127.0.0.1、localhost、[::1] 照样看得到", () =>
    lent(async deck => {
      const was = "2027 年开 12 家店，重心放在华东",
        id = await first(deck),
        port = new URL(deck.base).port;
      await mess(deck);
      const ask = async (path: string, host: string) => {
        const res = await fetch(deck.base + path, { headers: { host } });
        return { status: res.status, text: await res.text() };
      };
      for (const [path, inside] of [
        ["/api/archives", id],
        [`/api/archive/view?id=${id}`, was],
        [`/api/archive/page?id=${id}&name=summary`, was],
        [`/api/archive/compare?id=${id}`, "summary"],
        [`/api/archive/cuts?id=${id}`, "external"],
      ] as const) {
        for (const host of [`notes.local:${port}`, `192.168.1.20:${port}`])
          expect([path, host, await ask(path, host)]).toEqual([
            path,
            host,
            {
              status: 403,
              text: '{"error": "只在这台电脑上、用 127.0.0.1 或 localhost 打开才能看"}',
            },
          ]);
        for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`])
          expect([path, host, await ask(path, host)]).toEqual([
            path,
            host,
            { status: 200, text: expect.stringContaining(inside) },
          ]);
      }
    }));
});

describe("整份退回", () => {
  test("源文件和那一份逐字相同；撤掉这条退回，和退之前逐字相同；重做又退回去", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      await mess(deck);
      const messy = sources(deck.dir);
      const done = await restore(deck, { id, by: "小王" });
      expect(done.reload).toBe(true);
      expect(sources(deck.dir)).toEqual(then);
      expect((await kept(deck)).slice(0, 2).map(k => k.kept_at)).toEqual([
        "after-restore",
        "build",
      ]);
      expect((await history(deck)).at(-1)).toMatchObject({
        op: "restore",
        what: "整份退回",
        by: "小王",
        page: "整份稿子",
        label: expect.stringMatching(/^到 \d{4}-\d\d-\d\d \d\d:\d\d 的存档$/),
      });
      expect((await deck.post("/api/undo")).body.reload).toBe(true);
      expect(sources(deck.dir)).toEqual(messy);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect(sources(deck.dir)).toEqual(then);
    }));

  test("还没拼过就退，退之前的样子也留得住，照着它能再退回来", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      deck.outside(STORES, title("刚改的，还没拼"));
      const now = sources(deck.dir);
      await restore(deck, { id });
      expect(sources(deck.dir)).toEqual(then);
      const before = (await kept(deck)).find(k => k.kept_at === "before-restore")!;
      await restore(deck, { id: before.id });
      expect(sources(deck.dir)).toEqual(now);
    }));

  test("只是排法不一样，退了再撤也逐字相同", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      writeFileSync(join(deck.dir, STORES), JSON.stringify(JSON.parse(deck.text(STORES))));
      await seen(deck);
      const now = sources(deck.dir);
      await restore(deck, { id });
      expect(sources(deck.dir)).toEqual(then);
      await deck.post("/api/undo");
      expect(sources(deck.dir)).toEqual(now);
    }));

  test("稿子写坏了拼不出来，照样退得回去", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      writeFileSync(join(deck.dir, SUMMARY), "{ 坏的");
      writeFileSync(join(deck.dir, DECK), "{");
      await seen(deck);
      await restore(deck, { id });
      expect(sources(deck.dir)).toEqual(then);
      expect((await seen(deck)).body.error).toBe("");
      expect((await deck.post("/api/undo")).status).toBe(409);
      expect(sources(deck.dir)).toEqual(then);
    }));

  test("退回以后又改了别处，撤掉退回时那一处留着", () =>
    use(async deck => {
      const id = await first(deck);
      await retitled(deck, SUMMARY, "改过的标题");
      await seen(deck);
      const { change } = await restore(deck, { id });
      await retitled(deck, STORES, "退回以后改的");
      expect((await deck.post("/api/undo", { id: change.id })).status).toBe(200);
      expect(deck.block(SUMMARY, "zh", "title")!.tbox).toBe("改过的标题");
      expect(deck.block(STORES, "zh", "title")!.tbox).toBe("退回以后改的");
    }));

  test("退回以后同一处又改过，撤不了，说清是哪一处", () =>
    use(async deck => {
      const id = await first(deck);
      deck.outside("deck.json", raw => void (raw.title = "另一个名字"));
      await seen(deck);
      const { change } = await restore(deck, { id });
      deck.outside("deck.json", raw => void (raw.title = "第三个名字"));
      const undone = await deck.post("/api/undo", { id: change.id });
      expect([undone.status, undone.body.error]).toEqual([
        409,
        "deck.json 在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条",
      ]);
      expect(JSON.parse(deck.text("deck.json")).title).toBe("第三个名字");
      expect((await deck.call("GET", "/api/changes")).body.gone).toContain(change.id);
    }));
});

describe("退回写的是那一份里的每一个字节", () => {
  const MARK = "assets/Mark.svg",
    INNER = "assets/Icons/a.svg";
  const put = (deck: Service, file: string, body: string | Uint8Array) => {
    mkdirSync(dirname(join(deck.dir, file)), { recursive: true });
    writeFileSync(join(deck.dir, file), body);
  };
  const drop = (deck: Service, file: string) => rmSync(join(deck.dir, file), { recursive: true });

  test("页、图、放图的目录只改过名字的大小写，退回和撤销都一样不少", () =>
    use(
      async deck => {
        const then = sources(deck.dir),
          id = await first(deck),
          page = deck.text(SUMMARY);
        for (const file of [SUMMARY, MARK, "assets/Icons"]) drop(deck, file);
        await seen(deck);
        put(deck, "pages/02-Summary.forge", page);
        put(deck, "assets/mark.svg", SVG);
        put(deck, "assets/icons/a.svg", SVG);
        await seen(deck);
        const now = sources(deck.dir);
        expect(Object.keys(now)).not.toEqual(Object.keys(then));
        await restore(deck, { id });
        expect(sources(deck.dir)).toEqual(then);
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(sources(deck.dir)).toEqual(now);
        expect((await deck.post("/api/redo")).status).toBe(200);
        expect(sources(deck.dir)).toEqual(then);
      },
      dir => {
        init(dir);
        mkdirSync(join(dir, "assets", "Icons"), { recursive: true });
        writeFileSync(join(dir, MARK), SVG);
        writeFileSync(join(dir, INNER), SVG);
      },
    ));

  test("稿子的 git 设了换行转换，Windows 换行的页和图也逐字相同，看那时的、只退一页、撤销都是", () =>
    use(
      async deck => {
        const then = sources(deck.dir),
          id = await first(deck);
        await retitled(deck, STORES, "改过");
        put(deck, MARK, "<svg/>\r\n\r\n");
        await seen(deck);
        const now = sources(deck.dir);
        await restore(deck, { id });
        expect(sources(deck.dir)).toEqual(then);
        await deck.post("/api/undo");
        expect(sources(deck.dir)).toEqual(now);
        await restore(deck, { id, page: "stores" });
        expect(sources(deck.dir)).toEqual({ ...now, [STORES]: then[STORES]! });
      },
      dir => {
        init(dir);
        writeFileSync(
          join(dir, ".gitattributes"),
          "* text=auto\n*.forge text eol=lf\n*.svg ident\n",
        );
        writeFileSync(
          join(dir, STORES),
          readFileSync(join(dir, STORES), "utf8").replaceAll("\n", "\r\n"),
        );
        writeFileSync(join(dir, MARK), SVG.replace(" width", "\r\n width") + "<!-- $Id$ -->\r\n");
      },
    ));

  test("稿子的 .gitignore 里不要的文件不进存档，退回也不动它", () =>
    use(
      async deck => {
        const id = await first(deck);
        put(deck, "assets/.DS_Store", "二");
        await seen(deck);
        expect(await kept(deck)).toHaveLength(1);
        await retitled(deck, SUMMARY, "改过");
        await seen(deck);
        await restore(deck, { id });
        expect(deck.text("assets/.DS_Store")).toBe("二");
      },
      dir => {
        init(dir);
        writeFileSync(join(dir, ".gitignore"), ".DS_Store\n");
        writeFileSync(join(dir, "assets", ".DS_Store"), "一");
      },
    ));
});

describe("退回正在算的时候，外面写了文件", () => {
  const LOGO = "assets/logo.svg",
    NEW = "pages/06-ai.forge",
    SAID = "AI 刚写的",
    WRITER = `
    const fs = require("fs"), [dir, file, body] = process.argv.slice(-3), open = () => fs.readdirSync(dir).filter(f => f.startsWith("deck-then-")), had = open();
    console.log("在盯");
    for (const end = Date.now() + 3000; Date.now() < end && open().every(f => had.includes(f));) Bun.sleepSync(1);
    fs.writeFileSync(file, body);
  `;
  async function meanwhile(
    deck: Service,
    body: object,
    file: string,
    written: string,
  ): Promise<{ status: number; body: Block }> {
    const writer = Bun.spawn(
      [process.execPath, "-e", WRITER, tmpdir(), join(deck.dir, file), written],
      { stdout: "pipe" },
    );
    await writer.stdout.getReader().read();
    const done = await deck.post("/api/archive/restore", body);
    await writer.exited;
    return done;
  }
  const moved = [409, "稿子在这期间改过了，没退。再点一次，就从现在的样子退"];
  const files = (deck: Service) => readdirSync(join(deck.dir, "pages")).sort();

  test("整份退回时外面换了图：不退，换的图还在；再点一次就退成，撤掉又回来", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      writeFileSync(join(deck.dir, LOGO), SVG);
      await retitled(deck, SUMMARY, "改过");
      await seen(deck);
      const done = await meanwhile(deck, { id }, LOGO, SAID);
      expect([done.status, done.body.error]).toEqual(moved);
      expect([
        deck.text(LOGO),
        deck.block(SUMMARY, "zh", "title")!.tbox,
        (await history(deck)).length,
      ]).toEqual([SAID, "改过", 1]);
      await restore(deck, { id });
      expect(sources(deck.dir)).toEqual(then);
      await deck.post("/api/undo");
      expect(deck.text(LOGO)).toBe(SAID);
    }));

  test("退回一页时外面加了一页：不退，加的页在；再点一次退成，撤掉退回它也在", () =>
    use(async deck => {
      const id = await first(deck);
      rmSync(join(deck.dir, STORES));
      await seen(deck);
      const done = await meanwhile(deck, { id, page: "stores" }, NEW, deck.text(SALES));
      expect([done.status, done.body.error]).toEqual(moved);
      expect(files(deck)).toEqual([
        "01-cover.forge",
        "02-summary.forge",
        "04-sales.forge",
        "05-next.forge",
        "06-ai.forge",
      ]);
      await restore(deck, { id, page: "stores" });
      await deck.post("/api/undo");
      expect(files(deck)).toEqual([
        "01-cover.forge",
        "02-summary.forge",
        "04-sales.forge",
        "05-next.forge",
        "06-ai.forge",
      ]);
    }));

  test("退回一页时外面改了这一页：不退，改的还在", () =>
    use(async deck => {
      const id = await first(deck);
      await retitled(deck, SUMMARY, "改过");
      await seen(deck);
      const raw = JSON.parse(deck.text(SUMMARY));
      title(SAID)(raw);
      const done = await meanwhile(deck, { id, page: "summary" }, SUMMARY, JSON.stringify(raw));
      expect([done.status, done.body.error]).toEqual(moved);
      expect(deck.block(SUMMARY, "zh", "title")!.tbox).toBe(SAID);
    }));
});

describe("只退一页", () => {
  test("只有那一页变了，换过文件名也认得；撤掉就回到退之前", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      await mess(deck);
      renameSync(join(deck.dir, SUMMARY), join(deck.dir, "pages", "09-summary.forge"));
      await seen(deck);
      const messy = sources(deck.dir);
      await restore(deck, { id, page: "summary" });
      expect(sources(deck.dir)).toEqual({ ...messy, "pages/09-summary.forge": then[SUMMARY]! });
      expect((await history(deck)).at(-1)).toMatchObject({
        what: "退回一页",
        page: "summary",
        file: "pages/09-summary.forge",
      });
      await deck.post("/api/undo");
      expect(sources(deck.dir)).toEqual(messy);
    }));

  test("现在已经删掉的一页，放回原来的位置，别的页内容不变", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck),
        { pages } = (await deck.call("GET", "/api/edit")).body;
      expect(
        (
          await deck.post("/api/edit", {
            op: "page-del",
            file: STORES,
            rev: await deck.rev(STORES),
            pages,
          })
        ).status,
      ).toBe(200);
      await seen(deck);
      const without = sources(deck.dir);
      await restore(deck, { id, page: "stores" });
      expect(sources(deck.dir)).toEqual(then);
      await deck.post("/api/undo");
      expect(sources(deck.dir)).toEqual(without);
    }));

  const PHOTO = "assets/照片.png",
    GROUND = "assets/底图.svg",
    SHARED = "assets/共用.svg",
    NEVER = "assets/没有过.svg";
  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const picture = (id: string, image: string): Block => ({ id, image, bbox: [10, 10, 50, 50] });
  const illustrated = (dir: string) => {
    init(dir);
    for (const [file, body] of [
      [PHOTO, PNG],
      [GROUND, SVG],
      [SHARED, SVG],
    ] as const)
      writeFileSync(join(dir, file), body);
    rewrite(dir, SALES, raw => void raw.zh.blocks.push(picture("shared", SHARED)));
    rewrite(dir, STORES, raw => {
      raw.bg_image = `./${GROUND}`;
      raw.zh.blocks.push(
        { id: "pics", group: [picture("photo", PHOTO)] },
        picture("shared", SHARED),
        picture("never", NEVER),
      );
    });
  };
  const lose = (deck: Service, ...files: string[]) =>
    files.forEach(file => rmSync(join(deck.dir, file)));

  test.each([
    [
      "页还在",
      (deck: Service) =>
        deck.outside(STORES, raw => {
          delete raw.bg_image;
          raw.zh.blocks.splice(-3);
        }),
    ],
    ["页已经删掉", (deck: Service) => lose(deck, STORES)],
    ["页没变，只是图没了", () => {}],
  ])(
    "%s：现在没有的图跟着这一页回来，别的页也在用的图不动，当时就缺的照旧缺；撤销又没了，重做又回来",
    (_, leave) =>
      use(async deck => {
        const then = sources(deck.dir),
          id = await first(deck);
        leave(deck);
        lose(deck, PHOTO, GROUND);
        writeFileSync(join(deck.dir, SHARED), SVG.replace("10", "20"));
        await seen(deck);
        const without = sources(deck.dir),
          back = {
            ...without,
            [STORES]: then[STORES]!,
            [PHOTO]: then[PHOTO]!,
            [GROUND]: then[GROUND]!,
          };
        expect(Object.keys(then)).toContain(PHOTO);
        await restore(deck, { id, page: "stores" });
        expect(sources(deck.dir)).toEqual(back);
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(sources(deck.dir)).toEqual(without);
        expect((await deck.post("/api/redo")).status).toBe(200);
        expect(sources(deck.dir)).toEqual(back);
      }, illustrated),
  );

  const PAGE_CSS = "assets/web/a.css",
    PAGE_JS = "assets/web/a.js",
    MORE = "assets/web/more.css",
    OWN = "assets/web/own.html",
    BOTH = "assets/web/both.html";
  const COUNT = `page.when("title", () => {});`,
    web = (id: string, html: string): Block => ({
      id,
      html,
      poster: PHOTO,
      bbox: [10, 10, 50, 50],
    });
  const put = (deck: Service, files: Record<string, string>) =>
    Object.entries(files).forEach(([file, body]) => writeFileSync(join(deck.dir, file), body));
  const lively = (dir: string) => {
    init(dir);
    mkdirSync(join(dir, "assets", "web"), { recursive: true });
    for (const [file, body] of [
      [PHOTO, PNG],
      [PAGE_CSS, ".b { color: red }"],
      [PAGE_JS, COUNT],
      [MORE, "p { color: red }"],
      [OWN, `<link rel="stylesheet" href="more.css"><p>一</p>`],
      [BOTH, `<link rel="stylesheet" href="more.css"><p>二</p>`],
    ] as const)
      writeFileSync(join(dir, file), body);
    rewrite(dir, SUMMARY, raw => void Object.assign(raw, { web: { css: PAGE_CSS, js: PAGE_JS } }));
    rewrite(dir, STORES, raw => void raw.zh.blocks.push(web("own", OWN), web("both", BOTH)));
    rewrite(dir, SALES, raw => void raw.zh.blocks.push(web("both", BOTH)));
  };
  const built = async (deck: Service) => (await seen(deck)).body.error;

  test("页自己没变，变的是只有它用的文件：对比点出这一页，退回带着那些文件回去，撤销又回来", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      put(deck, { [PAGE_JS]: `${COUNT} // 改过`, [PAGE_CSS]: ".b { color: blue }" });
      await seen(deck);
      const now = sources(deck.dir);
      expect(await compare(deck, id)).toMatchObject({
        pages: ["summary"],
        files: { summary: [PAGE_CSS, PAGE_JS] },
      });
      await restore(deck, { id, page: "summary" });
      expect(sources(deck.dir)).toEqual(then);
      expect((await compare(deck, id)).pages).toEqual([]);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(sources(deck.dir)).toEqual(now);
    }, lively));

  test("页和只有它用的文件都变了，一起回去；别的页也在用的不动，回话和改动历史都说清是哪个", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      await retitled(deck, STORES, "改过");
      put(deck, {
        [OWN]: `<link rel="stylesheet" href="more.css"><p>改过</p>`,
        [MORE]: "p { color: blue }",
      });
      await seen(deck);
      const now = sources(deck.dir);
      expect((await compare(deck, id)).files).toEqual({ stores: [OWN, MORE], sales: [MORE] });
      const { change } = await restore(deck, { id, page: "stores" });
      expect(change.restore.left).toEqual([MORE]);
      expect(sources(deck.dir)).toEqual({ ...now, [STORES]: then[STORES]!, [OWN]: then[OWN]! });
      expect((await history(deck)).at(-1)!.label).toEndWith(`的存档，${MORE} 别的页也在用，没动`);
      expect(deck.text("review/changes.md")).toContain(`${MORE} 别的页也在用，没动`);
      expect(await refused(deck, { id, page: "stores" })).toBe(
        `这一页自己没变，变的是它用的文件：${MORE} 别的页也在用，没动。要它们也回到那时，就退整份`,
      );
    }, lively));

  test("只有它用的文件现在写坏了，退回那时好的那一份，稿子又拼得出来", () =>
    use(async deck => {
      const then = sources(deck.dir),
        id = await first(deck);
      put(deck, { [OWN]: `<img src="not-here.png">`, [PAGE_JS]: "if (" });
      expect(await built(deck)).toContain("not-here.png");
      await restore(deck, { id, page: "stores" });
      await restore(deck, { id, page: "summary" });
      expect([sources(deck.dir), await built(deck)]).toEqual([then, ""]);
    }, lively));

  test("别的页也在用的文件现在写坏了，退回以后这一页拼不出来：不退，说清是哪个文件", () =>
    use(async deck => {
      const id = await first(deck);
      deck.outside(STORES, raw => raw.zh.blocks.splice(-2));
      put(deck, { [BOTH]: `<img src="not-here.png">` });
      await seen(deck);
      expect(await refused(deck, { id, page: "stores" })).toBe(
        `退回以后稿子拼不出来，没退：${STORES} 的 zh 里的块 both：${BOTH} 引的 not-here.png 找不到（按 assets/web/not-here.png 找的）`,
      );
    }, lively));

  test("退不了的都不动稿子，说清为什么", () =>
    use(async deck => {
      const id = await first(deck);
      expect(await refused(deck, { id })).toBe("现在的稿子和那一份一样，不用退");
      expect(await refused(deck, { id, page: "summary" })).toBe(
        "这一页现在和那一份存档里的一样，不用退",
      );
      expect(await refused(deck, { id, page: "没有的页" })).toBe("那一份存档里没有这一页");
      for (const bad of ["0".repeat(40), "HEAD", ""])
        expect(await refused(deck, { id: bad })).toBe("没有这一份存档");
      deck.outside(SUMMARY, raw => void delete raw.layout);
      deck.outside(DECK, raw => void delete raw.layouts);
      await seen(deck);
      expect(await refused(deck, { id, page: "summary" })).toContain("退回以后稿子拼不出来，没退");
    }, layered));
});

describe("给 AI 看的改动记录", () => {
  test("changes.md 里写着整份退回和退回一页", () =>
    use(async deck => {
      const id = await first(deck);
      await retitled(deck, SUMMARY, "改一");
      await retitled(deck, STORES, "改二");
      await restore(deck, { id, page: "summary" });
      await restore(deck, { id });
      const md = deck.text("review/changes.md");
      expect(md).toMatch(/### 整份稿子\n\n- \[整份退回\] 到 .* 的存档（/);
      expect(md).toMatch(
        /### 第 2 页 summary（pages\/02-summary\.forge）\n\n(- .*\n)*- \[退回一页\] 到 .* 的存档（/,
      );
    }));
});
