import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { copyDemo, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const NAMED: Record<string, [code: string, vk: number, text?: string]> = {
  Enter: ["Enter", 13, "\r"],
  Escape: ["Escape", 27],
  Backspace: ["Backspace", 8],
  Delete: ["Delete", 46],
  Tab: ["Tab", 9],
  " ": ["Space", 32, " "],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  End: ["End", 35],
};
export const META = 4,
  SHIFT = 8;
export type Point = readonly [x: number, y: number];

export class Hands {
  private constructor(
    readonly chrome: Chrome,
    readonly session: string,
  ) {}

  static async open(): Promise<Hands> {
    const chrome = Chrome.open(tempDir("forge-hands-chrome-")),
      hands = new Hands(chrome, await openPage(chrome));
    await hands.size(1280, 900);
    return hands;
  }
  readonly run = (js: string) => evaluate(this.chrome, this.session, js);
  readonly ui = new Ui(this.run);
  close = () => this.chrome.close();
  size = (width: number, height: number) =>
    this.chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width, height, deviceScaleFactor: 1, mobile: false },
      this.session,
    );

  async key(key: string, modifiers = 0): Promise<void> {
    const [code, vk, text] = NAMED[key] ?? [
        `Key${key.toUpperCase()}`,
        key.toUpperCase().charCodeAt(0),
        key,
      ],
      typed = text !== undefined && !(modifiers & META);
    await this.chrome.call(
      "Input.dispatchKeyEvent",
      {
        type: typed ? "keyDown" : "rawKeyDown",
        key,
        code,
        windowsVirtualKeyCode: vk,
        modifiers,
        ...(typed ? { text } : {}),
      },
      this.session,
    );
    await this.chrome.call(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers },
      this.session,
    );
  }
  mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", [x, y]: Point, clickCount = 1) =>
    this.chrome.call(
      "Input.dispatchMouseEvent",
      { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount },
      this.session,
    );
  async clickAt(at: Point, times = 1): Promise<void> {
    for (let count = 1; count <= times; count++)
      for (const type of ["mousePressed", "mouseReleased"] as const)
        await this.mouse(type, at, count);
  }
  on = (css: string, fx = 0.5, fy = 0.5): Promise<Point> =>
    this.run(
      `(() => { const r = document.querySelector(${JSON.stringify(css)}).getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`,
    );
  at = (id: string, fx = 0.5, fy = 0.5): Promise<Point> =>
    this.run(
      `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="${id}"]').getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`,
    );
  click = async (css: string) => this.clickAt(await this.on(css));
  pick = async (id: string, fx = 0.5, fy = 0.5, times = 1) =>
    this.clickAt(await this.at(id, fx, fy), times);
  words = (id: string): Promise<string> =>
    this.run(
      `window.DECK.current().el.querySelector('.b[data-id="${id}"]').innerText.replace(/[\\u200b\\n]/g, "")`,
    );
  here = (): Promise<string> => this.run(`window.DECK.current().name`);
  lang = (): Promise<string> => this.run(`window.DECK.current().lang`);
  go = (page: string) =>
    this.run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
  unsaved = (): Promise<number> => this.run(`window.DECK.unsaved()`);
  settled = () => until("画完", () => this.run(`!window.DECK.ed.waiting()`));
  saved = () =>
    until("保存完", () => this.run(`!window.DECK.ed.waiting() && window.DECK.unsaved() === 0`));

  marked = () => this.run(`window.oldPage = true`);
  reloaded = (): Promise<boolean> =>
    this.run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload);
  async load(url: string): Promise<void> {
    await this.marked();
    await this.chrome.call("Page.navigate", { url }, this.session);
    await until("页面开好", this.reloaded, 40);
    await this.marked();
  }

  async withDeck(
    body: (
      dir: string,
      base: string,
      restart: () => Promise<void>,
      stop: () => Promise<void>,
    ) => Promise<void>,
    prep: (dir: string) => void = () => {},
  ): Promise<void> {
    const dir = tempDir("forge-hands-");
    copyDemo(dir);
    prep(dir);
    const serve = async (port: number) => {
      const service = new ForgeService(dir);
      await service.start();
      return Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch: req => service.handle(req, "127.0.0.1"),
      });
    };
    let server = await serve(0);
    const port = server.port!,
      base = `http://127.0.0.1:${port}/`,
      stop = () => server.stop(true),
      restart = async () => {
        await stop();
        server = await serve(port);
      };
    try {
      await this.load(base);
      await body(dir, base, restart, stop);
    } finally {
      await until("放弃改动", () =>
        this.run(`window.DECK.ed.discard().then(() => true)`).catch(() => false),
      );
      void server.stop(true);
    }
  }
}

export const read = (dir: string, page: string) =>
  JSON.parse(readFileSync(join(dir, "pages", `${page}.forge`), "utf8"));
export function outside(dir: string, page: string, touch: (raw: any) => void): void {
  const raw = read(dir, page);
  touch(raw);
  writeFileSync(join(dir, "pages", `${page}.forge`), JSON.stringify(raw, null, 2) + "\n");
}
export const blockIn = (blocks: any[], id: string): any =>
  blocks.map(b => (b.id === id ? b : b.group ? blockIn(b.group, id) : null)).find(Boolean) ?? null;
export const block = (dir: string, page: string, id: string, lang = "zh") =>
  blockIn(read(dir, page)[lang].blocks, id);
