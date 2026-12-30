import type { View } from "../asks.ts";
import { redraw } from "./comments.ts";
import {
  hold,
  known,
  landOn,
  layPages,
  local,
  reload,
  save,
  sending,
  served,
  settle,
  unsaved,
} from "./doc.js";
import { get, post, who } from "./dom.js";
import { openMenu, type Spot } from "./menu.ts";
import { say } from "./notice.ts";
import type { Thread } from "./place.ts";
import { commit } from "./text.js";
import { ai, changed, closed, flush, forAi, handed, msgs } from "./threads.js";

type Waiter = { readonly id: string; readonly by: string; readonly since: string };
type Reply = { readonly code: number; readonly body: Record<string, any> };
export type Turn =
  | { readonly is: "held" }
  | { readonly is: "handing" }
  | {
      readonly is: "waiting" | "taken" | "done" | "failed";
      readonly ask: View;
      readonly stuck: boolean;
    };

export const CALL =
  "守着网页改这份稿子：在稿子目录里跑 bun skeleton/cli.js wait --by 你的名字，按它打印的那句话改，改完用它给的命令回话，再接着等。";
const QUIET = 2 * 60_000;
const GONE = "本地服务停了";
const STOPPED = `${GONE}，起来以后再点一次`;
const handing = new Set<string>();
const undoings = new Map<string, string>();

export const canAsk = () => served && local;
export const waiters = () => ai.waiting as readonly Waiter[];
export const asksOf = (thread: Thread) =>
  (ai.asks as readonly View[]).filter(ask => ask.thread === thread.id);

function stuck(ask: View): boolean {
  if (ask.state === "taken") return Date.now() - Date.parse(ask.taken!) > QUIET;
  return (
    ask.state === "waiting" &&
    ask.to !== null &&
    waiters().length > 0 &&
    !waiters().some(waiter => waiter.by === ask.to!.by)
  );
}
export function turnOf(thread: Thread): Turn | null {
  if (!forAi(thread)) return null;
  if (handing.has(thread.id)) return { is: "handing" };
  const ask = asksOf(thread).at(-1);
  if (closed(thread) && ask?.state !== "done") return null;
  if (ask && thread.msgs.length <= ask.msgs) return { is: ask.state, ask, stuck: stuck(ask) };
  return msgs(thread).at(-1)?.mine ? { is: "held" } : null;
}
export const atWork = () => [
  ...new Set(
    (ai.asks as readonly View[])
      .filter(ask => ask.state === "taken" && !stuck(ask))
      .map(ask => ask.by!),
  ),
];
export const stuckNow = () =>
  (ai.asks as readonly View[])
    .filter(stuck)
    .map(ask => ask.id)
    .join();

export function pickWaiter(at: Spot, run: (to?: string) => void): void {
  const all = waiters();
  if (all.length < 2) return run();
  if (at instanceof HTMLElement) at.focus();
  openMenu(at, [
    { title: "交给谁" },
    ...all.map(({ id, by }) => ({ label: by, run: () => run(id) })),
  ]);
}

export async function handOver(thread: Thread, to?: string, again?: true): Promise<boolean> {
  if (!thread.msgs.length || handing.has(thread.id)) return false;
  handing.add(thread.id);
  redraw();
  const failed = (await flush()) || (await given(thread, to, again));
  handing.delete(thread.id);
  redraw();
  changed();
  if (failed) say(failed);
  return !failed;
}
async function given({ id, msgs }: Thread, to?: string, again?: true): Promise<string | null> {
  const said = msgs.map(({ by, ts, text }) => ({ by, ts, text }));
  try {
    const { code, body } = (await post("api/ask", {
      id,
      msgs: said,
      ...(to ? { to } : {}),
      ...(again ? { again } : {}),
    })) as Reply;
    if (code !== 200) return body.error ?? "没交出去";
    handed(body);
    return null;
  } catch {
    return STOPPED;
  }
}

export function unsavedInTheWay(): boolean {
  commit();
  if (sending || !unsaved()) return sending;
  say("先保存或放弃没保存的改动，再用这个", ["保存", save]);
  return true;
}
const LONG = 12000;
type Done = (res: Record<string, any>, unread: string) => void;
const turnBack = (ask: View, undone: boolean, body: object, done: Done) =>
  sendNow("api/undo", body, "没撤掉", done, () => {
    const held = (ai.asks as View[]).find(({ id }) => id === ask.id);
    if (held) Object.assign(held, { undone, undoable: !undone });
    redraw();
  });
export async function sendNow(
  path: string,
  body: object,
  failed: string,
  done: Done,
  landed: () => void = () => {},
): Promise<void> {
  if (unsavedInTheWay()) return;
  hold(true);
  let res: Reply;
  try {
    res = (await post(path, body)) as Reply;
  } catch {
    return say(STOPPED);
  } finally {
    hold(false);
  }
  if (res.code !== 200) return say(res.body.error ?? failed);
  settle(res.body);
  landed();
  const files: string[] = res.body.files ?? [res.body.file];
  if (res.body.pages) landOn(files.filter(file => res.body.pages.includes(file)));
  const why = (
    await Promise.all(
      files.filter(known).map(file => (reload(file) as Promise<string | void>).catch(() => GONE)),
    )
  ).find(Boolean);
  layPages();
  await flush();
  redraw();
  done(res.body, why ? `。页面没能重新读：${why}。能读了会自己换上` : "");
}
export function undoAsk(ask: View): Promise<void> {
  return turnBack(ask, true, { ask: ask.id, by: who() }, ({ change, stays }, unread) => {
    undoings.set(ask.id, change.id);
    const left = ask.left.length ? `，${ask.left.join("、")} 撤不回，要自己改` : "";
    say(
      `撤销了 ${ask.by} 改的这一处${left}${stays ? `。${stays}` : ""}${unread}`,
      ["恢复这处", () => void redoAsk(ask)],
      stays || unread ? LONG : undefined,
    );
  });
}
export async function redoAsk(ask: View): Promise<void> {
  let id = undoings.get(ask.id);
  if (id === undefined) {
    const { code, body } = await (get("api/changes") as Promise<Reply>).catch(() => ({
      code: 0,
      body: { error: STOPPED } as Reply["body"],
    }));
    if (code !== 200) return say(body.error);
    id = body.changes.find((c: Record<string, string>) => c.ask === ask.id)?.id;
  }
  if (!id) return say("找不到撤销的那条记录，到「改动历史」里撤");
  return turnBack(ask, false, { id, by: who() }, (_, unread) => say(`恢复这处了${unread}`));
}
