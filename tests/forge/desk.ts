import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { copyDemo, tempDir, until } from "../harness.ts";
import { rewrite } from "./service.ts";
import { editing, midReload, Ui } from "./ui.ts";

type Block = Record<string, any>;
export const META = 4,
  SHIFT = 8;
const CODES: Record<string, number> = {
  Escape: 27,
  Enter: 13,
  Backspace: 8,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
};
const js = (value: unknown) => JSON.stringify(value);

export class Tab {
  readonly ui: Ui;
  constructor(
    private readonly chrome: Chrome,
    private readonly session: string,
  ) {
    this.ui = new Ui(this.run);
  }
  static async open(chrome: Chrome): Promise<Tab> {
    const session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
    return new Tab(chrome, session);
  }

  run = (code: string): Promise<any> => evaluate(this.chrome, this.session, code);
  async visit(url: string): Promise<void> {
    await this.run(`window.oldPage = true`);
    await this.chrome.call("Page.navigate", { url }, this.session);
    await this.loaded();
  }
  loaded = () =>
    until("页面开好", () =>
      this.run(
        `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
      ).catch(midReload),
    );
  settled = () => until("画完", () => this.run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
  go = (page: string) =>
    this.run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === ${js(page)}))`);
  speak = (lang: string) => this.run(`window.DECK.show(window.DECK.current().index, ${js(lang)})`);
  pick = (...ids: string[]) =>
    this.run(
      `window.DECK.shell.select([${ids.map(id => `window.DECK.current().el.querySelector('.b[data-id="${id}"]:not([data-master])')`)}])`,
    );
  unsaved = () => this.run(`window.DECK.unsaved()`) as Promise<number>;
  undo = () => this.run(`window.DECK.ed.undo()`);
  redo = () => this.run(`window.DECK.ed.redo()`);

  async press(k: string, modifiers = 0): Promise<void> {
    for (const type of ["rawKeyDown", "keyUp"])
      await this.chrome.call(
        "Input.dispatchKeyEvent",
        {
          type,
          key: k,
          code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
          windowsVirtualKeyCode: CODES[k] ?? k.toUpperCase().charCodeAt(0),
          modifiers,
        },
        this.session,
      );
  }
  async enter(composing = false): Promise<void> {
    for (const type of composing ? ["rawKeyDown", "keyUp"] : ["keyDown", "keyUp"])
      await this.chrome.call(
        "Input.dispatchKeyEvent",
        {
          type,
          key: composing ? "Process" : "Enter",
          code: "Enter",
          windowsVirtualKeyCode: composing ? 229 : 13,
          ...(type === "keyDown" ? { text: "\r" } : {}),
        },
        this.session,
      );
  }
  async key(k: string, modifiers = 0): Promise<void> {
    await this.press(k, modifiers);
    await this.settled();
  }
  async retype(page: string, id: string, text: string): Promise<void> {
    await this.go(page);
    await this.run(
      `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="${id}"]:not([data-master]) > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${js(text)}); window.DECK.ed.commit(); })()`,
    );
  }
  async nudge(page: string, id: string): Promise<void> {
    await this.go(page);
    await this.pick(id);
    await this.key("ArrowRight");
  }
  copy = () =>
    this.run(
      `(window.clip = new DataTransfer(), document.body.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: window.clip })), window.clip.getData('application/x-deck-forge'))`,
    ) as Promise<string>;
  hold = (copied: string) =>
    this.run(
      `(() => { window.clip = new DataTransfer(); window.clip.setData('application/x-deck-forge', ${js(copied)}); })()`,
    );
  holdPicture = (name: string, base64: string, kind = "image/png") =>
    this.run(
      `(() => { window.clip = new DataTransfer(); window.clip.items.add(new File([Uint8Array.from(atob(${js(base64)}), c => c.charCodeAt(0))], ${js(name)}, { type: ${js(kind)} })); })()`,
    );
  paste = () =>
    this.run(
      `void document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: window.clip }))`,
    );
  words = (page: string, id: string, lang = "zh") =>
    this.run(
      `document.querySelector('#stage .slide[data-page="${page}"][lang="${lang}"] .b[data-id="${id}"]:not([data-master])').textContent`,
    ) as Promise<string>;
  frame = (page: string, id: string, lang = "zh") =>
    this.run(
      `(() => { const { left, top, width, height } = document.querySelector('#stage .slide[data-page="${page}"][lang="${lang}"] .b[data-id="${id}"]:not([data-master])').style; return [left, top, width, height].map(v => parseFloat(v) / 2); })()`,
    ) as Promise<number[]>;
  dropOn = (id: string) =>
    this.run(
      `(() => { const block = window.DECK.current().el.querySelector('.b[data-id="${id}"]'), { left, top, width, height } = block.getBoundingClientRect(); block.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.clip, clientX: left + width / 2, clientY: top + height / 2 })); })()`,
    );
  save = () => this.run(`void window.DECK.ed.save()`);
  saved = () =>
    until("保存完", () => this.run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));

  on = (page: string, lang = "zh") =>
    this.run(
      `[...document.querySelector('#stage .slide[data-page="${page}"][lang="${lang}"]').querySelectorAll(':scope > .b[data-id]:not([data-master])')].map(n => n.dataset.id)`,
    ) as Promise<string[]>;
  pictures = (page: string, lang = "zh") =>
    this.run(
      `Promise.all([...document.querySelector('#stage .slide[data-page="${page}"][lang="${lang}"]').querySelectorAll('.b[data-id] img')].map(n => (n.getAttribute('src') ? n.decode().then(() => n.naturalWidth, () => 0) : 0)))`,
    ) as Promise<number[]>;
}

type Gate = {
  readonly path: string;
  readonly when: "before" | "after";
  readonly open: Promise<void>;
};
export class Desk {
  private readonly gates = new Set<Gate>();
  private readonly came: string[] = [];
  private constructor(
    readonly dir: string,
    private readonly service: ForgeService,
    private readonly server: { port?: number; stop: (now: boolean) => void },
  ) {}

  static async use(
    run: (desk: Desk) => Promise<void>,
    prepare: (dir: string) => void = () => {},
  ): Promise<void> {
    const dir = tempDir("forge-desk-");
    copyDemo(dir);
    prepare(dir);
    const service = new ForgeService(dir);
    await service.start();
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: req => desk.answer(req),
      }),
      desk = new Desk(dir, service, server);
    try {
      await run(desk);
    } finally {
      desk.gates.clear();
      void server.stop(true);
    }
  }
  private async answer(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url),
      wait = async (when: Gate["when"]) => {
        for (const gate of this.gates)
          if (gate.path === pathname && gate.when === when) await gate.open;
      };
    this.came.push(pathname);
    await wait("before");
    const res = await this.service.handle(req, "127.0.0.1");
    await wait("after");
    return res;
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}/`;
  }
  shut(path: string, when: Gate["when"] = "before"): () => void {
    let go!: () => void;
    const gate: Gate = { path, when, open: new Promise(done => (go = done)) };
    this.gates.add(gate);
    return () => {
      this.gates.delete(gate);
      go();
    };
  }
  times = (path: string): number => this.came.filter(one => one === path).length;
  async post(path: string, body: unknown): Promise<{ status: number; body: Block }> {
    const res = await this.service.handle(
      new Request(`http://127.0.0.1/api/${path}`, {
        method: "POST",
        headers: { host: "127.0.0.1" },
        body: js(body),
      }),
      "127.0.0.1",
    );
    return { status: res.status, body: (await res.json()) as Block };
  }
  pages = () => readdirSync(join(this.dir, "pages")).sort();
  file = (page: string) => this.pages().find(name => name.replace(/^\d+-|\.forge$/g, "") === page)!;
  raw = (page: string): Block =>
    JSON.parse(
      readFileSync(
        join(this.dir, page === "deck" ? "deck.forge" : join("pages", this.file(page))),
        "utf8",
      ),
    );
  blocks = (page: string, lang = "zh"): Block[] => this.raw(page)[lang].blocks;
  words = (page: string, id: string, lang = "zh") =>
    this.blocks(page, lang).find(b => b.id === id)?.tbox;
  outside = (page: string, touch: (raw: Block) => void): void =>
    rewrite(this.dir, join("pages", this.file(page)), touch);
  outsideWords = (page: string, id: string, words: string, lang = "zh"): void =>
    this.outside(page, raw => (raw[lang].blocks.find((b: Block) => b.id === id).tbox = words));
}
