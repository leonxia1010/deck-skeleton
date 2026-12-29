import { type CommandId, menuItem, perform, tickItem } from "./commands.ts";
import { dirtyState } from "./chrome.ts";
import { copied } from "./doc.js";
import { exporting, openExport } from "./export.ts";
import * as host from "./host.ts";
import { type Choice, type Item, openMenu, type Spot } from "./menu.ts";
import { t } from "./dom.js";
import { pageReaders } from "./readers.ts";
import { colour } from "./text.js";
import { editing, onPages } from "./ui.ts";
import { takesItems } from "./variants.ts";

export const COLOURS = [
  "tx1",
  "tx2",
  "bg1",
  "bg2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
];

export const languageName = (lang: string) => (/^zh/.test(lang) ? "中文" : lang.toUpperCase());
export const versionName = ({ id, name }: host.Version) => name.zh || id;
export const audienceName = (version: host.Version) =>
  host
    .alike(version)
    .map(({ id, name }) => t(name.zh, name.en) || id)
    .join(t("、", ", "));

export function pickColour(at: Spot): void {
  const theme = getComputedStyle(host.current().el);
  openMenu(at, [
    {
      swatches: COLOURS.map((name): Choice => ({
        label: name,
        swatch: theme.getPropertyValue(`--${name}`).trim(),
        run: () => colour(name),
      })),
    },
    menuItem("text-color-clear", { swatch: "" }),
  ]);
}

export const moreWordsMenu = (at: Spot) =>
  openMenu(at, [tickItem("text-superscript", { icon: "superscript" })]);

const editItems = (): Item[] => (["undo", "redo", "find-open"] as const).map(id => menuItem(id));
const EXPORTS = [
  ["export-pptx", "pptx"],
  ["export-pdf", "pdf"],
  ["export-web", "web"],
] as const;
export const keptExportMenu = (at: Spot, id: string) =>
  openMenu(
    at,
    EXPORTS.map(([command, kind]) =>
      menuItem(command, { off: exporting(), run: () => void openExport(kind, id) }),
    ),
  );
const exportItems = (): Item[] => [
  ...(copied ? [menuItem("export-changes")] : []),
  ...EXPORTS.map(([command]) => menuItem(command)),
  menuItem("export-review"),
  "-",
  menuItem("export-deck"),
  "-",
  menuItem("print"),
];
const viewItems = (): Item[] => [
  tickItem("view-edit"),
  tickItem("view-overview"),
  menuItem("page-find"),
  "-",
  tickItem("view-rail-toggle"),
  tickItem("notes-toggle"),
  tickItem("view-guides"),
  tickItem("snap-toggle"),
  "-",
  tickItem("master-enter"),
];

export function moreMenu(at: Spot): void {
  const { unsaved } = dirtyState();
  openMenu(at, [
    { title: unsaved ? `${unsaved} 处没保存` : "都存好了" },
    { label: "编辑", icon: "undo", sub: editItems() },
    { label: "视图", icon: "eye", sub: viewItems() },
    { label: "导出", icon: "export", sub: exportItems() },
    "-",
    menuItem("history-open", { icon: "clock" }),
    menuItem("receive-open", { icon: "down" }),
  ]);
}
export const viewMenu = (at: Spot) => openMenu(at, viewItems());
export const exportMenu = (at: Spot) => openMenu(at, exportItems());
export function saveMenu(at: Spot): void {
  const { unsaved } = dirtyState();
  openMenu(at, [
    menuItem("save"),
    menuItem("save-discard", {
      label: `放弃 ${unsaved} 处没保存的改动`,
      danger: true,
      sure: `再点一次就放弃 ${unsaved} 处`,
    }),
  ]);
}
export const showMenu = (at: Spot) =>
  openMenu(at, [
    { title: "放映" },
    menuItem("show-from-current", { icon: "play", label: "从这一页放" }),
    menuItem("show-from-start", { icon: "undo", label: "从头放" }),
    menuItem("presenter-open", { icon: "window", key: "" }),
  ]);
export const commentMenu = (at: Spot) =>
  openMenu(at, [
    menuItem("comment-new", { key: "C" }),
    tickItem("comment-panel-toggle", { label: "批注清单" }),
    "-",
    tickItem("comment-show-resolved"),
    menuItem("comment-copy-all"),
  ]);
export const zoomMenu = (at: Spot) =>
  openMenu(at, [
    menuItem("view-zoom-in"),
    menuItem("view-zoom-out"),
    "-",
    tickItem("view-fit"),
    tickItem("view-zoom-full"),
  ]);

const pick = (id: CommandId, label: string, chosen: boolean, run: () => void): Choice => ({
  id,
  label,
  ticked: chosen,
  on: chosen,
  run: () => chosen || run(),
});
export function languageMenu(at: Spot): void {
  const { index, lang } = host.current();
  openMenu(
    at,
    host.deck.langs.map(other =>
      pick("lang-switch", languageName(other), other === lang, () => host.show(index, other)),
    ),
  );
}
export function nextLanguage(): void {
  const { index, lang } = host.current(),
    { langs } = host.deck;
  host.show(index, langs[(langs.indexOf(lang) + 1) % langs.length]);
}
export function nextVersion(): void {
  const all = host.versionsHere(),
    now = host.version()!,
    at = all.indexOf(editing() ? now : host.alike(now)[0]!);
  pickVersion(all[(at + 1) % all.length]!.id);
}
export function audienceMenu(at: Spot): void {
  const now = host.version();
  openMenu(
    at,
    host
      .versions()
      .map(version =>
        pick("audience-switch", versionName(version), version.id === now?.id, () =>
          pickVersion(version.id),
        ),
      ),
  );
}
export function pickVersion(id: string): void {
  host.setVersion(id);
  const version = host.version();
  const count = host.list().filter(host.inVersion).length;
  if (version)
    host.toast(
      editing()
        ? `${versionName(version)}｜${count} 页`
        : t(`${audienceName(version)}｜${count} 页`, `${audienceName(version)} | ${count} slides`),
      2000,
    );
}

export type Held = { readonly words: boolean; readonly image: boolean };
export function blockMenu(at: Spot, { words, image }: Held): void {
  openMenu(at, [
    ...(words ? [menuItem("text-edit-enter", { label: "改字" })] : []),
    ...(image ? [menuItem("image-replace-button")] : []),
    ...(onPages() ? [menuItem("comment-new", { label: "写批注" }), menuItem("ask-open")] : []),
    "-",
    menuItem("block-delete", { label: "删掉", danger: true }),
  ]);
}

export function pageMenu(at: Spot, pages: string, hidden: boolean, files: readonly string[]): void {
  const step = (label: string, key: string, drawn: string): Choice =>
    menuItem("page-reorder-key", {
      label,
      key: drawn,
      run: () => perform("page-reorder-key", { key }),
    });
  openMenu(at, [
    menuItem("page-duplicate", { label: `复制${pages}` }),
    menuItem("page-new-quick"),
    ...takesItems(files),
    "-",
    menuItem("page-hide", { label: `${hidden ? "取消隐藏" : "隐藏"}${pages}` }),
    menuItem("show-from-current"),
    menuItem("page-layout-menu"),
    { label: "给谁看", sub: pageReaders() },
    "-",
    menuItem("section-new"),
    {
      label: "移动",
      sub: [step("往前一格", "ArrowUp", "⌘↑"), step("往后一格", "ArrowDown", "⌘↓")],
    },
    "-",
    menuItem("page-delete", { label: `删除${pages}`, danger: true }),
  ]);
}
export function layoutMenu(at: Spot, master: boolean): void {
  openMenu(at, [
    menuItem("layout-new"),
    ...(master
      ? []
      : [
          menuItem("layout-duplicate"),
          menuItem("layout-rename"),
          "-" as const,
          menuItem("layout-delete", { danger: true }),
        ]),
  ]);
}
