#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, mkdirSync } from "node:fs";
import { createServer, type Socket } from "node:net";

type Call = { id: number; method: string; params: Record<string, any>; sessionId?: string };
type EgoPage = {
  targetId: string;
  goto(url: string): Promise<unknown>;
  close(): Promise<unknown>;
  cdp(method: string, params?: object, options?: { timeout: number }): Promise<any>;
  events(): Promise<{ method: string; params: unknown }[]>;
};
type EgoTask = {
  newPage(): Promise<EgoPage>;
  pages(): Promise<EgoPage[]>;
  finish(how: { keep: string[] }): Promise<unknown>;
};
declare function createTaskSpace(name: string, options: { profileId: string }): Promise<EgoTask>;

async function inEgo(port: number, name: string, profileId: string): Promise<void> {
  const net = await import("node:net");
  const task = await createTaskSpace(name, { profileId }),
    sessions = new Map<string, EgoPage>(),
    known = new Map<string, EgoPage>();
  const screens = new Map<EgoPage, { real: number; shown: number }>();
  const grantFullscreen = () => {
    let filling: Element | null = null;
    const turn = (to: Element | null) => {
      filling = to;
      queueMicrotask(() => document.dispatchEvent(new Event("fullscreenchange")));
      return Promise.resolve();
    };
    Object.defineProperty(Document.prototype, "fullscreenElement", {
      configurable: true,
      get: () => filling,
    });
    Element.prototype.requestFullscreen = function () {
      return turn(this);
    };
    Document.prototype.exitFullscreen = () => turn(null);
  };
  const socket = net.connect(port, "127.0.0.1");
  const send = (message: object) => socket.write(JSON.stringify(message) + "\n");
  let opened = 0,
    finished = false;
  const pageOf = async (targetId: string) => {
    const page = known.get(targetId) ?? (await task.pages()).find(p => p.targetId === targetId);
    if (!page) throw new Error(`没有这个标签页：${targetId}`);
    known.set(targetId, page);
    return page;
  };
  const forBrowser: Record<string, (params: Record<string, any>) => Promise<object>> = {
    "Target.createTarget": async ({ url }) => {
      const page = await task.newPage();
      known.set(page.targetId, page);
      if (url && url !== "about:blank") await page.goto(url);
      return { targetId: page.targetId };
    },
    "Target.attachToTarget": async ({ targetId }) => {
      const page = await pageOf(targetId),
        sessionId = `ego-${++opened}`;
      await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
      if (!screens.has(page)) {
        const real = (
          await page.cdp("Runtime.evaluate", {
            expression: "devicePixelRatio",
            returnByValue: true,
          })
        ).result.value;
        screens.set(page, { real, shown: real });
        await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
          source: `(${grantFullscreen})()`,
        });
        await page.cdp("Runtime.evaluate", { expression: `(${grantFullscreen})()` });
      }
      sessions.set(sessionId, page);
      return { sessionId };
    },
    "Target.getTargets": async () => ({
      targetInfos: (await task.pages()).map(p => ({ targetId: p.targetId, type: "page" })),
    }),
    "Target.closeTarget": async ({ targetId }) => {
      const page = await pageOf(targetId);
      for (const [sessionId, held] of sessions) if (held === page) sessions.delete(sessionId);
      known.delete(targetId);
      screens.delete(page);
      await page.close();
      return { success: true };
    },
    "Browser.close": async () => {
      finished = true;
      await task.finish({ keep: [] });
      return {};
    },
  };
  const relay = async () => {
    for (const [sessionId, page] of sessions)
      for (const event of await page.events().catch(() => []))
        send({ method: event.method, params: event.params, sessionId });
  };
  const onScreen = (page: EgoPage, method: string, params: Record<string, any>) => {
    const screen = screens.get(page)!;
    if (method === "Emulation.setDeviceMetricsOverride")
      screen.shown = params.deviceScaleFactor || screen.real;
    if (method === "Emulation.clearDeviceMetricsOverride") screen.shown = screen.real;
    if (method !== "Input.dispatchMouseEvent" || params.type !== "mouseWheel") return params;
    const scale = screen.shown / screen.real;
    return { ...params, deltaX: params.deltaX * scale, deltaY: params.deltaY * scale };
  };
  const shoot = async (page: EgoPage, params: Record<string, any>) => {
    let stuck: unknown;
    for (const timeout of [2000, 4000, 8000, 15000]) {
      await page.cdp("Page.startScreencast", {
        format: "jpeg",
        quality: 1,
        maxWidth: 16,
        maxHeight: 16,
        everyNthFrame: 1_000_000,
      });
      try {
        return await page.cdp("Page.captureScreenshot", params, { timeout });
      } catch (e) {
        if (!/timed out/.test(String((e as Error).message))) throw e;
        stuck = e;
      } finally {
        await page.cdp("Page.stopScreencast");
      }
    }
    throw stuck;
  };
  const inPage = (page: EgoPage, method: string, params: Record<string, any>) =>
    method === "Page.captureScreenshot"
      ? shoot(page, params)
      : page.cdp(method, onScreen(page, method, params));
  const answer = async ({ id, method, params, sessionId }: Call) => {
    try {
      const page = sessionId ? sessions.get(sessionId) : undefined;
      if (sessionId && !page) throw new Error(`没有这个会话：${sessionId}`);
      const result = page
        ? await inPage(page, method, params)
        : await (
            forBrowser[method] ?? (() => Promise.reject(new Error(`转接程序不认识 ${method}`)))
          )(params);
      await relay();
      send({ id, result });
    } catch (e) {
      send({ id, error: { message: e instanceof Error ? e.message : String(e) } });
    }
  };
  let queue = Promise.resolve(),
    rest = "";
  socket.on("data", chunk => {
    rest += chunk.toString("utf8");
    for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
      const call: Call = JSON.parse(rest.slice(0, end));
      rest = rest.slice(end + 1);
      queue = queue.then(() => answer(call));
    }
  });
  const timer = setInterval(() => (queue = queue.then(relay)), 40);
  await new Promise(resolve => socket.on("close", resolve));
  clearInterval(timer);
  await queue;
  if (!finished) await task.finish({ keep: [] });
}

const profile = process.argv
  .find(arg => arg.startsWith("--user-data-dir="))
  ?.slice("--user-data-dir=".length);
if (profile) mkdirSync(profile, { recursive: true });
const fromTest = createReadStream("", { fd: 3 }),
  toTest = createWriteStream("", { fd: 4 });
const early: string[] = [];
let agent: Socket | undefined,
  pending = Buffer.alloc(0);
fromTest.on("data", chunk => {
  pending = Buffer.concat([pending, chunk as Buffer]);
  for (let end = pending.indexOf(0); end >= 0; end = pending.indexOf(0)) {
    const line = pending.subarray(0, end).toString("utf8") + "\n";
    pending = pending.subarray(end + 1);
    if (agent) agent.write(line);
    else early.push(line);
  }
});
const leave = () => {
  agent?.end();
  server.close();
};
fromTest.on("close", leave);
fromTest.on("error", leave);
const server = createServer(socket => {
  agent = socket;
  for (const line of early.splice(0)) socket.write(line);
  let rest = "";
  socket.on("data", chunk => {
    rest += chunk.toString("utf8");
    for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
      toTest.write(rest.slice(0, end) + "\0");
      rest = rest.slice(end + 1);
    }
  });
  socket.on("close", () => process.exit(0));
});
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address() as { port: number };
  const ego = spawn("ego-browser", ["nodejs"], { stdio: ["pipe", "ignore", "inherit"] });
  ego.on("exit", code => code && process.exit(code));
  ego.stdin.end(
    `const inEgo = ${inEgo.toString()};\nawait inEgo(${port}, ${JSON.stringify(`deck-tests-${process.pid}-${Date.now()}`)}, ${JSON.stringify(process.env.EGO_PROFILE ?? "Default")});\n`,
  );
});
