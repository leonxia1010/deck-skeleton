import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { BadRequest, DeckError, plainMessage } from "../deck/error.ts";
import { ForgeError } from "../pptx/schema.ts";
import { web } from "./build.ts";
import type { Deck, Json } from "./deck.ts";
import { cutOf } from "./flatten.ts";
import {
  type Kind,
  KINDS,
  type Made,
  type Order,
  type Packing,
  PARCELS,
  phrase,
  type Snapshot,
  type Told,
} from "./order.ts";
import { pack } from "./pack.ts";
import { pdf } from "./pdf.ts";
import { pptx } from "./pptx.ts";
import { reviewPage } from "./reviewpage.ts";
import { requireCut } from "./sent.ts";

type Ended =
  | { readonly state: "done"; readonly made: Made }
  | { readonly state: "failed"; readonly error: string };
type Job = {
  readonly kind: Kind;
  readonly at?: Snapshot;
  readonly since: number;
  readonly end: Ended | null;
};
type Cut = { readonly deck: Deck; readonly order: Order };
type Task = Cut | { readonly root: string; readonly packing: Packing };

const ENTRY = import.meta.path.endsWith(".ts") ? join(import.meta.dir, "cli.ts") : import.meta.path;
const quiet = () => {};

export const failure = (e: unknown): string | null =>
  e instanceof ForgeError ? `转 PPTX 出错：${e.message}` : plainMessage(e);

const fieldsOf = (body: Json) =>
  (typeof body === "object" && body !== null && !Array.isArray(body) ? body : {}) as Record<
    string,
    Json
  >;

export function askedAt(body: Json): string | undefined {
  const { at, kind } = fieldsOf(body);
  if (at !== undefined && typeof at !== "string")
    throw new BadRequest("at 要写存档的 id，不写就导出现在的样子");
  if (at !== undefined && kind === "review") throw new BadRequest("导出的是现在的样子，不写 at");
  return at;
}

export type Source = {
  readonly deck: Deck;
  readonly at?: Snapshot;
  readonly notes?: readonly string[];
};

export function orderIn({ deck, at }: Source, body: Json): Order {
  const { kind, version, lang, withNotes, by } = fieldsOf(body);
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind))
    throw new BadRequest(`kind 要是 ${Object.keys(KINDS).join("、")} 之一`);
  if (typeof version !== "string" || typeof lang !== "string" || typeof withNotes !== "boolean")
    throw new BadRequest("要写清 version、lang，withNotes 要写 true 或 false");
  if (kind === "pdf" && withNotes) throw new BadRequest("PDF 里不带讲稿");
  if (by !== undefined && typeof by !== "string")
    throw new BadRequest("by 要写成文字：导出的人叫什么");
  if (at) requireCut({ deck, at }, version, lang);
  if (!deck.langs.includes(lang)) throw new BadRequest(`这份稿子没有 ${lang} 这种语言`);
  cutOf(deck, { vid: version });
  return { kind: kind as Kind, version, lang, withNotes, ...(by === undefined ? {} : { by }) };
}

export function packingIn(body: Json): Packing | null {
  const { kind, by = "" } = fieldsOf(body);
  if (typeof kind !== "string" || !Object.hasOwn(PARCELS, kind)) return null;
  if (typeof by !== "string") throw new BadRequest("by 要写成文字：打包的人叫什么");
  if (askedAt(body) !== undefined) throw new BadRequest("打包的是现在的样子，不写 at");
  return { kind: kind as Packing["kind"], by };
}

async function packed(root: string, { kind, by }: Packing): Promise<Made> {
  const warnings: string[] = [],
    { file, told } = await pack(root, { by, back: kind === "changes" }, line =>
      warnings.push(line),
    );
  return { file, ours: null, warnings, told };
}

async function make({ deck, order }: Cut): Promise<Made> {
  const { kind, version, lang, withNotes, by = "" } = order;
  const view = cutOf(deck, { vid: version, withNotes });
  if (kind === "web") return web(deck, view, quiet);
  if (kind === "review") return reviewPage(deck, view, by, quiet);
  return (await (kind === "pptx" ? pptx : pdf)(deck, view, [lang], quiet))[0]!;
}

export async function answerExport(): Promise<void> {
  const task = workerData as Task;
  const ended: Ended = await (
    "packing" in task ? packed(task.root, task.packing) : make(task)
  ).then(
    made => ({ state: "done", made }),
    e => {
      const error = failure(e);
      if (error === null) console.error(e);
      return {
        state: "failed",
        error: error ?? `程序出错了：${e instanceof Error ? e.message : String(e)}`,
      };
    },
  );
  parentPort!.postMessage(ended);
}

const noted = (end: Ended, notes: readonly string[]): Ended =>
  end.state === "failed"
    ? end
    : { ...end, made: { ...end.made, warnings: [...notes, ...end.made.warnings] } };

function aside(task: Task): Promise<Ended> {
  const worker = new Worker(ENTRY, { workerData: task });
  return new Promise<Ended>(resolve => {
    worker.on("message", resolve);
    worker.on("error", e =>
      resolve({
        state: "failed",
        error: `程序出错了：${e instanceof Error ? e.message : String(e)}`,
      }),
    );
    worker.on("exit", () => resolve({ state: "failed", error: "转到一半停了，再转一次" }));
  }).finally(() => void worker.terminate());
}

export class Exporter {
  private job: Job | null = null;

  requireIdle(): void {
    if (this.job?.end === null)
      throw new DeckError(`${phrase("正在导出", this.job.kind)}，好了再导出下一份`);
  }

  start({ deck, at, notes = [] }: Source, order: Order, done = quiet): Told {
    return this.run({ kind: order.kind, ...(at && { at }) }, { deck, order }, notes, done);
  }

  pack(root: string, packing: Packing, done: () => void): Told {
    return this.run({ kind: packing.kind }, { root, packing }, [], done);
  }

  private run(
    asked: Pick<Job, "kind" | "at">,
    task: Task,
    notes: readonly string[],
    done: () => void,
  ): Told {
    this.requireIdle();
    const job: Job = { ...asked, since: Date.now(), end: null };
    this.job = job;
    void aside(task).then(end => {
      done();
      this.job = { ...job, end: noted(end, notes) };
    });
    return this.now();
  }

  now(): Told {
    if (!this.job) return { state: "idle" };
    const { since, end, ...asked } = this.job;
    if (end === null)
      return { state: "running", ...asked, seconds: Math.floor((Date.now() - since) / 1000) };
    return end.state === "failed"
      ? { ...end, ...asked }
      : { ...end.made, state: end.state, ...asked, name: basename(end.made.file) };
  }

  async reveal(): Promise<object> {
    const end = this.job?.end;
    if (end?.state !== "done") throw new DeckError("还没有导出好的文件");
    const { file } = end.made,
      name = basename(file);
    if (!existsSync(file)) throw new DeckError(`${name} 不在稿子目录里了，再导出一次`);
    if (
      (await Bun.spawn(["open", "-R", file], {
        env: process.env,
        stdout: "ignore",
        stderr: "ignore",
      }).exited) !== 0
    )
      throw new DeckError(`访达没打开。文件在 ${file}`);
    return { name };
  }
}
