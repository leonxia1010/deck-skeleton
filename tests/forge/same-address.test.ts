import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, tempDir, until } from "../harness.ts";
import { Hands } from "./hands.ts";

let hands: Hands;
type Target = { targetId: string; type: string };

describe.skipIf(!hasChrome())("两份稿子先后开在同一个地址上（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  const makeDeck = (): string => {
    const dir = tempDir("forge-same-address-");
    copyDemo(dir);
    return dir;
  };
  async function open(
    dir: string,
    port: number,
    body: (port: number) => Promise<void>,
  ): Promise<number> {
    const service = new ForgeService(dir);
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    try {
      await hands.load(`http://127.0.0.1:${server.port}/`);
      await body(server.port!);
      return server.port!;
    } finally {
      await server.stop(true);
    }
  }
  const version = () => hands.run(`window.DECK.version()`);
  const windows = async (): Promise<Target[]> =>
    (await hands.chrome.call("Target.getTargets")).targetInfos.filter(
      (x: Target) => x.type === "page",
    );
  const forget = () =>
    hands.run(
      `Object.keys(localStorage).filter(k => /^deck-(version|notes):.*forge-same-address-/.test(k)).forEach(k => localStorage.removeItem(k))`,
    );

  test("第一份切到不带讲稿的版本、开着讲稿栏；第二份照自己的第一个版本打开，讲稿栏和讲者窗口都开得了；第一份回来还是原来那一版", async () => {
    const first = makeDeck(),
      second = makeDeck();
    const port = await open(first, 0, async () => {
      await hands.key("n");
      expect(await hands.ui.notesShown()).toBe(true);
      await hands.run(`window.DECK.setVersion('external')`);
      expect(await version()).toBe("external");
    });
    await open(second, port, async () => {
      expect([await version(), await hands.ui.notesShown()]).toEqual(["internal", false]);
      await hands.key("n");
      expect(await hands.ui.notesShown()).toBe(true);
      const before = new Set((await windows()).map(x => x.targetId));
      await hands.clickAt((await hands.ui.commandCentre("presenter-open")) as [number, number]);
      const { targetId } = await until("讲者窗口打开", async () =>
        (await windows()).find(x => !before.has(x.targetId)),
      );
      await hands.chrome.call("Target.closeTarget", { targetId });
    });
    await open(first, port, async () => {
      expect(await version()).toBe("external");
      await forget();
    });
  });
});
