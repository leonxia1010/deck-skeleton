import { plugin } from "bun";
import { afterAll } from "bun:test";
import { cleanUp } from "./harness.ts";

const TIMEOUT = 120_000;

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
