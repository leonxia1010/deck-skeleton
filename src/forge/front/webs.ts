import { refOf } from "./address.js";
import { commandButton } from "./buttons.ts";
import {
  act,
  hold,
  opAt,
  ops,
  rawOf,
  raws,
  reload,
  revs,
  savedAside,
  sending,
  work,
} from "./doc.js";
import { el, get, post, t, who } from "./dom.js";
import { saved } from "./export.ts";
import { held } from "./held.ts";
import * as host from "./host.ts";
import { lendWeb } from "./insert.ts";
import { closeModal, openModal } from "./modal.ts";
import { say } from "./notice.ts";
import { ownWeb } from "./outside.ts";
import { draw, part, redrawing, undoneFrom, wired } from "./props.ts";
import { revealSide, ui } from "./ui.ts";

type Web = { readonly path: string; readonly sha: string; readonly texts: readonly string[] };
type Staged = {
  readonly op: string;
  readonly file: string;
  readonly html?: string;
  readonly at: number;
  readonly value: string;
};
type Raws = Readonly<Record<string, unknown>>;

const known = new Map<string, Web>(),
  asked = new Map<string, number>(),
  drafted = new Set<string>();
let send: (() => Promise<void>) | null = null;

export const webOf = (node: Element) => (rawOf(node) as { html: string }).html;
const stagedOn = (path: string) =>
  (ops as Staged[]).filter(({ op, html }) => op === "web-text" && html === path);
const textsOf = (path: string) =>
  stagedOn(path).reduce<readonly string[]>(
    (texts, { at, value }) =>
      at >= texts.length ? texts : value ? texts.with(at, value) : texts.toSpliced(at, 1),
    known.get(path)?.texts ?? [],
  );

function usesOf(path: string): Map<string, Set<string>> {
  const uses = new Map<string, Set<string>>();
  const walk = (file: string, node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const { html, id } = node as { html?: unknown; id?: unknown };
    if (html === path) uses.set(file, (uses.get(file) ?? new Set()).add(`${id}`));
    for (const inner of Object.values(node)) walk(file, inner);
  };
  for (const [file, raw] of Object.entries(raws as Raws)) walk(file, (work as Raws)[file] ?? raw);
  return uses;
}

const turn = (path: string) => {
  const next = (asked.get(path) ?? 0) + 1;
  asked.set(path, next);
  return next;
};
async function load(path: string) {
  const mine = turn(path),
    got = await get(`api/webs?raw&file=${encodeURIComponent(path)}`).catch(() => null);
  if (asked.get(path) === mine) {
    if (got?.code === 200) known.set(path, got.body);
    else known.delete(path);
  }
  return got;
}
async function refresh(path: string): Promise<void> {
  const was = known.get(path)?.sha;
  await load(path);
  if (known.get(path)?.sha !== was && ui.side === "format") draw();
}
export function keepWeb(web?: Web): string[] {
  if (!web) return [];
  turn(web.path);
  known.set(web.path, web);
  drafted.add(web.path);
  ownWeb(web);
  return [...usesOf(web.path).keys()];
}
export function draftWebs(sources: Readonly<Record<string, string>>): void {
  for (const [path, source] of Object.entries(sources)) {
    drafted.add(path);
    host.lendWeb(path, source);
  }
}

const typingIn = () => {
  const at = document.activeElement;
  return at instanceof HTMLTextAreaElement && at.matches(".fe-web-words") ? at : null;
};
export function webTyped(): boolean {
  const area = typingIn();
  return area !== null && area.value.trim() !== area.dataset.was;
}
export function settleWeb(keep = true): void {
  const area = typingIn();
  if (!area) return;
  if (!keep) area.value = area.dataset.was!;
  area.blur();
}

export function webWords(node: HTMLElement, own: boolean): Node[] {
  const place = refOf(node),
    path = webOf(node);
  if (!asked.has(path)) void refresh(path);
  const texts = textsOf(path),
    count = [...usesOf(path).values()].reduce((sum, ids) => sum + ids.size, 0);
  const cards = texts.map((was, at) => {
    const area = wired(
      el("textarea", "fe-note-words fe-web-words") as HTMLTextAreaElement,
      `web-${at}`,
      was,
      area => {
        area.onkeydown = e => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            area.blur();
          } else undoneFrom(area, e);
        };
        area.onblur = () => {
          const value = area.value.trim();
          if (!redrawing && value !== was)
            act([opAt(place, "web-text", { html: path, at, was, value })]);
        };
      },
    );
    area.rows = 1;
    area.setAttribute("aria-label", t(`网页里第 ${at + 1} 处字`, `Text ${at + 1} in the web page`));
    return part("div", "fe-note-card", area);
  });
  const remarks = [
    ...(count > 1
      ? [t(`这份网页有 ${count} 处在用，一起变`, `Used in ${count} places. They all change`)]
      : []),
    ...(own
      ? [t("静止图是自己挑的，不跟着变", "The still is your own image, so it stays the same")]
      : stagedOn(path).length
        ? [t("存好后，静止图才跟着变", "The still follows once you save")]
        : []),
  ];
  return [
    ...(cards.length ? [part("div", "fe-note-list", ...cards)] : []),
    ...remarks.map(text => el("p", "fe-remark", text)),
    part("div", "fe-acts", commandButton("web-source-edit", "text")),
  ];
}

export async function enterWeb(node: HTMLElement): Promise<void> {
  const path = webOf(node);
  revealSide("format");
  if (!known.has(path)) await load(path);
  draw();
  if (textsOf(path).length) document.querySelector<HTMLElement>("#rv .fe-web-words")?.focus();
  else await editSource(node);
}

export async function editSource(node: HTMLElement): Promise<void> {
  const place = refOf(node),
    path = webOf(node);
  settleWeb();
  if (
    (ops as Staged[]).some(({ file, html }) => file === place.file || html === path) &&
    !(await saved())
  )
    return say(t("没存上，源码先没打开", "Not saved, so the source was not opened"));
  const got = await load(path);
  if (got?.code !== 200)
    return say(got?.body.error ?? t("没连上本地服务", "The local server is not reachable"));
  const { sha, html } = got.body as Web & { html: string },
    name = path.slice(path.lastIndexOf("/") + 1),
    area = el("textarea", "fe-code") as HTMLTextAreaElement,
    wrong = el("p", "fe-wrong");
  area.value = html;
  area.spellcheck = false;
  area.setAttribute("aria-label", t(`${name} 的源码`, `Source of ${name}`));
  wrong.setAttribute("role", "alert");
  const was = area.value;
  send = async () => {
    if (sending) return;
    if (area.value === was) return closeModal();
    hold(true);
    const res = await post("api/edit", {
      ...opAt(place, "web-source", { html: path, was: sha, value: area.value }),
      rev: (revs as Record<string, string>)[place.file],
      by: who(),
    }).catch(() => null);
    hold(false);
    if (res?.code !== 200) {
      wrong.textContent = !res
        ? t("没存上，本地服务停了", "Not saved: the local server is not reachable")
        : res.code === 409
          ? `${res.body.error}${t("。你改的还在下面框里，先复制出来，再点取消重开", ". Your text is still here. Copy it, then cancel and open again")}`
          : res.body.error;
      return;
    }
    if (area.isConnected) closeModal();
    savedAside();
    host.toast(t("保存了 1 处", "Saved 1 change"));
    await Promise.all(keepWeb(res.body.web).map(reload));
  };
  openModal(
    "web-source",
    t(`改源码：${name}`, `Edit source: ${name}`),
    (body, foot) => {
      const cancel = el("button", "fe-b fe-plain", t("取消", "Cancel")),
        save = el("button", "fe-b fe-main", t("保存", "Save"));
      cancel.onclick = () => closeModal();
      save.onclick = () => saveSource();
      body.append(wrong, area);
      foot.append(cancel, save);
    },
    () => void (send = null),
    () => {
      if (area.value === was) return false;
      wrong.textContent = t(
        "改了还没保存。不要了就点取消",
        "Not saved yet. Press Cancel to drop it",
      );
      return true;
    },
  );
  area.focus();
  area.setSelectionRange(0, 0);
}
export const sourceOpen = () => send !== null;
export const saveSource = () => void send?.();

export function mountWebs(): void {
  document.addEventListener("deck:show", () => {
    for (const path of drafted)
      if (!stagedOn(path).length) {
        drafted.delete(path);
        void lendWeb(path);
      }
    const now = held();
    if (ui.side !== "format" || now.is !== "one") return;
    const { html } = (rawOf(now.node) ?? {}) as { html?: string };
    if (html !== undefined) void refresh(html);
  });
}
