import { plugin } from "bun";
import { afterAll } from "bun:test";
import { join } from "node:path";
import { Chrome } from "../src/deck/chrome.ts";
import { cleanUp, NO_OFFICE } from "./harness.ts";

const TIMEOUT = 120_000;

const RELAY = join(import.meta.dir, "ego-chrome.ts"),
  NO_BROWSER = "/usr/bin/false";

if (!process.env.CHROME) {
  process.env.CHROME = Bun.which("ego-browser") ? RELAY : NO_BROWSER;
  if (process.env.CHROME === NO_BROWSER)
    console.error(
      "没找到 ego-browser：这一轮不启动任何浏览器，要浏览器的测试会失败。要用别的浏览器，把环境变量 CHROME 指向它",
    );
}

process.env.SOFFICE ||= NO_OFFICE;

const STILL = { features: [{ name: "prefers-reduced-motion", value: "reduce" }] };
const call = Chrome.prototype.call;
Chrome.prototype.call = async function (method, params = {}, session, seconds) {
  const media = method === "Emulation.setEmulatedMedia" && !("features" in params);
  const got = await call.call(
    this,
    method,
    media ? { ...params, ...STILL } : params,
    session,
    seconds,
  );
  if (method === "Target.attachToTarget")
    await call.call(this, "Emulation.setEmulatedMedia", STILL, got.sessionId);
  return got;
};

plugin({
  name: "每个测试文件的默认超时",
  setup(build) {
    build.onLoad({ filter: /\.test\.ts$/ }, async ({ path }) => ({
      contents: `import { setDefaultTimeout as __deckTimeout } from "bun:test"; __deckTimeout(${TIMEOUT}); ${await Bun.file(path).text()}`,
      loader: "ts",
    }));
  },
});

afterAll(cleanUp, TIMEOUT);
