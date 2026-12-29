import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

test("bun run lint 查手写的代码，一处毛病都没有", () => {
  const done = Bun.spawnSync([process.execPath, "run", "lint"], { cwd: root });
  expect([done.exitCode, done.stdout.toString()]).toEqual([0, ""]);
});
