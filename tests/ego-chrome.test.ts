import { afterAll, describe, expect, test } from "bun:test";
import { Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { cleanUp, hasChrome, tempDir } from "./harness.ts";

afterAll(cleanUp);

const SHOTS = 60,
  SECONDS = 4;

describe.skipIf(!hasChrome())("测试用的浏览器", () => {
  test("窗口最小化、页面不动，连着截图每一张都很快截到", async () => {
    const chrome = Chrome.open(tempDir("ego-chrome-hidden-"));
    try {
      const session = await openPage(chrome);
      await evaluate(chrome, session, `document.body.style.background = "rgb(200, 30, 40)"`);
      const { windowId } = await chrome.call("Browser.getWindowForTarget", {}, session);
      await chrome.call(
        "Browser.setWindowBounds",
        { windowId, bounds: { windowState: "minimized" } },
        session,
      );
      await Bun.sleep(1000);
      for (let shot = 1; shot <= SHOTS; shot++) {
        const from = Date.now(),
          answer = await chrome.call("Page.captureScreenshot", { format: "png" }, session).then(
            ({ data }) => (data ? "截到了" : "空图"),
            e => String(e.message),
          ),
          took = Date.now() - from;
        expect([shot, answer]).toEqual([shot, "截到了"]);
        expect(took).toBeLessThan(SECONDS * 1000);
      }
    } finally {
      await chrome.close();
    }
  });
});
