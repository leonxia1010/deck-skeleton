import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type Parcel, readParcel } from "../../src/forge/parcel.ts";
import { cleanUp, REPO, spawn, tempDir } from "../harness.ts";
import {
  bulky,
  cramped,
  deck,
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
import { type Block, DECK, idsOf, named, ownRepo, rewrite, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const INSIDE = "里面有讲稿、对内的页和批注，只给自己人";
const PIC = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>`;

const treesOf = (dir: string) =>
  refs(dir).map(ref => spawn(["git", "rev-parse", `${ref}:deck`], dir).out.trim());

function packed(dir: string, args: string[] = [], env: Env = {}): Parcel {
  const done = run(dir, ["pack", ...args], env);
  expect([done.code, done.err]).toEqual([0, ""]);
  return readParcel(readFileSync(join(dir, PARCEL)));
}

function refused(dir: string, sentence: string | RegExp, env: Env = {}): void {
  const done = run(dir, ["pack", "--by", "小李"], env);
  expect(done).toEqual({
    code: 1,
    out: expect.any(String),
    err:
      typeof sentence === "string"
        ? `${sentence}\n`
        : expect.stringMatching(new RegExp(`^${sentence.source}\n$`)),
  });
  expect(readdirSync(dir).filter(name => name.endsWith(".deck"))).toEqual([]);
  if (existsSync(join(dir, ".git"))) expect(refs(dir)).toEqual([]);
}

describe("把稿子打包给同事", () => {
  test("一条命令打成一个文件：里面是整份稿子，每个文件逐字节一样，抬头写着谁打的、什么标题", () => {
    const dir = deck(at => {
      put(at, "skeleton/VERSION", "v0.26.0\n");
      put(at, "review/changes.json", "[]\n");
    });
    const before = Date.now(),
      done = run(dir, ["pack", "--by", " 小李  "]);
    const { manifest, bytes } = readParcel(readFileSync(join(dir, PARCEL)));
    const size = Math.ceil(statSync(join(dir, PARCEL)).size / 1024);
    expect(done).toEqual({
      code: 0,
      out: `打包好了：${PARCEL}，5 页，${size} KB。${INSIDE}\n`,
      err: "",
    });
    const { ts, ...header } = manifest.header;
    expect(header).toEqual({
      v: 1,
      kind: "deck",
      by: "小李",
      title: "云杉咖啡 2027 年开店计划",
      skeleton: "v0.26.0",
      base: null,
      baseBy: "",
      after: [],
    });
    expect(Date.parse(ts)).toBeWithin(before, Date.now() + 1);
    expect(manifest.comments).toBeNull();
    expect(
      Object.fromEntries(
        Object.entries(manifest.tree).map(([path, id]) => [
          path,
          Buffer.from(bytes.get(id)!).toString("base64"),
        ]),
      ),
    ).toEqual(sources(dir));
  });

  test("打两次包：两份的稿子是同一棵树，每次多留一份底", () => {
    const dir = deck(ownRepo);
    const first = packed(dir);
    expect(refs(dir)).toEqual([GIVEN + first.id]);
    const second = packed(dir);
    expect(second.id).not.toBe(first.id);
    expect(second.manifest.tree).toEqual(first.manifest.tree);
    expect(refs(dir).sort()).toEqual([GIVEN + first.id, GIVEN + second.id].sort());
    expect(new Set(treesOf(dir)).size).toBe(1);
  });

  test("块没有 id 的稿子：打包先补上，同事打开以后拼一次，一个文件都不变", () => {
    const VARIANT = "pages/stores~2.forge";
    const dir = deck(at => {
      put(at, VARIANT, readFileSync(join(at, STORES)));
      for (const file of [SUMMARY, VARIANT])
        rewrite(at, file, raw => void raw.zh.blocks.forEach((b: Block) => delete b.id));
      rewrite(at, DECK, raw => void raw.master.zh.forEach((b: Block) => delete b.id));
    });
    const done = run(dir, ["pack"]);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out.split("\n").slice(0, -2).sort()).toEqual(
      [DECK, SUMMARY, VARIANT].map(file => `补上了块的 id：${file}`).sort(),
    );
    for (const file of [SUMMARY, VARIANT])
      expect(
        idsOf(JSON.parse(readFileSync(join(dir, file), "utf8")).zh.blocks).every(Boolean),
      ).toBe(true);

    const copy = join(tempDir("forge-copy-"), "拷贝");
    expect(run(dir, ["new", copy, "--from", PARCEL])).toMatchObject({ code: 0, err: "" });
    expect(sources(copy)).toEqual(sources(dir));
    const opened = files(copy);
    expect(run(copy, ["build"])).toMatchObject({ code: 0, err: "" });
    expect(files(copy)).toEqual(opened);
  });

  test("稿子文件夹没有自己的仓库：建一个，别的文件不动", () => {
    const dir = deck(),
      before = files(dir);
    expect(existsSync(join(dir, ".git"))).toBe(false);
    const { id } = packed(dir);
    expect(refs(dir)).toEqual([GIVEN + id]);
    const { [PARCEL]: parcel, ...after } = files(dir);
    expect(parcel).toBeString();
    expect(after).toEqual(before);
  });

  test("这台电脑的 git 默认用别的编号、名字和邮箱没设：照样建得出来，打得了包", () => {
    const dir = deck(),
      env = globally("[init]\n\tdefaultObjectFormat = sha256\n[user]\n\tuseConfigOnly = true\n");
    const { id } = packed(dir, [], env);
    expect(refs(dir)).toEqual([GIVEN + id]);
  });

  test("AI 回过的话在包里是批注里的一句留言，署名 AI，按时间排", () => {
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
    const state = {
      v: 2,
      deck: "",
      pages: {
        summary: {
          marks: [
            thread("m1", said("小李", 1, "改短一点"), said("小李", 3, "再短一点")),
            thread("m2", said("小李", 1, "这个数对吗")),
          ],
        },
      },
      all: [{ ...thread("m3", said("小李", 1, "整份换个颜色")), resolved: true }],
      choices: {},
    };
    const dir = deck(at => {
      put(at, "review/comments.json", JSON.stringify(state));
      put(
        at,
        "review/replies.json",
        JSON.stringify({
          m1: [said("Codex", 2, "改短了")],
          m3: [said("Claude", 2, "换好了")],
          早就删了的: [said("Codex", 2, "好了")],
        }),
      );
    });
    const before = files(dir),
      { comments } = packed(dir).manifest;
    expect(comments).toEqual({
      ...state,
      pages: {
        summary: {
          marks: [
            thread(
              "m1",
              said("小李", 1, "改短一点"),
              said("AI", 2, "改短了"),
              said("小李", 3, "再短一点"),
            ),
            state.pages.summary.marks[1]!,
          ],
        },
      },
      all: [
        {
          ...thread("m3", said("小李", 1, "整份换个颜色"), said("AI", 2, "换好了")),
          resolved: true,
        },
      ],
    });
    const { [PARCEL]: _, ...after } = files(dir);
    expect(after).toEqual(before);
  });

  test("页上写的图找不到：照样打包，先说出是哪张，和 build 说的一样", () => {
    const noted = (out: string) => out.split("\n").filter(line => line.includes("网页时："));
    const dir = deck(at =>
      rewrite(
        at,
        SUMMARY,
        raw =>
          void raw.zh.blocks.push({
            id: "gone",
            bbox: [100, 100, 200, 100],
            image: "assets/没有.png",
          }),
      ),
    );
    const built = noted(run(dir, ["build"]).out),
      done = run(dir, ["pack", "--by", "小李"]);
    expect(built.join("\n")).toContain("image not found: 'assets/没有.png'");
    expect([done.code, done.err, noted(done.out)]).toEqual([0, "", built]);
    expect(done.out.trim().split("\n").at(-1)).toStartWith("打包好了：");
  });

  test("写不了输出文件：说出你写的那个路径和原因，稿子里什么都没动", () => {
    const dir = deck(),
      up = tempDir("forge-out-"),
      block = join(up, "挡路的"),
      folder = join(up, "是个文件夹.deck"),
      before = files(dir);
    writeFileSync(block, "不是文件夹\n");
    mkdirSync(folder);
    for (const [output, why] of [
      [join(block, "给小王.deck"), "上级路径里有一段是文件"],
      [folder, "这是一个文件夹"],
    ] as const)
      expect(run(dir, ["pack", "--by", "小李", "-o", output])).toEqual({
        code: 1,
        out: "",
        err: `写不了 ${output}：${why}，换一个输出路径\n`,
      });
    expect([
      files(dir),
      existsSync(join(dir, ".git")),
      readdirSync(up).sort(),
      readdirSync(folder),
    ]).toEqual([before, false, ["挡路的", "是个文件夹.deck"], []]);
  });

  test("查的时候能写、写到一半写不下去：不记成打过包，不留半个文件，之后照样能打", () => {
    const dir = deck(bulky),
      done = cramped(dir, ["pack", "--by", "小李"], 40);
    expect([done.code, done.err]).toEqual([
      1,
      expect.stringContaining(`写不了 ${join(dir, PARCEL)}：`),
    ]);
    expect([refs(dir), readdirSync(dir).filter(name => /\.(deck|tmp)$/.test(name))]).toEqual([
      [],
      [],
    ]);
    expect(packed(dir).manifest.header.kind).toBe("deck");
  });

  test("稿子的仓库是 SHA-256 格式的：说清为什么打不了包、怎么办，照着办就能打包", () => {
    const dir = deck(at => void spawn(["git", "init", "-q", "--object-format=sha256"], at));
    refused(
      dir,
      "这份稿子的 git 仓库是 SHA-256 格式的，打不了包：两份稿子要靠编号认出同一份内容，只认 SHA-1 格式。把稿子文件夹里的 .git 挪到别处再打包，会新建一个 SHA-1 的仓库；以前的存档留在挪走的 .git 里，这份稿子里不再有",
    );
    renameSync(join(dir, ".git"), join(tempDir("forge-moved-"), "git"));
    expect(packed(dir, [], { GIT_DEFAULT_HASH: "sha256" }).manifest.header.kind).toBe("deck");
    expect(spawn(["git", "rev-parse", "--show-object-format"], dir).out.trim()).toBe("sha1");
  });

  test("批注没有 AI 回过话：照样原样带上", () => {
    const state = {
      v: 2,
      deck: "",
      pages: {
        summary: {
          marks: [
            {
              id: "m1",
              kind: "page",
              lang: "zh",
              quote: "",
              msgs: [{ by: "小李", ts: "2026-12-28T07:01:00.000Z", text: "改短一点" }],
            },
          ],
        },
      },
      all: [],
      choices: {},
    };
    const dir = deck(at => put(at, "review/comments.json", JSON.stringify(state)));
    expect(packed(dir).manifest.comments).toEqual(state);
  });

  test("留的底不在存档那条线上：存档没多，没多出名字，拿它的编号也导不出来", () => {
    const dir = deck(ownRepo),
      line = () => spawn(["git", "log", "--format=%H", "refs/deck-archive/main"], dir).out;
    expect(run(dir, ["build"]).code).toBe(0);
    const before = line();
    const { id } = packed(dir),
      commit = spawn(["git", "rev-parse", GIVEN + id], dir).out.trim();
    expect(line()).toBe(before);
    expect(run(dir, ["name", "--list"]).out).toBe("还没有起过名字的存档\n");
    for (const at of [commit, id])
      expect(run(dir, ["build", "--final", "--at", at])).toMatchObject({
        code: 1,
        err: "没有这一份存档\n",
      });
  });

  test("放网页的块没有静止图：不开浏览器也打得了包", () => {
    const up = tempDir("forge-pack-"),
      dir = join(up, TITLE),
      opened = join(up, "开过浏览器"),
      browser = join(up, "browser");
    cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
    writeFileSync(browser, `#!/bin/sh\ntouch '${opened}'\nexit 1\n`);
    chmodSync(browser, 0o755);
    const dropped = readdirSync(join(dir, "pages")).filter(name => {
      const text = readFileSync(join(dir, "pages", name), "utf8"),
        bare = text.replace(/,\s*"poster": "[^"]*"/g, "");
      writeFileSync(join(dir, "pages", name), bare);
      return bare !== text;
    });
    expect(dropped.length).toBeGreaterThan(0);
    packed(dir, [], { CHROME: browser });
    expect(existsSync(opened)).toBe(false);
  });

  test("-o 写到别处、deck.json 写了文件名，都照写的来；-o 不是 .deck 就不写", () => {
    const dir = deck(at => rewrite(at, "deck.json", raw => void (raw.output = "store-plan"))),
      away = tempDir("forge-out-");
    expect(run(dir, ["pack"]).out).toStartWith("打包好了：store-plan-给同事.deck，5 页，");
    const out = join(away, "给小王.deck");
    expect(run(away, ["pack", dir, "-o", "给小王.deck"]).out).toStartWith(
      "打包好了：给小王.deck，5 页，",
    );
    expect(readParcel(readFileSync(out)).manifest.header).toMatchObject({ kind: "deck", by: "" });
    const before = files(dir),
      kept = refs(dir),
      no = run(dir, ["pack", "-o", DECK]);
    expect([no.code, no.err.trim().split("\n").at(-1)]).toEqual([
      2,
      "-o 要写成 .deck 结尾的文件名，如 -o 给小王.deck",
    ]);
    expect([files(dir), refs(dir)]).toEqual([before, kept]);
  });
});

describe("打不了包时说清楚是哪个东西、怎么改", () => {
  test("稿子拼不出来", () => {
    refused(
      deck(dir => put(dir, SUMMARY, "{")),
      /稿子现在拼不出来，没打包：pages\/02-summary\.forge 写坏了，.+/,
    );
    refused(
      deck(dir => rewrite(dir, SUMMARY, raw => void (named(raw.zh.blocks, "title").st = 5))),
      "稿子现在拼不出来，没打包：st must be a string, not 5",
    );
  });

  test("不是稿子的文件夹：不在里面建仓库", () => {
    const dir = tempDir("forge-not-");
    refused(dir, `稿子现在拼不出来，没打包：${dir} 里没有 deck.forge，这里不是 forge 版的稿子目录`);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("页里的图、deck.json 里的模板不在 assets/ 里，链接不是网址：一次说全", () =>
    refused(
      deck(dir => {
        put(dir, "logo.svg", PIC);
        picture(dir, STORES, "~/Desktop/a.png");
        picture(dir, SUMMARY, "logo.svg");
        rewrite(dir, SUMMARY, raw => {
          named(raw.zh.blocks, "photo").href = "javascript:alert(1)";
        });
        rewrite(dir, "deck.json", raw => void (raw.pptx = { template: "../x.pptx" }));
        rewrite(dir, DECK, raw => void (raw.imported = "0".repeat(16)));
      }),
      [
        "模板 ../x.pptx 在稿子目录外面，带不过去。放进 assets/，改掉 deck.json 里的路径再打包",
        "第 2 页的图 logo.svg 不在 assets/ 里，带不过去。放进 assets/ 再打包",
        "第 2 页有个链接不是网址（javascript:alert(1)）。改成网址或去掉再打包",
        "第 3 页的图 ~/Desktop/a.png 在稿子目录外面，带不过去。放进 assets/ 再打包",
      ].join("\n"),
    ));

  test("用着的字体、图被 .gitignore 排除了；没用着的不管", () => {
    const FONT = "assets/fonts/x.woff2",
      dir = deck(at => {
        put(at, FONT, "x");
        put(at, "assets/草图/旧.png", "x");
        put(at, "assets/草图/新.png", "x");
        put(at, ".gitignore", "*.woff2\n");
        put(at, "assets/草图/.gitignore", "*.png\n");
        picture(at, SUMMARY, "assets/草图/新.png");
        rewrite(at, "deck.json", raw => void (raw.fonts = [{ file: FONT, family: "X" }]));
      });
    refused(
      dir,
      [
        `${FONT} 被这份稿子的 .gitignore 排除了，带不过去。从 .gitignore 里去掉这一行再打包`,
        "assets/草图/新.png 被 assets/草图/.gitignore 排除了，带不过去。从那个文件里去掉这一行再打包",
      ].join("\n"),
    );
  });

  test("一页、这一页在用哪个方案的记录、deck.json 被排除了：不悄悄少带", () => {
    for (const file of ["deck.json", STORES, "pages/stores~2.forge", "pages/stores~.json"])
      refused(
        deck(dir => {
          put(dir, "pages/stores~2.forge", readFileSync(join(dir, STORES)));
          put(dir, "pages/stores~.json", `{"use": 1}\n`);
          put(dir, ".gitignore", `${file}\n`);
        }),
        `${file} 被这份稿子的 .gitignore 排除了，带不过去。从 .gitignore 里去掉这一行再打包`,
      );
  });

  test("排除它的是这台电脑上 git 的设置，不是稿子的 .gitignore：说出是哪个文件", () => {
    const list = join(tempDir("forge-git-"), "都不要");
    writeFileSync(list, "*.gif\n");
    refused(
      deck(dir => {
        put(dir, "assets/logo.gif", "x");
        picture(dir, SUMMARY, "assets/logo.gif");
      }),
      `assets/logo.gif 被 ${list} 排除了，带不过去。从那个文件里去掉这一行再打包`,
      globally(`[core]\n\texcludesFile = ${list}\n`),
    );
  });

  test("用着的图是个链接，或者在另一个 git 仓库里", () => {
    const away = tempDir("forge-away-");
    writeFileSync(join(away, "a.svg"), PIC);
    refused(
      deck(dir => {
        mkdirSync(join(dir, "assets"), { recursive: true });
        symlinkSync(join(away, "a.svg"), join(dir, "assets", "a.svg"));
        picture(dir, SUMMARY, "assets/a.svg");
      }),
      "assets/a.svg 是个链接，或者在链接里，指到稿子目录外面，带不过去。把文件本身放进 assets/ 再打包",
    );
    refused(
      deck(dir => {
        put(dir, "assets/别人的/a.svg", PIC);
        ownRepo(join(dir, "assets/别人的"));
        picture(dir, SUMMARY, "assets/别人的/a.svg");
      }),
      "assets/别人的/a.svg 在一个链接后面，或者在另一个 git 仓库里，带不过去。把文件本身直接放进 assets/，改掉稿子里的路径再打包",
    );
  });

  test("pages/ 里有不是页面的文件；访达留下的 .DS_Store 不算", () => {
    const dir = deck(at => {
      for (const file of ["pages/.DS_Store", "assets/.DS_Store"]) put(at, file, "x");
      put(at, "pages/草稿.md", "x");
    });
    const bare = globally("");
    refused(dir, "pages/草稿.md 不是页面文件，带不过去。从 pages/ 里挪走再打包", bare);
    spawn(["mv", "pages/草稿.md", "."], dir);
    expect(
      Object.keys(packed(dir, [], bare).manifest.tree).filter(p => /DS_Store|草稿/.test(p)),
    ).toEqual([]);
  });

  test.each([
    [
      "和另一页只差大小写",
      "09-Next",
      "第 5 页 next 和第 6 页 Next 的名字只差大小写，带不过去。把 pages/05-next.forge 或 pages/09-Next.forge 改个名字再打包",
    ],
    [
      "和另一页一模一样",
      "09-next",
      "第 5 页和第 6 页都叫 next，带不过去。把 pages/05-next.forge 或 pages/09-next.forge 改个名字再打包",
    ],
    ["是空的", "09-", "第 6 页没有名字，带不过去。给 pages/09-.forge 在数字后面写上名字再打包"],
  ])("页的名字%s：说是哪一页，不建仓库，不补 id，什么都没写；藏没藏都一样", (_, name, sentence) => {
    for (const hidden of [true, false]) {
      const dir = deck(at => {
        put(at, `pages/${name}.forge`, readFileSync(join(at, "pages/05-next.forge")));
        rewrite(at, `pages/${name}.forge`, raw => void (raw.hidden = hidden));
        rewrite(at, SUMMARY, raw => void raw.zh.blocks.forEach((b: Block) => delete b.id));
      });
      const before = files(dir);
      refused(dir, sentence);
      expect(files(dir)).toEqual(before);
      expect(existsSync(join(dir, ".git"))).toBe(false);
    }
  });

  test("文件名里有控制字符：每一种都说同一句话，用着没用着都一样，不冒出 git 自己的话", () => {
    for (const [hidden, code] of [
      ["\u0007", "\\x07"],
      ["\u001f", "\\x1f"],
      ["\u007f", "\\x7f"],
      ["\u0085", "\\x85"],
      ['"\n\\', '"\\x0a\\'],
    ])
      for (const used of [true, false]) {
        const path = `assets/a${hidden}b.svg`,
          dir = deck(at => {
            put(at, path, PIC);
            if (used) picture(at, SUMMARY, path);
          });
        refused(
          dir,
          `assets/a${code}b.svg 这个文件名带不过去：里面有反斜杠或看不见的字符，或者太长。改个名字再打包`,
        );
      }
  }, 60_000);

  test("assets/ 里名字以点开头的文件：没用着的不带也不提；用着的说是哪一页用的、哪个文件", () => {
    const dotted = (at: string) => {
      put(at, "assets/.gitattributes", "* text\n");
      put(at, "assets/.old/a.svg", PIC);
    };
    const { tree } = packed(deck(dotted)).manifest;
    expect(Object.keys(tree).filter(path => path.includes("/."))).toEqual([]);
    const dir = deck(dotted);
    put(dir, "assets/web/a.html", '<!doctype html><html><img src="../.old/a.svg"></html>');
    rewrite(dir, SUMMARY, raw =>
      raw.zh.blocks.push({ id: "w", html: "assets/web/a.html", poster: "", bbox: [0, 0, 99, 99] }),
    );
    rewrite(dir, "deck.json", raw => void (raw.favicon = "assets/.icon.svg"));
    put(dir, "assets/.icon.svg", PIC);
    refused(
      dir,
      [
        "第 2 页用的 assets/.old/a.svg 里有以点开头的名字，带不过去。改个名字，用它的地方也跟着改，再打包",
        "deck.json 用的 assets/.icon.svg 里有以点开头的名字，带不过去。改个名字，用它的地方也跟着改，再打包",
      ].join("\n"),
    );
  });

  test("稿子文件夹在另一个 git 仓库里面：不建仓库，不补 id，外面那个仓库里什么都不留", () => {
    const up = tempDir("forge-pack-");
    ownRepo(up);
    const dir = deckIn(up, at =>
      rewrite(at, SUMMARY, raw => void raw.zh.blocks.forEach((b: Block) => delete b.id)),
    );
    const before = files(dir);
    refused(dir, "稿子文件夹放在另一个 git 仓库里面，打不了包。把稿子文件夹挪到那个仓库外面再打包");
    expect(files(dir)).toEqual(before);
    expect(existsSync(join(dir, ".git"))).toBe(false);
    expect(refs(up, "refs/")).toEqual([]);
  });

  test("没装 git，或者 git 只是 macOS 那个让人去装的空壳", () => {
    const NO_GIT =
      "打包要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再打包";
    const none = tempDir("forge-path-"),
      stub = tempDir("forge-path-");
    writeFileSync(join(stub, "git"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(stub, "git"), 0o755);
    for (const PATH of [none, stub]) refused(deck(), NO_GIT, { PATH });
  });

  test("批注还是以前的格式、里面写着东西：不悄悄丢下它去打包，说怎么换成新格式；里面是空的照常打包", () => {
    for (const old of [
      { pages: { summary: { status: "revise", note: "太满" } } },
      { deck: "整体再压一压", pages: {} },
      { pages: { summary: { marks: [{ id: "m1", tag: "fix", note: "数不对", lang: "zh" }] } } },
    ])
      refused(
        deck(dir => put(dir, "review/comments.json", JSON.stringify(old))),
        "这份稿子的批注还是旧格式，带不过去。先在网页上打开这份稿子，批注会换成新格式，再打包",
      );
    const empty = deck(dir =>
      put(dir, "review/comments.json", JSON.stringify({ pages: { summary: { status: "keep" } } })),
    );
    expect(run(empty, ["pack", "--by", "小李"]).code).toBe(0);
  });

  test("批注的文件写坏了：说是哪个文件，不丢掉批注去打包", () =>
    refused(
      deck(dir => put(dir, "review/comments.json", "{")),
      /review\/comments\.json 写坏了，.+/,
    ));
});

test("跑 pack 不认识的写法：说用法", () => {
  const dir = deck();
  const done = run(dir, ["pack", dir, "多写的"]);
  expect([done.code, done.err.includes("pack [--by 名字] [-o 文件.deck]")]).toEqual([2, true]);
  expect(readdirSync(dir)).not.toContain(PARCEL);
});
