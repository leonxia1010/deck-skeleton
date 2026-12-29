import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanUp, copyDemo, freePort, REPO, spawn, tempDir, until } from "../harness.ts";
import { Service } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");

describe("看存档时在系统临时目录里摆开的那一份", () => {
  const thens = (temp: string) => readdirSync(temp).filter(name => name.startsWith("deck-then-"));
  const setUp = () => {
    const root = tempDir("forge-left-"),
      dir = join(root, "deck"),
      temp = join(root, "t");
    copyDemo(dir);
    mkdirSync(temp);
    spawn(["git", "init", "-q"], dir);
    return { dir, temp };
  };
  async function looking(dir: string, temp: string, end: NodeJS.Signals): Promise<void> {
    const port = await freePort(),
      base = `http://127.0.0.1:${port}`;
    const server = Bun.spawn([process.execPath, CLI, "serve", dir, "--port", String(port)], {
      env: { ...process.env, TMPDIR: temp },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      await until(
        "服务起来",
        () =>
          fetch(`${base}/api/mtime`).then(
            () => true,
            () => false,
          ),
        30,
      );
      const { timeline } = (await (await fetch(`${base}/api/archives`)).json()) as {
        timeline: { id: string }[];
      };
      expect((await fetch(`${base}/api/archive/view?id=${timeline.at(-1)!.id}`)).status).toBe(200);
      expect(thens(temp).filter(name => !name.endsWith("inuse"))).toHaveLength(1);
    } finally {
      server.kill(end);
      await server.exited;
    }
  }

  test.each<[string, NodeJS.Signals]>([
    ["按 Ctrl+C", "SIGINT"],
    ["关掉终端窗口", "SIGHUP"],
    ["被系统叫停", "SIGTERM"],
  ])("%s 停掉服务：不留下", async (_, end) => {
    const { dir, temp } = setUp();
    await looking(dir, temp, end);
    expect(thens(temp)).toEqual([]);
  });

  test("服务被强行杀掉来不及收拾：下一次看存档时收掉；还开着的服务正在用的不动", async () => {
    const { dir, temp } = setUp();
    await looking(dir, temp, "SIGKILL");
    expect(thens(temp)).toHaveLength(1);
    mkdirSync(join(temp, `deck-then-${process.pid}-inuse`));
    await looking(dir, temp, "SIGINT");
    expect(thens(temp)).toEqual([`deck-then-${process.pid}-inuse`]);
  });

  test("测试里直接用的服务，收拾的时候也一起收掉", async () => {
    const had = new Set(thens(tmpdir()));
    const fresh = () => thens(tmpdir()).filter(name => !had.has(name));
    let dir = "";
    await Service.use(
      async deck => {
        dir = deck.dir;
        const { timeline } = (await deck.call("GET", "/api/archives")).body;
        expect((await fetch(`${deck.base}/api/archive/view?id=${timeline.at(-1).id}`)).status).toBe(
          200,
        );
        expect(fresh()).toHaveLength(1);
      },
      dir => void spawn(["git", "init", "-q"], dir),
    );
    cleanUp();
    expect([fresh(), existsSync(dir)]).toEqual([[], false]);
  });
});
