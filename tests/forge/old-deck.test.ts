import { afterAll, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, spawn } from "../harness.ts";
import { CLI, DRAWN, drawn, expected, oldDeck } from "./old-deck.ts";

afterAll(cleanUp);

const sources = (dir: string) =>
  Object.fromEntries(
    ["deck.forge", "deck.json", "pages", "assets"]
      .flatMap(name =>
        statSync(join(dir, name)).isDirectory()
          ? readdirSync(join(dir, name)).map(file => join(name, file))
          : [name],
      )
      .map(file => [file, readFileSync(join(dir, file), "utf8")]),
  );

test("0.22.0 建的稿子升级后，源文件一个字节不变，网页和 PPTX 每一页都和升级前一样（有意改了画法，跑 bun tests/forge/old-deck.ts 重存，看 git diff 里是不是只有想改的）", () => {
  const dir = oldDeck(),
    before = sources(dir),
    done = spawn([process.execPath, CLI, "upgrade", dir], dir);
  expect([done.code, done.err, done.out.includes("骨架 0.22.0 → ")]).toEqual([0, "", true]);
  expect(sources(dir)).toEqual(before);
  const now = drawn(dir);
  for (const name of DRAWN) expect(now[name]).toBe(expected(name));
});
