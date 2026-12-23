import { plugin } from "bun";
import { afterAll } from "bun:test";
import { join } from "node:path";
import { cleanUp } from "./harness.ts";

const TIMEOUT = 120_000;

if (!process.env.CHROME && Bun.which("ego-browser")) process.env.CHROME = join(import.meta.dir, "ego-chrome.ts");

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
