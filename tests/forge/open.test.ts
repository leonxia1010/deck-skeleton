import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { changedHere } from "../../src/forge/pack.ts";
import { type Manifest, type Parcel, readParcel, writeParcel } from "../../src/forge/parcel.ts";
import { cleanUp, type Done, freePort, REPO, spawn, tempDir, until } from "../harness.ts";
import {
  altered,
  bulky,
  CLI,
  cramped,
  deckIn,
  type Env,
  files,
  GIVEN,
  globally,
  PARCEL,
  picture,
  put,
  refs,
  run,
  sources,
  TITLE,
} from "./parcels.ts";
import { type Block, DECK, named, rewrite, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const COVER = "pages/01-cover.forge",
  SALES = "pages/04-sales.forge",
  NEXT = "pages/05-next.forge",
  TARGETS = "assets/web/targets.js",
  LOGO = "assets/logo.svg",
  COMMENTS = "review/comments.json",
  FROM = "review/from.json",
  MINE = `${TITLE}-小王改的.deck`;
const WHEN = "\\d\\d-\\d\\d \\d\\d:\\d\\d",
  SAME = "和拿到的时候一样，没有要发回的\n",
  NOT_COPY = "这份稿子不是别人打包过来的，没有「改动」可发。要发就发整份：pack\n",
  AGAIN = "让对方用「打包给同事」重新打一份";
const ALIEN = (what: string) => `这个文件里有不该有的东西（${what}），没打开。${AGAIN}\n`;
const PIC = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" id="${id}"/>`;

const said = (by: string, minute: number, text: string) => ({
  by,
  ts: `2026-12-28T07:0${minute}:00.000Z`,
  text,
});
const thread = (id: string, ...msgs: Block[]) => ({
  id,
  kind: "page",
  lang: "zh",
  quote: "",
  msgs,
});
const threads = (summary: Block[], all: Block[] = []) => ({
  v: 2,
  deck: "",
  pages: { summary: { marks: summary } },
  all,
  choices: {},
});
const ASKED = threads(
  [thread("m1", said("小李", 1, "改短一点"), said("小李", 3, "再短一点"))],
  [{ ...thread("m2", said("小李", 1, "整份换个颜色")), resolved: true }],
);

function gives(prepare: (dir: string) => void = () => {}): string {
  const dir = join(tempDir("forge-give-"), TITLE);
  cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
  prepare(dir);
  expect(run(dir, ["pack", "--by", "小李"])).toMatchObject({ code: 0, err: "" });
  return join(dir, PARCEL);
}
const opens = (parcel: string, dir: string, env: Env = {}, ...more: string[]) =>
  run(dirname(parcel), ["new", dir, "--from", parcel, ...more], env);
const away = () => join(tempDir("forge-copy-"), "放稿子的", TITLE);
function opened(parcel: string, env: Env = {}): string {
  const dir = away();
  expect(opens(parcel, dir, env)).toMatchObject({ code: 0, err: "" });
  return dir;
}
const parcelIn = (file: string): Parcel => readParcel(readFileSync(file));
const origin = (dir: string) => JSON.parse(readFileSync(join(dir, FROM), "utf8"));
const retitled = (dir: string, page: string, words: string) =>
  rewrite(dir, page, raw => void (named(raw.zh.blocks, "title").tbox = words));
const git = (dir: string, ...args: string[]) => spawn(["git", ...args], dir).out.trim();
const lastLine = (done: Done) => done.out.trim().split("\n").at(-1)!;

function remade(parcel: string, change: (manifest: Manifest, put: Put) => void): string {
  const { manifest, bytes } = parcelIn(parcel),
    all = new Map(bytes),
    file = join(tempDir("forge-odd-"), "来的.deck");
  change(manifest, (path, text) => {
    const body = Buffer.from(text),
      id = new Bun.CryptoHasher("sha1").update(`blob ${body.length}\0`).update(body).digest("hex");
    manifest.tree[path] = id;
    all.set(id, body);
  });
  const used = new Set(Object.values(manifest.tree));
  writeFileSync(file, writeParcel(manifest, new Map([...all].filter(([id]) => used.has(id)))));
  return file;
}
type Put = (path: string, text: string) => void;
const textIn = ({ manifest, bytes }: Parcel, path: string) =>
  JSON.parse(Buffer.from(bytes.get(manifest.tree[path]!)!).toString());

let plain: string;
beforeAll(() => {
  plain = gives();
});

describe("打开同事打包的稿子", () => {
  test("打开以后源文件逐字相同，说清是谁什么时候打包的、里面有哪段程序，改动历史是空的", () => {
    const parcel = gives(at => {
        put(at, "pages/stores~2.forge", readFileSync(join(at, STORES)));
        put(at, "pages/stores~.json", '{"use": 1}\n');
        put(at, "assets/图 1.bin", new Uint8Array([0, 255, 13, 10, 0]));
        put(at, "assets/空的", "");
        put(at, SALES, readFileSync(join(at, SALES), "utf8").replaceAll("\n", "\r\n"));
        put(at, "review/changes.json", "[]\n");
      }),
      giver = dirname(parcel),
      before = files(giver),
      dir = away(),
      done = opens(parcel, dir);
    expect(done).toEqual({
      code: 0,
      out: expect.stringMatching(
        new RegExp(
          `^稿子打开了：${dir}，8 页，小李 ${WHEN} 打包的\n里面有 1 段放映时会自己运行的程序：第 8 页的 ${TARGETS}\n改完在「导出」里点「发回改动」，或跑 bun skeleton/cli.js pack --back\n$`,
        ),
      ),
      err: "",
    });
    expect(sources(dir)).toEqual(sources(giver));
    expect(files(giver)).toEqual(before);
    expect(existsSync(join(dir, "review/changes.json"))).toBe(false);
    expect(readFileSync(join(dir, "index.html"), "utf8")).toContain("2027 年底看这三个数");
    expect(existsSync(join(dir, "skeleton", "cli.js"))).toBe(true);
    expect([git(dir, "log", "--format=%s"), git(dir, "status", "--porcelain")]).toEqual([
      "建稿：骨架 dev，打开小李打包的 8 页",
      "",
    ]);
  });

  test("没有会自己运行的程序，就不提程序；没写名字的，说是同事", () => {
    const dir = join(tempDir("forge-give-"), TITLE),
      copy = away();
    mkdirSync(dir);
    cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
    rewrite(dir, "pages/08-targets.forge", raw => void delete raw.web);
    expect(run(dir, ["pack"]).code).toBe(0);
    expect(opens(join(dir, PARCEL), copy).out).toMatch(
      new RegExp(`^稿子打开了：${copy}，8 页，同事 ${WHEN} 打包的\n改完在`),
    );
  });

  test("几页都带着程序：每一页都点名；没在用的方案带着的也点名，写明没在用", () => {
    const X = "assets/web/x.js",
      parcel = gives(at => {
        put(at, X, "const a = 1;\n");
        rewrite(at, SUMMARY, raw => void (raw.web = { js: TARGETS }));
        rewrite(at, SALES, raw => void (raw.web = { js: X }));
        expect(run(at, ["variant", "add", "cover"]).code).toBe(0);
        rewrite(at, "pages/cover~2.forge", raw => void (raw.web = { js: X }));
      });
    expect(opens(parcel, away()).out.split("\n")[1]).toBe(
      `里面有 2 段放映时会自己运行的程序：第 2、8 页的 ${TARGETS}；第 4 页、第 1 页的方案 2（没在用）的 ${X}`,
    );
  });

  test("只有没在用的方案带着程序：照样说，换上这个方案之前就知道", () => {
    const parcel = gives(at => {
      rewrite(at, "pages/08-targets.forge", raw => void delete raw.web);
      expect(run(at, ["variant", "add", "cover"]).code).toBe(0);
      rewrite(at, "pages/cover~2.forge", raw => void (raw.web = { js: TARGETS }));
    });
    expect(opens(parcel, away()).out.split("\n")[1]).toBe(
      `里面有 1 段放映时会自己运行的程序：第 1 页的方案 2（没在用）的 ${TARGETS}`,
    );
  });

  test("记下从哪一份来的：编号、清单、批注；批注都在，全在留言里，不会自己交给 AI", () => {
    const parcel = gives(at => {
        put(at, COMMENTS, JSON.stringify(ASKED));
        put(at, "review/replies.json", JSON.stringify({ m1: [said("Codex", 2, "改短了")] }));
      }),
      { id, manifest } = parcelIn(parcel),
      dir = opened(parcel);
    expect(origin(dir)).toEqual({
      v: 1,
      base: id,
      by: "小李",
      ts: manifest.header.ts,
      title: "云杉咖啡 2027 年开店计划",
      tree: manifest.tree,
      comments: manifest.comments,
      sent: [],
    });
    expect(refs(dir, "refs/deck-received/")).toEqual([`refs/deck-received/${id}`]);
    const [first] = ASKED.pages.summary.marks as [Block],
      [whole] = ASKED.all as [Block];
    expect(JSON.parse(readFileSync(join(dir, COMMENTS), "utf8"))).toEqual({
      ...ASKED,
      pages: {
        summary: {
          marks: [
            {
              ...first,
              msgs: [first.msgs[0], said("AI", 2, "改短了"), first.msgs[1]],
              to: "people",
            },
          ],
        },
      },
      all: [{ ...whole, to: "people" }],
    });
  });

  test("没设过 git 的名字和邮箱：打得开、拼得了、改得了，改的有存档；电脑上的设置不动", async () => {
    const home = tempDir("forge-home-"),
      env: Env = {
        ...globally(""),
        HOME: home,
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        GIT_CONFIG_NOSYSTEM: "1",
        EMAIL: undefined,
        ...Object.fromEntries(
          ["AUTHOR", "COMMITTER"].flatMap(who =>
            ["NAME", "EMAIL"].map(what => [`GIT_${who}_${what}`, undefined]),
          ),
        ),
      };
    writeFileSync(env.GIT_CONFIG_GLOBAL!, "[user]\n\tuseConfigOnly = true\n");
    const settings = readFileSync(env.GIT_CONFIG_GLOBAL!, "utf8"),
      dir = opened(plain, env);
    expect(git(dir, "log", "--format=%an %ae %cn")).toBe(
      "deck-skeleton deck-skeleton@localhost deck-skeleton",
    );
    retitled(dir, SUMMARY, "小王改的三件事");
    expect(run(dir, ["build"], env)).toMatchObject({ code: 0, err: "" });
    const kept = () => git(dir, "rev-list", "--count", "refs/deck-archive/main");
    expect(kept()).toBe("2");

    const port = await freePort(),
      service = Bun.spawn([process.execPath, CLI, "serve", "--port", String(port)], {
        cwd: dir,
        env: { ...process.env, ...env },
        stdout: "ignore",
        stderr: "ignore",
      }),
      asks = (path: string, body?: object) =>
        fetch(`http://127.0.0.1:${port}${path}`, {
          method: body ? "POST" : "GET",
          ...(body && { body: JSON.stringify(body) }),
        });
    try {
      const { revs } = await until("服务起来了", () =>
        asks("/api/edit").then(
          res => res.json() as Promise<Block>,
          () => null,
        ),
      );
      const res = await asks("/api/edit", {
        file: SUMMARY,
        rev: revs[SUMMARY],
        lang: "zh",
        id: "title",
        op: "text",
        value: "在网页上又改了",
        by: "小王",
      });
      expect([res.status, await res.text()]).toEqual([200, expect.any(String)]);
      expect(readFileSync(join(dir, SUMMARY), "utf8")).toContain("在网页上又改了");
    } finally {
      service.kill("SIGTERM");
      await service.exited;
    }
    expect(run(dir, ["pack", "--back", "--by", "小王"], env)).toMatchObject({ code: 0, err: "" });
    expect(readdirSync(home)).toEqual([]);
    expect(readFileSync(env.GIT_CONFIG_GLOBAL!, "utf8")).toBe(settings);
  });

  test("设过名字的：第一次提交署他自己的名字", () => {
    const env = {
      ...globally("[user]\n\tname = 小王\n\temail = wang@localhost\n"),
      GIT_CONFIG_NOSYSTEM: "1",
    };
    expect(git(opened(plain, env), "log", "--format=%an %ae")).toBe("小王 wang@localhost");
  });

  test("这台电脑的 git 默认用 SHA-256：新建的、打开的稿子都打得了包", () => {
    const env = globally(
        "[init]\n\tdefaultObjectFormat = sha256\n[user]\n\tname = 小王\n\temail = wang@localhost\n",
      ),
      made = join(tempDir("forge-new-"), TITLE);
    expect(run(REPO, ["new", made], env)).toMatchObject({ code: 0 });
    const copy = opened(plain, env);
    retitled(copy, SUMMARY, "小王改的三件事");
    for (const [dir, ...args] of [[made], [copy], [copy, "--back"]] as [string, ...string[]][])
      expect(run(dir, ["pack", ...args], env)).toMatchObject({ code: 0, err: "" });
  });

  test("放网页的块没有静止图：打开时不开浏览器，也就不跑里面的网页", () => {
    const seen = join(tempDir("forge-browser-"), "开过浏览器"),
      browser = join(dirname(seen), "browser");
    writeFileSync(browser, `#!/bin/sh\ntouch '${seen}'\nexit 1\n`);
    chmodSync(browser, 0o755);
    const parcel = gives(at =>
      rewrite(at, "pages/07-payback.forge", raw => {
        for (const lang of ["zh", "en"]) for (const block of raw[lang].blocks) delete block.poster;
      }),
    );
    const dir = opened(parcel, { CHROME: browser });
    expect(existsSync(seen)).toBe(false);
    expect(run(dir, ["build"], { CHROME: browser }).code).toBe(0);
    expect(existsSync(seen)).toBe(true);
  });
});

describe("打不开时说清楚为什么、怎么办，什么都不留下", () => {
  function refused(parcel: string, sentence: string, env: Env = {}, ...more: string[]): void {
    const dir = away(),
      up = dirname(dirname(dir)),
      done = opens(parcel, dir, env, ...more);
    expect([done.code, done.out, done.err]).toEqual([1, "", sentence]);
    expect(readdirSync(up)).toEqual([]);
  }

  test("目录里已经有东西：不覆盖", () => {
    const dir = tempDir("forge-copy-");
    writeFileSync(join(dir, "笔记.md"), "别动我\n");
    expect(opens(plain, dir)).toEqual({
      code: 1,
      out: "",
      err: `目录已有内容，不覆盖：${dir}\n`,
    });
    expect(readdirSync(dir)).toEqual(["笔记.md"]);
  });

  test("目录本来就在、是空的：打不开时不往里留东西，目录还在", () => {
    const dir = tempDir("forge-copy-"),
      parcel = remade(plain, (_, add) => {
        const raw = textIn(parcelIn(plain), SUMMARY);
        raw.layout = "没有的";
        add(SUMMARY, JSON.stringify(raw));
      });
    const done = opens(parcel, dir);
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toStartWith("这个文件里的稿子拼不出来，没打开：");
    expect(readdirSync(dir)).toEqual([]);
  });

  test("只有改动的、只有批注的，不是整份稿子", () => {
    const only = (what: string) =>
      `这个文件里只有${what}，不是整份稿子。在原来那份稿子里点「收稿」\n`;
    const copy = opened(plain);
    retitled(copy, SUMMARY, "小王改的三件事");
    expect(run(copy, ["pack", "--back", "--by", "小王"]).code).toBe(0);
    refused(join(copy, MINE), only("改动"));
    refused(
      remade(plain, manifest => {
        manifest.header.kind = "comments";
        manifest.tree = {};
      }),
      only("批注"),
    );
  });

  test("没下完的、不是打包出来的文件、找不到的文件", () => {
    const dir = tempDir("forge-odd-"),
      cut = join(dir, "没下完.deck"),
      other = join(dir, "别的.deck");
    writeFileSync(cut, readFileSync(plain).subarray(0, -200));
    writeFileSync(other, "你好");
    for (const file of [cut, other]) refused(file, "这个文件坏了或没下完，让对方再发一次\n");
    refused(join(dir, "没有.deck"), `找不到要打开的文件：${join(dir, "没有.deck")}\n`);
  });

  test("打包的骨架比装的新一个小版本：先更新技能；只差最后一位、比装的旧：打得开", () => {
    const skill = join(tempDir("forge-skill-"), "skill"),
      made = (skeleton: string) => remade(plain, ({ header }) => void (header.skeleton = skeleton)),
      installed = (parcel: string, dir: string) =>
        spawn(
          [process.execPath, join(skill, "skeleton", "cli.js"), "new", dir, "--from", parcel],
          skill,
        );
    cpSync(join(REPO, "skill-forge", "template"), join(skill, "template"), { recursive: true });
    writeFileSync(join(skill, "VERSION"), "v0.25.1\n");
    expect(
      spawn(
        [process.execPath, join(REPO, "scripts", "bundle.ts"), "--forge", join(skill, "skeleton")],
        REPO,
      ).code,
    ).toBe(0);
    for (const newer of ["v0.26.0", "v1.0.0"]) {
      const dir = away();
      expect(installed(made(newer), dir)).toEqual({
        code: 1,
        out: "",
        err: `这个文件是用骨架 ${newer} 做的，你装的是 v0.25.1，旧的读新的会读错。先更新技能，再打开\n`,
      });
      expect(existsSync(dirname(dir))).toBe(false);
    }
    for (const older of ["v0.25.9", "v0.9.0", "dev"]) {
      const dir = away();
      expect(installed(made(older), dir)).toMatchObject({ code: 0, err: "" });
      expect(readFileSync(join(dir, "skeleton", "VERSION"), "utf8")).toBe("v0.25.1\n");
    }
  });

  test("包里有不该有的路径，或 git 不收的文件名", () => {
    refused(
      remade(plain, (_, add) => add("assets/git~1/hooks", "x")),
      ALIEN("assets/git~1/hooks"),
    );
    const bytes = readFileSync(plain).toString("latin1"),
      odd = join(tempDir("forge-odd-"), "来的.deck");
    writeFileSync(odd, bytes.replaceAll("files/", "../../"), "latin1");
    const dir = away(),
      done = opens(odd, dir);
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toMatch(
      new RegExp(`^这个文件里有不该有的东西（\\.\\./\\.\\./[0-9a-f]{40}），没打开。${AGAIN}\n$`),
    );
    expect(existsSync(dirname(dir))).toBe(false);
  });

  test("包里两页的名字只差大小写，或者有让 git 不收图的文件", () => {
    const odd = (change: Parameters<typeof altered>[1]) => {
      const file = join(tempDir("forge-odd-"), "来的.deck");
      writeFileSync(file, altered(readFileSync(plain), change));
      return file;
    };
    refused(
      odd(({ tree }) => void (tree["pages/09-Next.forge"] = tree[NEXT]!)),
      "这个文件里第 5 页 next 和第 9 页 Next 的名字只差大小写，没打开。让对方改掉一个名字，再打包一次\n",
    );
    refused(
      odd((_, add) => add("assets/.gitignore", "*\n")),
      ALIEN("assets/.gitignore"),
    );
  });

  test.each([
    [
      "网页图标写成列表",
      "deck.json",
      (raw: Block) => (raw.favicon = ["../../x"]),
      "deck.json 的 favicon 要写成文字",
    ],
    [
      "导出名写成列表",
      "deck.json",
      (raw: Block) => (raw.output = ["../../x"]),
      "deck.json 的 output 要写成文字",
    ],
    [
      "用着没有的版式",
      SUMMARY,
      (raw: Block) => (raw.layout = "没有的"),
      `${SUMMARY} 的 layout 写了「没有的」，deck.forge 的 layouts 里没有。有的是：（空）`,
    ],
  ])("里面的稿子拼不出来，%s：不打开，说原因", (_, file, change, why) => {
    const parcel = remade(plain, (manifest, add) => {
      const raw = textIn(parcelIn(plain), file);
      change(raw);
      add(file, JSON.stringify(raw));
      expect(manifest.header.kind).toBe("deck");
    });
    const dir = away(),
      done = opens(parcel, dir);
    expect([done.code, done.out, done.err]).toEqual([
      1,
      "",
      `这个文件里的稿子拼不出来，没打开：${why}。${AGAIN}\n`,
    ]);
    expect(existsSync(dirname(dir))).toBe(false);
  });

  test("一页的脚本里写了让 Bun 读到就执行的 import：没打开，也没跑过", () => {
    const ran = join(tempDir("forge-ran-"), "跑了");
    const parcel = remade(plain, (_, add) =>
      add(
        TARGETS,
        `import { writeFileSync } from "node:fs" with { type: "macro" };\nwriteFileSync(${JSON.stringify(ran)}, "x");\n`,
      ),
    );
    const done = opens(parcel, away());
    expect([done.code, existsSync(ran)]).toEqual([1, false]);
    expect(done.err).toContain(`${TARGETS} 里不能写 import、export`);
  });

  test("批注整个不成样子：没打开；有几条写坏了：别的照样带上，说一声", () => {
    refused(
      remade(plain, manifest => void (manifest.comments = ["x"])),
      ALIEN("批注"),
    );
    const good = thread("m1", said("小李", 1, "改短一点")),
      parcel = remade(plain, manifest => {
        manifest.comments = threads([good, { id: "m2" }, thread("m3")]) as Manifest["comments"];
      }),
      dir = away(),
      done = opens(parcel, dir);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toContain("\n里面有批注写坏了，那几条没带过来\n");
    expect(JSON.parse(readFileSync(join(dir, COMMENTS), "utf8")).pages).toEqual({
      summary: { marks: [{ ...good, to: "people" }] },
    });
  });

  test("没装 git，或者 git 只是 macOS 那个让人去装的空壳", () => {
    const none = tempDir("forge-path-"),
      stub = tempDir("forge-path-");
    writeFileSync(join(stub, "git"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(stub, "git"), 0o755);
    for (const PATH of [none, stub])
      refused(
        plain,
        "打开稿子要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再打开\n",
        { PATH },
      );
  });

  test("标题和语言都在文件里，再写 --title、--langs：说用法，不建", () => {
    for (const more of [
      ["--title", "x"],
      ["--langs", "zh"],
    ]) {
      const dir = away(),
        done = opens(plain, dir, {}, ...more);
      expect([done.code, lastLine({ ...done, out: done.err })]).toEqual([
        2,
        "打开同事打包的 .deck 时不写 --title 和 --langs，标题和语言都在那个文件里",
      ]);
      expect(existsSync(dirname(dir))).toBe(false);
    }
  });
});

describe("只把改动发回去", () => {
  const back = (dir: string, ...more: string[]) =>
    run(dir, ["pack", "--back", "--by", "小王", ...more]);
  function sent(dir: string, what: string): Parcel {
    const done = back(dir),
      size = Math.ceil(statSync(join(dir, MINE)).size / 1024);
    expect([done.code, done.err, lastLine(done)]).toEqual([
      0,
      "",
      `打包好了：${MINE}，${size} KB。${what}。发回给小李`,
    ]);
    return parcelIn(join(dir, MINE));
  }
  function nothing(dir: string, sentence = SAME): void {
    const before = [files(dir), refs(dir)],
      done = back(dir);
    expect([done.code, done.out, done.err]).toEqual([1, "", sentence]);
    expect([files(dir), refs(dir)]).toEqual(before);
  }
  const changedIn = (dir: string, change: (dir: string) => void) => {
    change(dir);
    return dir;
  };

  test("只装和拿到的时候不一样的内容，清单是整份的，抬头写着接的是哪一份；再发一次，写明前面发过哪一份", () => {
    const base = parcelIn(plain),
      dir = opened(plain);
    retitled(dir, SUMMARY, "小王改的三件事");
    retitled(dir, SALES, "小王改的销售额");
    const page = (words: string) => ({
      title: words,
      blocks: [{ id: "title", tbox: words, bbox: [56, 52, 800, 36], st: "@title" }],
    });
    put(
      dir,
      "pages/09-appendix.forge",
      JSON.stringify({ zh: page("附录"), en: page("Appendix") }, null, 2),
    );
    put(
      dir,
      COMMENTS,
      JSON.stringify(
        threads([
          thread("m5", said("小王", 1, "这页够不够")),
          thread("m6", said("小王", 2, "图呢")),
        ]),
      ),
    );
    const first = sent(dir, "改了 summary、sales，加了 appendix，新写了 2 条批注"),
      { header, tree, comments } = first.manifest;
    expect(header).toEqual({
      v: 1,
      kind: "changes",
      ts: expect.any(String),
      by: "小王",
      title: "云杉咖啡 2027 年开店计划",
      skeleton: "dev",
      base: base.id,
      baseBy: "小李",
      after: [],
    });
    expect(Object.keys(tree).sort()).toEqual(Object.keys(sources(dir)).sort());
    const changed = [SUMMARY, SALES, "pages/09-appendix.forge"];
    expect(
      new Map([...first.bytes].map(([id, bytes]) => [id, Buffer.from(bytes).toString("base64")])),
    ).toEqual(new Map(changed.map(path => [tree[path]!, sources(dir)[path]!])));
    expect(comments).toEqual(JSON.parse(readFileSync(join(dir, COMMENTS), "utf8")));
    expect(refs(dir)).toEqual([GIVEN + first.id]);

    retitled(dir, NEXT, "小王改的下一步");
    const second = sent(dir, "改了 summary、sales、next，加了 appendix，新写了 2 条批注");
    expect(second.manifest.header).toMatchObject({ base: base.id, after: [first.id] });
    expect(second.bytes.size).toBe(4);
    expect(origin(dir).sent).toEqual([first.id, second.id]);
  });

  test("什么都没改：不写文件，也不记成发过", () => {
    const dir = opened(plain);
    nothing(dir);
    expect(run(dir, ["build"]).code).toBe(0);
    for (const file of ["pages/.DS_Store", "assets/.DS_Store"]) put(dir, file, "x");
    nothing(dir);
    expect(run(dir, ["fmt"]).code).toBe(0);
    expect(origin(dir).sent).toEqual([]);
  });

  test("只是换了排法，或写明用的就是方案一：没有要发回的", () => {
    const dir = opened(plain);
    put(dir, "pages/stores~.json", '{"use": 1}\n');
    rewrite(dir, SUMMARY, () => {});
    rewrite(dir, DECK, () => {});
    rewrite(dir, "deck.json", () => {});
    nothing(dir);
  });

  test("只新写了批注：照样发得回去，里面没有稿子的内容", () => {
    const parcel = gives(at => put(at, COMMENTS, JSON.stringify(ASKED))),
      dir = opened(parcel);
    nothing(dir);
    const state = JSON.parse(readFileSync(join(dir, COMMENTS), "utf8"));
    state.pages.summary.marks[0].resolved = true;
    put(dir, COMMENTS, JSON.stringify(state));
    nothing(dir);
    state.pages.summary.marks[0].msgs.push(said("小王", 4, "短了"));
    state.pages.sales = { marks: [thread("m9", said("小王", 5, "单位"), said("小王", 6, "万元"))] };
    put(dir, COMMENTS, JSON.stringify(state));
    const { bytes, manifest } = sent(dir, "新写了 2 条批注");
    expect([bytes.size, manifest.header.kind]).toEqual([0, "changes"]);
    expect(manifest.comments).toEqual(state);
  });

  test("不是拷贝的稿子：说要发就发整份", () => {
    const dir = deckIn(tempDir("forge-pack-")),
      before = files(dir);
    expect(back(dir)).toEqual({ code: 1, out: "", err: NOT_COPY });
    expect(files(dir)).toEqual(before);
    expect(existsSync(join(dir, ".git"))).toBe(false);
  });

  test("拷贝里打包整份：也写明接的是哪一份，之后发回改动时算发过的", () => {
    const base = parcelIn(plain),
      dir = opened(plain);
    expect(run(dir, ["pack", "--by", "小王"])).toMatchObject({ code: 0, err: "" });
    const whole = parcelIn(join(dir, PARCEL));
    expect(whole.manifest.header).toMatchObject({
      kind: "deck",
      base: base.id,
      baseBy: "小李",
      after: [],
    });
    retitled(dir, SUMMARY, "小王改的三件事");
    expect(sent(dir, "改了 summary").manifest.header.after).toEqual([whole.id]);

    const third = opened(join(dir, PARCEL));
    retitled(third, NEXT, "小陈改的");
    expect(back(third).out).toContain("发回给小王");
    expect(parcelIn(join(third, MINE)).manifest.header).toMatchObject({
      base: whole.id,
      baseBy: "小王",
      after: [],
    });
  });

  test("发回的文件写到一半写不下去：不算发过，下一份不把它列在前面", () => {
    const dir = opened(plain);
    retitled(dir, SUMMARY, "小王改的三件事");
    bulky(dir);
    const heavy = Array.from({ length: 12 }, (_, k) => `<img src="../大图-${k}.bin">`);
    put(dir, "assets/web/大图.html", `<!doctype html>${heavy.join("")}`);
    rewrite(
      dir,
      SUMMARY,
      raw => void raw.zh.blocks.push({ id: "w", html: "assets/web/大图.html", bbox: [0, 0, 9, 9] }),
    );
    const done = cramped(dir, ["pack", "--back", "--by", "小王"], 40);
    expect([done.code, origin(dir).sent, refs(dir)]).toEqual([1, [], []]);
    expect(readdirSync(dir).filter(name => name.endsWith(".tmp") || name === MINE)).toEqual([]);
    expect(sent(dir, "改了 summary").manifest.header.after).toEqual([]);
  });

  test("说出每一样改了的：整份稿子的东西用「收稿」认的那几个名字", () => {
    const parcel = gives(at => {
      rewrite(at, DECK, raw => {
        raw.layouts = { 标题页: { zh: [], en: [] }, 空白页: { zh: [], en: [] } };
      });
    });
    const dir = changedIn(opened(parcel), at => {
      rewrite(at, DECK, raw => {
        raw.theme.colors.accent1 = "#123456";
        raw.styles.title = "30pt, bold, #tx1";
        raw.styles.强调 = "22pt, bold, #tx1";
        raw.guides = [];
        raw.layouts.标题页.zh = [{ id: "line", rect: "", bbox: [0, 0, 9, 9], fill: "#bg2" }];
        raw.transition = "none";
      });
    });
    sent(dir, "改了 主题、参考线、版式/标题页、样式/title、样式/强调、设置");
  });

  test("换了一张图：用着它的页和母版都算改了；deck.json 改了算设置", () => {
    const dir = opened(plain);
    put(dir, LOGO, PIC("new"));
    rewrite(dir, "deck.json", raw => void (raw.title.zh = "新标题"));
    const { manifest, bytes } = sent(dir, "改了 cover、母版、设置");
    expect(manifest.header.title).toBe("新标题");
    expect([...bytes.keys()].sort()).toEqual(
      [manifest.tree[LOGO]!, manifest.tree["deck.json"]!].sort(),
    );
  });

  test("删了一页、换了顺序、另起一节：各说各的，只是跟着改了编号的页不算改", () => {
    const dir = changedIn(opened(plain), at => {
      rmSync(join(at, STORES));
      renameSync(join(at, COVER), join(at, "pages/03-cover.forge"));
    });
    sent(dir, "改了 顺序，删了 stores");
    const other = changedIn(opened(plain), at =>
      rewrite(at, SALES, raw => void (raw.section = "数字")),
    );
    sent(other, "改了 顺序");
  });

  test("给网页上那个对话框的一句：页用第几页说，加的删的说几页", () => {
    const parcel = gives(at => put(at, COMMENTS, JSON.stringify(ASKED))),
      dir = opened(parcel),
      line = () => changedHere(dir).told;
    expect(line()).toBe("");
    rmSync(join(dir, NEXT));
    retitled(dir, SUMMARY, "改了");
    retitled(dir, SALES, "改了");
    put(dir, "pages/09-appendix.forge", readFileSync(join(dir, STORES)));
    put(dir, COMMENTS, JSON.stringify(threads([], [thread("m7", said("小王", 1, "发吧"))])));
    expect(line()).toBe("改了第 2、4 页，加了 1 页，删了 1 页，新写了 1 条批注");
    rewrite(dir, DECK, raw => void (raw.guides = []));
    expect(line()).toBe("改了第 2、4 页和参考线，加了 1 页，删了 1 页，新写了 1 条批注");
  });

  test("加了一个方案、换了在用的方案：算这一页改了", () => {
    const dir = opened(plain);
    expect(run(dir, ["variant", "add", "stores"]).code).toBe(0);
    sent(dir, "改了 stores");

    const two = opened(gives(at => void run(at, ["variant", "add", "stores"])));
    nothing(two);
    expect(run(two, ["variant", "use", "stores", "2"])).toMatchObject({ code: 0, err: "" });
    const { manifest, bytes } = sent(two, "改了 stores");
    expect(run(two, ["pack", "--by", "小李", "-o", `${TITLE}-整份.deck`]).code).toBe(0);
    expect([...bytes.keys()]).toEqual([manifest.tree["pages/stores~.json"]!]);

    const renumbered = opened(join(two, MINE.replace("小王改的", "整份")));
    put(renumbered, "pages/stores~.json", '{"use": 3}\n');
    sent(renumbered, "改了 stores");
  });

  test("往 assets/ 里放了图，哪一页都没用：不发，说为什么", () => {
    const dir = changedIn(opened(plain), at => put(at, "assets/新图.svg", PIC("x")));
    nothing(
      dir,
      "页面和设置都和拿到的时候一样，没有要发回的。assets/新图.svg 没有哪一页在用，不会发回去；要发就先把它用到页里\n",
    );
    picture(dir, SUMMARY, "assets/新图.svg");
    sent(dir, "改了 summary");
  });

  test("还改了别的，图也一样不发：文件里没有它，说出是哪几张、怎么才发；用上了，下一次就带着", () => {
    const OLD = "assets/旧图.svg",
      NEW = "assets/新图.svg",
      left = (...names: string[]) =>
        `注意，${names.join("、")} 没有哪一页在用，不会发回去；要发就先把它用到页里`;
    const dir = changedIn(opened(gives(at => put(at, OLD, PIC("old")))), at => {
      put(at, OLD, PIC("his"));
      put(at, NEW, PIC("new"));
      retitled(at, SUMMARY, "小王改的三件事");
    });
    const done = back(dir),
      first = parcelIn(join(dir, MINE));
    expect(done.out.split("\n")).toEqual([
      left(NEW, OLD),
      expect.stringMatching(/^打包好了：.* KB。改了 summary。发回给小李$/),
      "",
    ]);
    expect([...first.bytes.keys()]).toEqual([first.manifest.tree[SUMMARY]!]);
    const kept = ({ id }: Parcel) =>
      git(dir, "-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", `${GIVEN}${id}:deck`);
    for (const path of [OLD, NEW]) {
      expect(Object.keys(first.manifest.tree)).not.toContain(path);
      expect(kept(first).split("\n")).not.toContain(path);
    }

    picture(dir, SUMMARY, NEW);
    const again = back(dir),
      second = parcelIn(join(dir, MINE));
    expect(again.out.split("\n")[0]).toBe(left(OLD));
    expect(second.bytes.has(second.manifest.tree[NEW]!)).toBe(true);
    expect(kept(second).split("\n")).toContain(NEW);
  });

  test("换了一张没用上的图，拷贝的 .git 也丢了：照样发得回去，不带那张图", () => {
    const OLD = "assets/旧图.svg",
      dir = opened(gives(at => put(at, OLD, PIC("old"))));
    rmSync(join(dir, ".git"), { recursive: true });
    put(dir, OLD, PIC("his"));
    retitled(dir, SUMMARY, "小王改的三件事");
    const { manifest, bytes } = sent(dir, "改了 summary");
    expect([...bytes.keys()]).toEqual([manifest.tree[SUMMARY]!]);
  });

  test("发整份的照旧：没用上的图也在里面，不提", () => {
    const dir = changedIn(opened(plain), at => put(at, "assets/新图.svg", PIC("x"))),
      done = run(dir, ["pack", "--by", "小王"]),
      { manifest, bytes } = parcelIn(join(dir, PARCEL));
    expect(done.out).not.toContain("没有哪一页在用");
    expect(bytes.has(manifest.tree["assets/新图.svg"]!)).toBe(true);
  });

  test("看不见的地方用着的图不算没用上：没在用的方案、版式、母版、网页引的 CSS 里，名字只差大小写的也认", () => {
    const at = (name: string) => `assets/${name}.svg`,
      USED = ["方案里", "版式里", "母版里", "web/样式里", "Photo"].map(at),
      dir = opened(plain);
    for (const path of USED) put(dir, path, PIC(path));
    put(dir, "assets/web/新.html", '<!doctype html><link rel="stylesheet" href="新.css"><p>x</p>');
    put(dir, "assets/web/新.css", 'p { background: url("样式里.svg") }');
    expect(run(dir, ["variant", "add", "summary"]).code).toBe(0);
    picture(dir, "pages/summary~2.forge", at("方案里"));
    picture(dir, SALES, "assets/photo.SVG");
    rewrite(dir, NEXT, raw => {
      for (const lang of ["zh", "en"])
        raw[lang].blocks.push({ id: "web", html: "assets/web/新.html", bbox: [0, 0, 90, 90] });
    });
    const placed = (id: string, image: string) => ({ id, image, bbox: [0, 0, 9, 9] });
    rewrite(dir, DECK, raw => {
      raw.layouts = { 新版式: { zh: [placed("in-layout", at("版式里"))], en: [] } };
      raw.master.zh.push(placed("in-master", at("母版里")));
    });
    const done = back(dir),
      { manifest, bytes } = parcelIn(join(dir, MINE));
    expect(done.out).not.toContain("没有哪一页在用");
    expect(USED.filter(path => !bytes.has(manifest.tree[path]!))).toEqual([]);
  });

  test("拷贝的 .git 丢了：照样发得回去，还是只装改了的", () => {
    const dir = opened(plain);
    rmSync(join(dir, ".git"), { recursive: true });
    retitled(dir, SUMMARY, "小王改的三件事");
    rewrite(dir, DECK, raw => void (raw.guides = []));
    const { manifest, bytes } = sent(dir, "改了 summary、设置");
    expect([...bytes.keys()].sort()).toEqual(
      [manifest.tree[SUMMARY]!, manifest.tree[DECK]!].sort(),
    );
  });

  test("记着从哪来的那个文件写坏了：说是哪个文件、怎么办，发整份也停下", () => {
    const dir = opened(plain);
    for (const broken of ["{", '{"v": 1}', JSON.stringify({ ...origin(dir), base: "--all" })]) {
      put(dir, FROM, broken);
      for (const args of [["pack"], ["pack", "--back"]])
        expect(run(dir, args)).toEqual({
          code: 1,
          out: "",
          err: `${FROM} 写坏了，看不出这份稿子是从哪一份来的。删掉它，再用 pack 发整份\n`,
        });
    }
    rmSync(join(dir, FROM));
    expect(run(dir, ["pack"]).code).toBe(0);
    expect(back(dir).err).toBe(NOT_COPY);
  });

  test("-o 写到别处；名字里有斜杠，文件还是出在稿子目录里", () => {
    const dir = changedIn(opened(plain), at => retitled(at, SUMMARY, "改了")),
      out = join(tempDir("forge-out-"), "给小李.deck");
    expect(back(dir, "-o", out).out).toStartWith(`打包好了：${out}，`);
    expect(parcelIn(out).manifest.header.kind).toBe("changes");
    expect(run(dir, ["pack", "--back", "--by", "市场/小王"]).out).toStartWith(
      `打包好了：${TITLE}-市场-小王改的.deck，`,
    );
    expect(run(dir, ["pack", "--back"]).out).toStartWith(`打包好了：${TITLE}-同事改的.deck，`);
    expect(basename(dir)).toBe(TITLE);
  });

  test("发回去的文件，原来那份稿子认得：缺的内容它都有", () => {
    const giver = dirname(plain),
      dir = changedIn(opened(plain), at => retitled(at, SUMMARY, "小王改的三件事"));
    sent(dir, "改了 summary");
    copyFileSync(join(dir, MINE), join(giver, MINE));
    const { manifest, bytes } = parcelIn(join(giver, MINE));
    for (const id of new Set(Object.values(manifest.tree)))
      expect(bytes.has(id) || git(giver, "cat-file", "-t", id) === "blob").toBe(true);
    expect(refs(giver)).toContain(GIVEN + manifest.header.base);
  });
});
