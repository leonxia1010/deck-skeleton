import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { DeckError } from "./error.ts";

type Message = { id?: number; method?: string; sessionId?: string; result?: any; error?: { message?: string } };

const CHROMES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "~/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

const expandUser = (path: string) => path.replace(/^~(?=\/|$)/, homedir());
const running = new Set<ChildProcess>();

export function workDir(prefix: string): { path: string; close(keep: boolean): void } {
  const path = mkdtempSync(join(tmpdir(), prefix));
  const interrupted = () => {
    for (const proc of running) proc.kill("SIGKILL");
    rmSync(path, { recursive: true, force: true, maxRetries: 5 });
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  return {
    path,
    close(keep) {
      process.off("SIGINT", interrupted);
      process.off("SIGTERM", interrupted);
      if (!keep) rmSync(path, { recursive: true, force: true });
    },
  };
}

export function findChrome(): string {
  const named = ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].map(n => Bun.which(n));
  for (const p of [process.env.CHROME, ...CHROMES, ...named]) {
    if (!p) continue;
    const path = expandUser(p);
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  throw new DeckError("找不到 Chrome。装 Google Chrome，或用环境变量 CHROME 指向浏览器程序");
}

export class Chrome {
  private seq = 0;
  private readonly events: Message[] = [];
  private readonly inbox: Message[] = [];
  private pending = Buffer.alloc(0);
  private ended = false;
  private wake: (() => void) | undefined;

  private constructor(private readonly proc: ChildProcess, private readonly toChrome: Writable, private readonly fromChrome: Readable) {
    fromChrome.on("data", (chunk: Buffer) => {
      this.pending = Buffer.concat([this.pending, chunk]);
      for (let end = this.pending.indexOf(0); end >= 0; end = this.pending.indexOf(0)) {
        this.inbox.push(JSON.parse(this.pending.subarray(0, end).toString("utf8")));
        this.pending = this.pending.subarray(end + 1);
      }
      this.wake?.();
    });
    const gone = () => {
      this.ended = true;
      this.wake?.();
    };
    proc.on("error", gone);
    fromChrome.on("close", gone);
    fromChrome.on("error", gone);
    toChrome.on("error", gone);
  }

  static open(profile: string, more: string[] = []): Chrome {
    const proc = spawn(findChrome(), [
      "--headless", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
      "--disable-extensions", "--hide-scrollbars", "--mute-audio", "--force-color-profile=srgb", "--disable-background-networking",
      ...more, "about:blank",
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    running.add(proc);
    proc.once("exit", () => running.delete(proc));
    return new Chrome(proc, proc.stdio[3] as Writable, proc.stdio[4] as Readable);
  }

  private async read(seconds: number): Promise<Message> {
    while (!this.inbox.length) {
      if (this.ended) throw new DeckError("Chrome 意外退出了");
      const woke = await new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), seconds * 1000);
        this.wake = () => {
          clearTimeout(timer);
          resolve(true);
        };
      });
      this.wake = undefined;
      if (!woke) throw new DeckError("Chrome 没有回应");
    }
    return this.inbox.shift()!;
  }

  async call(method: string, params: object = {}, session?: string, seconds = 120): Promise<any> {
    const id = ++this.seq;
    this.toChrome.write(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }) + "\0");
    for (;;) {
      const m = await this.read(seconds);
      if (m.id === id) {
        if (m.error) throw new DeckError(`Chrome 报错（${method}）：${m.error.message}`);
        return m.result ?? {};
      }
      this.events.push(m);
    }
  }

  async wait(method: string, session: string, seconds = 120): Promise<Message> {
    const k = this.events.findIndex(m => m.method === method && m.sessionId === session);
    if (k >= 0) return this.events.splice(k, 1)[0]!;
    for (;;) {
      const m = await this.read(seconds);
      if (m.method === method && m.sessionId === session) return m;
      this.events.push(m);
    }
  }

  async close(): Promise<void> {
    try {
      await this.call("Browser.close", {}, undefined, 10);
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
    }
    const exited = this.proc.exitCode !== null || this.proc.signalCode !== null
      || await new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), 10_000);
        this.proc.once("exit", () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
    if (!exited) this.proc.kill("SIGKILL");
    this.toChrome.destroy();
    this.fromChrome.destroy();
  }
}

function quote(text: string): string {
  return [...Buffer.from(text, "utf8")].map(b => (/[A-Za-z0-9_.~\/-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : "%" + b.toString(16).toUpperCase().padStart(2, "0"))).join("");
}

export function asUri(path: string): string {
  return "file://" + quote(path);
}

export async function evaluate(chrome: Chrome, session: string, expression: string): Promise<any> {
  const r = await chrome.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new DeckError(`量页面的脚本出错：${d.exception?.description || d.text}`);
  }
  return r.result?.value;
}

export async function openPage(chrome: Chrome): Promise<string> {
  const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await chrome.call("Target.attachToTarget", { targetId, flatten: true });
  await chrome.call("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  await chrome.call("Page.enable", {}, sessionId);
  return sessionId;
}

export async function load(chrome: Chrome, session: string, page: string, lang: string, script: string): Promise<void> {
  await chrome.call("Page.navigate", { url: `${asUri(page)}?${quote(lang)}` }, session);
  await chrome.wait("Page.loadEventFired", session);
  await evaluate(chrome, session, script);
}

