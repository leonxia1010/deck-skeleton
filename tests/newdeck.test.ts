import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { builtConfig, CLI, commandFor, Deck, newDeck, REPO, spawn, tempDir, upgrade, ZH, EN } from "./harness.ts";

const SKILL_SKELETON = join(REPO, "skill", "skeleton");
const SKILL_VERSION = existsSync(join(REPO, "skill", "VERSION")) ? readFileSync(join(REPO, "skill", "VERSION"), "utf8").trim() : "dev";

function filesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at).sort()) {
      if (f === "__pycache__" || f === ".DS_Store") continue;
      const path = join(at, f);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(dir, path));
    }
  };
  walk(dir);
  return out;
}

function expectSkeletonFromSkill(deck: string): void {
  const skeleton = join(deck, "skeleton");
  expect(filesIn(skeleton)).toEqual([...filesIn(SKILL_SKELETON), "VERSION"].sort());
  for (const rel of filesIn(SKILL_SKELETON)) expect(readFileSync(join(skeleton, rel)).equals(readFileSync(join(SKILL_SKELETON, rel)))).toBe(true);
  expect(readFileSync(join(skeleton, "VERSION"), "utf8")).toBe(`${SKILL_VERSION}\n`);
}

function make(dir: string, ...args: string[]) {
  const tmp = join(dir, "..", "t");
  mkdirSync(tmp, { recursive: true });
  return spawn(commandFor(CLI, "new", [dir, ...args]), join(dir, ".."), { ...process.env, TMPDIR: tmp });
}

function git(dir: string, ...args: string[]): string {
  return spawn(["git", ...args], dir).out;
}

describe("新建", () => {
  test("带示范页、技能当前的骨架、拼好的 index.html 和一次提交，标题和语言照参数写", () => {
    const dir = join(tempDir(), "季度汇报稿");
    const done = make(dir, "--title", "季度汇报", "--langs", "zh-Hans, en");
    expect(done.code).toBe(0);
    expect(done.out).toContain(`稿子建好了：${dir}\n`);
    const cfg = JSON.parse(readFileSync(join(dir, "deck.json"), "utf8"));
    expect(cfg.title).toBe("季度汇报");
    expect(cfg.langs).toEqual([ZH, EN]);
    expect(readdirSync(join(dir, "pages")).sort()).toEqual(readdirSync(join(REPO, "skill", "template", "pages")).sort());
    expectSkeletonFromSkill(dir);
    expect(builtConfig(readFileSync(join(dir, "index.html"), "utf8")).langs).toEqual([ZH, EN]);
    expect(git(dir, "log", "--format=%s")).toBe(`建稿：骨架 ${SKILL_VERSION}，带示范页\n`);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "ls-files")).toContain("index.html\n");
  });

  test("不给标题用目录名，不给语言只有中文", () => {
    const dir = join(tempDir(), "无题");
    expect(make(dir).code).toBe(0);
    const cfg = JSON.parse(readFileSync(join(dir, "deck.json"), "utf8"));
    expect(cfg.title).toBe("无题");
    expect(cfg.langs).toEqual([ZH]);
  });

  test("目录已经在但是空的，照样建", () => {
    const dir = join(tempDir(), "空目录");
    mkdirSync(dir);
    expect(make(dir).code).toBe(0);
    expect(existsSync(join(dir, "index.html"))).toBe(true);
  });

  test("目录里已有东西，不建，也不动它", () => {
    const dir = join(tempDir(), "有东西");
    mkdirSync(dir);
    writeFileSync(join(dir, "笔记.md"), "别动我\n");
    const done = make(dir);
    expect(done.code).not.toBe(0);
    expect(done.err).toContain(`目录已有内容，不覆盖：${dir}`);
    expect(readdirSync(dir)).toEqual(["笔记.md"]);
  });
});

describe("升级", () => {
  function oldDeck(): Deck {
    const deck = newDeck();
    deck.write("skeleton/old.py", "print('旧骨架')\n");
    deck.write("skeleton/VERSION", "v0.0.1\n");
    deck.git("add", "-A");
    deck.git("-c", "user.name=t", "-c", "user.email=t@localhost", "commit", "-qm", "旧骨架");
    return deck;
  }

  test("整个换掉 skeleton/，源文件不动，重拼 index.html", async () => {
    await using deck = oldDeck();
    const before = deck.sources();
    deck.remove("index.html");
    const done = upgrade(deck.dir, deck.env);
    expect(done.code).toBe(0);
    expect(done.out).toContain(`骨架 v0.0.1 → ${SKILL_VERSION}，index.html 已重拼。`);
    expect(deck.has("skeleton/old.py")).toBe(false);
    expectSkeletonFromSkill(deck.dir);
    expect(deck.sources()).toEqual(before);
    expect(builtConfig(deck.read("index.html")).langs).toEqual([ZH, EN]);
  });

  test("没有 skeleton/VERSION 的不是本骨架建的稿子，不升级", async () => {
    await using deck = oldDeck();
    deck.remove("skeleton/VERSION");
    const done = upgrade(deck.dir, deck.env);
    expect(done.code).not.toBe(0);
    expect(done.err).toContain(`这不是用本骨架建的稿子（没有 skeleton/VERSION）：${deck.dir}`);
    expect(deck.has("skeleton/old.py")).toBe(true);
  });

  test("稿子目录不是 git 仓库，不升级", async () => {
    await using deck = oldDeck();
    deck.remove(".git");
    const done = upgrade(deck.dir, deck.env);
    expect(done.code).not.toBe(0);
    expect(done.err).toContain(`稿子目录不是 git 仓库，不升级：${deck.dir}`);
    expect(deck.has("skeleton/old.py")).toBe(true);
  });

  test("skeleton/ 里有没提交的改动，不升级，改动还在", async () => {
    await using deck = oldDeck();
    deck.write("skeleton/old.py", "print('改过')\n");
    const done = upgrade(deck.dir, deck.env);
    expect(done.code).not.toBe(0);
    expect(done.err).toContain("skeleton/ 里有没提交的改动，先提交或还原再升级：");
    expect(done.err).toContain("skeleton/old.py");
    expect(deck.read("skeleton/old.py")).toBe("print('改过')\n");
  });

  test("给相对路径也认", async () => {
    await using deck = oldDeck();
    const done = spawn(commandFor(CLI, "upgrade", [basename(deck.dir)]), deck.tmp, deck.env);
    expect(done.code).toBe(0);
    expect(deck.has("skeleton/old.py")).toBe(false);
  });

  test("升级以后稿子里的 cli.js 自己就能拼，不靠仓库", async () => {
    await using deck = oldDeck();
    expect(upgrade(deck.dir, deck.env).code).toBe(0);
    deck.remove("index.html");
    const done = spawn([process.execPath, "skeleton/cli.js", "build"], deck.dir, deck.env);
    expect(done.code).toBe(0);
    expect(builtConfig(deck.read("index.html")).langs).toEqual([ZH, EN]);
  });
});

describe("稿子里的 cli.js 不新建、不升级", () => {
  test("拿它升级自己的稿子，拒绝，skeleton/ 不动", async () => {
    await using deck = newDeck();
    const before = filesIn(deck.path("skeleton"));
    const done = spawn([process.execPath, "skeleton/cli.js", "upgrade", "."], deck.dir, deck.env);
    expect(done.code).toBe(1);
    expect(done.err).toContain("用技能目录里的 cli.js");
    expect(filesIn(deck.path("skeleton"))).toEqual(before);
  });

  test("拿它新建，拒绝，不建目录", async () => {
    await using deck = newDeck();
    const done = spawn([process.execPath, "skeleton/cli.js", "new", join(deck.tmp, "另一份")], deck.dir, deck.env);
    expect(done.code).toBe(1);
    expect(done.err).toContain("用技能目录里的 cli.js");
    expect(existsSync(join(deck.tmp, "另一份"))).toBe(false);
  });
});
