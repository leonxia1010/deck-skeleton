import { compareWith, comparing, dated, diffWith, lookWhole, pageWords } from "./compare.ts";
import { el, post, who } from "./dom.js";
import { hold } from "./doc.js";
import { blocked, when } from "./history.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { type Choice, openMenu } from "./menu.ts";
import { say } from "./notice.ts";
import { stayed } from "../stayed.ts";
import { revealSide } from "./ui.ts";

type Kept = {
  readonly id: string;
  readonly ts: string;
  readonly kept_at: string;
  readonly first: boolean;
  readonly pages: readonly string[];
  readonly other: readonly string[];
  readonly reordered: boolean;
};
export type Archives = { readonly unavailable: string; readonly timeline: readonly Kept[] };

const TOGETHER = 600_000,
  DONE = `deck-forge-restored:${location.pathname}`;
const KEPT_AT: Readonly<Record<string, string>> = {
  build: "拼装时留的",
  "page-save": "页面上保存时留的",
  "before-restore": "退回之前留的",
  "after-restore": "退回之后留的",
};
const opened = new Set<string>();

async function restore(id: string, page: string | null, said: string): Promise<void> {
  if (blocked()) return;
  hold(true);
  const { code, body } = await post("api/archive/restore", {
    id,
    ...(page === null ? {} : { page }),
    by: who(),
  }).catch(() => ({ code: 0, body: { error: "没退成，本地服务停了" } }));
  hold(false);
  if (code !== 200) return say(body.error);
  const { left } = body.change.restore;
  startOver(left ? `${said}。${stayed(left)}` : said);
}
export function startOver(said: string): void {
  try {
    sessionStorage.setItem(DONE, said);
  } catch {}
  location.reload();
}
export function greet(): void {
  try {
    const said = sessionStorage.getItem(DONE);
    sessionStorage.removeItem(DONE);
    if (said) say(said, ["改动历史", () => revealSide("history")]);
  } catch {}
}

export async function restoreMenu(at: HTMLElement, id: string): Promise<void> {
  if (blocked()) return;
  const now = await diffWith(id);
  if (!now) return;
  const { name, index } = host.current(),
    then = `退回到${dated(now.ts)}的存档了`,
    gone = now.then.filter(page => !host.pages().includes(page));
  const way = (label: string, page: string | null, said: string): Choice => ({
    label,
    sure: `再点一次，现在的会先留一份`,
    run: () => void restore(id, page, said),
  });
  const back = gone.map(page => {
    const was = now.then.indexOf(page) + 1;
    return way(`放回那时的第 ${was} 页`, page, `放回了那时的第 ${was} 页`);
  });
  const same = !now.pages.length && !now.other.length && !now.reordered;
  openMenu(
    at,
    same
      ? [{ label: "和现在一样，不用退", off: true }]
      : [
          way("整份退回", null, then),
          ...(name && now.pages.includes(name) && now.then.includes(name)
            ? [way(`只退第 ${index + 1} 页`, name, `第 ${index + 1} 页${then}`)]
            : []),
          ...(back.length ? ["-" as const, ...back] : []),
        ],
  );
}

function told({ first, pages, other, reordered }: Kept): string {
  const changed = [pageWords(pages), ...other].filter(Boolean).join("、");
  return first
    ? "第一份"
    : [changed && `改了${changed}`, reordered && "调了顺序"].filter(Boolean).join("，") ||
        "和上一份一样";
}
function act(
  text: string,
  title: string,
  run: (at: HTMLElement) => void,
  menu = false,
): HTMLElement {
  const button = el("button", "fe-back", text) as HTMLButtonElement;
  if (menu) button.append(icon("caret"));
  button.title = title;
  button.onmousedown = e => e.preventDefault();
  button.onclick = () => run(button);
  return button;
}
const frame = (node: HTMLElement) =>
  void node.classList.toggle("on", node.dataset.kept === comparing()?.id);
export const frameKept = (): void =>
  document.querySelectorAll<HTMLElement>("#rv .fe-kept").forEach(frame);
function row(kept: Kept): HTMLElement {
  const { id, ts, kept_at } = kept,
    node = el("div", "fe-kept"),
    top = el("div", "fe-by"),
    foot = el("div", "fe-at");
  node.dataset.kept = id;
  frame(node);
  top.append(
    el("b", "", "存档"),
    el("span", "", when(ts)),
    act("看", "看那时的整份稿子，开在新标签页里", () => lookWhole(id)),
    act("对比", "和现在换着看", () => void compareWith(id)),
    act("退回", "整份退回，或只退一页", at => void restoreMenu(at, id), true),
  );
  foot.append(el("span", "", KEPT_AT[kept_at] ?? kept_at));
  node.append(top, el("div", "fe-words", told(kept)), foot);
  return node;
}

export function keptRows(
  { timeline }: Archives,
  redraw: () => void,
): { ts: string; node: HTMLElement }[] {
  const groups: Kept[][] = [];
  for (const kept of timeline) {
    const last = groups.at(-1);
    if (last && Date.parse(last[0]!.ts) - Date.parse(kept.ts) <= TOGETHER) last.push(kept);
    else groups.push([kept]);
  }
  return groups.map(([newest, ...rest]) => {
    const node = row(newest!);
    if (!rest.length) return { ts: newest!.ts, node };
    const key = rest.at(-1)!.id,
      open = opened.has(key),
      more = el("button", "fe-older", open ? "收起" : `这十分钟里还有 ${rest.length} 份`);
    more.onclick = () => {
      if (!opened.delete(key)) opened.add(key);
      redraw();
    };
    node.append(more);
    if (open) {
      const kids = el("div", "fe-kids");
      kids.append(...rest.map(row));
      node.append(kids);
    }
    return { ts: newest!.ts, node };
  });
}
