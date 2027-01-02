import { compareWith, comparing, dated, diffWith, endCompare, lookWhole } from "./compare.ts";
import { redrawSide } from "./comments.ts";
import { el, post, t, unsaid, who } from "./dom.js";
import { hold } from "./doc.js";
import { blocked, closeRename, refetch, when } from "./history.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { type Choice, openMenu } from "./menu.ts";
import { keptExportMenu } from "./menus.ts";
import { say } from "./notice.ts";
import { compareReceived, lookReceived } from "./received.ts";
import { naming, typeName } from "./pages.js";
import type { KeptAt } from "../archive.ts";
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
type Got = {
  readonly id: string;
  readonly ts: string;
  readonly by: string;
  readonly open: number;
  readonly stuck?: string;
  readonly started?: readonly string[];
};
export type Archives = {
  readonly unavailable: string;
  readonly timeline: readonly Kept[];
  readonly received?: readonly Got[];
};

const TOGETHER = 600_000,
  DONE = `deck-forge-restored:${location.pathname}`;
type Words = readonly [zh: string, en: string];
const KEPT_AT: Readonly<Record<string, Words>> = {
  build: ["拼装时留的", "Kept by a build"],
  "page-save": ["页面上保存时留的", "Kept by a save"],
  "before-restore": ["退回之前留的", "Kept before a restore"],
  "after-restore": ["退回之后留的", "Kept after a restore"],
  "before-take": ["收稿之前留的", "Kept before taking in changes"],
  "after-take": ["收稿之后留的", "Kept after taking in changes"],
  named: ["起名时留的", "Kept when named"],
} satisfies Record<KeptAt, Words>;
const PARTS: Readonly<Record<string, string>> = {
  母版: "the master",
  主题: "the theme",
  参考线: "the guides",
  设置: "the settings",
  文件的排法: "the file layout",
  图: "pictures",
  没在用的方案: "variants not in use",
};
const opened = new Set<string>(),
  refused = new Map<string, string>();

async function restore(id: string, page: string | null, said: string): Promise<void> {
  if (blocked()) return;
  hold(true);
  const { code, body } = await post("api/archive/restore", {
    id,
    ...(page === null ? {} : { page }),
    by: who(),
  }).catch(() => unsaid("没退成，本地服务停了"));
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
    if (said) say(said, [t("改动历史", "History"), () => revealSide("history")]);
  } catch {}
}

export async function restoreMenu(at: HTMLElement, id: string): Promise<void> {
  if (blocked()) return;
  if ((await settled()) === false) return;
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

function whichPages(names: readonly string[]): Words {
  const now = host.pageNumbers(names),
    gone = names.length - now.length;
  return [
    [now.length ? `第 ${now.join("、")} 页` : "", gone ? `${gone} 个现在没有的页` : ""]
      .filter(Boolean)
      .join("、"),
    [
      now.length ? `slide${now.length > 1 ? "s" : ""} ${now.join(", ")}` : "",
      gone ? `${gone} slide${gone > 1 ? "s" : ""} no longer here` : "",
    ]
      .filter(Boolean)
      .join(", "),
  ];
}
const partInEnglish = (part: string) =>
  PARTS[part] ?? part.replace(/^版式「(.*)」$/, "the layout “$1”");
function told({ first, pages, other, reordered }: Kept): string {
  const [inChinese, inEnglish] = whichPages(pages),
    zh = [inChinese, ...other].filter(Boolean).join("、"),
    en = [inEnglish, ...other.map(partInEnglish)].filter(Boolean).join(", ");
  return first
    ? t("第一份", "The first one")
    : [zh && t(`改了${zh}`, `Changed ${en}`), reordered && t("调了顺序", "Reordered the slides")]
        .filter(Boolean)
        .join(t("，", ". ")) || t("和上一份一样", "Same as the one before");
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
  button.onclick = () => {
    const named = settled();
    if (!named) return run(button);
    const again = unfolded(button);
    void named.then(saved => {
      const now = saved ? again() : undefined;
      now?.scrollIntoView({ block: "nearest" });
      now?.click();
    });
  };
  return button;
}
const frame = (node: HTMLElement) =>
  void node.classList.toggle("on", node.dataset.kept === comparing()?.id);
export const frameKept = (): void =>
  document.querySelectorAll<HTMLElement>("#rv .fe-kept").forEach(frame);
const rowOf = (id: string) =>
  document.querySelector<HTMLElement>(`#rv .fe-kept[data-kept="${id}"]`);
const renamer = (id: string) => rowOf(id)?.querySelector<HTMLElement>(".fe-rename");
const toRename = (id: string) => renamer(id)?.focus();
export const toExport = (id: string): void =>
  rowOf(id)?.querySelector<HTMLElement>(".fe-export-kept")?.focus();
async function call(kept: Kept, name: string, entered: boolean): Promise<boolean> {
  const { id, name: was = "" } = kept;
  const { code, body } = await post("api/archive/name", { id, name, was }).catch(() =>
    unsaid(t("名字没记上，本地服务停了", "Not named: the local server stopped")),
  );
  if (code !== 200) {
    say(body.error);
    await refetch();
    if (entered && rowOf(id)?.querySelector(".fe-called")!.textContent === was) rename(kept, name);
    else if (name) refused.set(id, name);
    return false;
  }
  opened.add(id);
  say(
    name
      ? t(`记下了：「${body.name}」`, `Named “${body.name}”`)
      : t(`拿掉了名字「${was}」`, `Removed the name “${was}”`),
  );
  await refetch();
  return true;
}
function settled(): Promise<boolean> | undefined {
  const typing = document.querySelector("#rv .fe-called input")?.closest<HTMLElement>(".fe-kept")
      ?.dataset.kept,
    saving = closeRename() as Promise<boolean> | undefined;
  return saving?.then(saved => {
    if (!saved && typing !== undefined) renamer(typing)?.click();
    return saved;
  });
}
function rename(kept: Kept, typed = refused.get(kept.id)): void {
  const { id, name = "" } = kept;
  refused.delete(id);
  commit();
  (naming as ((keep: boolean) => void) | null)?.(true);
  const label = rowOf(id)?.querySelector<HTMLElement>(".fe-called");
  if (!label) return;
  typeName(
    label,
    name,
    (now: string | null, keep: boolean, entered: boolean) => {
      label.textContent = name;
      const asIs = !!now && now === typed && !entered;
      if (asIs) refused.set(id, now);
      const called =
        now !== null && (now || entered) && !asIs ? call(kept, now, entered) : undefined;
      if (entered || !keep) redrawSide();
      return called;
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
    act(
      t("看", "View"),
      t("看那时的整份稿子，开在新标签页里", "See the whole deck as it was, in a new tab"),
      () => lookWhole(id),
    ),
    act(
      t("对比", "Compare"),
      t("和现在换着看", "Flip between then and now"),
      () => void compareWith(id),
    ),
    act(
      t("导出", "Export"),
      t(
        "把这一份转成 PPTX、PDF 或网页，现在的稿子不动",
        "Export this snapshot, the deck stays as it is",
      ),
      at => keptExportMenu(at, id),
      true,
      "fe-export-kept",
    ),
    act(
      t("退回", "Restore"),
      t("整份退回，或只退一页", "Restore the whole deck, or one slide"),
      at => void restoreMenu(at, id),
      true,
    ),
    name === undefined
      ? act(
          t("起名", "Name"),
          t("给这一份起个名字", "Give this one a name"),
          () => rename(kept),
          false,
          "fe-rename",
        )
      : act(
          t("改名", "Rename"),
          t(
            "换个名字；清空再按回车，就拿掉名字",
            "Change the name. Clear it and press Enter to remove it",
          ),
          () => rename(kept),
          false,
          "fe-rename",
        ),
  );
  top.append(el("b", "", t("存档", "Snapshot")), el("span", "", when(ts)), acts);
  foot.append(el("span", "", t(...(KEPT_AT[kept_at] ?? [kept_at, kept_at]))));
  node.append(
    el("div", "fe-called", name ?? ""),
    top,
    ...(bare ? [] : [el("div", "fe-words", told(kept))]),
    foot,
  );
  return node;
}

async function removeGot(id: string): Promise<void> {
  const { code, body } = await post("api/received/drop", { id }).catch(() =>
    unsaid("没拿掉，本地服务停了"),
  );
  if (code !== 200) return say(body.error);
  if (comparing()?.id === id) endCompare();
  await refetch();
}
function gotRow({ id, ts, by, open, stuck, started = [] }: Got): HTMLElement {
  const node = el("div", "fe-kept fe-got"),
    top = el("div", "fe-by"),
    acts = el("div", "fe-kept-acts"),
    asked =
      (started.length
        ? t(
            `${started.join("、")}发回的那份是接着这一份改的，拿掉以后它就对不上了。`,
            `The changes from ${started.join(", ")} started from this one and will no longer match. `,
          )
        : "") +
      (stuck === undefined
        ? t(`还有 ${open} 项没定，再点一次就拿掉`, `${open} still open. Click again to remove it`)
        : t("再点一次就拿掉", "Click again to remove it")),
    remove = act("", t("拿掉这一份", "Remove this one"), () => {
      if (remove.textContent) return void removeGot(id);
      remove.replaceChildren(asked);
      remove.classList.add("fe-sure");
    });
  remove.append(icon("close"));
  node.dataset.kept = id;
  frame(node);
  if (stuck === undefined)
    acts.append(
      act(
        t("看", "View"),
        t(`看${by}的整份稿子，开在新标签页里`, `See the whole deck from ${by}, in a new tab`),
        () => lookReceived(id),
      ),
      act(
        t("对比", "Compare"),
        t("和现在换着看，一样一样收", "Flip between the two and take in what you want"),
        () => void compareReceived(id),
      ),
    );
  acts.append(remove);
  top.append(
    el("b", "", by ? t(`${by}发回的`, `From ${by}`) : t("收到的一份", "A file you received")),
    el("span", "", ts && when(ts)),
    acts,
  );
  node.append(top);
  if (stuck !== undefined)
    node.append(el("div", "fe-words", t(stuck, "This one cannot be read right now")));
  return node;
}
export const gotRows = ({ received = [] }: Archives): HTMLElement[] => received.map(gotRow);

function keepPlace(button: Element): () => HTMLButtonElement | undefined {
  const { kept: id = "" } = button.closest<HTMLElement>(".fe-kept")!.dataset,
    nth = [...rowOf(id)!.querySelectorAll("button")].indexOf(button as HTMLButtonElement);
  return () => rowOf(id)?.querySelectorAll("button")[nth];
}
function unfolded(button: Element): () => HTMLButtonElement | undefined {
  const { kept: id = "" } = button.closest<HTMLElement>(".fe-kept")!.dataset,
    again = keepPlace(button);
  return () => {
    if (!again()) {
      opened.add(id);
      redrawSide();
    }
    return again();
  };
}
export function keepFocus(list: HTMLElement): () => void {
  const at = document.activeElement;
  if (!list.contains(at) || !at!.closest(".fe-kept")) return () => {};
  const again = keepPlace(at!);
  return () => again()?.focus({ preventScroll: true });
}

export function keptRows(
  { timeline }: Archives,
  redraw: () => void,
  onlyNamed: boolean,
): { ts: string; node: HTMLElement; open: boolean }[] {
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
      node = row(newest!, onlyNamed),
      open = group.some(({ id }) => opened.has(id));
    if (!rest.length) return { ts: newest!.ts, node, open };
    const more = el(
      "button",
      "fe-older",
      open
        ? t("收起", "Show less")
        : t(`这十分钟里还有 ${rest.length} 份`, `${rest.length} more in these ten minutes`),
    );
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
    return { ts: newest!.ts, node, open };
  });
}
