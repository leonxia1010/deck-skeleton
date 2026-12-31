import { CLIENT, ONLY_OURS, READER_SEES } from "../audience.ts";
import {
  type Kind,
  notNow,
  type Order,
  type Packing,
  PARCELS,
  phrase,
  type Sending,
  type Snapshot,
  type Told,
} from "../order.ts";
import { commandButton, relabel } from "./buttons.ts";
import { dirtyState } from "./chrome.ts";
import { save, unsaved } from "./doc.js";
import { el, get, NAME, post, t, who } from "./dom.js";
import { action } from "./fields.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { toExport } from "./kept.ts";
import { languageName, versionName } from "./menus.ts";
import { closeModal, openModal } from "./modal.ts";
import { say } from "./notice.ts";

const notesGo = (kind: Kind) =>
  kind === "review"
    ? t(
        `讲稿也在文件里，${READER_SEES}`,
        "The notes are in the file too, and the reader sees them by pressing N. To keep them out, export without notes",
      )
    : `带讲稿的文件${ONLY_OURS}`;
const NEXT: Partial<Record<Kind, () => string>> = {
  deck: () => "同事把文件交给自己的 AI，说“打开这份稿子”",
  review: () =>
    t(
      "发给对方，用浏览器打开就能写批注。发回来的文件，在「⋯」里点「收稿」收",
      "Send it to the reader, who opens it in a browser and comments. Take the file that comes back in through ⋯, Take in changes",
    ),
};
type Ended = Exclude<Told, { state: "idle" | "running" }>;
const LOOK_AGAIN = 500;
const card: HTMLElement = el("div");
card.id = "fe-exported";
let running = false;
export const exporting = () => running;

const line = (name: string, value: string) => {
  const row = el("p", "fe-fact");
  row.append(el("span", "", name), el("b", "", value));
  return row;
};
const button = () => document.querySelector<HTMLElement>("#fe [data-cmd=menu-export]")!;

export function saved(): Promise<boolean> {
  save();
  return new Promise(resolve => {
    const look = () => {
      if (dirtyState().saving) return;
      document.removeEventListener("deck:dirty", look);
      resolve(unsaved() === 0);
    };
    document.addEventListener("deck:dirty", look);
    look();
  });
}

type Cuts = {
  readonly at: Snapshot;
  readonly versions: readonly host.Version[];
  readonly langs: readonly string[];
};
async function cutsOf(id: string): Promise<Cuts | null> {
  const { code, body } = await get(`api/archive/cuts?id=${id}`).catch(() => ({
    code: 0,
    body: { error: "本地服务停了" },
  }));
  if (code === 200) return body;
  say(body.error);
  return null;
}
type Picked = { readonly row: HTMLElement; readonly id: () => string };
function pick(
  name: string,
  wanted: string,
  all: readonly (readonly [id: string, name: string])[],
  first: string,
  redraw: () => void,
): Picked {
  const held = all.find(([id]) => id === wanted);
  if (held) return { row: line(name, held[1]), id: () => wanted };
  const row = el("label", "fe-fact"),
    menu = el("select") as HTMLSelectElement;
  menu.append(...all.map(([id, name]) => new Option(name, id, id === first, id === first)));
  menu.onchange = redraw;
  row.append(el("span", "", name), menu);
  return { row, id: () => menu.value };
}

export async function openExport(kind: Kind, id?: string): Promise<void> {
  const cuts = id === undefined ? undefined : await cutsOf(id);
  if (cuts === null) return;
  const at = cuts?.at,
    showing = host.versionShown(),
    toReader = kind === "review",
    { langs, versions } = cuts ?? {
      langs: host.deck.langs,
      versions: toReader ? host.deck.versions! : [showing],
    },
    edits = () => (at ? { unsaved: 0, saving: false } : dirtyState());
  openModal(
    "export",
    phrase("导出", kind),
    (body, foot) => {
      const label = el("label", "fe-check"),
        tick = el("input") as HTMLInputElement,
        ours = el("p", "fe-ours", notesGo(kind)),
        left = el("p", "fe-left"),
        go = action("", () => void run(), "", "fe-main");
      const draw = () => {
        const { unsaved, saving } = edits();
        label.hidden = !offersNotes();
        ours.hidden = !withNotes();
        left.hidden = !unsaved;
        left.textContent = `有 ${unsaved} 处没保存`;
        go.textContent = saving ? "正在保存" : unsaved ? "保存并导出" : "导出";
        go.disabled = saving;
      };
      const version = pick(
          "版本",
          toReader && versions.length > 1 ? "" : showing.id,
          versions.map(v => [v.id, versionName(v)]),
          (versions.find(v => v.id === CLIENT) ?? (toReader ? showing : versions[0]!)).id,
          draw,
        ),
        language = pick(
          "语言",
          host.current().lang,
          langs.map(lang => [lang, languageName(lang)]),
          langs[0]!,
          draw,
        ),
        offersNotes = () =>
          kind !== "pdf" && versions.find(v => v.id === version.id())!.notes === false,
        withNotes = () => offersNotes() && tick.checked;
      tick.type = "checkbox";
      label.append(tick, el("span", "", "带讲稿"));
      const redraw = () =>
        go.isConnected ? draw() : document.removeEventListener("deck:dirty", redraw);
      const run = async () => {
        const order: Order = {
          kind,
          version: version.id(),
          lang: language.id(),
          withNotes: withNotes(),
          ...(kind === "review" && { by: who() }),
        };
        if (edits().unsaved && !(await saved())) {
          if (go.isConnected) closeModal();
          return say("没存上，所以没导出");
        }
        if (!go.isConnected) return;
        go.disabled = true;
        await follow(
          { kind, ...(at && { at }) },
          post("api/export", { ...order, ...(at && { at: at.id }) }).finally(
            () => go.isConnected && closeModal(),
          ),
        );
      };
      tick.onchange = draw;
      body.append(
        ...(at ? [el("p", "fe-from", notNow(at))] : []),
        version.row,
        kind === "web" || kind === "review"
          ? line("语言", langs.map(languageName).join("、"))
          : language.row,
        label,
        ours,
        left,
      );
      foot.append(commandButton("page-new-dialog-cancel", "text"), go);
      draw();
      document.addEventListener("deck:dirty", redraw);
      go.focus();
    },
    at && (() => toExport(at.id)),
  );
}

const packs = (kind: Kind): kind is Packing["kind"] => Object.hasOwn(PARCELS, kind);
const doing = (kind: Kind) => (packs(kind) ? "正在打包" : phrase("正在导出", kind));
const failed = (kind: Kind) => (packs(kind) ? "没打包成" : phrase("", kind, "没导出来"));
const SAME = "和拿到的时候一样，没有要发回的";

async function changesSaid(): Promise<Sending | null> {
  const { code, body } = await get("api/export/changes").catch(() => ({
    code: 0,
    body: { error: "本地服务停了" },
  }));
  if (code === 200) return body;
  say(body.error);
  return null;
}
export async function openPack(kind: Packing["kind"]): Promise<void> {
  const sending =
    kind === "changes" ? await changesSaid() : { told: "里面有讲稿、对内的页和批注，只给自己人" };
  if (sending === null) return;
  const { told, left: unsent } = sending;
  openModal("export", kind === "changes" ? "发回改动" : "打包给同事", (body, foot) => {
    const form = el("form") as HTMLFormElement,
      name = el("label", "fe-fact"),
      typed = el("input") as HTMLInputElement,
      goes = el("p", "fe-goes"),
      left = el("p", "fe-left"),
      go = action("", () => void run(), "", "fe-main");
    const draw = () => {
      const { unsaved, saving } = dirtyState();
      goes.hidden = !told && unsaved > 0;
      goes.textContent = [told || SAME, unsent].filter(Boolean).join("。");
      left.hidden = !unsaved;
      left.textContent = `有 ${unsaved} 处没保存`;
      go.textContent = saving ? "正在保存" : unsaved ? "保存并打包" : "打包";
      go.disabled = saving || (!told && !unsaved);
    };
    const redraw = () =>
      go.isConnected ? draw() : document.removeEventListener("deck:dirty", redraw);
    const run = async () => {
      if (typed.value.trim())
        try {
          localStorage.setItem(NAME, typed.value.trim());
        } catch {}
      if (dirtyState().unsaved && !(await saved())) {
        if (go.isConnected) closeModal();
        return say("没存上，所以没打包");
      }
      if (!go.isConnected) return;
      go.disabled = true;
      await follow(
        { kind },
        post("api/export", { kind, by: who() || typed.value.trim() }).finally(
          () => go.isConnected && closeModal(),
        ),
      );
    };
    typed.maxLength = 40;
    form.onsubmit = e => {
      e.preventDefault();
      go.click();
    };
    name.append(el("span", "", "你的名字"), typed);
    form.append(name);
    body.append(...(who() ? [] : [form]), goes, left);
    foot.append(commandButton("page-new-dialog-cancel", "text"), go);
    draw();
    document.addEventListener("deck:dirty", redraw);
    (who() ? go : typed).focus();
  });
}

async function follow(
  what: { readonly kind: Kind; readonly at?: Snapshot },
  asked: Promise<{ code: number; body: Told & { error?: string } }>,
): Promise<void> {
  card.replaceChildren();
  running = true;
  try {
    let { code, body } = await asked;
    while (code === 200 && body.state === "running") {
      relabel(button(), `${doing(body.kind)}，${body.seconds} 秒`);
      await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN));
      ({ code, body } = await get("api/export"));
    }
    if (code !== 200) show({ state: "failed", ...what, error: body.error! });
    else if (body.state === "idle")
      show({ state: "failed", ...what, error: "本地服务中途重开过，再导出一次" });
    else if (body.state !== "running") show(body);
  } catch {
    show({ state: "failed", ...what, error: "本地服务停了。重新开着，再导出一次" });
  } finally {
    running = false;
    relabel(button(), "导出");
  }
}

function show(end: Ended): void {
  const from = end.at ? [el("p", "fe-from", notNow(end.at))] : [],
    head = el("p", "fe-end"),
    close = action(icon("close"), () => card.replaceChildren(), "关掉", "fe-square");
  if (end.state === "failed") {
    head.append(icon("warning"), el("b", "", failed(end.kind)), close);
    card.replaceChildren(
      head,
      ...from,
      el("p", "", end.error),
      packs(end.kind)
        ? action("再打包一次", () => void openPack(end.kind as Packing["kind"]), "", "fe-main")
        : action("再导出一次", () => void openExport(end.kind, end.at?.id), "", "fe-main"),
    );
    return;
  }
  head.append(icon("tick"), el("b", "", end.name), close);
  const notes = el("ul"),
    next = NEXT[end.kind];
  notes.append(...end.warnings.map(text => el("li", "", text)));
  card.replaceChildren(
    head,
    ...from,
    ...(next ? [el("p", "", next())] : []),
    ...(end.ours ? [el("p", "fe-ours", end.ours)] : []),
    ...(end.warnings.length ? [notes] : []),
    action("在访达里显示", () => void reveal(), "", "fe-main"),
  );
}
async function reveal(): Promise<void> {
  const { code, body } = await post("api/export/reveal", {}).catch(() => ({
    code: 0,
    body: { error: "本地服务停了，叫不动访达" },
  }));
  if (code !== 200) say(body.error);
}

export function mountExport(): void {
  document.getElementById("fe")!.append(card);
  void get("api/export").then(
    ({ code, body }: { code: number; body: Told }) => {
      if (code === 200 && body.state === "running")
        void follow(body, Promise.resolve({ code, body }));
    },
    () => {},
  );
}
