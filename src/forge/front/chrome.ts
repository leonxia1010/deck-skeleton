import { homeKey, whereOf } from "./address.js";
import { askBar } from "./ask.ts";
import { commandButton, dropdown, marks, relabel } from "./buttons.ts";
import { placeBox } from "./canvas.js";
import type { CommandId } from "./commands.ts";
import { canRedo, typing } from "./doc.js";
import { el, stage } from "./dom.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { languageName, versionName } from "./menus.ts";
import { clearWarning, drawBanner } from "./notice.ts";
import { counts, left, rows } from "./pages.js";
import { drawBar } from "./show.ts";
import { mountSide } from "./side.ts";
import { cur } from "./text.js";
import { unread } from "./threads.js";
import { editing, inMaster, zoomNow } from "./ui.ts";

type Dirty = {
  readonly unsaved: number;
  readonly failed: number;
  readonly saving: boolean;
  readonly pages: Readonly<Record<string, number>>;
};
let state: Dirty = { unsaved: 0, failed: 0, saving: false, pages: {} };
export const dirtyState = (): Dirty => ({ ...state, unsaved: state.unsaved + typing() });

const part = (id: string, ...nodes: Node[]) => {
  const node = el("div");
  node.id = id;
  node.append(...nodes);
  return node;
};
export const room = part("fe-room");
const deckName = el("span", "fe-name");
const show = (node: HTMLElement, on: boolean) => void (node.hidden = !on);

type Parts = Readonly<
  Record<
    | "undoing"
    | "saving"
    | "save"
    | "chip"
    | "language"
    | "audience"
    | "percent"
    | "showing"
    | "newPage"
    | "newLayout"
    | "badge",
    HTMLElement
  >
>;
let parts: Parts | null = null;

function split(...ids: CommandId[]): HTMLElement {
  const group = el("span", "fe-split");
  group.append(...ids.map((id, at) => commandButton(id, "icon", undefined, at ? "fe-caret" : "")));
  return group;
}
function build(): Parts {
  const undoing = el("span", "fe-split"),
    saving = el("span", "fe-split fe-saving"),
    save = commandButton("save", "text"),
    chip = commandButton("audience-first", "text", "", "fe-chip");
  undoing.append(commandButton("undo", "icon"), commandButton("redo", "icon"));
  saving.append(save, commandButton("menu-save", "icon"));
  chip.append(icon("close"));
  const newPage = commandButton("page-new-dialog", "both"),
    newLayout = commandButton("layout-new", "both", "添加版式"),
    showing = split("show-from-current", "menu-show"),
    comments = split("comment-panel-toggle", "menu-comment"),
    badge = el("i", "fe-badge");
  comments.firstElementChild!.append(badge);
  const language = commandButton("lang-switch", "both"),
    audience = commandButton("audience-switch", "both"),
    percent = commandButton("menu-zoom", "text"),
    zoom = el("span", "fe-zoom"),
    adding = el("span", "fe-adding"),
    help = commandButton("view-shortcuts", "text", "?", "fe-square");
  adding.append(
    commandButton("insert-text", "icon"),
    dropdown("insert-shape-menu"),
    commandButton("insert-table", "icon"),
    commandButton("insert-image", "icon"),
    dropdown("insert-web-menu"),
    dropdown("insert-component-menu"),
  );
  zoom.append(
    commandButton("view-zoom-out", "icon"),
    percent,
    commandButton("view-zoom-in", "icon"),
  );

  const side = part("fe-side");
  mountSide(side);
  document.body.append(
    part(
      "fe",
      part(
        "fe-top",
        commandButton("view-rail-toggle", "icon"),
        deckName,
        commandButton("menu-more", "icon"),
        chip,
        el("span", "fe-gap"),
        undoing,
        saving,
      ),
      part(
        "fe-r2",
        commandButton("menu-view", "text"),
        newPage,
        newLayout,
        el("span", "fe-gap"),
        showing,
        commandButton("view-right-toggle", "icon"),
        comments,
        commandButton("menu-export", "both"),
      ),
      part("fe-rail", left),
      room,
      part(
        "fe-foot",
        askBar,
        part(
          "fe-dock",
          adding,
          commandButton("ask-open", "both", undefined, "fe-askb"),
          language,
          audience,
          zoom,
          help,
        ),
      ),
      side,
    ),
  );
  return {
    undoing,
    saving,
    save,
    chip,
    language,
    audience,
    percent,
    showing,
    newPage,
    newLayout,
    badge,
  };
}

function saveWords({ unsaved, failed, saving }: Dirty): string {
  return saving ? "正在保存" : failed ? `${failed} 处没存上` : `保存 ${unsaved} 处`;
}
function drawSaving({ undoing, saving, save }: Parts): void {
  const { unsaved, failed, saving: busy } = dirtyState();
  show(undoing, unsaved > 0 || canRedo() || cur !== null);
  show(saving, unsaved > 0 || busy);
  relabel(save, saveWords(dirtyState()));
  save.classList.toggle("fe-failed", failed > 0 && !busy);
}
export function refresh(): void {
  if (!editing()) return drawBar();
  if (!parts) return;
  const { lang } = host.current(),
    version = host.version(),
    unseen = unread();
  deckName.textContent = host.deck.titles[lang] ?? "";
  drawSaving(parts);
  show(parts.language, host.deck.langs.length > 1);
  relabel(parts.language, languageName(lang));
  show(parts.audience, version !== null);
  show(parts.chip, version !== null && version.id !== host.versions()[0]!.id);
  if (version) {
    relabel(parts.audience, versionName(version));
    relabel(parts.chip, versionName(version));
    parts.chip.title = `回到「${versionName(host.versions()[0]!)}」`;
  }
  showZoom();
  show(parts.showing, !inMaster());
  show(parts.newPage, !inMaster());
  show(parts.newLayout, inMaster());
  show(parts.badge, unseen > 0);
  parts.badge.textContent = `${unseen}`;
  marks();
  drawBanner();
  placeBox();
}

export function showZoom(): void {
  if (parts) relabel(parts.percent, `${Math.round(zoomNow() * 100)}%`);
}
export function mountChrome(): void {
  parts = build();
  document
    .getElementById("fe")!
    .addEventListener("touchstart", e => e.stopPropagation(), { passive: true });
  document.addEventListener("deck:comments", () => {
    counts();
    refresh();
  });
  document.addEventListener("selectionchange", () => {
    if (cur) marks();
  });
  document.addEventListener("deck:dirty", e => {
    state = (e as CustomEvent<Dirty>).detail;
    drawSaving(parts!);
    if (!state.unsaved) clearWarning();
    rows().forEach((row: HTMLElement & { _s: Element }) =>
      row.classList.toggle("dirty", !!state.pages[homeKey(whereOf(row._s))]),
    );
    setTimeout(refresh, 0);
  });
  stage!.addEventListener("input", () => drawSaving(parts!));
  addEventListener("resize", () => setTimeout(refresh, 0));
}
