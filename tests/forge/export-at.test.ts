import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import {
  cleanUp,
  copyDemo,
  type Done,
  hasChrome,
  NO_OFFICE,
  REPO,
  spawn,
  tempDir,
  until,
} from "../harness.ts";
import { pdfInfo, pdfText } from "../made.ts";
import { readPptx } from "../pptx.ts";
import { editTemplate, makeTemplate } from "../template.ts";
import { type Block, ownRepo, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);
const running = new Set<Bun.Subprocess>();
afterEach(() => {
  running.forEach(p => p.kill("SIGKILL"));
  running.clear();
});

const CLI = join(REPO, "src", "forge", "cli.ts"),
  FAKE = join(REPO, "tests", "fake-browser.ts"),
  WEB = join(REPO, "skill-forge", "template", "assets", "web"),
  LINE = "refs/deck-archive/main",
  FIRST = "给客户的第一版",
  THEN = "2027 年开 12 家店，重心放在华东",
  PIC = "assets/pic.png",
  OLD_PIC = join(WEB, "payback.zh.png"),
  NEW_PIC = join(WEB, "payback.en.png");
const POPPLER = !!Bun.which("pdftotext") && !!Bun.which("pdfinfo");
const RANDOM = /(<a:fld id=")\{[0-9A-F-]{36}\}/g;

const cli = (dir: string, args: string[], env: Record<string, string> = {}): Done =>
  spawn([process.execPath, CLI, ...args], dir, { ...process.env, ...env });
const ok = (dir: string, args: string[], env: Record<string, string> = {}): string[] => {
  const done = cli(dir, args, env);
  expect([args, done.code, done.err]).toEqual([args, 0, ""]);
  return done.out.trim().split("\n");
};
const refused = (dir: string, args: string[]): string => {
  const before = files(dir),
    done = cli(dir, args);
  expect([args, done.code > 0, done.out, files(dir)]).toEqual([args, true, "", before]);
  return done.err.trim();
};
const git = (dir: string, ...args: string[]) => spawn(["git", ...args], dir).out.trim();
const files = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true })
      .map(String)
      .filter(f => !f.startsWith(".git") && statSync(join(dir, f)).isFile())
      .sort()
      .map(f => [f, Bun.hash(readFileSync(join(dir, f))).toString()]),
  );
const parts = (file: string) =>
  Object.fromEntries(
    Object.entries(unzipSync(readFileSync(file))).map(([name, data]) => [
      name,
      /\.(xml|rels)$/.test(name)
        ? strFromU8(data).replace(RANDOM, "$1")
        : Bun.hash(data).toString(),
    ]),
  );
const retitle = (dir: string, text: string) =>
  rewrite(
    dir,
    SUMMARY,
    raw => void (raw.zh.blocks.find((b: Block) => b.id === "title").tbox = text),
  );
const titles = (file: string) =>
  readPptx(file).slides.map(s => s.shapes.find(x => x.name === "title")?.text ?? "");

function bare(name = "稿子"): string {
  const dir = join(tempDir("forge-at-"), name);
  copyDemo(dir);
  ownRepo(dir);
  return dir;
}
function twice(): string {
  const dir = bare();
  mkdirSync(join(dir, "assets"), { recursive: true });
  copyFileSync(OLD_PIC, join(dir, PIC));
  rewrite(dir, SUMMARY, raw => {
    for (const lang of ["zh", "en"])
      raw[lang].blocks.push({ id: "pic", image: PIC, bbox: [700, 10, 200, 66] });
  });
  ok(dir, ["name", FIRST]);
  retitle(dir, "后来改的");
  copyFileSync(NEW_PIC, join(dir, PIC));
  renameSync(join(dir, "pages/03-stores.forge"), join(dir, "pages/09-stores.forge"));
  ok(dir, ["name", "v2 final"]);
  retitle(dir, "现在的");
  ok(dir, ["build"]);
  return dir;
}
async function service<T>(
  dir: string,
  run: (call: (path: string, body?: unknown) => Promise<{ status: number; body: Block }>) => T,
): Promise<Awaited<T>> {
  const served = new ForgeService(dir);
  await served.start();
  return await run(async (path, body) => {
    const res = await served.handle(
      new Request(`http://127.0.0.1${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { host: "127.0.0.1" },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
      "127.0.0.1",
    );
    return { status: res.status, body: (await res.json()) as Block };
  });
}
async function wentBack(dir: string, name: string): Promise<string> {
  const copy = join(tempDir("forge-at-"), "稿子");
  expect(spawn(["cp", "-Rp", dir, copy], "/").code).toBe(0);
  await service(copy, async call => {
    const { timeline } = (await call("/api/archives")).body,
      { id } = timeline.find((k: Block) => k.name === name);
    expect((await call("/api/archive/restore", { id })).status).toBe(200);
  });
  return copy;
}
const stuckBrowser = () => {
  const bin = tempDir("forge-bin-"),
    at = join(bin, "browser"),
    go = join(bin, "go");
  writeFileSync(at, `#!/bin/sh\nwhile [ ! -e "${go}" ]; do sleep 0.1; done\n`);
  chmodSync(at, 0o755);
  return { at, go };
};
const thens = (temp: string) => readdirSync(temp).filter(name => name.startsWith("deck-then-"));

describe("导出一份存档：命令行", () => {
  test("PPTX、网页和「退回到那一份再导出」的一样：字、图、页的顺序都是那时的；第一行说导出的是哪一份", async () => {
    const dir = twice();
    for (const name of [FIRST, "v2 final"]) {
      const long = await wentBack(dir, name);
      for (const args of [["pptx"], ["pptx", "--version", "internal"], ["pptx", "--with-notes"]]) {
        const said = ok(dir, [...args, "--at", name]);
        expect(said[0]).toMatch(
          new RegExp(`^导出的是存档「${name}」（\\d\\d-\\d\\d \\d\\d:\\d\\d），不是现在的样子$`),
        );
        const plain = ok(long, args),
          made = (lines: string[]) =>
            lines.flatMap(line => /^已转好 (.*)：\d+ 页/.exec(line)?.[1] ?? []);
        const [mine, theirs] = [made(said), made(plain)];
        expect([mine.length, theirs.length]).toEqual([2, 2]);
        for (const [k, file] of mine.entries()) expect(parts(file)).toEqual(parts(theirs[k]!));
        const unnamed = (lines: string[]) =>
          lines.map(line => line.replaceAll(long, dir).replaceAll(`稿子-${name}`, "稿子"));
        expect(unnamed(said.slice(1))).toEqual(unnamed(plain));
      }
      for (const [flags, end] of [
        [["--final"], ""],
        [["--final", "--with-notes"], "-with-notes"],
        [["--version", "internal"], "-internal"],
      ] as const) {
        ok(dir, ["build", "--at", name, ...flags]);
        ok(long, ["build", ...flags]);
        expect(
          readFileSync(join(dir, `稿子-${name}${end}.html`)).equals(
            readFileSync(join(long, `稿子${end}.html`)),
          ),
        ).toBe(true);
      }
    }
    expect(titles(join(dir, `稿子-${FIRST}.pptx`))[1]).toBe(THEN);
    expect(titles(join(dir, "稿子-v2 final.pptx"))[1]).toBe("后来改的");
    const media = (file: string) =>
      Object.entries(parts(join(dir, file))).flatMap(([name, hash]) =>
        name.endsWith(".png") ? [hash] : [],
      );
    expect(media(`稿子-${FIRST}.pptx`)).toContain(Bun.hash(readFileSync(OLD_PIC)).toString());
    expect(media("稿子-v2 final.pptx")).toContain(Bun.hash(readFileSync(NEW_PIC)).toString());
  });

  test.skipIf(!hasChrome() || !POPPLER)("PDF 也一样：页数和每页的字", async () => {
    const dir = twice(),
      long = await wentBack(dir, FIRST);
    ok(dir, ["pdf", "--at", FIRST, "--lang", "zh"]);
    ok(long, ["pdf", "--lang", "zh"]);
    const [mine, theirs] = [join(dir, `稿子-${FIRST}.pdf`), join(long, "稿子.pdf")];
    expect(pdfInfo(mine)).toEqual(pdfInfo(theirs));
    expect(pdfText(mine).split("\f")).toEqual(pdfText(theirs).split("\f"));
    expect(pdfText(mine)).toContain("重心放在华东");
  });

  test("现在的稿子一个字节不动，不多留存档，index.html 不换；没开服务也能用", () => {
    const dir = twice(),
      before = files(dir),
      line = git(dir, "for-each-ref");
    for (const args of [
      ["pptx", "--lang", "zh"],
      ["build", "--final"],
    ])
      ok(dir, [...args, "--at", FIRST]);
    const { [`稿子-${FIRST}.pptx`]: pptx, [`稿子-${FIRST}.html`]: page, ...rest } = files(dir);
    expect([!!pptx, !!page, rest, git(dir, "for-each-ref")]).toEqual([true, true, before, line]);
  });

  test("名字怎么打都认得：外面的空格、拆开写的字母；也认 40 位的 id；以 - 开头写 --at=-名字；-o 写到哪就是哪", () => {
    const dir = bare(),
      out = join(tempDir("forge-out-"), "发出去.pptx");
    const { id } = ((said: string) => ({ id: /id 是 (\w{40})/.exec(said)![1]! }))(
      ok(dir, ["name", "Café  表"])[0]!,
    );
    for (const at of [
      ["--at", " Cafe\u0301 表 "],
      ["--at", id],
    ])
      expect(ok(dir, ["pptx", ...at, "--lang", "zh", "-o", out])[0]).toContain("存档「Café 表」（");
    expect([existsSync(out), Object.keys(files(dir)).some(f => f.endsWith(".pptx"))]).toEqual([
      true,
      false,
    ]);
    retitle(dir, "又改了");
    ok(dir, ["name", "--", "-final"]);
    expect(ok(dir, ["build", "--at=-final", "--final"])[0]).toContain("存档「-final」（");
    expect(existsSync(join(dir, "稿子--final.html"))).toBe(true);
  });

  test("没起名的存档：文件名里是它的时间", () => {
    const dir = bare();
    ok(dir, ["build"], { GIT_COMMITTER_DATE: "2001-02-03T04:05:00" });
    const id = git(dir, "rev-parse", LINE);
    expect(ok(dir, ["pptx", "--at", id])[0]).toBe(
      "导出的是 2001-02-03 04:05 的存档，不是现在的样子",
    );
    expect(Object.keys(files(dir)).filter(f => f.endsWith(".pptx"))).toEqual([
      "稿子-2001-02-03-0405-en.pptx",
      "稿子-2001-02-03-0405.pptx",
    ]);
  });

  test("没起名的存档：今年导出还是明年导出，文件名都带年份、都一样；打印的那一行照旧，今年的不写年份", () => {
    const dir = bare(),
      clock = join(tempDir("forge-clock-"), "clock.ts");
    writeFileSync(
      clock,
      `const Real = Date, now = Real.parse(process.env.NOW!);
globalThis.Date = class extends Real {
  constructor(...given: []) { given.length ? super(...given) : super(now); }
  static override now() { return now; }
} as DateConstructor;`,
    );
    const on = (day: string, args: string[]) => {
      const done = spawn([process.execPath, "--preload", clock, CLI, ...args], dir, {
        ...process.env,
        NOW: `${day}T12:00:00`,
      });
      expect([args, done.code, done.err]).toEqual([args, 0, ""]);
      return done.out.split("\n")[0];
    };
    const keep = (title: string, at: string) => {
      retitle(dir, title);
      ok(dir, ["build"], { GIT_COMMITTER_DATE: at });
      return git(dir, "rev-parse", LINE);
    };
    const first = keep("第一份", "2030-02-03T04:05:00"),
      made = () => Object.keys(files(dir)).filter(f => /^稿子.*\.(html|pptx)$/.test(f));
    for (const [day, said] of [
      ["2030-06-01", "02-03 04:05"],
      ["2031-06-01", "2030-02-03 04:05"],
    ] as const)
      for (const args of [
        ["build", "--final"],
        ["pptx", "--lang", "zh"],
      ])
        expect(on(day, [...args, "--at", first])).toBe(`导出的是 ${said} 的存档，不是现在的样子`);
    expect(made()).toEqual(["稿子-2030-02-03-0405.html", "稿子-2030-02-03-0405.pptx"]);
    const second = keep("第二份", "2031-02-03T04:05:00");
    expect(on("2031-06-01", ["pptx", "--lang", "zh", "--at", second])).toBe(
      "导出的是 02-03 04:05 的存档，不是现在的样子",
    );
    expect(
      made()
        .filter(f => f.endsWith(".pptx"))
        .map(f => [f, titles(join(dir, f))[1]]),
    ).toEqual([
      ["稿子-2030-02-03-0405.pptx", "第一份"],
      ["稿子-2031-02-03-0405.pptx", "第二份"],
    ]);
  });

  test.each([
    ["1/2:3", "稿子-1-2-3"],
    ['a\\b*c?"<d>|', "稿子-a-b-c---d--"],
    [".藏起来", "稿子-藏起来"],
    ["终稿 . .", "稿子-终稿"],
    ["CON", "稿子-CON"],
    ["internal", "稿子-存档-internal"],
    ["EN", "稿子-存档-EN"],
    ["with-notes", "稿子-存档-with-notes"],
  ])("存档叫「%s」：文件叫 %s", (name, file) => {
    const dir = bare();
    ok(dir, ["name", name]);
    ok(dir, ["build", "--final", "--at", name]);
    expect(Object.keys(files(dir)).filter(f => /^稿子.*\.html$/.test(f))).toEqual([`${file}.html`]);
  });

  describe("两份存档的文件名会撞上时，名字里多带 id 的前 7 位，谁也不盖掉谁", () => {
    const line = (dir: string) => git(dir, "rev-parse", LINE),
      kept = (dir: string, title: string, args: string[], env = {}): string => {
        retitle(dir, title);
        ok(dir, args, env);
        return line(dir);
      },
      made = (dir: string, end: string) =>
        Object.keys(files(dir)).filter(f => f.startsWith("稿子") && f.endsWith(end));

    test("同一分钟里没起名的两份", () => {
      const dir = bare(),
        env = { GIT_COMMITTER_DATE: "2001-02-03T04:05:00" },
        [one, two] = ["第一份", "第二份"].map(title => kept(dir, title, ["build"], env)) as [
          string,
          string,
        ],
        file = (id: string) => `稿子-2001-02-03-0405-${id.slice(0, 7)}.pptx`;
      for (const id of [one, two])
        expect(ok(dir, ["pptx", "--at", id, "--lang", "zh"])[0]).toBe(
          "导出的是 2001-02-03 04:05 的存档，不是现在的样子",
        );
      expect(made(dir, ".pptx").sort()).toEqual([file(one), file(two)].sort());
      expect([one, two].map(id => titles(join(dir, file(id)))[1])).toEqual(["第一份", "第二份"]);
    });

    test.each([
      ["只差大小写", "Final", "final"],
      ["只差大小写，大写是两个字母", "Straße", "STRASSE"],
      ["只差换成 - 的符号", "1/2", "1:2"],
      ["一份的名字是另一份加上语言", "v1", "v1-en"],
    ])("名字%s：「%s」和「%s」", (_, first, second) => {
      const dir = bare(),
        ids = [first, second].map(name => [name, kept(dir, name, ["name", name])] as const);
      for (const [name] of ids) ok(dir, ["pptx", "--at", name]);
      const own = ids.flatMap(([name, id]) => {
        const stem = `稿子-${name.replace(/[/:]/, "-")}-${id.slice(0, 7)}`;
        return [`${stem}.pptx`, `${stem}-en.pptx`];
      });
      expect(made(dir, ".pptx").sort()).toEqual(own.toSorted());
      expect([own[0]!, own[2]!].map(file => titles(join(dir, file))[1])).toEqual([first, second]);
    });

    test("撞不上的照旧：名字里不带 id", () => {
      const dir = bare();
      for (const name of ["v1", "v1 终稿", "v10"]) {
        kept(dir, name, ["name", name]);
        ok(dir, ["build", "--final", "--at", name]);
      }
      expect(made(dir, ".html").sort()).toEqual([
        "稿子-v1 终稿.html",
        "稿子-v1.html",
        "稿子-v10.html",
      ]);
    });
  });

  test("现在的稿子自己的导出名会撞上时让开：那时没有这个版本，现在有", () => {
    const dir = bare();
    ok(dir, ["name", "partner"]);
    rewrite(
      dir,
      "deck.json",
      raw =>
        void (raw.versions = {
          external: { audience: "external", notes: false },
          partner: { audience: "partner", notes: false },
        }),
    );
    ok(dir, ["build", "--version", "partner"]);
    const present = files(dir)["稿子-partner.html"];
    ok(dir, ["build", "--final", "--at", "partner"]);
    expect([
      files(dir)["稿子-partner.html"],
      existsSync(join(dir, "稿子-存档-partner.html")),
    ]).toEqual([present, true]);
  });

  test("现在的稿子写坏了，也能导出以前的", () => {
    const dir = bare();
    ok(dir, ["name", FIRST]);
    writeFileSync(join(dir, "deck.forge"), "{");
    ok(dir, ["build", "--final", "--at", FIRST]);
    expect(existsSync(join(dir, `稿子-${FIRST}.html`))).toBe(true);
  });

  test("只给自己人的那几种：提醒和现在的稿子导出时一样", () => {
    const dir = bare();
    ok(dir, ["name", FIRST]);
    const warned = (args: string[]) =>
      ok(dir, args)
        .filter(line => line.includes("只给自己人") || line.includes("不要发给"))
        .map(line => line.replaceAll(`稿子-${FIRST}`, "稿子"));
    for (const args of [
      ["pptx", "--with-notes"],
      ["pptx", "--version", "internal"],
      ["build", "--final", "--with-notes"],
      ["build", "--version", "internal"],
    ]) {
      const said = warned(args);
      expect([args, said.length > 0, warned([...args, "--at", FIRST])]).toEqual([args, true, said]);
    }
    expect(warned(["pptx", "--at", FIRST])).toEqual([]);
  });

  test("导不出来的，各说各的，什么都不写", () => {
    const dir = twice();
    expect(refused(dir, ["pptx", "--at", "没有的"])).toMatch(
      /^没有叫「没有的」的存档。起了名的有：\n.* 「v2 final」 \w{40}\n.* 「给客户的第一版」 \w{40}$/,
    );
    expect(refused(dir, ["pptx", "--at", ""])).toContain("没有叫「」的存档");
    expect(refused(dir, ["pptx", "--at", "0".repeat(40)])).toBe("没有这一份存档");
    expect(refused(dir, ["pdf", "--at", FIRST, "--version", "partner"])).toMatch(
      /^存档「给客户的第一版」（.*）没有叫 partner 的版本。有的是：internal、external$/,
    );
    expect(refused(dir, ["pptx", "--at", FIRST, "--lang", "fr"])).toMatch(
      /^存档「给客户的第一版」（.*）没有 fr 这种语言。有的是：zh、en$/,
    );
    for (const args of [
      ["--at", FIRST],
      ["--at", FIRST, "--with-notes"],
    ])
      expect(refused(dir, ["build", ...args])).toEndWith(
        "拼存档要写明拼哪一种：--final 是对外版，--version 版本 是别的版本",
      );
    expect(refused(dir, ["pptx", "--at", "v2", "final"])).toEndWith(
      "存档的名字里有空格就用引号括起来",
    );
  });

  test("一份都没起名时用名字找：说都还没起名，可以写 id", () => {
    const dir = bare();
    ok(dir, ["build"]);
    expect(refused(dir, ["pptx", "--at", FIRST])).toBe(
      `没有叫「${FIRST}」的存档，这份稿子的存档都还没起名。也可以写存档的 id，要写全 40 位`,
    );
  });

  test("现在的骨架读不了的存档、没有存档的稿子：说清楚", () => {
    const dir = bare();
    rewrite(dir, "deck.forge", raw => void (raw.schema = "deck.v9"));
    git(dir, "add", "pages", "assets", "deck.forge", "deck.json");
    const tree = git(dir, "write-tree"),
      id = git(
        dir,
        "-c",
        "user.name=a",
        "-c",
        "user.email=a@b",
        "commit-tree",
        tree,
        "-m",
        "build",
      );
    git(dir, "update-ref", LINE, id);
    rewrite(dir, "deck.forge", raw => void (raw.schema = "deck.v1"));
    expect(refused(dir, ["pptx", "--at", id])).toStartWith("那一份用现在的骨架拼不出来：");
    const none = join(tempDir("forge-at-"), "稿子");
    copyDemo(none);
    expect(refused(none, ["pptx", "--at", FIRST])).toContain("留不了存档");
  });

  test("做完、出错、转 PDF 时按 Ctrl+C，都不留摆开的那一份", async () => {
    const dir = bare(),
      temp = tempDir("forge-temp-"),
      env = { TMPDIR: temp };
    ok(dir, ["name", FIRST], env);
    ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"], env);
    expect(cli(dir, ["pptx", "--at", FIRST, "--lang", "fr"], env).code).toBe(1);
    expect(thens(temp)).toEqual([]);
    for (const end of ["SIGINT", "SIGTERM"] as const) {
      const job = Bun.spawn([process.execPath, CLI, "pdf", "--at", FIRST], {
        cwd: dir,
        env: { ...process.env, ...env, CHROME: stuckBrowser().at },
        stdout: "ignore",
        stderr: "ignore",
      });
      running.add(job);
      await until("在等浏览器", async () =>
        readdirSync(temp).some(name => name.startsWith("deck-pdf-")),
      );
      expect(thens(temp)).toHaveLength(1);
      job.kill(end);
      expect([await job.exited, thens(temp)]).toEqual([130, []]);
      await until(
        "中间文件也没了",
        async () => !readdirSync(temp).some(name => name.startsWith("deck-pdf-")),
      );
    }
    expect(existsSync(join(dir, `稿子-${FIRST}.pdf`))).toBe(false);
  });

  test.each([
    ["pptx", [], "pptx", "SIGINT", 130],
    ["build", ["--final"], "html", "SIGINT", 130],
    ["pptx", [], "pptx", "SIGTERM", 143],
    ["pptx", [], "pptx", "SIGHUP", 129],
  ] as const)(
    "%s %j 导到一半、.%s 还没写成时收到 %s：马上停，没有写了一半的文件；摆开的那一份下次导出时收走",
    async (verb, flags, end, signal, code) => {
      const dir = bare(),
        temp = tempDir("forge-temp-"),
        env = { TMPDIR: temp },
        args = [verb, "--at", FIRST, ...flags],
        out = `稿子-${FIRST}.${end}`;
      ok(dir, ["name", FIRST], env);
      expect(spawn(["mkfifo", out], dir).code).toBe(0);
      const job = Bun.spawn([process.execPath, CLI, ...args], {
        cwd: dir,
        env: { ...process.env, ...env },
        stdout: "pipe",
        stderr: "ignore",
      });
      running.add(job);
      const { value } = await job.stdout.getReader().read();
      expect(new TextDecoder().decode(value)).toStartWith("导出的是存档");
      job.kill(signal);
      expect(await Promise.race([job.exited, Bun.sleep(5000).then(() => "没停")])).toBe(code);
      rmSync(join(dir, out));
      expect(Object.keys(files(dir)).filter(f => /^\.?稿子/.test(f))).toEqual([]);
      ok(dir, args, env);
      expect([thens(temp), existsSync(join(dir, out))]).toEqual([[], true]);
    },
  );
});

describe("存档里没有的东西", () => {
  test("模板后来换了：用那时的模板；和退回去再导出的一样", async () => {
    const dir = bare(),
      template = "assets/tpl/base.pptx",
      put = (band: string, ...more: string[]) => {
        mkdirSync(join(dir, "assets/tpl"), { recursive: true });
        writeFileSync(
          join(dir, template),
          editTemplate(makeTemplate(960, 540), {
            "ppt/slideMasters/slideMaster1.xml": text => text.replace("CC0000", band),
          }),
        );
        ok(dir, ["import-template", template, ...more], { SOFFICE: NO_OFFICE });
      };
    put("AA1111");
    ok(dir, ["name", FIRST]);
    put("BB2222", "--replace");
    ok(dir, ["build"]);
    const long = await wentBack(dir, FIRST);
    ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"]);
    ok(long, ["pptx", "--lang", "zh"]);
    ok(dir, ["pptx", "--lang", "zh"]);
    const masters = (file: string) =>
      Object.entries(parts(join(dir, file)))
        .filter(([name]) => name.startsWith("ppt/slideMasters/"))
        .map(([, xml]) => xml)
        .join("");
    expect(parts(join(dir, `稿子-${FIRST}.pptx`))).toEqual(parts(join(long, "稿子.pptx")));
    expect(masters(`稿子-${FIRST}.pptx`)).toContain("AA1111");
    expect(masters("稿子.pptx")).toContain("BB2222");
  });

  test("存档从来不留的文件（稿子根目录里的、git 不管的、稿子外面的）用现在的，并说出是哪几个", async () => {
    const dir = bare(),
      odd = ["root.png", "assets/ignored.png", "assets/real/../inner/p.png", "../beside.png"];
    mkdirSync(join(dir, "assets/real"), { recursive: true });
    for (const file of ["root.png", "assets/ignored.png", "assets/real/p.png", "../beside.png"])
      copyFileSync(OLD_PIC, join(dir, file));
    symlinkSync("real", join(dir, "assets/inner"));
    writeFileSync(join(dir, ".gitignore"), "assets/ignored.png\n");
    rewrite(dir, SUMMARY, raw => {
      for (const lang of ["zh", "en"])
        raw[lang].blocks.push(
          ...odd.map((image, k) => ({ id: `odd${k}`, image, bbox: [10 + 220 * k, 10, 200, 66] })),
        );
    });
    ok(dir, ["name", FIRST]);
    retitle(dir, "现在的");
    ok(dir, ["build"]);
    const long = await wentBack(dir, FIRST);
    copyFileSync(OLD_PIC, join(long, "../beside.png"));
    const said = ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"]);
    expect(said[1]).toBe(`注意，存档里没有 ${odd.join("、")}，用的是现在的`);
    expect(said.filter(line => line.includes("not found"))).toEqual([]);
    ok(long, ["pptx", "--lang", "zh", "-o", join(dir, "长路.pptx")]);
    expect(parts(join(dir, `稿子-${FIRST}.pptx`))).toEqual(parts(join(dir, "长路.pptx")));
  });

  test("图写成绝对路径或 ~ 开头、指到稿子外面：用的是现在的，也说出是哪几个；别的文件不认 ~，不算", () => {
    const dir = bare(),
      home = tempDir("forge-at-home-"),
      odd = [join(dirname(dir), "外面.png"), "~/家里.png"];
    copyFileSync(OLD_PIC, odd[0]!);
    for (const name of ["家里.png", "图标.png"]) copyFileSync(OLD_PIC, join(home, name));
    rewrite(dir, "deck.json", raw => {
      raw.favicon = "~/图标.png";
    });
    rewrite(dir, SUMMARY, raw => {
      for (const lang of ["zh", "en"])
        raw[lang].blocks.push(
          ...odd.map((image, k) => ({ id: `odd${k}`, image, bbox: [10 + 220 * k, 10, 200, 66] })),
        );
    });
    ok(dir, ["name", FIRST], { HOME: home });
    retitle(dir, "现在的");
    const said = ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"], { HOME: home });
    expect(said[1]).toBe(`注意，存档里没有 ${odd.join("、")}，用的是现在的`);
    expect(said.filter(line => line.includes("not found"))).toEqual([]);
    expect(Object.values(parts(join(dir, `稿子-${FIRST}.pptx`)))).toContain(
      Bun.hash(readFileSync(OLD_PIC)).toString(),
    );
  });

  test("那时缺的图现在补上了：导出的还是那时缺图的样子，说出是哪张", () => {
    const dir = bare();
    rewrite(
      dir,
      SUMMARY,
      raw => void raw.zh.blocks.push({ id: "late", image: PIC, bbox: [10, 10, 200, 66] }),
    );
    ok(dir, ["name", FIRST]);
    mkdirSync(join(dir, "assets"), { recursive: true });
    copyFileSync(OLD_PIC, join(dir, PIC));
    expect(ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"]).join("\n")).toContain(
      `image not found: '${PIC}'`,
    );
  });

  test("字体文件不在存档里：用现在稿子里的那个", () => {
    const dir = bare(),
      font = "/System/Library/Fonts/Supplemental/Arial.ttf";
    mkdirSync(join(dir, "fonts"));
    copyFileSync(font, join(dir, "fonts/own.ttf"));
    rewrite(dir, "deck.json", raw => void (raw.fonts = [{ family: "Own", file: "fonts/own.ttf" }]));
    ok(dir, ["name", FIRST]);
    expect(ok(dir, ["build", "--final", "--at", FIRST])[1]).toBe(
      "注意，存档里没有 fonts/own.ttf，用的是现在的",
    );
    expect(readFileSync(join(dir, `稿子-${FIRST}.html`), "utf8")).toContain(
      "@font-face{font-family:'Own'",
    );
  });

  test("图是指到稿子外面的链接：和现在的稿子一样不收，PPTX 和网页都说出是哪张", () => {
    const dir = bare(),
      out = join(tempDir("forge-far-"), "p.png");
    mkdirSync(join(dir, "assets"), { recursive: true });
    copyFileSync(OLD_PIC, out);
    symlinkSync(out, join(dir, PIC));
    rewrite(
      dir,
      SUMMARY,
      raw => void raw.zh.blocks.push({ id: "far", image: PIC, bbox: [10, 10, 200, 66] }),
    );
    ok(dir, ["name", FIRST]);
    for (const args of [
      ["pptx", "--lang", "zh"],
      ["build", "--final"],
    ]) {
      const named = (said: string[]) => said.filter(line => line.includes(PIC)),
        plain = named(ok(dir, args));
      expect(plain.join()).toContain("it is a link that leads outside the deck folder");
      expect(named(ok(dir, [...args, "--at", FIRST]))).toEqual(plain);
    }
  });

  describe("网页块的静止图", () => {
    const HTML = "assets/web/demo.html",
      put = (dir: string, there: boolean) =>
        rewrite(dir, SUMMARY, raw => {
          for (const lang of ["zh", "en"])
            raw[lang].blocks = [
              ...raw[lang].blocks.filter((b: Block) => b.id !== "web"),
              ...(there ? [{ id: "web", html: HTML, bbox: [100, 120, 400, 200] }] : []),
            ];
        });
    const setUp = (env: Record<string, string>) => {
      const dir = bare();
      mkdirSync(join(dir, "assets/web"), { recursive: true });
      writeFileSync(join(dir, HTML), "<!doctype html><p>一</p>");
      put(dir, true);
      ok(dir, ["name", FIRST], env);
      return dir;
    };
    const kindOf = (dir: string) =>
      readPptx(join(dir, `稿子-${FIRST}.pptx`)).slides[1]!.shapes.find(s => s.name === "web")!.kind;
    const opened = (log: string) =>
      existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0;

    test("现在的稿子还有这张：直接用，不再开浏览器；现在没有了：重新截一张，不留下", () => {
      const temp = tempDir("forge-temp-"),
        log = join(temp, "browsers"),
        env = { TMPDIR: temp, CHROME: FAKE, BROWSERS: log },
        dir = setUp(env),
        export_ = () => ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"], env);
      expect(opened(log)).toBe(1);
      export_();
      expect([opened(log), kindOf(dir)]).toEqual([1, "pic"]);
      put(dir, false);
      ok(dir, ["build"], env);
      export_();
      expect([opened(log), kindOf(dir)]).toEqual([2, "pic"]);
      const shelf = join(temp, "deck-forge-stills");
      expect(existsSync(shelf) ? readdirSync(shelf) : []).toEqual([]);
    });

    test.skipIf(!hasChrome() || !Bun.which("pdfimages"))(
      "PDF 也一样：现在没有这张了，那一份里照样有画面",
      () => {
        const dir = setUp({}),
          shots = (file: string) =>
            spawn(["pdfimages", "-list", join(dir, file)], dir)
              .out.trim()
              .split("\n").length;
        put(dir, false);
        ok(dir, ["build"]);
        const said = ok(dir, ["pdf", "--lang", "zh"]),
          then = ok(dir, ["pdf", "--at", FIRST, "--lang", "zh"]);
        expect(then.length).toBe(said.length + 1);
        expect(shots(`稿子-${FIRST}.pdf`)).toBeGreaterThan(shots("稿子.pdf"));
      },
    );

    test("重新截也截不成：说出是哪一个", () => {
      const temp = tempDir("forge-temp-"),
        dir = setUp({ TMPDIR: temp, CHROME: FAKE });
      put(dir, false);
      ok(dir, ["build"], { TMPDIR: temp, CHROME: FAKE });
      expect(
        ok(dir, ["pptx", "--at", FIRST, "--lang", "zh"], {
          TMPDIR: temp,
          CHROME: "/usr/bin/false",
        }).join("\n"),
      ).toContain(`${HTML} 没有静止图`);
    });
  });
});

describe("导出一份存档：本地服务", () => {
  const order = (more: object = {}) => ({
    kind: "pptx",
    version: "external",
    lang: "zh",
    withNotes: false,
    ...more,
  });
  const ended = (deck: Service) =>
    until(
      "导出完",
      async () => {
        const { body } = await deck.call("GET", "/api/export");
        return body.state !== "running" && body;
      },
      90,
    );
  const prepared = (dir: string) => {
    ownRepo(dir);
    ok(dir, ["name", FIRST]);
    retitle(dir, "现在的");
  };
  const first = async (deck: Service): Promise<Block> =>
    (await deck.call("GET", "/api/archives")).body.timeline.find((k: Block) => k.name === FIRST);

  test("和命令行出的是同一个文件；回话里带着是哪一份；服务不重拼，不多留存档，改动历史没动", () =>
    Service.use(async deck => {
      const { id } = await first(deck),
        before = [files(deck.dir), git(deck.dir, "for-each-ref")],
        mtime = (await deck.call("GET", "/api/mtime")).body.mtime,
        changes = (await deck.call("GET", "/api/changes")).body;
      expect((await deck.post("/api/export", order({ at: id }))).body).toMatchObject({
        state: "running",
        at: { id, name: FIRST },
      });
      const made = await ended(deck);
      expect([made.state, made.at.id, made.at.name, made.name]).toEqual([
        "done",
        id,
        FIRST,
        `${deck.dir.split("/").pop()}-${FIRST}.pptx`,
      ]);
      const { [made.name]: _, ...rest } = files(deck.dir);
      expect([rest, git(deck.dir, "for-each-ref")]).toEqual(before as [typeof rest, string]);
      expect([
        (await deck.call("GET", "/api/mtime")).body.mtime,
        (await deck.call("GET", "/api/changes")).body,
      ]).toEqual([mtime, changes]);
      const page = parts(made.file);
      rmSync(made.file);
      ok(deck.dir, ["pptx", "--at", FIRST, "--lang", "zh"]);
      expect(page).toEqual(parts(made.file));
    }, prepared));

  test("网页上导出两份名字只差大小写的存档：各是各的文件", () =>
    Service.use(
      async deck => {
        const { timeline } = (await deck.call("GET", "/api/archives")).body,
          made: [string, string][] = [];
        for (const name of ["Final", "final"]) {
          const { id } = timeline.find((k: Block) => k.name === name);
          await deck.post("/api/export", order({ at: id }));
          const { file } = await ended(deck);
          made.push([id.slice(0, 7), file]);
        }
        expect(made.map(([, file]) => file)).toEqual(
          ["Final", "final"].map(
            (name, k) => `${deck.dir}/${deck.dir.split("/").pop()}-${name}-${made[k]![0]}.pptx`,
          ),
        );
        expect(made.map(([, file]) => titles(file)[1])).toEqual(["Final", "final"]);
      },
      dir => {
        ownRepo(dir);
        for (const name of ["Final", "final"]) {
          retitle(dir, name);
          ok(dir, ["name", name]);
        }
      },
    ));

  test("只给自己人的：回话里有同一句提醒", () =>
    Service.use(async deck => {
      const { id } = await first(deck);
      await deck.post("/api/export", order({ at: id, withNotes: true }));
      const made = await ended(deck),
        name = `${deck.dir.split("/").pop()}-${FIRST}-with-notes.pptx`;
      expect([made.name, made.ours]).toEqual([
        name,
        `${name} 里带着讲稿，只给自己人。发给客户的用不带讲稿的对外版`,
      ]);
    }, prepared));

  test("那一份有哪些版本和语言，问得到；没有的版本、语言、存档，都说清楚，不开始", () =>
    Service.use(async deck => {
      const { id } = await first(deck),
        { status, body } = await deck.call("GET", `/api/archive/cuts?id=${id}`);
      expect([status, body.at.name, body.versions.map((v: Block) => v.id), body.langs]).toEqual([
        200,
        FIRST,
        ["internal", "external"],
        ["zh", "en"],
      ]);
      for (const [more, said] of [
        [{ at: id, version: "partner" }, "没有叫 partner 的版本。有的是：internal、external"],
        [{ at: id, lang: "fr" }, "没有 fr 这种语言。有的是：zh、en"],
        [{ at: "0".repeat(40) }, "没有这一份存档"],
        [{ at: 3 }, "at 要写存档的 id"],
      ] as const) {
        const { status, body } = await deck.post("/api/export", order(more));
        expect([status >= 400, body.error]).toEqual([true, expect.stringContaining(said)]);
      }
      expect((await deck.call("GET", "/api/export")).body).toEqual({ state: "idle" });
    }, prepared));

  test("一份没好又要一份：第二份照旧说等一等，两边各写各的文件；服务手里最多一份摆开的", async () => {
    const chrome = process.env.CHROME!,
      had = new Set(thens(tmpdir())),
      fresh = () => thens(tmpdir()).filter(name => !had.has(name));
    try {
      await Service.use(async deck => {
        const { id } = await first(deck),
          stem = deck.dir.split("/").pop()!;
        for (const [one, two] of [
          [{ at: id }, {}],
          [{}, { at: id }],
        ]) {
          const { at, go } = stuckBrowser();
          process.env.CHROME = at;
          expect((await deck.post("/api/export", order({ kind: "pdf", ...one }))).status).toBe(200);
          const second = await deck.post("/api/export", order(two));
          expect([second.status, second.body.error]).toEqual([
            409,
            "正在导出 PDF，好了再导出下一份",
          ]);
          writeFileSync(go, "");
          expect((await ended(deck)).state).toBe("failed");
          expect(fresh()).toEqual([]);
        }
        process.env.CHROME = chrome;
        await deck.post("/api/export", order({ at: id }));
        const then = await ended(deck);
        await deck.post("/api/export", order());
        const now = await ended(deck);
        expect([then.name, now.name]).toEqual([`${stem}-${FIRST}.pptx`, `${stem}.pptx`]);
        expect([titles(then.file)[1], titles(now.file)[1]]).toEqual([THEN, "现在的"]);
        await deck.call("GET", `/api/archive/cuts?id=${id}`);
        await deck.post("/api/export", order({ at: id }));
        await ended(deck);
        expect(fresh()).toHaveLength(1);
      }, prepared);
    } finally {
      process.env.CHROME = chrome;
    }
  });
});
