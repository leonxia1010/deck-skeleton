import { asUri, Chrome, evaluate, openPage } from "../../deck/chrome.ts";
import { type Picture, readPng } from "../png.ts";
import { EARLY, IN_PAGE, type Pressed } from "./inpage.ts";

const WHOLE = { x: 0, y: 0, width: 1920, height: 1080 };
export const AWAY = [-10, -10] as const;

export class Eye {
  private constructor(
    readonly chrome: Chrome,
    readonly id: string,
  ) {}

  static async open(chrome: Chrome): Promise<Eye> {
    const id = await openPage(chrome);
    await chrome.call("Page.addScriptToEvaluateOnNewDocument", { source: EARLY }, id);
    await chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
      id,
    );
    return new Eye(chrome, id);
  }

  async go(file: string): Promise<void> {
    await this.chrome.call("Page.bringToFront", {}, this.id);
    await this.chrome.call("Page.navigate", { url: asUri(file) }, this.id);
    await this.chrome.wait("Page.loadEventFired", this.id);
    await this.ask(IN_PAGE);
  }

  ask<T>(expression: string): Promise<T> {
    return evaluate(this.chrome, this.id, expression) as Promise<T>;
  }

  async show(page: number, lang: string, presses: readonly boolean[] = []): Promise<boolean> {
    await this.chrome.call("Page.bringToFront", {}, this.id);
    await this.point(...AWAY);
    return this.ask(
      `forgeOld.show(${JSON.stringify(`#${page + 1}/${lang}`)},${JSON.stringify(presses)})`,
    );
  }

  press(slow: boolean | null): Promise<Pressed> {
    return this.ask(`forgeOld.press(${slow})`);
  }

  async png(): Promise<Uint8Array> {
    const ratio = await this.ask<number>("devicePixelRatio"),
      { data } = await this.chrome.call(
        "Page.captureScreenshot",
        { format: "png", clip: { ...WHOLE, scale: 1 / ratio } },
        this.id,
      );
    return Buffer.from(data, "base64");
  }

  async shoot(): Promise<Picture> {
    return readPng(await this.png());
  }

  async point(x: number, y: number): Promise<void> {
    await this.chrome.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, this.id);
  }
}
