import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

test.each([
  ["lint", "查手写的代码"],
  ["lint:types", "查没等结果就丢下的异步调用"],
  ["format:check", "查手写的代码排没排好"],
])("bun run %s %s，一处毛病都没有", script => {
  const done = Bun.spawnSync([process.execPath, "run", script], { cwd: root });
  expect([done.exitCode, done.stdout.toString()]).toEqual([0, ""]);
});
