import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, copyDemo, REPO, spawn, tempDir } from "../harness.ts";
import { rewrite } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  NEXT = "pages/05-next.forge";

afterAll(cleanUp);

function demo(touch: (dir: string) => void = () => {}): string {
  const dir = join(tempDir("forge-untrusted-"), "in", "deck");
  copyDemo(dir);
  touch(dir);
  return dir;
}
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);

describe("查一页自己的脚本时，脚本里的东西一样也不跑", () => {
  const JS = "assets/web/x.js",
    named = (how: string) => `import { writeFileSync } from "node:fs" ${how} { type: "macro" };`;
  test.each([
    ["写在最前面", (args: string) => `${named("with")}\nwriteFileSync${args};`],
    ["写在最后面", (args: string) => `const a = 1;\nwriteFileSync${args};\n${named("with")}`],
    ["旧写法 assert", (args: string) => `${named("assert")}\nwriteFileSync${args};`],
    [
      "整个模块引进来",
      (args: string) =>
        `import * as fs from "node:fs" with { type: "macro" };\nfs.writeFileSync${args};`,
    ],
    [
      "换了名字",
      (args: string) =>
        `import { writeFileSync as w } from "node:fs" with { type: "macro" };\nw${args};`,
    ],
    [
      "老式的 macro: 前缀",
      (args: string) => `import { writeFileSync } from "macro:node:fs";\nwriteFileSync${args};`,
    ],
    [
      "写在一个没人调用的函数里",
      (args: string) => `${named("with")}\nfunction never() {\n  writeFileSync${args};\n}`,
    ],
    [
      "不留空格",
      (args: string) => `import{writeFileSync}from"node:fs"with{type:"macro"};writeFileSync${args}`,
    ],
  ])("带着让 Bun 在读脚本时就执行的 import，%s：build 停下，没跑过", (_, script) => {
    const ran = join(tempDir("forge-ran-"), "跑了"),
      dir = demo(at => {
        mkdirSync(join(at, "assets", "web"), { recursive: true });
        writeFileSync(join(at, JS), script(`(${JSON.stringify(ran)}, "x")`));
        rewrite(at, NEXT, raw => void (raw.web = { js: JS }));
      });
    const done = cli(dir, "build");
    expect([done.code, existsSync(ran)]).toEqual([1, false]);
    expect(done.err).toContain(`${JS} 里不能写 import、export`);
  });

  test("脚本里写 require(…)：也算 import，build 停下", () => {
    const dir = demo(at => {
      mkdirSync(join(at, "assets", "web"), { recursive: true });
      writeFileSync(join(at, JS), 'const fs = require("node:fs");\nfs.existsSync(".");\n');
      rewrite(at, NEXT, raw => void (raw.web = { js: JS }));
    });
    const done = cli(dir, "build");
    expect(done.code).toBe(1);
    expect(done.err).toContain(`${JS} 里不能写 import、export`);
  });
});
