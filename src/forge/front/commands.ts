import { align, BIG, cancelDrag, dropSels, fillable, kindOf, nudge, one, picked, pickAlign, pickFill, pickImage, remove, select, snapOn, toggleSnap, whyNot } from "./canvas.js";
import { help, marks, MV_NO, pickColour, refresh, say, tip } from "./chrome.js";
import { cardOpen, closeCard, commentOnPage, newComment, panelField } from "./comments.js";
import { redo, save, undo } from "./doc.js";
import * as host from "./host.ts";
import { addLayout, blankPage, chosen, copyLayout, copyPages, deletePages, dropLayout, hiddenPage, hidePages, layoutHere, movePages, newPageDlg, pickAll, pickLayout, rename, rowOf } from "./pages.js";
import { closeDlg, dlg, menu } from "./pop.js";
import { addLine, askLink, bold, breakLine, canMerge, cellRow, colour, commit, cur, dropLine, isBold, isItalic, isLink, isSupNow, isUnder, italic, mergeParas, splitPara, start, step, sup, typingCell, typingPara, underline, unitAt } from "./text.js";
import { backToEdit, editing, enter, flipSide, full, go, inMaster, onPages, openFind, play, revealSide, toggleGuides, toggleNotes, ui } from "./ui.ts";

export type Scope = "top" | "typing" | "rail" | "blocks" | "over" | "master" | "edit" | "show" | "any";
type Letter = "A" | "B" | "C" | "D" | "F" | "G" | "I" | "L" | "M" | "N" | "O" | "P" | "S" | "U" | "V" | "Y" | "Z";
type Key = Letter | "?" | "？" | "Enter" | "Escape" | "Backspace" | "Delete" | "Home" | "End" | "PageUp" | "PageDown" | `Arrow${"Up" | "Down" | "Left" | "Right"}`;
export type Chord = `${"⌥" | ""}${"⇧" | ""}${"⌘" | ""}${Key}`;
export type Press = { readonly button?: HTMLElement; readonly key?: string };
type Words = readonly [zh: string, en: string];
export type Command = {
  readonly name: Words;
  readonly short?: Words;
  readonly icon?: string;
  readonly menu?: true;
  readonly tip?: string;
  readonly help?: string;
  readonly helpKeys?: string;
  readonly keys?: readonly Chord[];
  readonly scope: Scope;
  readonly inFields?: true;
  readonly exact?: true;
  readonly when?: (press: Press) => boolean;
  readonly on?: () => boolean;
  readonly run: (press: Press) => void;
};

const TOWARD: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const push = (key = "", by = 1) => {
  const [x, y] = TOWARD[key]!;
  nudge(x * by, y * by);
};
const typing = () => cur !== null;
const onlyOne = () => one() as HTMLElement | null;
const fieldInPanel = () => panelField() as HTMLElement | null;
const dragging = () => cancelDrag as (() => void) | null;
const picking = () => ui.mode.is === "pick";
const open = (node: Element) => node.classList.contains("open");
const onLayout = () => inMaster() && host.current().el.getAttribute("data-layer") === "layout";
const several = (count: number) => () => picked().length >= count;
const wordsOf = (block: Element) => unitAt(block.querySelector(":scope > .tb") ?? block);

const COMMANDS = {
  "comment-close": { name: ["关上批注", "Close comment"], keys: ["Escape"], scope: "top", inFields: true, when: cardOpen, run: () => closeCard() },
  "comment-pick-cancel": { name: ["不挑位置了", "Stop picking"], keys: ["Escape"], scope: "top", inFields: true, when: picking, run: () => enter({ is: "idle" }) },
  "panel-leave-field": { name: ["离开输入框", "Leave field"], keys: ["Escape"], scope: "top", inFields: true, when: () => fieldInPanel() !== null, run: () => fieldInPanel()?.blur() },
  "page-new-dialog-cancel": { name: ["取消", "Cancel"], keys: ["Escape"], scope: "top", inFields: true, when: () => open(dlg), run: () => closeDlg() },
  "move-cancel": { name: ["不挪了", "Cancel move"], keys: ["Escape", "⌥Escape"], scope: "top", inFields: true, when: () => dragging() !== null, run: () => dragging()?.() },
  "menu-close": {
    name: ["关掉菜单", "Close menu"], keys: ["Escape"], scope: "top", when: () => editing() && (open(menu) || open(host.shortcutList())),
    run: () => (open(menu) ? menu : host.shortcutList()).classList.remove("open"),
  },
  "comment-on-page": { name: ["批注整页", "Comment on slide"], keys: ["Enter"], scope: "top", when: picking, run: () => commentOnPage() },

  "text-edit-exit": { name: ["退出打字", "Stop typing"], help: "打字时：退出打字", keys: ["Escape", "⌘Enter"], scope: "typing", run: () => commit() },
  "text-line-break": { name: ["打字时换行", "Line break"], keys: ["⇧Enter", "⌥⇧Enter"], scope: "typing", run: () => breakLine() },
  "text-split-paragraph": { name: ["拆出新的一段", "New paragraph"], help: "从光标处拆出新的一段，列表里多一条。表格格子里是换行", helpKeys: "回车（打字时）", keys: ["Enter", "⌥Enter"], scope: "typing", run: () => splitPara() },
  "text-merge-paragraph": { name: ["并成一段", "Merge paragraphs"], keys: ["Backspace", "Delete"], scope: "typing", when: ({ key }) => canMerge(key === "Backspace"), run: ({ key }) => mergeParas(key === "Backspace") },
  "text-undo-typing": { name: ["撤销", "Undo"], keys: ["⌘Z"], scope: "typing", run: () => step(true) },
  "text-redo-typing": { name: ["重做", "Redo"], keys: ["⇧⌘Z", "⌘Y"], scope: "typing", run: () => step(false) },
  "text-bold": { name: ["加粗", "Bold"], short: ["", ""], icon: "B", keys: ["⌘B"], scope: "typing", when: typing, on: isBold, run: () => bold() },
  "text-italic": { name: ["斜体", "Italic"], short: ["", ""], icon: "I", keys: ["⌘I"], scope: "typing", when: typing, on: isItalic, run: () => italic() },
  "text-underline": { name: ["下划线", "Underline"], short: ["", ""], icon: "U", keys: ["⌘U"], scope: "typing", when: () => typing() && !isLink(), on: () => !isLink() && isUnder(), run: () => underline() },
  "text-superscript": { name: ["上标", "Superscript"], short: ["", ""], icon: "x²", scope: "typing", when: typing, on: isSupNow, run: () => sup() },
  "text-link-add": { name: ["链接", "Link"], tip: "给选中的字加链接", scope: "typing", when: typing, on: isLink, run: () => askLink() },
  "text-color-menu": { name: ["颜色", "Colour"], icon: "A", menu: true, tip: "给选中的字上色", scope: "typing", when: typing, run: ({ button }) => pickColour(button) },
  "text-color-clear": { name: ["去掉颜色", "Remove colour"], scope: "typing", when: typing, run: () => colour("") },
  "text-add-paragraph-button": { name: ["加一条", "Add item"], tip: "在这一条下面加一条。打字时按回车也行", scope: "typing", when: () => typing() && !!typingPara(), run: () => addLine() },
  "text-del-paragraph-button": { name: ["删这一条", "Delete item"], tip: "删掉光标所在的这一条", scope: "typing", when: () => typing() && !!typingPara(), run: () => dropLine() },
  "table-row-add-typing": { name: ["加一行", "Add row"], tip: "在光标所在的这一行下面加一行", scope: "typing", when: () => !!typingCell(), run: () => cellRow("row-add") },
  "table-row-del-typing": { name: ["删一行", "Delete row"], tip: "删掉光标所在的这一行", scope: "typing", when: () => !!typingCell(), run: () => cellRow("row-del") },

  "page-new-quick": { name: ["新建页", "New slide"], keys: ["Enter"], scope: "rail", run: () => blankPage(layoutHere()) },
  "page-delete": { name: ["删除页", "Delete slide"], keys: ["Delete", "Backspace"], scope: "rail", run: () => deletePages() },
  "page-duplicate": { name: ["复制页", "Duplicate slide"], tip: "复制选中的页，放在后面（缩略图栏里 ⌘D）", keys: ["⌘D"], scope: "rail", when: onPages, run: () => copyPages() },
  "page-select-all": { name: ["选中全部页", "Select all slides"], keys: ["⌘A"], scope: "rail", run: () => pickAll() },
  "page-reorder-key": { name: ["挪这一页", "Move slide"], keys: ["⌘ArrowUp", "⌘ArrowDown"], scope: "rail", run: ({ key }) => movePages(key === "ArrowUp" ? -1 : 1) },

  "text-edit-enter": {
    name: ["改这一块的字", "Edit text"], help: "选中一块字时进去打字并全选", keys: ["Enter"], scope: "blocks",
    when: () => {
      const block = onlyOne();
      return block !== null && !!wordsOf(block) && !whyNot(block);
    },
    run: () => {
      const unit = wordsOf(onlyOne()!);
      dropSels();
      start(unit);
      getSelection()!.selectAllChildren(unit);
    },
  },
  "block-delete": { name: ["删掉选中的", "Delete"], help: "选中时：删掉选中的，⌘Z 能撤销", helpKeys: "Delete　退格", keys: ["Delete", "Backspace"], scope: "blocks", run: () => remove() },
  "move-nudge": { name: ["挪 1 磅", "Nudge"], help: "选中时：挪 1 磅，按住 Shift 挪 10 磅", helpKeys: "方向键", keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"], scope: "blocks", run: ({ key }) => push(key) },
  "move-nudge-big": { name: ["挪 10 磅", "Nudge more"], keys: ["⇧ArrowUp", "⇧ArrowDown", "⇧ArrowLeft", "⇧ArrowRight"], scope: "blocks", run: ({ key }) => push(key, BIG) },
  "select-clear": { name: ["什么都不选", "Deselect"], help: "选中时：什么都不选", keys: ["Escape"], scope: "blocks", run: () => select(null) },
  "fill-menu": { name: ["填充", "Fill"], menu: true, tip: "给选中的框、形状或一段字换底色", scope: "blocks", when: () => fillable(picked()).length > 0, run: ({ button }) => pickFill(button) },
  "fill-more": { name: ["更多颜色…", "More colours…"], scope: "blocks", run: () => revealSide("format") },
  "align-menu": { name: ["对齐", "Align"], menu: true, tip: "选中两样以上：靠左、靠右、居中；三样以上能等距", help: "选中两样以上，点「开始」里的「对齐 ▾」：左右上下、居中；三样以上能等距", helpKeys: "对齐", scope: "blocks", when: several(2), run: ({ button }) => pickAlign(button) },
  "align-left": { name: ["左对齐", "Align left"], scope: "blocks", when: several(2), run: () => align("l") },
  "align-center-x": { name: ["水平居中", "Align centre"], scope: "blocks", when: several(2), run: () => align("cx") },
  "align-right": { name: ["右对齐", "Align right"], scope: "blocks", when: several(2), run: () => align("r") },
  "align-top": { name: ["顶对齐", "Align top"], scope: "blocks", when: several(2), run: () => align("t") },
  "align-center-y": { name: ["垂直居中", "Align middle"], scope: "blocks", when: several(2), run: () => align("cy") },
  "align-bottom": { name: ["底对齐", "Align bottom"], scope: "blocks", when: several(2), run: () => align("b") },
  "distribute-x": { name: ["横向等距", "Distribute horizontally"], scope: "blocks", when: several(3), run: () => align("dx") },
  "distribute-y": { name: ["纵向等距", "Distribute vertically"], scope: "blocks", when: several(3), run: () => align("dy") },
  "image-replace-button": {
    name: ["换图", "Replace image"], tip: "选中一张图再点；双击图片也行", scope: "blocks",
    run: () => {
      const node = onlyOne();
      if (node && kindOf(node) === "image") pickImage(node);
      else tip("先点一下要换的那张图");
    },
  },

  "show-fullscreen": { name: ["全屏", "Full screen"], keys: ["F"], scope: "over", run: () => host.switchFullscreen() },
  "view-overview-close": { name: ["关掉总览", "Close overview"], keys: ["Escape", "O"], scope: "over", run: () => go({ at: "edit" }) },

  "state-master-unavailable": { name: ["母版视图里不能用", "Not in Master view"], keys: ["N", "O", "C", "⌘Enter", "⇧⌘Enter", "⇧⌘M"], scope: "master", inFields: true, run: () => say(MV_NO) },

  "undo": { name: ["撤销", "Undo"], icon: "↶", keys: ["⌘Z"], scope: "edit", run: () => undo() },
  "redo": { name: ["重做", "Redo"], icon: "↷", keys: ["⇧⌘Z", "⌘Y"], scope: "edit", run: () => redo() },
  "save": { name: ["保存", "Save"], keys: ["⌘S"], scope: "edit", inFields: true, run: () => save() },
  "find-open": { name: ["查找替换", "Find and replace"], help: "查找替换和改动历史", keys: ["⌘F"], exact: true, scope: "edit", inFields: true, run: () => openFind() },
  "page-next-prev-edit": { name: ["上一页、下一页", "Previous, next slide"], help: "没选中时：上一页、下一页", helpKeys: "↑　↓", keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"], scope: "edit", run: ({ key }) => host.show(host.current().index + (/Down|Right/.test(key!) ? 1 : -1)) },
  "page-first-last": { name: ["第一页、最后一页", "First, last slide"], keys: ["Home", "End"], scope: "edit", run: ({ key }) => host.show(key === "Home" ? 0 : host.list().length - 1) },
  "page-new-dialog": { name: ["新建页", "New slide"], tip: "在这一页后面新建一页（缩略图栏里按回车）", scope: "edit", when: onPages, run: () => newPageDlg() },
  "page-hide": { name: ["隐藏页", "Hide slide"], tip: "放映和导出时跳过选中的页，再点一次取消隐藏", scope: "edit", when: onPages, on: () => onPages() && chosen().every(hiddenPage), run: () => hidePages() },
  "page-layout-menu": { name: ["版式", "Layout"], menu: true, tip: "给这一页换版式", scope: "edit", when: onPages, run: ({ button }) => pickLayout(button) },
  "layout-new": { name: ["新建版式", "New layout"], short: ["新建", "New"], tip: "在这个版式后面新建一个空版式", scope: "edit", when: inMaster, run: () => addLayout() },
  "layout-duplicate": { name: ["复制版式", "Duplicate layout"], short: ["复制", "Duplicate"], tip: "复制这个版式", scope: "edit", when: onLayout, run: () => copyLayout() },
  "layout-rename": { name: ["重命名版式", "Rename layout"], short: ["重命名", "Rename"], tip: "给这个版式改名", scope: "edit", when: onLayout, run: () => rename(rowOf(host.current().el)) },
  "layout-delete": { name: ["删除版式", "Delete layout"], short: ["删除", "Delete"], tip: "删除这个版式", scope: "edit", when: onLayout, run: () => dropLayout() },
  "snap-toggle": { name: ["自动对齐", "Snap"], tip: "拖动和改大小时自动贴线。按住 ⌥ 拖，这一次不贴", scope: "edit", on: () => snapOn, run: () => toggleSnap() },
  "show-from-current": { name: ["从这一页放映", "Present from this slide"], short: ["从这一页放", "From this slide"], keys: ["⌘Enter"], scope: "edit", inFields: true, when: onPages, run: () => play(false) },
  "show-from-start": { name: ["从头放映", "Present from the start"], short: ["从头放", "From the start"], help: "从头放映；Esc 回来", keys: ["⇧⌘Enter"], scope: "edit", inFields: true, when: onPages, run: () => play(true) },
  "presenter-open": { name: ["讲者视图", "Presenter view"], tip: "讲者视图", keys: ["P"], scope: "any", when: ({ key }) => editing() && onPages() && host.canShowNotes() && (!key || ui.view.at === "over"), run: () => host.openPresenter() },
  "comment-panel-toggle": { name: ["批注栏", "Comments panel"], tip: "显示或收起右栏", scope: "edit", on: () => ui.side !== null, run: () => flipSide("comments") },
  "history-open": { name: ["改动历史和存档", "History"], scope: "edit", run: () => revealSide("history") },
  "view-edit": { name: ["编辑", "Edit"], scope: "edit", on: onPages, run: () => go({ at: "edit" }) },
  "view-overview": { name: ["总览", "Overview"], keys: ["O"], scope: "edit", when: onPages, run: () => go({ at: "over" }) },
  "view-show": { name: ["放映", "Present"], tip: "从这一页放映（⌘↩）", scope: "edit", when: onPages, run: () => play(false) },
  "master-enter": {
    name: ["母版", "Master"], tip: "母版视图（M）：看和改母版、各个版式", help: "母版视图：看和改母版、各个版式。再按 M 或 Esc 回来", keys: ["M"], scope: "edit", on: inMaster,
    run: () => go({ at: inMaster() ? "edit" : "master" }),
  },
  "master-leave": { name: ["退出母版视图", "Leave Master view"], keys: ["Escape"], scope: "edit", when: inMaster, run: () => go({ at: "edit" }) },
  "view-right-toggle": { name: ["右栏", "Side panel"], tip: "显示或收起右栏", scope: "edit", on: () => ui.side !== null, run: () => flipSide("comments") },
  "view-guides": { name: ["出血线", "Bleed guides"], keys: ["G"], scope: "edit", on: () => document.body.classList.contains("guides"), run: () => toggleGuides() },

  "show-exit": { name: ["回到编辑", "Back to editing"], keys: ["Escape"], scope: "show", when: () => ui.view.at === "show" && ui.view.from === "edit" && !full(), run: () => (full() ? void document.exitFullscreen() : backToEdit()) },

  "comment-new": { name: ["新建批注", "New comment"], tip: "新建批注（⇧⌘M）。选中了东西就挂在它上面；没选就点页面上一处或拖一个框（C）", help: "新建批注：挂在选中的东西或选中的字上", keys: ["⇧⌘M", "C"], scope: "any", inFields: true, when: onPages, on: picking, run: () => newComment() },
  "lang-switch": { name: ["换语言", "Switch language"], keys: ["L"], scope: "any", when: () => editing() && host.deck.langs.length > 1, run: () => host.switchLanguage() },
  "audience-switch": { name: ["换给谁看", "Switch version"], keys: ["V"], scope: "any", when: () => editing() && host.versionLabel() !== null, run: () => host.switchVersion() },
  "notes-toggle": { name: ["讲稿栏", "Notes"], keys: ["N"], scope: "any", when: () => editing() && onPages() && host.canShowNotes(), on: () => host.notesOpen() && host.versionHasNotes(), run: () => (host.versionHasNotes() ? toggleNotes() : host.pressNotes()) },
  "view-shortcuts": { name: ["快捷键", "Shortcuts"], tip: "快捷键说明（?）", keys: ["?", "？"], scope: "any", when: editing, run: () => help() },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;
export const commands = Object.entries(COMMANDS) as readonly (readonly [CommandId, Command])[];
export const commandOf = (id: CommandId): Command => COMMANDS[id];

export function perform(id: CommandId, press: Press = {}): void {
  commandOf(id).run(press);
  marks();
  setTimeout(refresh, 0);
}

const KEY_NAMES: Record<string, string> = { Escape: "Esc", Backspace: "退格", Enter: "回车" };
const labelOf = (chord: string) => (chord.includes("⌘") ? chord.replace("Enter", "↩") : chord.replace(/[A-Z][a-z]+$/, key => KEY_NAMES[key] ?? key));
const firstKey = (command: Command) => (command.keys?.[0] ? labelOf(command.keys[0]) : "");

export function faceOf(id: CommandId): string {
  const { icon, short, name, menu: opens } = commandOf(id);
  return [icon, (short ?? name)[0], opens && "▾"].filter(Boolean).join(" ");
}
export function tipOf(id: CommandId): string {
  const command = commandOf(id), key = firstKey(command);
  return command.tip ?? command.name[0] + (key && `（${key}）`);
}
export const usable = (id: CommandId, press: Press = {}) => commandOf(id).when?.(press) ?? true;
export type MenuItem = readonly [label: string, run: "" | ((button: HTMLElement) => void), colour: string | undefined, id: CommandId];
export function menuItem(id: CommandId, label = commandOf(id).name[0], colour?: string): MenuItem {
  return [label, usable(id) ? button => perform(id, { button }) : "", colour, id];
}

type HelpRow = readonly [keys: string, text: string];
const gestures = new Map<string, HelpRow>();
export const gesture = (id: string, keys: string, text: string) => void gestures.set(id, [keys, text]);
const commandRow = (ids: readonly CommandId[], joint = "、"): HelpRow => {
  const all = ids.map(commandOf);
  return [[...new Set(all.map(c => c.helpKeys ?? firstKey(c)))].join("　"), all.map(c => c.help ?? c.name[0]).join(joint)];
};
const letterRow = (id: CommandId): HelpRow => [commandOf(id).keys!.find(chord => chord.length === 1)!, `没选中时：${commandOf(id).name[0]}`];

export function helpRows(): HelpRow[] {
  const hand = (id: string) => gestures.get(id)!;
  return [
    ...["select-click", "text-edit-start", "select-multi-click", "select-lasso"].map(hand),
    commandRow(["text-edit-exit", "select-clear"], "。"),
    commandRow(["text-edit-enter"]),
    hand("move-drag"),
    commandRow(["align-menu"]),
    hand("snap-once-off"),
    commandRow(["move-nudge"]),
    commandRow(["block-delete"]),
    hand("image-replace-dblclick"),
    commandRow(["save"]),
    commandRow(["undo", "redo"]),
    commandRow(["text-bold", "text-italic", "text-underline"]),
    commandRow(["find-open"]),
    commandRow(["comment-new"]),
    commandRow(["text-split-paragraph"]),
    commandRow(["text-line-break"]),
    commandRow(["page-next-prev-edit"]),
    commandRow(["show-from-current", "show-from-start"]),
    commandRow(["master-enter"]),
    ...(["audience-switch", "lang-switch", "comment-new", "notes-toggle", "view-guides", "view-overview"] as const).filter(id => id !== "lang-switch" || host.deck.langs.length > 1).map(letterRow),
  ];
}
