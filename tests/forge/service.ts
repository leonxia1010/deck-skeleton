import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { plainMessage } from "../../src/deck/error.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { copyDemo, spawn, tempDir } from "../harness.ts";

export const SUMMARY = "pages/02-summary.forge";
export const STORES = "pages/03-stores.forge";
export const DECK = "deck.forge";
export const LANGS = ["zh", "en"] as const;
export const MADE = /^b[a-z0-9]{6}$/;

export const sourcesIn = (html: string): Record<string, string> => ({
  ...(new Function(
    `return ${/window\.DECK\.web=((?:\(function[\s\S]*?\n\}\)\()?\{.*\}\)?);$/m.exec(html)?.[1] ?? "{}"}`,
  )() as Record<string, string>),
});

export type Block = Record<string, any>;
type Reply = { status: number; body: Record<string, any> };

export class Service {
  private constructor(
    readonly dir: string,
    private readonly server: { port?: number; stop: (now: boolean) => void },
  ) {}

  get base(): string {
    return `http://127.0.0.1:${this.server.port}`;
  }

  static async use(
    run: (deck: Service) => Promise<void>,
    prepare: (dir: string) => void = () => {},
    ip = "127.0.0.1",
    look?: (dir: string) => Promise<string[]>,
    lan = false,
  ): Promise<void> {
    const dir = tempDir("forge-ops-");
    copyDemo(dir);
    prepare(dir);
    const service = new ForgeService(dir, look);
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, ip, lan),
      error: e => new Response(plainMessage(e) ?? String(e), { status: 500 }),
    });
    try {
      await run(new Service(dir, server));
    } finally {
      void server.stop(true);
    }
  }

  async call(method: string, path: string, body?: unknown): Promise<Reply> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }

  post(path: string, body?: unknown): Promise<Reply> {
    return this.call("POST", path, body);
  }

  async rev(file: string): Promise<string> {
    return (await this.call("GET", "/api/edit")).body.revs[file];
  }

  async change(file: string, op: string, more: Record<string, unknown>): Promise<Reply> {
    return this.post("/api/edit", { file, rev: await this.rev(file), lang: "zh", op, ...more });
  }

  text(file: string): string {
    return readFileSync(join(this.dir, file), "utf8");
  }

  blocks(file: string, lang: string, layout?: string): Block[] {
    const raw = JSON.parse(this.text(file));
    return file === DECK
      ? (layout === undefined ? raw.master : raw.layouts[layout])[lang]
      : raw[lang].blocks;
  }

  block(file: string, lang: string, id: string, layout?: string): Block | undefined {
    return this.blocks(file, lang, layout).find(b => b.id === id);
  }

  outside(file: string, touch: (raw: Record<string, any>) => void): void {
    rewrite(this.dir, file, touch);
  }
}

export const ownRepo = (dir: string): void =>
  void spawn(["git", "init", "-q"], dir, { ...process.env, GIT_DEFAULT_HASH: "sha1" });

export function rewrite(
  dir: string,
  file: string,
  touch: (raw: Record<string, any>) => void,
): void {
  const path = join(dir, file),
    raw = JSON.parse(readFileSync(path, "utf8"));
  touch(raw);
  writeFileSync(path, JSON.stringify(raw, null, 2) + "\n");
}

export const idsOf = (blocks: Block[]): string[] =>
  blocks.flatMap(b => [b.id, ...idsOf(b.group ?? [])]);
export const named = (blocks: Block[], id: string): Block => blocks.find(b => b.id === id)!;
