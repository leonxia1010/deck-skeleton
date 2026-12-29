import { ONLY_OURS } from "../audience.ts";
import { type Kind, type Order, phrase, type Told } from "../order.ts";
import { commandButton, relabel } from "./buttons.ts";
import { dirtyState } from "./chrome.ts";
import { save, unsaved } from "./doc.js";
import { el, get, post } from "./dom.js";
import { action } from "./fields.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { languageName, versionName } from "./menus.ts";
import { closeModal, openModal } from "./modal.ts";
import { say } from "./notice.ts";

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

function saved(): Promise<boolean> {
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

export function openExport(kind: Kind): void {
  const version = host.versionShown(),
    { lang } = host.current(),
    { langs } = host.deck,
    offersNotes = kind !== "pdf" && version.notes === false;
  openModal("export", phrase("导出", kind), (body, foot) => {
    const label = el("label", "fe-check"),
      tick = el("input") as HTMLInputElement,
      ours = el("p", "fe-ours", `带讲稿的文件${ONLY_OURS}`),
      left = el("p", "fe-left"),
      go = action("", () => void run(), "", "fe-main");
    tick.type = "checkbox";
    label.append(tick, el("span", "", "带讲稿"));
    const draw = () => {
      const { unsaved, saving } = dirtyState();
      ours.hidden = !tick.checked;
      left.hidden = !unsaved;
      left.textContent = `有 ${unsaved} 处没保存`;
      go.textContent = saving ? "正在保存" : unsaved ? "保存并导出" : "导出";
      go.disabled = saving;
    };
    const redraw = () =>
      go.isConnected ? draw() : document.removeEventListener("deck:dirty", redraw);
    const run = async () => {
      const order: Order = { kind, version: version.id, lang, withNotes: tick.checked };
      if (unsaved() && !(await saved())) {
        if (go.isConnected) closeModal();
        return say("没存上，所以没导出");
      }
      if (!go.isConnected) return;
      go.disabled = true;
      await follow(
        kind,
        post("api/export", order).finally(() => go.isConnected && closeModal()),
      );
    };
    tick.onchange = draw;
    body.append(
      line("版本", versionName(version)),
      line("语言", (kind === "web" ? langs : [lang]).map(languageName).join("、")),
      ...(offersNotes ? [label, ours] : []),
      left,
    );
    foot.append(commandButton("page-new-dialog-cancel", "text"), go);
    draw();
    document.addEventListener("deck:dirty", redraw);
    go.focus();
  });
}

async function follow(
  kind: Kind,
  asked: Promise<{ code: number; body: Told & { error?: string } }>,
): Promise<void> {
  card.replaceChildren();
  running = true;
  try {
    let { code, body } = await asked;
    while (code === 200 && body.state === "running") {
      relabel(button(), `${phrase("正在导出", body.kind)}，${body.seconds} 秒`);
      await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN));
      ({ code, body } = await get("api/export"));
    }
    if (code !== 200) show({ state: "failed", kind, error: body.error! });
    else if (body.state === "idle")
      show({ state: "failed", kind, error: "本地服务中途重开过，再导出一次" });
    else if (body.state !== "running") show(body);
  } catch {
    show({ state: "failed", kind, error: "本地服务停了。重新开着，再导出一次" });
  } finally {
    running = false;
    relabel(button(), "导出");
  }
}

function show(end: Ended): void {
  const head = el("p", "fe-end"),
    close = action(icon("close"), () => card.replaceChildren(), "关掉", "fe-square");
  if (end.state === "failed") {
    head.append(icon("warning"), el("b", "", phrase("", end.kind, "没导出来")), close);
    card.replaceChildren(
      head,
      el("p", "", end.error),
      action("再导出一次", () => openExport(end.kind), "", "fe-main"),
    );
    return;
  }
  head.append(icon("tick"), el("b", "", end.name), close);
  const notes = el("ul");
  notes.append(...end.warnings.map(text => el("li", "", text)));
  card.replaceChildren(
    head,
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
        void follow(body.kind, Promise.resolve({ code, body }));
    },
    () => {},
  );
}
