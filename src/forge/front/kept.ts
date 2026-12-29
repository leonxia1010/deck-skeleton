import { compareWith, comparing, dated, diffWith, lookWhole, pageWords } from "./compare.ts";
import { redrawSide } from "./comments.ts";
import { el, post, who } from "./dom.js";
import { hold } from "./doc.js";
import { blocked, when } from "./history.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { type Choice, openMenu } from "./menu.ts";
import { say } from "./notice.ts";
import { naming, typeName } from "./pages.js";
import { KEPT_AT_NAMING } from "../naming.ts";
import { stayed } from "../stayed.ts";
import { commit } from "./text.js";
import { revealSide } from "./ui.ts";

type Kept = {
  readonly id: string;
  readonly ts: string;
  readonly kept_at: string;
  readonly first: boolean;
  readonly name?: string;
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
  [KEPT_AT_NAMING]: "起名时留的",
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
  look = "",
): HTMLElement {
  const button = el("button", `fe-back ${look}`, text) as HTMLButtonElement;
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
const rowOf = (id: string) =>
  document.querySelector<HTMLElement>(`#rv .fe-kept[data-kept="${id}"]`);
const toRename = (id: string) => rowOf(id)?.querySelector<HTMLElement>(".fe-rename")?.focus();
async function call(kept: Kept, name: string, entered: boolean): Promise<void> {
  const { code, body } = await post("api/archive/name", { id: kept.id, name }).catch(() => ({
    code: 0,
    body: { error: "名字没记上，本地服务停了" },
  }));
  if (code !== 200) {
    say(body.error);
    if (entered) rename(kept, name);
    return;
  }
  if (!name) opened.add(kept.id);
  say(name ? `记下了：「${body.name}」` : `拿掉了名字「${kept.name}」`);
  redrawSide();
}
function rename(kept: Kept, typed?: string): void {
  const { id, name = "" } = kept;
  commit();
  (naming as ((keep: boolean) => void) | null)?.(true);
  const label = rowOf(id)?.querySelector<HTMLElement>(".fe-called");
  if (!label) return;
  typeName(
    label,
    name,
    (now: string | null, keep: boolean, entered: boolean) => {
      label.textContent = name;
      if (now !== null && (now || entered)) void call(kept, now, entered);
      if (entered || !keep) redrawSide();
    },
    () => toRename(id),
  );
  const input = label.querySelector("input")!;
  input.dataset.was = name;
  if (typed !== undefined) input.value = typed;
}
function row(kept: Kept, bare = false): HTMLElement {
  const { id, ts, kept_at, name } = kept,
    node = el("div", "fe-kept"),
    top = el("div", "fe-by"),
    acts = el("div", "fe-kept-acts"),
    foot = el("div", "fe-at");
  node.dataset.kept = id;
  frame(node);
  acts.append(
    act("看", "看那时的整份稿子，开在新标签页里", () => lookWhole(id)),
    act("对比", "和现在换着看", () => void compareWith(id)),
    act("退回", "整份退回，或只退一页", at => void restoreMenu(at, id), true),
    name === undefined
      ? act("起名", "给这一份起个名字", () => rename(kept), false, "fe-rename")
      : act("改名", "换个名字；清空再按回车，就拿掉名字", () => rename(kept), false, "fe-rename"),
  );
  top.append(el("b", "", "存档"), el("span", "", when(ts)), acts);
  foot.append(el("span", "", KEPT_AT[kept_at] ?? kept_at));
  node.append(
    el("div", "fe-called", name ?? ""),
    top,
    ...(bare ? [] : [el("div", "fe-words", told(kept))]),
    foot,
  );
  return node;
}

export function keepFocus(list: HTMLElement): () => void {
  const at = document.activeElement,
    id = list.contains(at) ? at!.closest<HTMLElement>(".fe-kept")?.dataset.kept : undefined;
  if (id === undefined) return () => {};
  const nth = [...rowOf(id)!.querySelectorAll("button")].indexOf(at as HTMLButtonElement);
  return () => rowOf(id)?.querySelectorAll("button")[nth]?.focus();
}

export function keptRows(
  { timeline }: Archives,
  redraw: () => void,
  onlyNamed: boolean,
): { ts: string; node: HTMLElement }[] {
  const groups: Kept[][] = [];
  let last: Kept[] | undefined;
  for (const kept of timeline) {
    if (kept.name !== undefined) groups.push([kept]);
    else if (onlyNamed) continue;
    else if (last && Date.parse(last[0]!.ts) - Date.parse(kept.ts) <= TOGETHER) last.push(kept);
    else groups.push((last = [kept]));
  }
  return groups.map(group => {
    const [newest, ...rest] = group,
      node = row(newest!, onlyNamed);
    if (!rest.length) return { ts: newest!.ts, node };
    const open = group.some(({ id }) => opened.has(id)),
      more = el("button", "fe-older", open ? "收起" : `这十分钟里还有 ${rest.length} 份`);
    more.onclick = () => {
      for (const { id } of group)
        if (open) opened.delete(id);
        else opened.add(id);
      redraw();
    };
    node.append(more);
    if (open) {
      const kids = el("div", "fe-kids");
      kids.append(...rest.map(kept => row(kept)));
      node.append(kids);
    }
    return { ts: newest!.ts, node };
  });
}
