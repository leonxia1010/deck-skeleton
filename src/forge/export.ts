import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { BadRequest, DeckError, plainMessage } from "../deck/error.ts";
import { ForgeError } from "../pptx/schema.ts";
import { web } from "./build.ts";
import type { Deck, Json } from "./deck.ts";
import { cutOf } from "./flatten.ts";
import { pdf } from "./pdf.ts";
import { pptx } from "./pptx.ts";

export const KINDS = { pptx: "PPTX", pdf: "PDF", web: "网页" } as const;
export type Kind = keyof typeof KINDS;
export type Order = { readonly kind: Kind; readonly version: string; readonly lang: string; readonly withNotes: boolean };
export type Made = { readonly file: string; readonly ours: string | null; readonly warnings: readonly string[] };
type Ended = { readonly state: "done"; readonly made: Made } | { readonly state: "failed"; readonly error: string };
type Job = { readonly kind: Kind; readonly since: number; readonly end: Ended | null };
type Task = { readonly deck: Deck; readonly order: Order };

const ENTRY = import.meta.path.endsWith(".ts") ? join(import.meta.dir, "cli.ts") : import.meta.path;
const quiet = () => {};

export const failure = (e: unknown): string | null => (e instanceof ForgeError ? `转 PPTX 出错：${e.message}` : plainMessage(e));

export function orderIn(deck: Deck, body: Json): Order {
  const { kind, version, lang, withNotes } = (typeof body === "object" && body !== null && !Array.isArray(body) ? body : {}) as Record<string, Json>;
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind)) throw new BadRequest(`kind 要是 ${Object.keys(KINDS).join("、")} 之一`);
  if (typeof version !== "string" || typeof lang !== "string" || typeof withNotes !== "boolean") throw new BadRequest("要写清 version、lang，withNotes 要写 true 或 false");
  if (kind === "pdf" && withNotes) throw new BadRequest("PDF 里不带讲稿");
  if (!deck.langs.includes(lang)) throw new BadRequest(`这份稿子没有 ${lang} 这种语言`);
  cutOf(deck, { vid: version });
  return { kind: kind as Kind, version, lang, withNotes };
}

async function make({ deck, order: { kind, version, lang, withNotes } }: Task): Promise<Made> {
  const view = cutOf(deck, { vid: version, withNotes });
  if (kind === "web") return web(deck, view, quiet);
  return (await (kind === "pptx" ? pptx : pdf)(deck, view, [lang], quiet))[0]!;
}

export async function answerExport(): Promise<void> {
  const ended: Ended = await make(workerData as Task).then(made => ({ state: "done", made }), e => {
    const error = failure(e);
    if (error === null) console.error(e);
    return { state: "failed", error: error ?? `程序出错了：${e instanceof Error ? e.message : String(e)}` };
  });
  parentPort!.postMessage(ended);
}

function aside(task: Task): Promise<Ended> {
  const worker = new Worker(ENTRY, { workerData: task });
  return new Promise<Ended>(resolve => {
    worker.on("message", resolve);
    worker.on("error", e => resolve({ state: "failed", error: `程序出错了：${e instanceof Error ? e.message : String(e)}` }));
    worker.on("exit", () => resolve({ state: "failed", error: "转到一半停了，再转一次" }));
  }).finally(() => void worker.terminate());
}

export class Exporter {
  private job: Job | null = null;

  start(deck: Deck, order: Order): object {
    if (this.job?.end === null) throw new DeckError(`正在导出 ${KINDS[this.job.kind]}，好了再导出下一份`);
    const job: Job = { kind: order.kind, since: Date.now(), end: null };
    this.job = job;
    void aside({ deck, order }).then(end => (this.job = { ...job, end }));
    return this.now();
  }

  now(): object {
    if (!this.job) return { state: "idle" };
    const { kind, since, end } = this.job;
    if (end === null) return { state: "running", kind, seconds: Math.floor((Date.now() - since) / 1000) };
    return end.state === "failed" ? { ...end, kind } : { ...end.made, state: end.state, kind, name: basename(end.made.file) };
  }

  async reveal(): Promise<object> {
    const end = this.job?.end;
    if (end?.state !== "done") throw new DeckError("还没有导出好的文件");
    const { file } = end.made, name = basename(file);
    if (!existsSync(file)) throw new DeckError(`${name} 不在稿子目录里了，再导出一次`);
    if ((await Bun.spawn(["open", "-R", file], { env: process.env, stdout: "ignore", stderr: "ignore" }).exited) !== 0) throw new DeckError(`访达没打开。文件在 ${file}`);
    return { name };
  }
}
