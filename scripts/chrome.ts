import { pathToFileURL } from "node:url";
import { Chrome } from "../src/deck/chrome.ts";

type Shot = { lang: string; page: number; png: Buffer };

const STILL =
  "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}";

export type { Chrome };

export function openChrome(profile: string): Chrome {
  return Chrome.open(profile, ["--disable-gpu-rasterization"]);
}

async function evaluate(chrome: Chrome, sessionId: string, expression: string): Promise<any> {
  const r = await chrome.call(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (r.exceptionDetails) throw new Error(`页面里出错：${JSON.stringify(r.exceptionDetails)}`);
  return r.result.value;
}

async function steady(chrome: Chrome, sessionId: string): Promise<Buffer> {
  const shoot = async () =>
    Buffer.from(
      (await chrome.call("Page.captureScreenshot", { format: "png" }, sessionId)).data,
      "base64",
    );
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
  await chrome.call(
    "Emulation.setDeviceMetricsOverride",
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await chrome.call("Page.enable", {}, sessionId);
  await chrome.call("Page.navigate", { url: pathToFileURL(file).href }, sessionId);
  await chrome.wait("Page.loadEventFired", sessionId);
  await evaluate(
    chrome,
    sessionId,
    `(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(STILL)};document.head.appendChild(s)})()`,
  );
  const shots: Shot[] = [];
  for (const [k, lang] of langs.entries()) {
    const count: number = await evaluate(
      chrome,
      sessionId,
      `document.querySelectorAll('.slide:not(.old)[lang="${lang}"]').length`,
    );
    for (let page = 1; page <= count; page++) {
      await evaluate(
        chrome,
        sessionId,
        `(async()=>{location.hash=${JSON.stringify(`#${page}${k === 0 ? "" : "/" + lang}`)};` +
          `await new Promise(r=>setTimeout(r,50));await document.fonts.ready;` +
          `await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));` +
          `await Promise.all([...document.querySelectorAll('video')].filter(v=>v.checkVisibility()).map(v=>new Promise((r,j)=>{` +
          `v.pause();v.preload='auto';v.addEventListener('error',r,{once:true});setTimeout(()=>j(new Error('视频 10 秒没画出第一帧：'+v.currentSrc)),10000);` +
          `v.requestVideoFrameCallback(()=>r());v.currentTime=0})));` +
          `await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})()`,
      );
      shots.push({ lang, page, png: await steady(chrome, sessionId) });
    }
  }
  await chrome.call("Target.closeTarget", { targetId });
  return shots;
}
