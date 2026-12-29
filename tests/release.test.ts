import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanUp, REPO, spawn, tempDir, type Done } from "./harness.ts";

afterAll(cleanUp);

const SKILLS = ["skill", "skill-forge"];

function git(repo: string, ...args: string[]): void {
  const done = spawn(["git", "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], repo);
  if (done.code) throw new Error(`git ${args.join(" ")}：${done.err}`);
}

function tagged(): string {
  const repo = join(tempDir("rl-"), "repo");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  cpSync(join(REPO, "scripts", "release.sh"), join(repo, "scripts", "release.sh"));
  git(repo, "init", "-q");
  for (const skill of SKILLS) {
    mkdirSync(join(repo, skill));
    writeFileSync(join(repo, skill, "SKILL.md"), "第一版\n");
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "v1");
  git(repo, "tag", "v1");
  for (const skill of SKILLS) {
    writeFileSync(join(repo, skill, "SKILL.md"), "第二版\n");
    mkdirSync(join(repo, skill, "references"));
    writeFileSync(join(repo, skill, "references", "第二版才有.md"), "新的\n");
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "v2");
  git(repo, "tag", "v2");
  return repo;
}

function install(
  repo: string,
  home: string,
  tag: string,
  env: Record<string, string>,
  ...flags: string[]
): Done {
  return spawn([join(repo, "scripts", "release.sh"), tag, ...flags], repo, {
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
    HOME: home,
    ...env,
  });
}

describe("装技能", () => {
  test("头一回装，安装目录就是 ~/.claude/skills 下的那一个：试跑不说要建软链、什么都不建，真装以后那里是个普通目录", () => {
    const repo = tagged(),
      home = tempDir("rl-home-"),
      at = join(home, ".claude", "skills", "deck-forge");
    const env = { DECK_SKELETON_SKILL: "skill-forge", DECK_SKELETON_INSTALL: at };
    const tried = install(repo, home, "v2", env, "--dry-run");
    expect([tried.code, tried.err]).toEqual([0, ""]);
    expect(tried.out).toStartWith(
      `试跑，不改任何文件。\n现在装着：（无），要装：v2，安装目录：${at}\n`,
    );
    expect(tried.out).not.toContain("软链");
    expect(existsSync(join(home, ".claude"))).toBe(false);
    const done = install(repo, home, "v2", env);
    expect([done.code, done.err, done.out]).toEqual([
      0,
      "",
      `已装 v2，原来是 （无），安装目录：${at}\n`,
    ]);
    expect(lstatSync(at).isSymbolicLink()).toBe(false);
    expect(readdirSync(at).sort()).toEqual(["SKILL.md", "VERSION", "references"]);
    expect(readFileSync(join(at, "VERSION"), "utf8")).toBe("v2\n");
  });

  test("装到别处，~/.claude/skills 这层目录还没有：装得上，软链建在那里，指到安装目录", () => {
    const repo = tagged(),
      home = tempDir("rl-home-"),
      at = join(home, "别处", "deck-skeleton"),
      link = join(home, ".claude", "skills", "deck-skeleton");
    const env = { DECK_SKELETON_INSTALL: at };
    expect(install(repo, home, "v2", env, "--dry-run").out).toEndWith(
      `会新建软链：${link} -> ${at}\n`,
    );
    const done = install(repo, home, "v2", env);
    expect([done.code, done.err, done.out]).toEqual([
      0,
      "",
      `已装 v2，原来是 （无），安装目录：${at}\n已建软链：${link} -> ${at}\n`,
    ]);
    expect(readlinkSync(link)).toBe(at);
    expect(readFileSync(join(link, "SKILL.md"), "utf8")).toBe("第二版\n");
  });

  test("安装目录里已有东西、又不是这个脚本装的：不装，里面的东西原样还在", () => {
    const repo = tagged(),
      home = tempDir("rl-home-"),
      at = join(home, ".claude", "skills", "deck-skeleton");
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "我的.txt"), "别动\n");
    const done = install(repo, home, "v2", { DECK_SKELETON_INSTALL: at });
    expect([done.code, done.out, done.err]).toEqual([
      1,
      "",
      `安装目录已有内容，但不是本脚本装的（没有 VERSION 文件）：${at}\n`,
    ]);
    expect(readdirSync(at)).toEqual(["我的.txt"]);
    expect(readFileSync(join(at, "我的.txt"), "utf8")).toBe("别动\n");
  });

  test("装过的目录再装旧标签：里面换成和那个标签一模一样，后来放进去的文件和新版才有的文件都没了", () => {
    const repo = tagged(),
      home = tempDir("rl-home-"),
      at = join(home, ".claude", "skills", "deck-skeleton"),
      env = { DECK_SKELETON_INSTALL: at };
    install(repo, home, "v2", env);
    writeFileSync(join(at, "后放的.txt"), "自己放的\n");
    const back = install(repo, home, "v1", env);
    expect([back.code, back.err, back.out]).toEqual([
      0,
      "",
      `已装 v1，原来是 v2，安装目录：${at}\n`,
    ]);
    expect(readdirSync(at).sort()).toEqual(["SKILL.md", "VERSION"]);
    expect([
      readFileSync(join(at, "SKILL.md"), "utf8"),
      readFileSync(join(at, "VERSION"), "utf8"),
    ]).toEqual(["第一版\n", "v1\n"]);
  });

  test("没有的标签：不装，说没有这个标签", () => {
    const repo = tagged(),
      home = tempDir("rl-home-"),
      at = join(home, ".claude", "skills", "deck-skeleton");
    const done = install(repo, home, "v9", { DECK_SKELETON_INSTALL: at });
    expect([done.code, done.out, done.err]).toEqual([1, "", "没有这个标签：v9\n"]);
    expect(existsSync(at)).toBe(false);
  });
});
