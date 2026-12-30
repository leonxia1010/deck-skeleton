import { afterAll, afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, freePort, REPO, spawn, tempDir, until } from "../harness.ts";
import { type Block, DECK, named, ownRepo, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);
const running = new Set<Bun.Subprocess>();
afterEach(() => {
  running.forEach(p => p.kill("SIGKILL"));
  running.clear();
});

const CLI = join(REPO, "src", "forge", "cli.ts"),
  LINE = "refs/deck-archive/main",
  FIRST = "给客户的第一版",
  TITLE = "2027 年开 12 家店，重心放在华东";
const hex = (name: string) => `refs/deck-named/${Buffer.from(name).toString("hex")}`;

const git = (dir: string, ...args: string[]) => {
  const done = spawn(["git", ...args], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out.trim();
};
const env = { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone };
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir, env);
const use = (run: (deck: Service) => Promise<void>, prepare = ownRepo, ip?: string) =>
  Service.use(run, prepare, ip);
const kept = async (deck: Service): Promise<Block[]> =>
  (await deck.call("GET", "/api/archives")).body.timeline;
const names = async (deck: Service) => (await kept(deck)).map(k => k.name ?? null);
const give = (deck: Service, body: unknown) => deck.post("/api/archive/name", body);
const said = async (deck: Service, body: unknown) => {
  const { status, body: got } = await give(deck, body);
  return [status, got.error];
};
const retitle = (deck: Service, text: string) =>
  deck.outside(SUMMARY, raw => void (named(raw.zh.blocks, "title").tbox = text));
const another = async (deck: Service, text = "改过的标题") => {
  retitle(deck, text);
  await deck.call("GET", "/api/mtime");
};
const minute = (ts: string) => {
  const d = new Date(ts),
    two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};
const files = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true })
      .map(String)
      .filter(f => !f.startsWith(".git") && f !== "index.html" && statSync(join(dir, f)).isFile())
      .sort()
      .map(f => [f, readFileSync(join(dir, f)).toString("base64")]),
  );

describe("给现在的样子起名", () => {
  test("网页上起：名字跟着最新那份存档，稿子的文件和改动历史一个字节都没动；再起一次还是一份", () =>
    use(async deck => {
      await deck.change(SUMMARY, "text", { id: "title", value: "页面上改的" });
      await deck.call("GET", "/api/mtime");
      await another(deck);
      const before = files(deck.dir),
        [newest] = await kept(deck);
      for (let twice = 0; twice < 2; twice++)
        expect(await give(deck, { name: FIRST })).toEqual({
          status: 200,
          body: { id: newest!.id, name: FIRST },
        });
      expect(await names(deck)).toEqual([FIRST, null, null]);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("外面刚改、还没留过存档就起名：留下的那一份写着是起名时留的，里面是改过的样子", () =>
    use(async deck => {
      retitle(deck, "还没留过");
      const { body } = await give(deck, { name: FIRST }),
        list = await kept(deck);
      expect(list.map(k => [k.kept_at, k.name])).toEqual([
        ["named", FIRST],
        ["build", undefined],
      ]);
      expect(git(deck.dir, "show", `${body.id}:${SUMMARY}`)).toContain("还没留过");
    }));

  test("刚在页面上存过就起名：那一份照旧写着是保存时留的", () =>
    use(async deck => {
      await deck.change(SUMMARY, "text", { id: "title", value: "刚存的" });
      expect((await give(deck, { name: FIRST })).status).toBe(200);
      expect((await kept(deck)).map(k => [k.kept_at, k.name])).toEqual([
        ["page-save", FIRST],
        ["build", undefined],
      ]);
    }));

  test("命令起：只打印一行，写着时间和完整的 id；列得出来，新的在前", () =>
    use(async deck => {
      const { dir } = deck;
      expect(cli(dir, "name", "--list", dir)).toEqual({
        code: 0,
        out: "还没有起过名字的存档\n",
        err: "",
      });
      const done = cli(dir, "name", FIRST, dir),
        [one] = await kept(deck);
      expect(done).toEqual({
        code: 0,
        out: `记下了：「${FIRST}」，是 ${minute(one!.ts)} 的存档，id 是 ${one!.id}\n`,
        err: "",
      });
      retitle(deck, "第二次");
      expect(cli(dir, "name", "v2 final", dir).code).toBe(0);
      const [two] = await kept(deck);
      expect([two!.kept_at, two!.id]).toEqual(["named", git(dir, "rev-parse", LINE)]);
      expect(cli(dir, "name", "--list", dir).out).toBe(
        `${minute(two!.ts)} 「v2 final」 ${two!.id}\n${minute(one!.ts)} 「${FIRST}」 ${one!.id}\n`,
      );
    }));

  test("去年的存档，时间前面带着年份", () => {
    const dir = tempDir("forge-named-"),
      date = "2001-02-03T04:05:00";
    spawn(["cp", "-R", join(REPO, "skill-forge", "template") + "/.", dir], REPO);
    ownRepo(dir);
    const then = { ...env, GIT_COMMITTER_DATE: date };
    expect(spawn([process.execPath, CLI, "name", FIRST, dir], dir, then).out).toContain(
      "是 2001-02-03 04:05 的存档",
    );
  });

  test("命令写错了：什么都不写、只写稿子目录、名字里有空格没加引号，都不起名，退出码是 2", () =>
    use(async ({ dir }) => {
      for (const args of [[], [dir]]) {
        const done = cli(dir, "name", ...args);
        expect([done.code, done.out, done.err.split("\n")[0]]).toEqual([
          2,
          "",
          "用法：bun skeleton/cli.js <命令>",
        ]);
        expect(done.err).toContain("name <名字>");
        expect(done.err).toContain("name --list");
      }
      for (const args of [
        ["给客户的", "第一版"],
        ["给客户的", "第", "一版", dir],
      ]) {
        const done = cli(dir, "name", ...args);
        expect([done.code, done.err.trim().split("\n").at(-1)]).toEqual([
          2,
          "名字里有空格就用引号括起来",
        ]);
      }
      expect(git(dir, "for-each-ref", "refs/deck-named/")).toBe("");
    }));

  test("名字以 - 开头：命令用中文说怎么写，退出码是 2，不起名；照着写就记下，列名字照旧", () =>
    use(async ({ dir }) => {
      for (const args of [["-d"], ["-final"], ["--终稿"], ["-final", dir], ["--final=2", dir]]) {
        const done = cli(dir, "name", ...args),
          said = done.err.trimEnd().split("\n");
        expect([done.code, done.out, said[0], said.at(-1)]).toEqual([
          2,
          "",
          "用法：bun skeleton/cli.js <命令>",
          "名字以 - 开头时，在前面加上 --：name -- -final",
        ]);
        expect(done.err).not.toMatch(/option|argument|positional/i);
        expect(done.err).toContain("name -- <名字>");
      }
      expect(git(dir, "for-each-ref", "refs/deck-named/")).toBe("");
      expect(cli(dir, "name", "--", "-final", dir).out).toStartWith("记下了：「-final」，是 ");
      expect(cli(dir, "name", "--list", dir).out).toContain("「-final」");
    }));

  test("页面文件写坏了：网页和命令都不记，说清为什么；更早的存档也没有拿到这个名字", () =>
    use(async deck => {
      writeFileSync(join(deck.dir, SUMMARY), "{");
      const [status, error] = await said(deck, { name: FIRST });
      expect(status).toBe(409);
      expect(error).toStartWith("没记下：稿子现在拼不出来，先改好再起名。");
      expect(error).toContain(SUMMARY);
      const done = cli(deck.dir, "name", FIRST, deck.dir);
      expect([done.code, done.out, done.err]).toEqual([1, "", `${error}\n`]);
      expect(await names(deck)).toEqual([null]);
    }));

  test("这一份存档没留上：不记，更早的存档也没有拿到这个名字；能留了再起就行", () =>
    use(async deck => {
      const lock = join(deck.dir, ".git", `${LINE}.lock`),
        NOT_KEPT = "没记下：这一份存档没留上，再试一次";
      retitle(deck, "留不上");
      writeFileSync(lock, "");
      expect(await said(deck, { name: FIRST })).toEqual([409, NOT_KEPT]);
      expect(cli(deck.dir, "name", FIRST, deck.dir)).toEqual({
        code: 1,
        out: "",
        err: `${NOT_KEPT}\n`,
      });
      rmSync(lock);
      expect(await names(deck)).toEqual([null]);
      expect((await give(deck, { name: FIRST })).status).toBe(200);
      expect(await names(deck)).toEqual([FIRST, null]);
    }));

  test("没再改过、已经有别的名字：不换，网页和命令各说清去哪儿改", () =>
    use(async deck => {
      await give(deck, { name: FIRST });
      const SAID = `现在的样子已经叫「${FIRST}」了，稿子没再改过。要换名字，`;
      expect(await said(deck, { name: "终稿" })).toEqual([409, `${SAID}在那一份上点「改名」`]);
      const done = cli(deck.dir, "name", "终稿", deck.dir);
      expect([done.code, done.err]).toEqual([1, `${SAID}在网页的改动历史里点「改名」\n`]);
      expect(await names(deck)).toEqual([FIRST]);
    }));
});

describe("给以前的一份起名、改名、拿掉名字", () => {
  test("起名、改名、拿掉，都只动名字，稿子目录里一个文件都没变", () =>
    use(async deck => {
      await another(deck);
      const id = (await kept(deck)).at(-1)!.id,
        page = readFileSync(join(deck.dir, "index.html")),
        before = files(deck.dir);
      for (const [name, seen] of [
        [FIRST, FIRST],
        [FIRST, FIRST],
        ["终稿", "终稿"],
        ["", null],
        ["", null],
      ]) {
        expect((await give(deck, { id, name })).status).toBe(200);
        expect(await names(deck)).toEqual([null, seen]);
      }
      expect(files(deck.dir)).toEqual(before);
      expect(readFileSync(join(deck.dir, "index.html")).equals(page)).toBe(true);
    }));

  test("名字已经在别的一份上：不给，说出是哪一份，原来的名字还在；先拿掉那份的就行", () =>
    use(async deck => {
      await give(deck, { name: FIRST });
      await another(deck);
      await give(deck, { name: "终稿" });
      const [now, then] = await kept(deck),
        TAKEN = [
          409,
          `已经有一份叫「${FIRST}」的存档了，是 ${minute(then!.ts)} 那份。换个名字，或者先把那份的名字拿掉`,
        ];
      expect(await said(deck, { id: now!.id, name: FIRST })).toEqual(TAKEN);
      expect(await said(deck, { name: FIRST })).toEqual(TAKEN);
      expect(await names(deck)).toEqual(["终稿", FIRST]);
      retitle(deck, "又改了，还没留");
      expect(await said(deck, { name: FIRST })).toEqual(TAKEN);
      expect(cli(deck.dir, "name", FIRST, deck.dir).err).toBe(`${TAKEN[1]}\n`);
      expect(await names(deck)).toHaveLength(2);
      await give(deck, { id: then!.id, name: "" });
      expect((await give(deck, { id: now!.id, name: FIRST })).status).toBe(200);
      expect(await names(deck)).toEqual([FIRST, null]);
    }));

  const GONE = "这份存档的名字刚被拿掉了，名字没动。要起名就再点一次",
    called = (name: string) => `这份存档刚被叫成「${name}」了，名字没换。要换就再改一次`;

  test("网页说了那一行原来的名字，存档已经叫别的了：不换、不拿掉，说清现在叫什么；说对了才换", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block];
      expect(cli(deck.dir, "name", "命令起的", deck.dir).code).toBe(0);
      for (const was of ["", "更早的名字"])
        for (const name of ["网页接着起", ""])
          expect(await said(deck, { id, name, was })).toEqual([409, called("命令起的")]);
      expect(await names(deck)).toEqual(["命令起的"]);
      expect((await give(deck, { id, name: "网页接着起", was: "命令起的" })).status).toBe(200);
      expect(await names(deck)).toEqual(["网页接着起"]);
      expect((await give(deck, { id, name: "", was: "网页接着起" })).status).toBe(200);
      expect(await names(deck)).toEqual([null]);
      expect(await said(deck, { id, name: "再改", was: "网页接着起" })).toEqual([409, GONE]);
      expect(await names(deck)).toEqual([null]);
      expect(await give(deck, { id, name: "再改", was: "" })).toEqual({
        status: 200,
        body: { id, name: "再改" },
      });
    }));

  test("说错了原来的名字，可存档已经是想要的样子：不算错，什么都不动", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block];
      await give(deck, { id, name: FIRST });
      for (const [name, seen] of [
        [FIRST, FIRST],
        ["", null],
      ]) {
        if (!name) await give(deck, { id, name });
        expect(await give(deck, { id, name, was: "更早的名字" })).toEqual({
          status: 200,
          body: { id, name },
        });
        expect(await names(deck)).toEqual([seen]);
      }
    }));

  test("没说原来的名字：照换，回话里带着换掉的那个；没换掉谁就不带", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block];
      for (const [name, more] of [
        [FIRST, {}],
        [FIRST, {}],
        ["终稿", { replaced: FIRST }],
        ["", { replaced: "终稿" }],
        ["", {}],
      ] as [string, object][])
        expect(await give(deck, { id, name })).toEqual({
          status: 200,
          body: { id, name, ...more },
        });
    }));

  test("名字记在不是存档的提交上：列表里不算，也不占着这个名字", () =>
    use(async deck => {
      const stray = git(deck.dir, "commit-tree", `${LINE}^{tree}`, "-m", "x");
      git(deck.dir, "update-ref", hex(FIRST), stray);
      expect(await names(deck)).toEqual([null]);
      expect(cli(deck.dir, "name", "--list", deck.dir).out).toBe("还没有起过名字的存档\n");
      expect((await give(deck, { name: FIRST })).status).toBe(200);
      expect(await names(deck)).toEqual([FIRST]);
    }));

  test("一份存档上记着两个名字：网页和命令看到的是同一个；再起一次就只剩一个", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block];
      for (const name of ["乙", "甲"]) git(deck.dir, "update-ref", hex(name), id);
      const [shown] = await names(deck),
        listed = () => cli(deck.dir, "name", "--list", deck.dir).out;
      expect(["甲", "乙"]).toContain(shown);
      expect(listed()).toContain(`「${shown}」 ${id}\n`);
      expect((await said(deck, { name: "丙" }))[1]).toContain(`已经叫「${shown}」了`);
      expect(await give(deck, { id, name: "丙" })).toEqual({
        status: 200,
        body: { id, name: "丙", replaced: "乙、甲" },
      });
      expect(git(deck.dir, "for-each-ref", "--format=%(refname)", "refs/deck-named/")).toBe(
        hex("丙"),
      );
    }));

  test("git 留着一把没解开的锁：说没记上，不说名字被占了；锁没了再起就行", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block];
      git(deck.dir, "update-ref", hex("旧"), id);
      const lock = join(deck.dir, ".git", `${hex(FIRST)}.lock`);
      writeFileSync(lock, "");
      expect(await said(deck, { id, name: FIRST })).toEqual([409, "名字没记上，再试一次"]);
      expect(await names(deck)).toEqual(["旧"]);
      rmSync(lock);
      expect((await give(deck, { id, name: FIRST })).status).toBe(200);
      expect(await names(deck)).toEqual([FIRST]);
    }));

  test("退不了的请求都不记，说清为什么", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block],
        ASK = [400, "请求里的内容不对：要写 name：这份存档的名字"],
        NONE = [409, "没有这一份存档"];
      for (const body of [
        undefined,
        [],
        {},
        { id },
        { name: 1 },
        { name: FIRST, id: 1 },
        { name: FIRST, id: null },
        { name: FIRST, id, was: 1 },
        { name: FIRST, id, was: null },
        { name: FIRST, was: [] },
      ])
        expect(await said(deck, body)).toEqual(ASK);
      const stray = git(deck.dir, "commit-tree", `${LINE}^{tree}`, "-m", "x");
      for (const wrong of ["", LINE, id.slice(0, 8), "0".repeat(40), stray])
        expect(await said(deck, { name: FIRST, id: wrong })).toEqual(NONE);
      expect(await said(deck, { name: "字".repeat(31) })).toEqual([409, "名字太长了，30 个字以内"]);
      expect(await said(deck, { name: " \n\t " })).toEqual([409, "名字是空的，写几个字"]);
      expect(await names(deck)).toEqual([null]);
    }));

  test("稿子不是自己的 git 仓库：网页和命令都说清为什么起不了", () =>
    use(
      async deck => {
        const { unavailable } = (await deck.call("GET", "/api/archives")).body;
        expect(unavailable).toContain("git");
        expect(await said(deck, { name: FIRST })).toEqual([409, unavailable]);
        for (const what of [FIRST, "--list"])
          expect(cli(deck.dir, "name", what, deck.dir)).toEqual({
            code: 1,
            out: "",
            err: `${unavailable}\n`,
          });
      },
      () => {},
    ));

  test("别的电脑起不了名", () =>
    use(
      async deck => {
        const [status, error] = await said(deck, { name: FIRST });
        expect([status, error]).toEqual([
          403,
          "只能在开着这个服务的那台电脑上改。这里能看、能提意见",
        ]);
        expect(git(deck.dir, "for-each-ref", "refs/deck-named/")).toBe("");
        git(deck.dir, "update-ref", hex(FIRST), LINE);
        expect((await deck.call("GET", "/api/mtime?listed")).body.listed).toBeUndefined();
      },
      ownRepo,
      "192.168.1.20",
    ));
});

describe("名字就是字", () => {
  const ESC = String.fromCharCode(27),
    NUL = String.fromCharCode(0),
    FAMILY = "👨‍👩‍👧‍👦",
    SCOTLAND = String.fromCodePoint(0x1f3f4, 0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f);
  const AS_IS = [
    "<img src=x onerror=alert(1)>",
    '"><script>',
    "{{TITLE}}",
    "../../x",
    "refs/heads/main",
    "👍".repeat(30),
    FAMILY,
    SCOTLAND,
    "❤️ 终稿 1️⃣",
    "字".repeat(30),
  ];
  test.each(AS_IS)("%s 原样记下，网页和命令看到的一样", name =>
    use(async deck => {
      expect((await give(deck, { name })).body.name).toBe(name);
      expect(await names(deck)).toEqual([name]);
      expect(cli(deck.dir, "name", "--list", deck.dir).out).toContain(`「${name}」`);
      expect(
        git(deck.dir, "for-each-ref", "--format=%(refname)")
          .split("\n")
          .filter(ref => ref !== LINE),
      ).toEqual([hex(name)]);
    }),
  );

  const MADE: [string, string, string][] = [
    ["换行和制表符", "\n第一版\r\n\t给客户\n", "第一版 给客户"],
    ["终端的颜色码", `${ESC}[31m红的`, "[31m红的"],
    ["NUL", `第${NUL}一版`, "第一版"],
    ["从右往左的控制符", "第\u202e一\u2066版", "第一版"],
    ["零宽空格", "第\u200b一版\ufeff", "第一版"],
    ["不在表情里的连接符", "第\u200d一版", "第一版"],
    ["半个字符", "第一版\ud83d", "第一版\ufffd"],
    ["拆开写的重音", "re\u0301sume\u0301", "r\u00e9sum\u00e9"],
    ["拆开写、中间夹着零宽空格的重音", "re\u200b\u0301", "r\u00e9"],
  ];
  test.each(MADE)("名字里有%s：记下的是看得见的字", (_, given, seen) =>
    use(async deck => {
      expect((await give(deck, { name: given })).body.name).toBe(seen);
      expect((await give(deck, { name: seen })).status).toBe(200);
      expect(await names(deck)).toEqual([seen]);
    }),
  );

  test("只有看不见的字：算空的", () =>
    use(async deck => {
      for (const name of ["\u200b", "\n\t\r\n", NUL, "\u200d", "\u202e", "\u3164", "\u0301"])
        expect(await said(deck, { name })).toEqual([409, "名字是空的，写几个字"]);
    }));

  test("只差大小写的是两个名字", () =>
    use(async deck => {
      await give(deck, { name: "Final" });
      await another(deck);
      expect((await give(deck, { name: "final" })).status).toBe(200);
      expect(await names(deck)).toEqual(["final", "Final"]);
      git(deck.dir, "pack-refs", "--all");
      expect(await names(deck)).toEqual(["final", "Final"]);
    }));
});

describe("名字一直跟着那一份", () => {
  test("整份退回、只退一页：照常退；名字还在原来那份上，退的时候留的没有名字", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block];
      await give(deck, { id, name: FIRST });
      for (const page of [{}, { page: "summary" }]) {
        await another(deck, `改过的标题 ${JSON.stringify(page)}`);
        const { status } = await deck.post("/api/archive/restore", { id, ...page });
        expect([status, deck.block(SUMMARY, "zh", "title")!.tbox]).toEqual([200, TITLE]);
      }
      const list = await kept(deck);
      expect(list.filter(k => k.name).map(k => [k.id, k.name])).toEqual([[id, FIRST]]);
      expect(list.filter(k => k.kept_at === "after-restore").length).toBeGreaterThan(0);
    }));

  test("清理 git、重开服务、升级骨架以后，名字都还在", async () => {
    const dir = join(tempDir("forge-named-"), "deck"),
      listed = async () => {
        const service = new ForgeService(dir);
        await service.start();
        const res = await service.handle(
            new Request("http://127.0.0.1/api/archives", { headers: { host: "127.0.0.1" } }),
            "127.0.0.1",
          ),
          { timeline } = (await res.json()) as { timeline: Block[] };
        return timeline.flatMap(k => k.name ?? []);
      };
    expect(cli(REPO, "new", dir).code).toBe(0);
    expect(cli(dir, "name", FIRST, dir).code).toBe(0);
    expect(spawn(["git", "gc", "-q", "--prune=now"], dir).code).toBe(0);
    expect(existsSync(join(dir, ".git", hex(FIRST)))).toBe(false);
    expect(await listed()).toEqual([FIRST]);
    expect(cli(REPO, "upgrade", dir).code).toBe(0);
    expect(await listed()).toEqual([FIRST]);
  });

  test("稿子也是用户自己的 git 仓库：起名以后，状态、标签、分支里都没有多出东西", () =>
    use(async deck => {
      git(deck.dir, "add", "-A");
      git(deck.dir, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", "x");
      const seen = () =>
        [
          ["status", "--porcelain"],
          ["tag"],
          ["branch", "-a"],
          ["stash", "list"],
          ["log", "--oneline"],
        ].map(args => git(deck.dir, ...args));
      const before = seen();
      expect((await give(deck, { name: FIRST })).status).toBe(200);
      expect(cli(deck.dir, "name", FIRST, deck.dir).code).toBe(0);
      expect(seen()).toEqual(before);
    }));
});

describe("AI 正在改的时候起名", () => {
  const msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "标题改短" }];
  async function story(keep: (deck: Service) => Promise<unknown>): Promise<Block> {
    let seen: Block = {};
    await use(async deck => {
      const wait = Bun.spawn([process.execPath, CLI, "wait", "--by", "Codex", deck.dir], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
      });
      running.add(wait);
      const ai = async () => (await deck.call("GET", "/api/review")).body.ai;
      await until("AI 在等", async () => (await ai()).waiting.length > 0);
      const { rev } = (await deck.call("GET", "/api/review")).body,
        marks = [
          {
            id: "m1",
            kind: "el",
            lang: "zh",
            quote: "",
            at: { e: "title", tag: "div", text: "" },
            msgs,
          },
        ];
      await deck.call("PUT", "/api/review", {
        state: { v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } },
        md: "# 批注\n",
        rev,
      });
      const ask = (await deck.post("/api/ask", { id: "m1", msgs })).body.ask.id;
      expect(await wait.exited).toBe(0);
      retitle(deck, "AI 改的标题");
      await keep(deck);
      const [{ id, kept_at }] = (await kept(deck)) as [Block];
      await deck.change(SUMMARY, "text", { id: "c2-head", value: "用户后来改的" });
      expect((await deck.post("/api/archive/restore", { id })).status).toBe(200);
      expect(cli(deck.dir, "reply", ask, "好了", deck.dir).code).toBe(0);
      const mine = (await ai()).asks.find((a: Block) => a.id === ask),
        undone = await deck.post("/api/undo", { ask });
      seen = {
        kept_at,
        did: mine.did.map((d: Block) => [d.what, d.page, d.block]),
        left: mine.left,
        undone: undone.status,
        title: deck.block(SUMMARY, "zh", "title")!.tbox,
        other: deck.block(SUMMARY, "zh", "c2-head")!.tbox,
      };
    });
    return seen;
  }
  const WAYS: [string, (deck: Service) => Promise<unknown>][] = [
    ["命令", async deck => expect(cli(deck.dir, "name", FIRST, deck.dir).code).toBe(0)],
    ["网页", async deck => expect((await give(deck, { name: FIRST })).status).toBe(200)],
  ];
  test.each(WAYS)(
    "%s起的名：后来退回到这一份，AI 的回话和「撤销这处」跟平常留的存档一样",
    async (_, name) => {
      const { kept_at, ...seen } = await story(name),
        { kept_at: usual, ...same } = await story(deck => deck.call("GET", "/api/mtime"));
      expect([kept_at, usual]).toEqual(["named", "build"]);
      expect(seen).toEqual(same);
      expect(seen).toEqual({
        did: [["改字", "summary", "title"]],
        left: [],
        undone: 200,
        title: TITLE,
        other: "单店投入上限（万元）",
      });
    },
  );
});

describe("两边同时起名", () => {
  const command = async (dir: string, name: string) => {
    const proc = Bun.spawn([process.execPath, CLI, "name", name, dir], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    running.add(proc);
    const [code, err] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
    return { ok: code === 0, name, said: err.trim() };
  };
  const route = async (deck: Service, body: { name: string; id?: string; was?: string }) => {
    const { status, body: got } = await give(deck, body);
    return { ok: status === 200, name: body.name, said: got.error ?? "" };
  };

  test("同一个名字，网页和两条命令一起起：都成，只有一份存档有名字", () =>
    use(async deck => {
      for (const name of ["一", "二", "三"]) {
        retitle(deck, `标题${name}`);
        const all = await Promise.all([
          command(deck.dir, name),
          command(deck.dir, name),
          route(deck, { name }),
        ]);
        for (const { ok, said } of all) if (!ok) expect(said).toBe(NOT_KEPT);
        if (!all.some(({ ok }) => ok)) await give(deck, { name });
        expect((await names(deck)).filter(n => n === name)).toEqual([name]);
      }
    }));
  const NOT_KEPT = "没记下：这一份存档没留上，再试一次";

  test("一份存档，两条命令和网页各起各的：成一个，别的都说清已经叫什么", () =>
    use(async deck => {
      for (const round of [1, 2, 3, 4]) {
        await another(deck, `第 ${round} 次`);
        const all = await Promise.all([
            command(deck.dir, `甲 ${round}`),
            command(deck.dir, `乙 ${round}`),
            route(deck, { name: `丙 ${round}` }),
          ]),
          won = all.filter(({ ok }) => ok).map(({ name }) => name);
        expect(won).toHaveLength(1);
        for (const { ok, said } of all)
          if (!ok) expect(said).toContain(`现在的样子已经叫「${won[0]}」了`);
        expect((await names(deck))[0]).toBe(won[0]);
        expect(
          git(
            deck.dir,
            "for-each-ref",
            "--format=%(refname)",
            "--points-at",
            LINE,
            "refs/deck-named/",
          ),
        ).toBe(hex(won[0]!));
      }
    }));

  const meanwhile = (dir: string, id: string, mine: string, theirs: string) => {
    const hooks = join(dir, ".git", "hooks"),
      once = join(dir, ".git", "once");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(once, "");
    writeFileSync(
      join(hooks, "reference-transaction"),
      `#!/bin/sh\nif [ "$1" = prepared ] && grep -q ${hex(mine)} && rm '${once}' 2>/dev/null; then git update-ref ${hex(theirs)} ${id}; fi\n`,
      { mode: 0o755 },
    );
    return () => expect(existsSync(once)).toBe(false);
  };

  test("正要记下时别处先给同一份起了名：自己的收回，说清已经叫什么，只留别处那个", () =>
    use(async deck => {
      const [{ id }] = (await kept(deck)) as [Block],
        happened = meanwhile(deck.dir, id, "甲", "乙");
      const { ok, said } = await route(deck, { name: "甲" });
      happened();
      expect([ok, said]).toEqual([false, expect.stringContaining("现在的样子已经叫「乙」了")]);
      expect(git(deck.dir, "for-each-ref", "--format=%(refname)", "refs/deck-named/")).toBe(
        hex("乙"),
      );
    }));

  describe("命令给现在的样子起名，网页同时给同一份起名", () => {
    test("一起来很多次：每次只有一边听到成了，存档叫的就是那一边的名字，另一边听到它叫什么", () =>
      use(async deck => {
        for (let round = 0; round < 8; round++) {
          await another(deck, `第 ${round} 次`);
          const [{ id }] = (await kept(deck)) as [Block],
            byCommand = command(deck.dir, `命令 ${round}`);
          await Bun.sleep(50 * round);
          const all = [await route(deck, { id, name: `网页 ${round}`, was: "" }), await byCommand],
            won = all.filter(({ ok }) => ok).map(({ name }) => name);
          expect(won).toEqual([(await names(deck))[0]]);
          for (const { ok, said } of all) if (!ok) expect(said).toContain(`「${won[0]}」了`);
        }
      }));

    test("网页以为没有名字，正要记下时命令先起好了：网页的收回，说清现在叫什么", () =>
      use(async deck => {
        const [{ id }] = (await kept(deck)) as [Block],
          happened = meanwhile(deck.dir, id, "网页的", "命令的");
        expect(await said(deck, { id, name: "网页的", was: "" })).toEqual([
          409,
          "这份存档刚被叫成「命令的」了，名字没换。要换就再改一次",
        ]);
        happened();
        expect(git(deck.dir, "for-each-ref", "--format=%(refname)", "refs/deck-named/")).toBe(
          hex("命令的"),
        );
      }));

    test("没说原来的名字，正要记下时命令先起好了：照换，回话里带着命令起的那个", () =>
      use(async deck => {
        const [{ id }] = (await kept(deck)) as [Block],
          happened = meanwhile(deck.dir, id, "网页的", "命令的");
        expect(await give(deck, { id, name: "网页的" })).toEqual({
          status: 200,
          body: { id, name: "网页的", replaced: "命令的" },
        });
        happened();
        expect(git(deck.dir, "for-each-ref", "--format=%(refname)", "refs/deck-named/")).toBe(
          hex("网页的"),
        );
      }));
  });
});

describe("三个服务开着同一份稿子，三个改名的请求一起来", () => {
  type Asked = { id: string; name: string; was?: string };
  type Answer = Asked & { status: number; replaced: string[]; error?: string };
  const ROUNDS = 6;
  const serves = async (dir: string) => {
    const port = await freePort(),
      base = `http://127.0.0.1:${port}`;
    running.add(
      Bun.spawn([process.execPath, CLI, "serve", dir, "--port", String(port)], {
        cwd: dir,
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
    await until("服务起来", () =>
      fetch(`${base}/api/mtime`).then(
        res => res.ok,
        () => false,
      ),
    );
    return base;
  };
  const refs = (dir: string) =>
    git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/deck-named/")
      .split("\n")
      .filter(Boolean)
      .map(line => {
        const [ref, id] = line.split(" ") as [string, string];
        return { id, name: Buffer.from(ref.split("/").at(-1)!, "hex").toString() };
      });
  const together = (bases: string[], asked: Asked[]): Promise<Answer[]> =>
    Promise.all(
      asked.map(async (body, k) => {
        const res = await fetch(`${bases[k]}/api/archive/name`, {
            method: "POST",
            body: JSON.stringify(body),
          }),
          { replaced, error } = (await res.json()) as { replaced?: string; error?: string };
        return {
          ...body,
          status: res.status,
          replaced: replaced?.split("、") ?? [],
          ...(error && { error }),
        };
      }),
    );
  const holds = async (dir: string, bases: string[], answers: Answer[]) => {
    const now = refs(dir),
      won = answers.filter(({ status }) => status === 200),
      still = ({ id, name }: Asked) => now.some(ref => ref.id === id && ref.name === name),
      told = answers.flatMap(({ replaced }) => replaced);
    expect(new Set(now.map(({ id }) => id)).size).toBe(now.length);
    expect(new Set(now.map(({ name }) => name)).size).toBe(now.length);
    expect({
      answers,
      untrue: won.filter(one => !still(one) && !(one.was === undefined && told.includes(one.name))),
    }).toEqual({ answers, untrue: [] });
    for (const { status, error } of answers)
      if (status !== 200) expect([status, error]).toEqual([409, expect.stringMatching(/名字|叫/)]);
    for (const base of bases) {
      const { timeline } = (await (await fetch(`${base}/api/archives`)).json()) as {
        timeline: Block[];
      };
      expect(
        timeline
          .flatMap(({ id, name }) => (name === undefined ? [] : [`${id} ${name}`]))
          .toSorted(),
      ).toEqual(now.map(({ id, name }) => `${id} ${name}`).toSorted());
    }
  };
  const threeKept = (dir: string) => {
    ownRepo(dir);
    for (const text of ["一", "二", "三"]) {
      rewrite(dir, SUMMARY, raw => void (named(raw.zh.blocks, "title").tbox = text));
      expect(cli(dir, "build", dir).code).toBe(0);
    }
  };
  const nameOf = (dir: string, id: string) => refs(dir).find(ref => ref.id === id)?.name ?? "";
  const KINDS: Record<string, (dir: string, ids: string[], round: number) => Asked[]> = {
    "同一份、都说对了原来的名字": (dir, [id], round) =>
      [1, 2, 3].map(k => ({ id: id!, name: `甲 ${round} ${k}`, was: nameOf(dir, id!) })),
    "同一份、原来没有名字": (dir, [id], round) => {
      refs(dir).forEach(({ name }) => git(dir, "update-ref", "-d", hex(name)));
      return [1, 2, 3].map(k => ({ id: id!, name: `乙 ${round} ${k}`, was: "" }));
    },
    "同一份、都没说原来的名字": (_, [id], round) =>
      [1, 2, 3].map(k => ({ id: id!, name: `丙 ${round} ${k}` })),
    "同一份、原来没有名字也没说": (dir, [id], round) => {
      refs(dir).forEach(({ name }) => git(dir, "update-ref", "-d", hex(name)));
      return [1, 2, 3].map(k => ({ id: id!, name: `丁 ${round} ${k}` }));
    },
    "三份要同一个名字": (dir, ids, round) =>
      ids.map(id => ({ id, name: `戊 ${round}`, was: nameOf(dir, id) })),
  };

  test("每次过后：一个名字只在一份上，一份最多一个名字，说成了的都还在或者有人说换掉了它，列表和 git 里的一样", async () => {
    const dir = tempDir("forge-three-");
    copyDemo(dir);
    threeKept(dir);
    const bases = [await serves(dir), await serves(dir), await serves(dir)],
      { timeline } = (await (await fetch(`${bases[0]}/api/archives`)).json()) as {
        timeline: Block[];
      },
      ids = timeline.map(({ id }) => id as string);
    expect(ids).toHaveLength(3);
    for (const asks of Object.values(KINDS))
      for (let round = 0; round < ROUNDS; round++)
        await holds(dir, bases, await together(bases, asks(dir, ids, round)));
  });
});

test("起名和列名字不进用户的改动历史，撤销也不会撤到它", () =>
  use(async deck => {
    await deck.change(SUMMARY, "text", { id: "title", value: "页面上改的" });
    await give(deck, { name: FIRST });
    expect((await deck.call("GET", "/api/changes")).body.changes).toHaveLength(1);
    expect((await deck.post("/api/undo")).status).toBe(200);
    expect(deck.block(SUMMARY, "zh", "title")!.tbox).toBe(TITLE);
    expect((await names(deck)).filter(Boolean)).toEqual([FIRST]);
    expect(existsSync(join(deck.dir, DECK))).toBe(true);
  }));
