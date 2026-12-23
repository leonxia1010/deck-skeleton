import { plugin } from "bun";
import { afterAll } from "bun:test";
import { join } from "node:path";
import { Chrome } from "../src/deck/chrome.ts";
import { cleanUp } from "./harness.ts";

const TIMEOUT = 120_000;

if (!process.env.CHROME && Bun.which("ego-browser")) process.env.CHROME = join(import.meta.dir, "ego-chrome.ts");

const STILL = { features: [{ name: "prefers-reduced-motion", value: "reduce" }] };
const call = Chrome.prototype.call;
Chrome.prototype.call = async function (method, params = {}, session, seconds) {
  const media = method === "Emulation.setEmulatedMedia" && !("features" in params);
  const got = await call.call(this, method, media ? { ...params, ...STILL } : params, session, seconds);
  if (method === "Target.attachToTarget") await call.call(this, "Emulation.setEmulatedMedia", STILL, got.sessionId);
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

afterAll(cleanUp);
