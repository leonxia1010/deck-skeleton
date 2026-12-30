import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { builtConfig, cleanUp, CLI, commandFor, REPO, spawn, tempDir } from "./harness.ts";

afterAll(cleanUp);

const NAME = "季度 汇报",
  WORK = "index.html",
  OUT = `${NAME}.html`,
  MINE = ".DS_Store\n草稿/",
  OWN = "我的 草稿.html",
  OWN_NAMED_ALIKE = `旧的${OUT}`,
  OWNS = [OWN, OWN_NAMED_ALIKE];
const QUIET = /压紧|gitignore|记进 git/;

function noise(seed = "noise"): Buffer {
  const width = 1000,
    height = 900,
    raw = Buffer.alloc(height * (1 + width * 3));
  let link = createHash("sha512").update(seed).digest();
  for (let at = 0; at < raw.length; at += link.length) {
    link.copy(raw, at);
    link = createHash("sha512").update(link).digest();
  }
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]),
      out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const rewrite = (file: string, change: (text: string) => string) =>
  writeFileSync(file, change(readFileSync(file, "utf8")));
const onSummary = (dir: string, change: (blocks: Record<string, unknown>[]) => void) =>
  rewrite(join(dir, "pages", "02-summary.forge"), text => {
    const raw = JSON.parse(text);
    change(raw.zh.blocks);
    return JSON.stringify(raw, null, 2) + "\n";
  });

const EDITIONS = [
  {
    edition: "旧版",
    cli: CLI,
    lines: ["/*.html", "!/master.html"],
    left: "拼好的网页",
    sources: ["master.html"],
    picture: (dir: string) =>
      rewrite(join(dir, "pages", "02-text.html"), text =>
        text.replace("<h2", '<img src="assets/noise.png" alt="">\n  <h2'),
      ),
    reword: (dir: string, said: string) =>
      rewrite(join(dir, "pages", "02-text.html"), text =>
        text.replace(/<h2 class="ttl">.*?<\/h2>/, `<h2 class="ttl">${said}</h2>`),
      ),
  },
  {
    edition: "forge 版",
    cli: join(REPO, "src", "forge", "cli.ts"),
    lines: ["/*.html", "/*.deck"],
    left: "拼好的网页和打包出来的 .deck 文件",
    sources: [] as string[],
    picture: (dir: string) =>
      onSummary(
        dir,
        blocks =>
          void blocks.push({ id: "noise", image: "assets/noise.png", bbox: [600, 300, 300, 200] }),
      ),
    reword: (dir: string, said: string) =>
      onSummary(dir, blocks => void (blocks.find(b => b.id === "title")!.tbox = said)),
  },
];
type Edition = (typeof EDITIONS)[number];

const ok = (cmd: string[], cwd: string): string => {
  const done = spawn(cmd, cwd);
  if (done.code !== 0) throw new Error(`${cmd.join(" ")}\n${done.err || done.out}`);
  return done.out;
};
const git = (dir: string, ...args: string[]) =>
  ok(["git", "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], dir);
const list = (dir: string, ...args: string[]) =>
  git(dir, ...args)
    .split("\0")
    .filter(Boolean);
const tracked = (dir: string) => list(dir, "ls-files", "-z");
const webPages = (paths: string[]) => paths.filter(path => /^[^/]+\.html$/.test(path)).sort();
const status = (dir: string) => git(dir, "status", "--porcelain", "-z");
const counted = (dir: string) => git(dir, "count-objects", "-v");
const count = (dir: string, what: string) =>
  Number(new RegExp(`^${what}: (\\d+)$`, "m").exec(counted(dir))![1]);
const kept = (dir: string) => count(dir, "size") + count(dir, "size-pack");
const objects = (dir: string) =>
  git(dir, "cat-file", "--batch-all-objects", "--batch-check").trim().split("\n");
const pointers = (dir: string) => [
  git(dir, "for-each-ref"),
  git(dir, "reflog", "--all", "--format=%H %gd %gs"),
  git(dir, "log", "--all", "--format=%H %T %P %s"),
];
const shown = (dir: string, what: string) =>
  createHash("sha1")
    .update(Bun.spawnSync(["git", "show", what], { cwd: dir }).stdout)
    .digest("hex");
const onDisk = (dir: string, name: string) =>
  createHash("sha1")
    .update(readFileSync(join(dir, name)))
    .digest("hex");

const run = ({ cli }: Edition, dir: string, ...args: string[]) =>
  ok([process.execPath, cli, ...args], dir);
const build = (edition: Edition, dir: string) =>
  void (run(edition, dir, "build"), run(edition, dir, "build", "--final"));
const upgrade = ({ cli }: Edition, dir: string) =>
  spawn(commandFor(cli, "upgrade", [dir]), dirname(dir));
const upgraded = (edition: Edition, dir: string) => {
  const done = upgrade(edition, dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
};
const commit = (dir: string, said: string) =>
  void (git(dir, "add", "-A"), git(dir, "commit", "-q", "-m", said));

function fresh(edition: Edition): string {
  const dir = join(tempDir("dk-history-"), NAME);
  ok(commandFor(edition.cli, "new", [dir]), dirname(dir));
  return dir;
}

function copied(dir: string, name = NAME): string {
  const to = join(tempDir("dk-history-"), name);
  ok(["cp", "-Rp", dir, to], REPO);
  return to;
}

function madeTheOldWay(edition: Edition): string {
  const dir = fresh(edition);
  rmSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".gitignore"), MINE);
  writeFileSync(join(dir, "skeleton", "VERSION"), "v0.0.1\n");
  mkdirSync(join(dir, "草稿"));
  writeFileSync(join(dir, "草稿", "想法.md"), "自己记的\n");
  writeFileSync(join(dir, "assets", "noise.png"), noise());
  edition.picture(dir);
  git(dir, "init", "-q");
  for (const k of [1, 2, 3, 4]) {
    edition.reword(dir, `第 ${k} 稿`);
    build(edition, dir);
    commit(dir, `第 ${k} 稿`);
    git(dir, "tag", `v${k}`);
  }
  return dir;
}

function withOwnPage(edition: Edition, dir: string, set: Record<string, unknown> = {}): void {
  const versions = {
    external: { name: "对外", audience: "external" },
    board: { name: "董事会", audience: "external" },
  };
  git(dir, "rm", "-q", "--", OUT);
  rewrite(join(dir, "deck.json"), text =>
    JSON.stringify({ ...JSON.parse(text), versions, ...set }, null, 2),
  );
  build(edition, dir);
  run(edition, dir, "build", "--version", "board");
  for (const page of OWNS) writeFileSync(join(dir, page), "<p>自己写的</p>\n");
  commit(dir, "加两页自己写的");
}

function pagesLeft(edition: Edition, dir: string): void {
  git(dir, "rm", "-q", "--cached", "--", WORK, OUT);
  writeFileSync(join(dir, ".gitignore"), `${MINE}\n${edition.lines.join("\n")}\n`);
  commit(dir, "网页不进 git");
}

describe.each(EDITIONS)("$edition 稿子的 git 历史", edition => {
  let old: string;
  beforeAll(() => void (old = madeTheOldWay(edition)));

  const expectDone = (dir: string) => {
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(
      `${MINE}\n${edition.lines.join("\n")}\n`,
    );
    expect(webPages(tracked(dir))).toEqual(edition.sources);
    expect(webPages(readdirSync(dir))).toEqual([WORK, ...edition.sources, OUT].sort());
    expect(count(dir, "size")).toBe(0);
    expect(git(dir, "fsck", "--strict", "--no-dangling")).toBe("");
  };

  test("新建的稿子，拼好的网页在目录里，不在 git 里，重拼以后 git 还是干净的", () => {
    const dir = fresh(edition),
      before = tracked(dir);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(
      [".DS_Store", ...edition.lines, ""].join("\n"),
    );
    expect(existsSync(join(dir, WORK))).toBe(true);
    expect(webPages(before)).toEqual(edition.sources);
    build(edition, dir);
    expect(existsSync(join(dir, OUT))).toBe(true);
    expect(status(dir)).toBe("");
    git(dir, "add", "-A");
    expect(tracked(dir)).toEqual(before);
  });

  test("升级老稿子：网页不再记进 git，文件还在，历史压紧，一样东西没少，做了什么都说出来", () => {
    const dir = copied(old),
      page = readFileSync(join(dir, WORK)),
      out = readFileSync(join(dir, OUT));
    writeFileSync(join(dir, WORK), Buffer.concat([page, Buffer.from("<!-- 只暂存过 -->")]));
    git(dir, "add", WORK);
    writeFileSync(join(dir, WORK), page);
    const staged = git(dir, "rev-parse", `:${WORK}`).trim(),
      was = {
        objects: objects(dir),
        pointers: pointers(dir),
        kept: kept(dir),
        pages: shown(dir, `v2:${WORK}`) + shown(dir, `v2:${OUT}`),
      };
    const said = upgraded(edition, dir);
    expectDone(dir);
    expect(readFileSync(join(dir, OUT)).equals(out)).toBe(true);
    expect(builtConfig(readFileSync(join(dir, WORK), "utf8")).langs).toHaveLength(
      edition.cli === CLI ? 1 : 2,
    );
    expect(readFileSync(join(dir, "草稿", "想法.md"), "utf8")).toBe("自己记的\n");
    expect(objects(dir)).toEqual(expect.arrayContaining(was.objects));
    expect(pointers(dir)).toEqual(was.pointers);
    expect(shown(dir, `v2:${WORK}`) + shown(dir, `v2:${OUT}`)).toBe(was.pages);
    expect(git(dir, "cat-file", "-t", staged)).toBe("blob\n");
    expect(kept(dir)).toBeLessThan(was.kept / 2);
    const lines = said.trimEnd().split("\n"),
      mb = (kib: number) => `${(kib / 1024).toFixed(1)} MB`;
    expect(lines.slice(-5)).toEqual([
      `稿子的 .gitignore 里加了 ${edition.lines.join(" 和 ")}，${edition.left}以后不记进 git`,
      `不再记进 git 的网页：${WORK}、${OUT}。文件都还在稿子目录里`,
      "正在压紧这份稿子的 git 历史，稿子大的要一两分钟",
      `压紧了：${mb(was.kept)} → ${mb(kept(dir))}，以前的提交和存档都在`,
      expect.stringMatching(/^骨架 v0\.0\.1 → .+，index\.html 已重拼。打开看一眼，没问题再提交。$/),
    ]);
  });

  test("根目录里自己写的网页，名字里带着交付版名字的也算，升级前在 git 里，升级后还在，不提它，再改它 git 看得见", () => {
    const dir = copied(old);
    withOwnPage(edition, dir);
    const said = upgraded(edition, dir);
    for (const page of OWNS) {
      expect(tracked(dir)).toContain(page);
      expect(said).not.toContain(page);
    }
    commit(dir, "升级骨架");
    expect(status(dir)).toBe("");
    writeFileSync(join(dir, OWN), "<p>又改了</p>\n");
    expect(status(dir)).toBe(` M ${OWN}\0`);
  });

  test.each([
    { how: "跟着目录名", name: NAME, set: {}, stem: NAME },
    {
      how: "写在 deck.json 的 output 里",
      name: NAME,
      set: { output: "给客户.html" },
      stem: "给客户",
    },
    {
      how: "跟着目录名，目录名里的字母和声调是分开存的",
      name: "Café".normalize("NFD"),
      set: {},
      stem: "Café".normalize("NFD"),
    },
  ])(
    "工作版、交付版和自己加的版本都不再记进 git，文件还在。交付版的名字$how",
    ({ name, set, stem }) => {
      const dir = copied(old, name),
        built = [WORK, `${stem}.html`, `${stem}-board.html`];
      withOwnPage(edition, dir, set);
      expect(webPages(tracked(dir))).toHaveLength(
        edition.sources.length + OWNS.length + built.length,
      );
      upgraded(edition, dir);
      expect(webPages(tracked(dir)).filter(page => !OWNS.includes(page))).toEqual(edition.sources);
      for (const page of built) expect(existsSync(join(dir, page))).toBe(true);
    },
  );

  test("历史里只多了压不小的图，压紧以后说没变小，大小只写一次", () => {
    const dir = fresh(edition);
    for (const k of [1, 2, 3, 4, 5])
      writeFileSync(join(dir, "assets", `照片-${k}.png`), noise(`照片 ${k}`));
    commit(dir, "加照片");
    expect(count(dir, "size")).toBeGreaterThan(10 * 1024);
    const closing = upgraded(edition, dir)
      .split("\n")
      .filter(line => line.startsWith("压紧了"));
    expect(closing).toEqual([
      `压紧了，历史基本没变小，现在 ${(kept(dir) / 1024).toFixed(1)} MB，以前的提交和存档都在`,
    ]);
    expect(count(dir, "size")).toBe(0);
  });

  test.each(["没提交", "提交了"])(
    "升级完%s再升级一次，只重拼，不再说网页和历史，git 里什么都没变",
    how => {
      const dir = copied(old);
      upgraded(edition, dir);
      if (how === "提交了") commit(dir, "升级骨架");
      const before = [status(dir), counted(dir), readFileSync(join(dir, ".gitignore"), "utf8")];
      const said = upgraded(edition, dir),
        built = run(edition, dir, "build");
      expect(said).not.toMatch(QUIET);
      expect(said.startsWith(built)).toBe(true);
      expect(said.slice(built.length).trimEnd().split("\n")).toEqual([
        expect.stringMatching(/^骨架 .+没问题再提交。$/),
      ]);
      expect([status(dir), counted(dir), readFileSync(join(dir, ".gitignore"), "utf8")]).toEqual(
        before,
      );
    },
  );

  test("上一次升级停在半路，再升级一次接着做完", () => {
    const stops: Record<string, (dir: string) => void> = {
      写了忽略没去掉网页: dir =>
        appendFileSync(join(dir, ".gitignore"), `\n${edition.lines.join("\n")}\n`),
      去掉了网页没压紧: dir => pagesLeft(edition, dir),
      压到一半: dir => {
        pagesLeft(edition, dir);
        git(dir, "repack", "-a", "-q");
      },
    };
    for (const stop of Object.values(stops)) {
      const dir = copied(old);
      stop(dir);
      expect(upgraded(edition, dir)).toContain("压紧了：");
      expectDone(dir);
    }
  });

  test("压紧过、后来没有分支指着的东西，再压紧一次还读得到", () => {
    const dir = copied(old);
    upgraded(edition, dir);
    commit(dir, "升级骨架");
    const branch = git(dir, "branch", "--show-current").trim();
    git(dir, "checkout", "-q", "-b", "试一试");
    writeFileSync(join(dir, "assets", "扔掉的.txt"), "扔掉的\n");
    commit(dir, "试一试");
    const lost = git(dir, "rev-parse", "HEAD:assets/扔掉的.txt").trim();
    git(dir, "repack", "-a", "-d", "-q");
    git(dir, "checkout", "-q", branch);
    git(dir, "branch", "-q", "-D", "试一试");
    git(dir, "reflog", "expire", "--expire=now", "--all");
    for (const k of [1, 2, 3, 4, 5]) {
      writeFileSync(
        join(dir, "assets", "录像.bin"),
        Buffer.concat([noise(), Buffer.from(String(k))]),
      );
      commit(dir, `录像 ${k}`);
    }
    expect(upgraded(edition, dir)).toContain("压紧了：");
    expect(git(dir, "cat-file", "-p", lost)).toBe("扔掉的\n");
    expect(count(dir, "size")).toBe(0);
  });

  test("稿子放在别的仓库里，升级不碰那个仓库，也不在稿子里加 .gitignore", () => {
    const dir = copied(old),
      outer = dirname(dir);
    rmSync(join(dir, ".git"), { recursive: true });
    rmSync(join(dir, ".gitignore"));
    git(outer, "init", "-q");
    commit(outer, "别的仓库");
    const before = [tracked(outer), counted(outer)];
    expect(before[0]).toContain(`${NAME}/${WORK}`);
    const said = upgraded(edition, dir);
    expect(said).not.toMatch(QUIET);
    expect(said).toContain("骨架 v0.0.1 → ");
    expect([tracked(outer), counted(outer)]).toEqual(before);
    expect(existsSync(join(dir, ".gitignore"))).toBe(false);
  });

  test("升级并提交以后，改字、重拼、再提交，历史只多几 KB", () => {
    const dir = copied(old);
    upgraded(edition, dir);
    commit(dir, "升级骨架");
    const before = kept(dir);
    edition.reword(dir, "升级以后改的");
    build(edition, dir);
    expect(readFileSync(join(dir, OUT), "utf8")).toContain("升级以后改的");
    commit(dir, "改字");
    expect(status(dir)).toBe("");
    expect(kept(dir) - before).toBeGreaterThan(0);
    expect(kept(dir) - before).toBeLessThan(100);
  });

  test("稿子没有 .gitignore，升级时建一个", () => {
    const dir = copied(old);
    rmSync(join(dir, ".gitignore"));
    upgraded(edition, dir);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(`${edition.lines.join("\n")}\n`);
  });

  test("历史里缺了东西、压不了的稿子，照样升级，说压不了，历史不动", () => {
    const dir = copied(old),
      gone = git(dir, "rev-parse", `v2:${WORK}`).trim();
    rmSync(join(dir, ".git", "objects", gone.slice(0, 2), gone.slice(2)));
    const before = objects(dir),
      said = upgraded(edition, dir);
    expect(said).toContain("没压成，历史和原来一样");
    expect(said.trimEnd().split("\n").at(-1)).toContain("骨架 v0.0.1 → ");
    expect(objects(dir)).toEqual(before);
    expect(webPages(tracked(dir))).toEqual(edition.sources);
  });

  test("以前的一次提交，克隆到同名的目录里，用它自己的 skeleton/cli.js 重拼，网页和那时一样", () => {
    const dir = fresh(edition),
      own = (at: string) =>
        ["build", "build --final"].forEach(args =>
          ok([process.execPath, "skeleton/cli.js", ...args.split(" ")], at),
        );
    edition.reword(dir, "那时的字");
    own(dir);
    commit(dir, "那时");
    const then = [WORK, OUT].map(name => onDisk(dir, name)),
      at = git(dir, "rev-parse", "HEAD").trim();
    edition.reword(dir, "后来的字");
    own(dir);
    commit(dir, "后来");
    expect([WORK, OUT].map(name => onDisk(dir, name))).not.toEqual(then);
    const back = join(tempDir("dk-history-"), basename(dir));
    ok(["git", "clone", "-q", dir, back], REPO);
    git(back, "checkout", "-q", at);
    expect(webPages(readdirSync(back))).toEqual(edition.sources);
    own(back);
    expect([WORK, OUT].map(name => onDisk(back, name))).toEqual(then);
  });
});

describe("forge 版稿子打包出来的文件", () => {
  const edition = EDITIONS[1]!;

  test("只写了 /*.html 的 .gitignore，升级补上 /*.deck，说一句；稿子目录里的 .deck 文件从此不出现在 git status 里", () => {
    const dir = fresh(edition);
    writeFileSync(join(dir, ".gitignore"), `${MINE}\n/*.html\n`);
    writeFileSync(join(dir, "同事发来的.deck"), "x");
    expect(status(dir)).toContain("同事发来的.deck");
    expect(upgraded(edition, dir)).toContain(
      "稿子的 .gitignore 里加了 /*.deck，打包出来的 .deck 文件以后不记进 git",
    );
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(`${MINE}\n/*.html\n/*.deck\n`);
    expect(status(dir)).not.toContain(".deck");
  });
});

describe("旧版稿子的 master.html 和新旧对比", () => {
  const edition = EDITIONS[0]!;

  test("只写了 /*.html 的 .gitignore，升级补上 !/master.html；升级后 master.html 还在 git 里、在下一份存档里，对比升级前的标签照样读得到旧页", () => {
    const dir = madeTheOldWay(edition);
    writeFileSync(join(dir, ".gitignore"), `${MINE}\n/*.html\n`);
    upgraded(edition, dir);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(`${MINE}\n/*.html\n!/master.html\n`);
    expect(webPages(tracked(dir))).toEqual(["master.html"]);
    rewrite(join(dir, "master.html"), text => `${text}<!-- 新母版 -->\n`);
    edition.reword(dir, "第 5 稿");
    rewrite(join(dir, "deck.json"), text => JSON.stringify({ ...JSON.parse(text), compare: "v2" }));
    run(edition, dir, "build");
    expect(git(dir, "show", "refs/deck-archive/main:master.html")).toContain("新母版");
    const page = readFileSync(join(dir, WORK), "utf8");
    expect(builtConfig(page)).toMatchObject({ compare: "v2", old: ["text"] });
    expect(page).toContain("第 2 稿");
    expect(page).toContain("第 5 稿");
    appendFileSync(join(dir, ".gitignore"), "*.html\n");
    expect(upgraded(edition, dir)).not.toContain("不再记进 git");
    expect(webPages(tracked(dir))).toEqual(["master.html"]);
  });
});
