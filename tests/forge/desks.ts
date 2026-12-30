import { expect } from "bun:test";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { type Done, spawn, tempDir, until } from "../harness.ts";
import { CLI, deckIn, files, PARCEL, put, run, sources, TITLE } from "./parcels.ts";
import { type Block, named, rewrite } from "./service.ts";

export const COVER = "pages/01-cover.forge",
  SUMMARY = "pages/02-summary.forge",
  STORES = "pages/03-stores.forge",
  SALES = "pages/04-sales.forge",
  NEXT = "pages/05-next.forge",
  LOGO = "assets/logo.svg",
  RECEIVED = "refs/deck-received/";
export const pic = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" id="${id}"/>`;

export type Ask = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<{ status: number; body: Block }>;

export async function served<T>(dir: string, job: (ask: Ask) => Promise<T>): Promise<T> {
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  try {
    return await job(async (method, path, body) => {
      const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
        method,
        ...(body === undefined
          ? {}
          : { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }),
      });
      return { status: res.status, body: (await res.json()) as Block };
    });
  } finally {
    void server.stop(true);
  }
}

export class Desk {
  private sent = 0;

  constructor(
    readonly dir: string,
    readonly name: string,
  ) {}

  text = (file: string) => readFileSync(join(this.dir, file), "utf8");
  json = (file: string): Block => JSON.parse(this.text(file));
  title = (page: string): string => named(this.json(page).zh.blocks, "title").tbox;
  pages = () => readdirSync(join(this.dir, "pages")).sort();
  sources = () => sources(this.dir);

  writes(page: string, words: string): void {
    rewrite(this.dir, page, raw => void (named(raw.zh.blocks, "title").tbox = words));
  }
  deck(change: (raw: Block) => void): void {
    rewrite(this.dir, "deck.forge", change);
  }
  config(change: (raw: Block) => void): void {
    rewrite(this.dir, "deck.json", change);
  }
  adds(file: string, title: string, more: Block = {}): void {
    const side = (words: string) => ({
      title: words,
      blocks: [{ id: "title", tbox: words, bbox: [56, 52, 800, 36], st: "@title" }],
    });
    put(
      this.dir,
      file,
      `${JSON.stringify({ ...more, zh: side(title), en: side("Extra") }, null, 2)}\n`,
    );
  }
  drops(...pages: string[]): void {
    for (const page of pages) rmSync(join(this.dir, page));
  }
  does(...args: string[]): Done {
    const done = run(this.dir, args);
    expect({ code: done.code, err: done.err }, args.join(" ")).toEqual({ code: 0, err: "" });
    return done;
  }
  back(to: Desk): string {
    const parcel = `${TITLE}-${this.name}改的.deck`,
      file = `${this.name}-${++this.sent}.deck`;
    this.does("pack", "--back", "--by", this.name);
    copyFileSync(join(this.dir, parcel), join(to.dir, file));
    return file;
  }
  list(parcel: string): string[] {
    return this.does("take", parcel)
      .out.split("\n")
      .filter(line => line.startsWith("  "))
      .map(line => line.trim().replace(/\s+/g, " "));
  }
  take(parcel: string, ...what: string[]): Done {
    return run(this.dir, ["take", parcel, ...what, "--by", this.name]);
  }
  takes(parcel: string, ...what: string[]): string {
    const done = this.take(parcel, ...what);
    expect({ code: done.code, err: done.err }, `take ${what.join(" ")}`).toEqual({
      code: 0,
      err: "",
    });
    return done.out.trimEnd();
  }
  kept(): Block {
    return {
      files: files(this.dir),
      refs: spawn(["git", "for-each-ref", "--format=%(refname) %(objectname)"], this.dir).out,
    };
  }
  refused(parcel: string, what: string[], sentence: string): void {
    const before = this.kept(),
      done = this.take(parcel, ...what);
    expect({ code: done.code, out: done.out, err: done.err }).toEqual({
      code: 1,
      out: "",
      err: `${sentence}\n`,
    });
    expect(this.kept(), `没收 ${what.join("、")}，文件、历史和存档都没动`).toEqual(before);
  }
  history(): Block[] {
    return existsSync(join(this.dir, "review", "changes.json"))
      ? this.json(join("review", "changes.json")).applied
      : [];
  }
  labels = () =>
    served(this.dir, async ask =>
      (await ask("GET", "/api/changes")).body.changes.map((c: Block) => c.label),
    );
  async undoes(id?: string): Promise<void> {
    const { status, body } = await served(this.dir, ask =>
      ask("POST", "/api/undo", ...(id === undefined ? [] : [{ id }])),
    );
    expect([status, body.error]).toEqual([200, undefined]);
  }
}

export const copied = (from: string): string => {
  const up = tempDir("forge-take-");
  expect(spawn(["cp", "-Rp", from, up], up).code).toBe(0);
  return join(up, basename(from));
};
export const twin = (desk: Desk) => new Desk(copied(desk.dir), desk.name);

export type Team = { li: Desk; wang: Desk; chen: Desk };
export function handedOut(prepare: (dir: string) => void = () => {}): Team {
  const li = new Desk(deckIn(tempDir("forge-take-"), prepare), "小李");
  li.does("pack", "--by", "小李");
  const up = tempDir("forge-take-"),
    opened = join(up, TITLE);
  const done = run(up, ["new", opened, "--from", join(li.dir, PARCEL)]);
  expect({ code: done.code, err: done.err }).toEqual({ code: 0, err: "" });
  return { li, wang: new Desk(opened, "小王"), chen: new Desk(copied(opened), "小陈") };
}
let plain: Team | undefined;
export const team = (): Team => {
  if (!plain || !existsSync(plain.li.dir)) plain = handedOut();
  return { li: twin(plain.li), wang: twin(plain.wang), chen: twin(plain.chen) };
};

export async function answered(li: Desk, ask: Ask, during: () => void): Promise<Block> {
  const msgs = [{ by: "", ts: "2026-12-28T07:00:00.000Z", text: "标题改短" }],
    { rev } = (await ask("GET", "/api/review")).body,
    marks = [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs }];
  const state = { v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } };
  await ask("PUT", "/api/review", { state, md: "# 批注\n", rev });
  const waits = Bun.spawn([process.execPath, CLI, "wait", "--by", "Codex", li.dir], {
    cwd: li.dir,
    stdout: "pipe",
  });
  try {
    await until(
      "AI 在等",
      async () => (await ask("GET", "/api/review")).body.ai.waiting.length > 0,
    );
    expect((await ask("POST", "/api/ask", { id: "m1", msgs })).status).toBe(200);
    await waits.exited;
  } finally {
    waits.kill();
  }
  during();
  const { id } = (await ask("GET", "/api/review")).body.ai.asks[0];
  li.does("reply", id, "改短了");
  return (await ask("GET", "/api/review")).body.ai.asks[0];
}
