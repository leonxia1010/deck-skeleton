import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
type Shot = { lang: string; page: number; png: Buffer };

const CHROMES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
];

const STILL = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}";

export function findChrome(): string {
  const named = ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].map(n => Bun.which(n));
  const found = [process.env.CHROME, ...CHROMES, ...named].find(p => !!p && existsSync(p) && statSync(p).isFile());
  if (!found) throw new Error("本机找不到 Chrome");
  return found;
}

export class Chrome {
  private seq = 0;
  private readonly waiting = new Map<number, Pending>();
  private readonly events: { method: string; sessionId?: string }[] = [];

  private constructor(private readonly proc: Bun.Subprocess, private readonly ws: WebSocket) {
    ws.addEventListener("message", e => {
      const msg = JSON.parse(String(e.data));
      if (msg.id === undefined) {
        this.events.push({ method: msg.method, sessionId: msg.sessionId });
        return;
      }
      const p = this.waiting.get(msg.id);
      this.waiting.delete(msg.id);
      if (msg.error) p?.reject(new Error(`Chrome：${JSON.stringify(msg.error)}`));
      else p?.resolve(msg.result);
    });
  }

  static async open(profile: string): Promise<Chrome> {
    mkdirSync(profile, { recursive: true });
    const proc = Bun.spawn([findChrome(), "--headless", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
      "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--mute-audio", "--force-color-profile=srgb",
      "--disable-background-networking", "--disable-gpu-rasterization", "about:blank"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    const portFile = join(profile, "DevToolsActivePort");
    const deadline = Date.now() + 20_000;
    while (!existsSync(portFile) || readFileSync(portFile, "utf8").split("\n").length < 2) {
      if (Date.now() > deadline || proc.exitCode !== null) {
        proc.kill("SIGKILL");
        throw new Error("Chrome 20 秒没起来");
      }
      await Bun.sleep(50);
    }
    const [port, path] = readFileSync(portFile, "utf8").split("\n");
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", () => reject(new Error("连不上 Chrome")), { once: true });
    });
    return new Chrome(proc, ws);
  }

  call(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  async until(method: string, sessionId: string, seconds = 60): Promise<void> {
    const deadline = Date.now() + seconds * 1000;
    for (;;) {
      const k = this.events.findIndex(e => e.method === method && e.sessionId === sessionId);
      if (k >= 0) {
        this.events.splice(0, k + 1);
        return;
      }
      if (Date.now() > deadline) throw new Error(`Chrome 等 ${method} 超过 ${seconds} 秒`);
      await Bun.sleep(20);
    }
  }

  async evaluate(sessionId: string, expression: string): Promise<any> {
    const r = await this.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(`页面里出错：${JSON.stringify(r.exceptionDetails)}`);
    return r.result.value;
  }

  async close(): Promise<void> {
    this.ws.close();
    this.proc.kill("SIGTERM");
    const ended = await Promise.race([this.proc.exited.then(() => true), Bun.sleep(5_000).then(() => false)]);
    if (!ended) {
      this.proc.kill("SIGKILL");
      await this.proc.exited;
    }
  }
}

async function steady(chrome: Chrome, sessionId: string): Promise<Buffer> {
  const shoot = async () => Buffer.from((await chrome.call("Page.captureScreenshot", { format: "png" }, sessionId)).data, "base64");
  let last = await shoot();
  for (let k = 0; k < 20; k++) {
    await Bun.sleep(150);
    const now = await shoot();
    if (now.equals(last)) return now;
    last = now;
  }
  throw new Error("截图 3 秒还没稳定下来");
}

export async function screenshots(chrome: Chrome, file: string, langs: string[]): Promise<Shot[]> {
  const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await chrome.call("Target.attachToTarget", { targetId, flatten: true });
  await chrome.call("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  await chrome.call("Page.enable", {}, sessionId);
  await chrome.call("Page.navigate", { url: pathToFileURL(file).href }, sessionId);
  await chrome.until("Page.loadEventFired", sessionId);
  await chrome.evaluate(sessionId, `(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(STILL)};document.head.appendChild(s)})()`);
  const shots: Shot[] = [];
  for (const [k, lang] of langs.entries()) {
    const count: number = await chrome.evaluate(sessionId, `document.querySelectorAll('.slide:not(.old)[lang="${lang}"]').length`);
    for (let page = 1; page <= count; page++) {
      await chrome.evaluate(sessionId, `(async()=>{location.hash=${JSON.stringify(`#${page}${k === 0 ? "" : "/" + lang}`)};`
        + `await new Promise(r=>setTimeout(r,50));await document.fonts.ready;`
        + `await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));`
        + `await Promise.all([...document.querySelectorAll('video')].filter(v=>v.checkVisibility()).map(v=>new Promise((r,j)=>{`
        + `v.pause();v.preload='auto';v.addEventListener('error',r,{once:true});setTimeout(()=>j(new Error('视频 10 秒没画出第一帧：'+v.currentSrc)),10000);`
        + `v.requestVideoFrameCallback(()=>r());v.currentTime=0})));`
        + `await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})()`);
      shots.push({ lang, page, png: await steady(chrome, sessionId) });
    }
  }
  await chrome.call("Target.closeTarget", { targetId });
  return shots;
}
