import type { View } from "../asks.ts";
import { redraw } from "./comments.ts";
import { applied, dirty, hold, known, landOn, layPages, local, ops, reload, save, sending, served, settle } from "./doc.js";
import { get, post, who } from "./dom.js";
import { openMenu, type Spot } from "./menu.ts";
import { say } from "./notice.ts";
import type { Thread } from "./place.ts";
import { commit, cur } from "./text.js";
import { ai, changed, closed, flush, forAi, handed, msgs } from "./threads.js";

type Waiter = { readonly id: string; readonly by: string; readonly since: string };
type Reply = { readonly code: number; readonly body: Record<string, any> };
export type Turn = { readonly is: "held" } | { readonly is: "handing" } | { readonly is: "waiting" | "taken" | "done" | "failed"; readonly ask: View; readonly stuck: boolean };

export const CALL = "守着网页改这份稿子：在稿子目录里跑 bun skeleton/cli.js wait --by 你的名字，按它打印的那句话改，改完用它给的命令回话，再接着等。";
const QUIET = 2 * 60_000;
const STOPPED = "本地服务停了，起来以后再点一次";
const handing = new Set<string>();
const undoings = new Map<string, string>();

export const canAsk = () => served && local;
export const waiters = () => ai.waiting as readonly Waiter[];
export const asksOf = (thread: Thread) => (ai.asks as readonly View[]).filter(ask => ask.thread === thread.id);

function stuck(ask: View): boolean {
  if (ask.state === "taken") return Date.now() - Date.parse(ask.taken!) > QUIET;
  return ask.state === "waiting" && ask.to !== null && waiters().length > 0 && !waiters().some(waiter => waiter.by === ask.to!.by);
}
export function turnOf(thread: Thread): Turn | null {
  if (!forAi(thread)) return null;
  if (handing.has(thread.id)) return { is: "handing" };
  const ask = asksOf(thread).at(-1);
  if (closed(thread) && ask?.state !== "done") return null;
  if (ask && thread.msgs.length <= ask.msgs) return { is: ask.state, ask, stuck: stuck(ask) };
  return msgs(thread).at(-1)?.mine ? { is: "held" } : null;
}
export const atWork = () => [...new Set((ai.asks as readonly View[]).filter(ask => ask.state === "taken" && !stuck(ask)).map(ask => ask.by!))];
export const stuckNow = () => (ai.asks as readonly View[]).filter(stuck).map(ask => ask.id).join();

export function pickWaiter(at: Spot, run: (to?: string) => void): void {
  const all = waiters();
  if (all.length < 2) return run();
  if (at instanceof HTMLElement) at.focus();
  openMenu(at, [{ title: "交给谁" }, ...all.map(({ id, by }) => ({ label: by, run: () => run(id) }))]);
}

export async function handOver(thread: Thread, to?: string, again?: true): Promise<boolean> {
  if (!thread.msgs.length || handing.has(thread.id)) return false;
  handing.add(thread.id);
  redraw();
  const failed = (await flush()) ? await given(thread, to, again) : STOPPED;
  handing.delete(thread.id);
  redraw();
  changed();
  if (failed) say(failed);
  return !failed;
}
async function given({ id, msgs }: Thread, to?: string, again?: true): Promise<string | null> {
  const said = msgs.map(({ by, ts, text }) => ({ by, ts, text }));
  try {
    const { code, body } = (await post("api/ask", { id, msgs: said, ...(to ? { to } : {}), ...(again ? { again } : {}) })) as Reply;
    if (code !== 200) return body.error ?? "没交出去";
    handed(body);
    return null;
  } catch {
    return STOPPED;
  }
}

function unsavedInTheWay(): boolean {
  if (cur) commit();
  if (sending || !(dirty().length || ops.length)) return sending;
  say("先保存或放弃没保存的改动，再用这个", ["保存", save]);
  return true;
}
async function turnBack(body: object, done: (res: Record<string, any>) => void): Promise<void> {
  if (unsavedInTheWay()) return;
  hold(true);
  let res: Reply;
  try {
    res = (await post("api/undo", body)) as Reply;
  } catch {
    return say(STOPPED);
  } finally {
    hold(false);
  }
  if (res.code !== 200) return say(res.body.error ?? "没撤掉");
  if (res.body.token) (applied as Record<string, 1>)[res.body.token] = 1;
  settle(res.body);
  const files: string[] = res.body.files ?? [res.body.file];
  if (res.body.pages) landOn(files.filter(file => res.body.pages.includes(file)));
  await Promise.all(files.filter(known).map(reload));
  layPages();
  await flush();
  redraw();
  done(res.body);
}
export function undoAsk(ask: View): Promise<void> {
  return turnBack({ ask: ask.id, by: who() }, ({ change }) => {
    undoings.set(ask.id, change.id);
    const left = ask.left.length ? `，${ask.left.join("、")} 撤不回，要自己改` : "";
    say(`撤销了 ${ask.by} 改的这一处${left}`, ["恢复这处", () => void redoAsk(ask)]);
  });
}
export async function redoAsk(ask: View): Promise<void> {
  const id = undoings.get(ask.id) ?? (await undoingOf(ask));
  if (!id) return say("找不到撤销的那条记录，到「改动历史」里撤");
  return turnBack({ id, by: who() }, () => say("恢复这处了"));
}
async function undoingOf({ said, by, page }: View): Promise<string | undefined> {
  const { body } = (await get("api/changes")) as Reply, start = `「${said.trim().slice(0, 12)}`;
  const hits = (body.changes ?? []).filter((c: Record<string, string>) => c.op === "ai-undo" && c.what === `撤销 ${by} 的改动` && c.label!.startsWith(start) && (page === null || c.page === page));
  return hits.length === 1 ? hits[0].id : undefined;
}
