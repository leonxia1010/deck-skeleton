import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const made: string[] = [];
afterAll(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function tempDeck() {
  const dir = mkdtempSync(join(tmpdir(), "deck-"));
  made.push(dir);
  return dir;
}

function bundleInto(dir: string) {
  const done = Bun.spawnSync([process.execPath, join(root, "scripts", "bundle.ts"), dir]);
  expect(done.exitCode).toBe(0);
}

function cli(deck: string, ...args: string[]) {
  return Bun.spawnSync([process.execPath, join(deck, "skeleton", "cli.js"), ...args], { cwd: deck });
}

test("打包出的程序放进稿子的 skeleton 里，不靠仓库的依赖也能跑", () => {
  const deck = tempDeck();
  bundleInto(join(deck, "skeleton"));
  writeFileSync(join(deck, "skeleton", "VERSION"), "v9.9.9\n");
  const done = cli(deck, "--version");
  expect(done.exitCode).toBe(0);
  expect(done.stdout.toString().trim()).toBe("v9.9.9");
});

test("不认识的命令给出用法，退出码 2", () => {
  const deck = tempDeck();
  bundleInto(join(deck, "skeleton"));
  const done = cli(deck, "nope");
  expect(done.exitCode).toBe(2);
  expect(done.stderr.toString()).toContain("用法");
});
