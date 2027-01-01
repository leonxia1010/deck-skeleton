import {
  align,
  BIG,
  cancelDrag,
  editLocked,
  fillable,
  isKeep,
  kindOf,
  lockedOne,
  nudge,
  one,
  picked,
  pickAlign,
  pickFill,
  pickImage,
  remove,
  select,
  snapOn,
  toggleSnap,
} from "./canvas.js";
import { marks } from "./buttons.ts";
import { backToLine, closeAsk, openAsk } from "./ask.ts";
import { refresh } from "./chrome.ts";
import { copyTo, cutTo, duplicate, pasteFrom } from "./clipboard.ts";
import { canFlip, flip } from "./compare.ts";
import { boxOpen } from "./comment-box.ts";
import {
  closeThread,
  commentOnPage,
  copyComments,
  leaveBox,
  newComment,
  panelField,
  resolvedShown,
  showResolvedToo,
  threadOpen,
} from "./comments.ts";
import {
  act,
  canRedo,
  canUndo,
  copied,
  discard,
  opFor,
  rawOf,
  redo,
  undo,
  unsaved,
} from "./doc.js";
import { t } from "./dom.js";
import { exporting, openExport, openPack } from "./export.ts";
import { held } from "./held.ts";
import { closeFind, findOpen, found, openFind, replaceAll, replaceOne } from "./find.ts";
import { closeGoto, gotoOpen, openGoto } from "./goto.ts";
import * as host from "./host.ts";
import type { IconName } from "./icons.ts";
import {
  addRounded,
  addShape,
  addTable,
  addText,
  askPicture,
  componentMenu,
  shapeMenu,
  webMenu,
} from "./insert.ts";
import {
  alignMenu,
  canRound,
  cornerMenu,
  listMenu,
  strokeMenu,
  styleMenu,
  styles,
} from "./looks.ts";
import { type Choice, closeMenu, type Spot, step as stepMenu } from "./menu.ts";
import {
  audienceMenu,
  commentMenu,
  exportMenu,
  languageMenu,
  moreMenu,
  moreWordsMenu,
  nextLanguage,
  nextVersion,
  pickColour,
  pickVersion,
  saveMenu,
  showMenu,
  viewMenu,
  zoomMenu,
} from "./menus.ts";
import { closeModal, leaveModal, modalOpen, shortcutsOpen } from "./modal.ts";
import { lastBodyRow, parasOf, paraStep, rowStep } from "./pieces.ts";
import { newPageDlg } from "./new-page.ts";
import { MV_NO, say } from "./notice.ts";
import {
  addLayout,
  addPage,
  chosen,
  copyLayout,
  copyPages,
  currentRow,
  deletePages,
  dropLayout,
  hiddenPage,
  hidePages,
  layoutHere,
  movePages,
  pickAll,
  pickLayout,
  rename,
  rowMenu,
  rowOf,
} from "./pages.js";
import { sectionMenu, startsHere, startSection } from "./sections.ts";
import { askReceived } from "./received.ts";
import { focusFill, leaveField } from "./props.ts";
import { readersMenu } from "./readers.ts";
import { openShortcuts } from "./shortcuts.ts";
import { jump, jumping, stopJump, typeDigit } from "./show.ts";
import {
  addLine,
  askLink,
  bold,
  breakLine,
  canMerge,
  canType,
  cellRow,
  colour,
  commit,
  cur,
  dropLine,
  holdsWords,
  isBold,
  isItalic,
  isLink,
  isSupNow,
  isUnder,
  italic,
  mergeParas,
  saveHere,
  splitPara,
  step,
  sup,
  typeIn,
  typingCell,
  typingPara,
  underline,
} from "./text.js";
import { transitionMenu } from "./transitions.ts";
import {
  backToEdit,
  closeOverview,
  enter,
  flipSide,
  full,
  go,
  inMaster,
  onPages,
  play,
  revealSide,
  setRail,
  switchScreen,
  toggleBar,
  toggleGuides,
  toggleNotes,
  ui,
  working,
  zoomStep,
  zoomTo,
} from "./ui.ts";
import { stepTake, takesShown } from "./variants.ts";
import { editSource, saveSource, sourceOpen } from "./webs.ts";

export type Scope =
  | "menu"
  | "dialog"
  | "top"
  | "typing"
  | "words"
  | "rail"
  | "blocks"
  | "over"
  | "master"
  | "edit"
  | "show"
  | "any";
type Letter =
  | "A"
  | "B"
  | "C"
  | "D"
  | "F"
  | "G"
  | "H"
  | "I"
  | "K"
  | "L"
  | "M"
  | "N"
  | "O"
  | "P"
  | "S"
  | "U"
  | "V"
  | "X"
  | "Y"
  | "Z";
type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
type Key =
  | Letter
  | Digit
  | " "
  | "/"
  | "?"
  | "？"
  | "Enter"
  | "Escape"
  | "Tab"
  | "Backspace"
  | "Delete"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown"
  | `Arrow${"Up" | "Down" | "Left" | "Right"}`;
export type Chord = `${"⌥" | ""}${"⇧" | ""}${"⌘" | ""}${Key}`;
export type Press = { readonly at?: Spot; readonly key?: string; readonly clip?: ClipboardEvent };
type Words = readonly [zh: string, en: string];
export type Command = {
  readonly name: Words;
  readonly icon?: IconName;
  readonly menu?: true;
  readonly tip?: string;
  readonly keys?: readonly Chord[];
  readonly scope: Scope;
  readonly inFields?: true;
  readonly exact?: true;
  readonly native?: true;
  readonly when?: (press: Press) => boolean;
  readonly grey?: () => boolean;
  readonly on?: () => boolean;
  readonly run: (press: Press) => void;
};

const TOWARD: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const push = (key = "", by = 1) => {
  const [x, y] = TOWARD[key]!;
  nudge(x * by, y * by);
};
const typing = () => cur !== null;
const nothingMarked = () => getSelection()?.isCollapsed ?? true;
const onlyOne = () => one() as HTMLElement | null;
const fieldInPanel = () => panelField() as HTMLElement | null;
const dragging = () => cancelDrag as (() => void) | null;
const picking = () => ui.mode.is === "pick" && ui.mode.for === "comment";
const pointing = () => ui.mode.is === "pick" && ui.mode.for === "ask";
const mine = () => !host.isPresenter;
const onLayout = () => inMaster() && host.current().el.getAttribute("data-layer") === "layout";
const wholeList = () => {
  const now = held();
  return now.is === "one" && now.list && !now.typing ? now.node : null;
};
const wholeTable = () => {
  const now = held();
  return now.is === "one" && now.kind === "table" && !now.typing ? now.node : null;
};
const worded = () => {
  const now = held();
  return now.is === "one" && (now.words || now.kind === "words") && now.typing !== "cell"
    ? now.node
    : null;
};
const oneImage = () => {
  const node = onlyOne();
  return node !== null && kindOf(node) === "image";
};
const oneWeb = () => {
  const node = onlyOne();
  return node !== null && kindOf(node) === "html" ? rawOf(node) : null;
};
const movable = (count: number) => () => picked().length >= count && !picked().some(isKeep);

const dropChanges = async () => {
  const { error, count } = await discard();
  if (count === 0)
    return say(
      t(
        "没放弃：改动已经存好了，要撤就到改动历史里撤",
        "Nothing discarded: the changes are already saved. Undo them in History",
      ),
      [t("改动历史", "History"), () => revealSide("history")],
    );
  say(
    error === undefined
      ? `放弃了 ${count} 处改动`
      : t(
          `没放弃，${error}。改的还在页面上`,
          `Not discarded: ${error}. Your changes are still on the page`,
        ),
  );
};

const COMMANDS = {
  "comment-close": {
    name: ["关上批注", "Close comment"],
    keys: ["Escape"],
    scope: "top",
    inFields: true,
    when: () => boxOpen() || (threadOpen() && !ui.asking && ui.mode.is === "idle"),
    run: () => void (leaveBox() || closeThread()),
  },
  "comment-pick-cancel": {
    name: ["不挑位置了", "Stop picking"],
    keys: ["Escape"],
    scope: "top",
    inFields: true,
    when: picking,
    run: () => enter({ is: "idle" }),
  },
  "ask-close": {
    name: ["收起问 AI", "Close Ask AI"],
    keys: ["Escape"],
    scope: "top",
    inFields: true,
    when: () => ui.asking && (pointing() || !fieldInPanel()),
    run: () => (pointing() ? backToLine() : closeAsk()),
  },
  "panel-leave-field": {
    name: ["离开输入框", "Leave field"],
    keys: ["Escape"],
    scope: "top",
    inFields: true,
    when: () => fieldInPanel() !== null,
    run: () => leaveField(fieldInPanel()!),
  },
  "page-new-dialog-cancel": {
    name: ["取消", "Cancel"],
    keys: ["Escape"],
    scope: "dialog",
    inFields: true,
    when: ({ key }) => modalOpen() && (!key || !shortcutsOpen()),
    run: () => leaveModal(),
  },
  "web-source-save": {
    name: ["保存", "Save"],
    keys: ["⌘S"],
    scope: "dialog",
    inFields: true,
    when: sourceOpen,
    run: saveSource,
  },
  "shortcuts-close": {
    name: ["关掉说明", "Close shortcuts"],
    keys: ["Escape", "?", "？"],
    scope: "dialog",
    inFields: true,
    when: shortcutsOpen,
    run: () => closeModal(),
  },
  "move-cancel": {
    name: ["不挪了", "Cancel move"],
    keys: ["Escape", "⌥Escape"],
    scope: "top",
    inFields: true,
    when: () => dragging() !== null,
    run: () => dragging()?.(),
  },
  "menu-close": {
    name: ["关掉菜单", "Close menu"],
    keys: ["Escape"],
    scope: "menu",
    run: () => closeMenu(),
  },
  "find-close": {
    name: ["关掉查找", "Close find"],
    icon: "close",
    keys: ["Escape"],
    scope: "top",
    inFields: true,
    when: () => findOpen() && working() && !typing(),
    run: () => closeFind(),
  },
  "page-find-close": {
    name: ["关掉找页", "Close"],
    icon: "close",
    keys: ["Escape"],
    scope: "top",
    inFields: true,
    when: () => gotoOpen() && working() && !typing(),
    run: () => closeGoto(),
  },
  "menu-step": {
    name: ["菜单里上一项、下一项", "Previous, next item"],
    keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"],
    scope: "menu",
    run: ({ key }) => stepMenu(key!),
  },
  "comment-on-page": {
    name: ["批注整页", "Comment on slide"],
    keys: ["Enter"],
    scope: "top",
    when: picking,
    run: () => commentOnPage(),
  },

  "text-edit-exit": {
    name: ["退出打字", "Stop typing"],
    keys: ["Escape", "⌘Enter"],
    scope: "typing",
    run: () => commit(),
  },
  "text-line-break": {
    name: ["打字时换行", "Line break"],
    keys: ["⇧Enter", "⌥⇧Enter"],
    scope: "typing",
    run: () => breakLine(),
  },
  "text-split-paragraph": {
    name: ["拆出新的一段", "New paragraph"],
    keys: ["Enter", "⌥Enter"],
    scope: "typing",
    run: () => splitPara(),
  },
  "text-merge-paragraph": {
    name: ["并成一段", "Merge paragraphs"],
    keys: ["Backspace", "Delete"],
    scope: "typing",
    when: ({ key }) => canMerge(key === "Backspace"),
    run: ({ key }) => mergeParas(key === "Backspace"),
  },
  "text-undo-typing": {
    name: ["撤销", "Undo"],
    keys: ["⌘Z"],
    scope: "typing",
    run: () => step(true),
  },
  "text-redo-typing": {
    name: ["重做", "Redo"],
    keys: ["⇧⌘Z", "⌘Y"],
    scope: "typing",
    run: () => step(false),
  },
  "text-bold": {
    name: ["加粗", "Bold"],
    icon: "bold",
    keys: ["⌘B"],
    scope: "words",
    when: holdsWords,
    on: isBold,
    run: () => bold(),
  },
  "text-italic": {
    name: ["斜体", "Italic"],
    icon: "italic",
    keys: ["⌘I"],
    scope: "words",
    when: holdsWords,
    on: isItalic,
    run: () => italic(),
  },
  "text-underline": {
    name: ["下划线", "Underline"],
    icon: "underline",
    keys: ["⌘U"],
    scope: "words",
    when: () => holdsWords() && !isLink(),
    on: () => !isLink() && isUnder(),
    run: () => underline(),
  },
  "text-superscript": {
    name: ["上标", "Superscript"],
    icon: "superscript",
    scope: "words",
    when: holdsWords,
    on: isSupNow,
    run: () => sup(),
  },
  "text-link-add": {
    name: ["链接", "Link"],
    icon: "link",
    keys: ["⌘K"],
    scope: "words",
    when: holdsWords,
    on: isLink,
    run: ({ at }) => askLink(at),
  },
  "text-more-menu": {
    name: ["更多", "More"],
    icon: "caret",
    scope: "words",
    when: holdsWords,
    run: ({ at }) => moreWordsMenu(at!),
  },
  "text-color-menu": {
    name: ["颜色", "Colour"],
    menu: true,
    scope: "words",
    when: holdsWords,
    run: ({ at }) => pickColour(at!),
  },
  "text-color-clear": {
    name: ["去掉颜色", "Remove colour"],
    scope: "words",
    when: holdsWords,
    run: () => colour(""),
  },
  "text-add-paragraph-button": {
    name: ["加一条", "Add item"],
    tip: "在这一条下面加一条。打字时按回车也行",
    scope: "typing",
    when: () => !!typingPara() || !!wholeList(),
    run: () => {
      const list = wholeList();
      if (list) paraStep(list, "add", parasOf(list).length);
      else addLine();
    },
  },
  "text-del-paragraph-button": {
    name: ["删这一条", "Delete item"],
    tip: "删掉光标所在的这一条",
    scope: "typing",
    when: () => !!typingPara() || !!wholeList(),
    run: () => {
      const list = wholeList();
      if (list) paraStep(list, "del", parasOf(list).length - 1);
      else dropLine();
    },
  },
  "table-row-add-typing": {
    name: ["加一行", "Add row"],
    tip: "在光标所在的这一行下面加一行",
    scope: "typing",
    when: () => !!typingCell() || !!wholeTable(),
    run: () => {
      const table = wholeTable();
      if (table) rowStep(table, "add", lastBodyRow(table) + 1);
      else cellRow("row-add");
    },
  },
  "table-row-del-typing": {
    name: ["删一行", "Delete row"],
    tip: "删掉光标所在的这一行",
    scope: "typing",
    when: () => !!typingCell() || !!wholeTable(),
    run: () => {
      const table = wholeTable();
      if (table) rowStep(table, "del", lastBodyRow(table));
      else cellRow("row-del");
    },
  },

  "page-new-quick": {
    name: ["新建一页", "New slide"],
    keys: ["Enter"],
    scope: "rail",
    run: () => addPage(layoutHere(), null),
  },
  "page-delete": {
    name: ["删除页", "Delete slide"],
    keys: ["Delete", "Backspace"],
    scope: "rail",
    run: () => deletePages(),
  },
  "page-duplicate": {
    name: ["复制页", "Duplicate slide"],
    tip: "复制选中的页，放在后面（缩略图栏里 ⌘D）",
    keys: ["⌘D"],
    scope: "rail",
    when: onPages,
    run: () => copyPages(),
  },
  "page-select-all": {
    name: ["选中全部页", "Select all slides"],
    keys: ["⌘A"],
    scope: "rail",
    run: () => pickAll(),
  },
  "page-reorder-key": {
    name: ["挪这一页", "Move slide"],
    keys: ["⌘ArrowUp", "⌘ArrowDown"],
    scope: "rail",
    run: ({ key }) => movePages(key === "ArrowUp" ? -1 : 1),
  },

  "text-edit-enter": {
    name: ["改这一块的字", "Edit text"],
    keys: ["Enter"],
    scope: "blocks",
    when: () => canType(onlyOne()),
    run: () => typeIn(onlyOne()),
  },
  "text-style-menu": {
    name: ["文本样式", "Text style"],
    menu: true,
    scope: "blocks",
    when: () => worded() !== null && Object.keys(styles()).length > 0,
    run: ({ at }) => styleMenu(at!, worded()!),
  },
  "text-align-menu": {
    name: ["文字对齐", "Text alignment"],
    menu: true,
    scope: "blocks",
    when: () => worded() !== null,
    run: ({ at }) => alignMenu(at!, worded()!),
  },
  "text-list-menu": {
    name: ["列表", "List"],
    icon: "list",
    menu: true,
    scope: "blocks",
    when: () => worded() !== null,
    run: ({ at }) => listMenu(at!, worded()!),
  },
  "corner-menu": {
    name: ["圆角", "Corners"],
    icon: "corner",
    menu: true,
    scope: "blocks",
    when: () => {
      const block = onlyOne();
      return block !== null && canRound(block);
    },
    run: ({ at }) => cornerMenu(at!, onlyOne()!),
  },
  "stroke-menu": {
    name: ["边线", "Border"],
    menu: true,
    scope: "blocks",
    when: () => onlyOne() !== null,
    run: ({ at }) => strokeMenu(at!, onlyOne()!),
  },
  "block-delete": {
    name: ["删掉选中的", "Delete"],
    keys: ["Delete", "Backspace"],
    scope: "blocks",
    run: () => remove(),
  },
  "block-copy": {
    name: ["复制", "Copy"],
    keys: ["⌘C"],
    native: true,
    scope: "blocks",
    when: nothingMarked,
    run: ({ clip }) => void copyTo(clip!),
  },
  "block-cut": {
    name: ["剪切", "Cut"],
    keys: ["⌘X"],
    native: true,
    scope: "blocks",
    when: nothingMarked,
    run: ({ clip }) => cutTo(clip!),
  },
  "block-duplicate": {
    name: ["再来一份", "Duplicate"],
    keys: ["⌘D"],
    scope: "blocks",
    run: () => duplicate(),
  },
  "move-nudge": {
    name: ["挪 1 磅", "Nudge"],
    keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"],
    scope: "blocks",
    run: ({ key }) => push(key),
  },
  "move-nudge-big": {
    name: ["挪 10 磅", "Nudge more"],
    keys: ["⇧ArrowUp", "⇧ArrowDown", "⇧ArrowLeft", "⇧ArrowRight"],
    scope: "blocks",
    run: ({ key }) => push(key, BIG),
  },
  "select-clear": {
    name: ["什么都不选", "Deselect"],
    keys: ["Escape"],
    scope: "blocks",
    run: () => select(null),
  },
  "fill-menu": {
    name: ["填充", "Fill"],
    menu: true,
    scope: "blocks",
    when: () => fillable(picked()).length > 0,
    run: ({ at }) => pickFill(at!),
  },
  "fill-more": {
    name: ["更多颜色…", "More colours…"],
    scope: "blocks",
    run: () => {
      revealSide("format");
      focusFill();
    },
  },
  "align-menu": {
    name: ["对齐", "Align"],
    icon: "alignLeft",
    menu: true,
    scope: "blocks",
    when: movable(1),
    run: ({ at }) => pickAlign(at!),
  },
  "align-left": {
    name: ["左对齐", "Align left"],
    icon: "alignLeft",
    scope: "blocks",
    when: movable(1),
    run: () => align("l"),
  },
  "align-center-x": {
    name: ["水平居中", "Align centre"],
    icon: "alignCentreX",
    scope: "blocks",
    when: movable(1),
    run: () => align("cx"),
  },
  "align-right": {
    name: ["右对齐", "Align right"],
    icon: "alignRight",
    scope: "blocks",
    when: movable(1),
    run: () => align("r"),
  },
  "align-top": {
    name: ["顶对齐", "Align top"],
    icon: "alignTop",
    scope: "blocks",
    when: movable(1),
    run: () => align("t"),
  },
  "align-center-y": {
    name: ["垂直居中", "Align middle"],
    icon: "alignCentreY",
    scope: "blocks",
    when: movable(1),
    run: () => align("cy"),
  },
  "align-bottom": {
    name: ["底对齐", "Align bottom"],
    icon: "alignBottom",
    scope: "blocks",
    when: movable(1),
    run: () => align("b"),
  },
  "distribute-x": {
    name: ["横向等距", "Distribute horizontally"],
    icon: "spreadX",
    scope: "blocks",
    when: movable(3),
    run: () => align("dx"),
  },
  "distribute-y": {
    name: ["纵向等距", "Distribute vertically"],
    icon: "spreadY",
    scope: "blocks",
    when: movable(3),
    run: () => align("dy"),
  },
  "image-replace-button": {
    name: ["换图", "Replace image"],
    tip: "换图。双击图片，或把图片文件拖上去也行",
    scope: "blocks",
    when: () => oneImage() || oneWeb() !== null,
    run: () => pickImage(onlyOne()),
  },
  "web-still-remove": {
    name: ["去掉静止图", "Remove still image"],
    icon: "bin",
    scope: "blocks",
    when: () => oneWeb()?.poster !== undefined,
    run: () => act([opFor(onlyOne(), "image", { value: null })]),
  },
  "web-source-edit": {
    name: ["改源码", "Edit source"],
    scope: "blocks",
    when: () => oneWeb() !== null,
    run: () => void editSource(onlyOne()!),
  },
  "master-edit-this": {
    name: ["去母版里改", "Edit on the master"],
    scope: "blocks",
    when: () => lockedOne() !== null,
    run: () => editLocked(),
  },

  "view-overview-close": {
    name: ["关掉总览", "Close overview"],
    keys: ["Escape", "O"],
    scope: "over",
    run: () => closeOverview(),
  },

  "state-master-unavailable": {
    name: ["母版视图里不能用", "Not in Master view"],
    keys: ["N", "O", "C", "/", "⌘Enter", "⇧⌘Enter", "⇧⌘M"],
    scope: "master",
    inFields: true,
    run: () => say(MV_NO),
  },

  "undo": {
    name: ["撤销", "Undo"],
    icon: "undo",
    grey: () => !typing() && !canUndo(),
    keys: ["⌘Z"],
    scope: "edit",
    run: () => (typing() ? step(true) : undo()),
  },
  "redo": {
    name: ["重做", "Redo"],
    icon: "redo",
    grey: () => !typing() && !canRedo(),
    keys: ["⇧⌘Z", "⌘Y"],
    scope: "edit",
    run: () => (typing() ? step(false) : redo()),
  },
  "save": {
    name: ["保存", "Save"],
    keys: ["⌘S"],
    scope: "edit",
    inFields: true,
    run: () => saveHere(),
  },
  "save-discard": {
    name: ["放弃没保存的改动", "Discard changes"],
    scope: "edit",
    when: () => unsaved() > 0,
    run: () => dropChanges(),
  },
  "insert-text": { name: ["文字", "Text"], icon: "words", scope: "edit", run: () => addText() },
  "insert-shape-menu": {
    name: ["形状", "Shape"],
    icon: "square",
    menu: true,
    scope: "edit",
    run: ({ at }) => shapeMenu(at!),
  },
  "insert-rect": { name: ["方形", "Rectangle"], scope: "edit", run: () => addShape("rect") },
  "insert-round": {
    name: ["圆角方形", "Rounded rectangle"],
    scope: "edit",
    run: () => addRounded(),
  },
  "insert-circle": { name: ["圆形", "Circle"], scope: "edit", run: () => addShape("circle") },
  "insert-line": { name: ["线", "Line"], scope: "edit", run: () => addShape("line") },
  "insert-table": { name: ["表格", "Table"], icon: "table", scope: "edit", run: () => addTable() },
  "insert-image": {
    name: ["图片", "Image"],
    icon: "image",
    scope: "edit",
    run: () => askPicture(),
  },
  "insert-web-menu": {
    name: ["网页块", "Web block"],
    icon: "window",
    menu: true,
    scope: "edit",
    run: ({ at }) => void webMenu(at!),
  },
  "insert-component-menu": {
    name: ["组件", "Component"],
    icon: "component",
    menu: true,
    scope: "edit",
    run: ({ at }) => void componentMenu(at!),
  },
  "block-paste": {
    name: ["粘贴", "Paste"],
    keys: ["⌘V"],
    native: true,
    scope: "edit",
    when: working,
    run: ({ clip }) => pasteFrom(clip!),
  },
  "find-open": {
    name: ["查找替换", "Find and replace"],
    keys: ["⌘F"],
    exact: true,
    scope: "edit",
    inFields: true,
    run: () => openFind(),
  },
  "find-replace-one": {
    name: ["换这一处", "Replace"],
    scope: "edit",
    when: () => found() > 0,
    run: () => replaceOne(),
  },
  "find-replace-all": {
    name: ["全部换掉", "Replace all"],
    scope: "edit",
    when: () => found() > 0,
    run: () => replaceAll(),
  },
  "page-find": {
    name: ["按标题找页", "Find a slide"],
    keys: ["⇧⌘F"],
    scope: "edit",
    inFields: true,
    when: onPages,
    run: () => openGoto(),
  },
  "section-new": {
    name: ["从这一页起新开一节", "Start a section here"],
    scope: "edit",
    when: () => onPages() && !startsHere(chosen()[0]!),
    run: () => startSection(),
  },
  "page-first-last": {
    name: ["第一页、最后一页", "First, last slide"],
    keys: ["Home", "End"],
    scope: "any",
    when: () => ui.view.at !== "over" && mine(),
    run: ({ key }) => host.show(key === "Home" ? 0 : host.list().length - 1),
  },
  "take-step": {
    name: ["上一个、下一个方案", "Previous, next variant"],
    keys: ["⌥ArrowLeft", "⌥ArrowRight"],
    scope: "edit",
    when: takesShown,
    run: ({ key }) => stepTake(key === "ArrowLeft" ? -1 : 1),
  },
  "page-new-dialog": {
    name: ["添加幻灯片", "Add slide"],
    icon: "plus",
    tip: "在这一页后面加一页",
    scope: "edit",
    when: onPages,
    run: () => newPageDlg(),
  },
  "page-hide": {
    name: ["隐藏页", "Hide slide"],
    tip: "放映和导出时跳过选中的页，再点一次取消隐藏",
    scope: "edit",
    when: onPages,
    on: () => onPages() && chosen().every(hiddenPage),
    run: () => hidePages(),
  },
  "page-layout-menu": {
    name: ["换版式", "Change layout"],
    tip: "给这一页换版式",
    scope: "edit",
    when: onPages,
    run: ({ at }) => pickLayout(at ?? currentRow()),
  },
  "page-transition-menu": {
    name: ["切换", "Transition"],
    menu: true,
    scope: "edit",
    when: onPages,
    run: ({ at }) => transitionMenu(at!),
  },
  "audience-mark": {
    name: ["给谁看", "Audience"],
    menu: true,
    scope: "edit",
    run: ({ at }) => readersMenu(at!),
  },
  "layout-new": {
    name: ["新建版式", "New layout"],
    icon: "plus",
    tip: "在这个版式后面新建一个空版式",
    scope: "edit",
    when: inMaster,
    run: () => addLayout(),
  },
  "layout-duplicate": {
    name: ["复制版式", "Duplicate layout"],
    tip: "复制这个版式",
    scope: "edit",
    when: onLayout,
    run: () => copyLayout(),
  },
  "layout-rename": {
    name: ["重命名版式", "Rename layout"],
    tip: "给这个版式改名",
    scope: "edit",
    when: onLayout,
    run: () => rename(rowOf(host.current().el)),
  },
  "layout-delete": {
    name: ["删除版式", "Delete layout"],
    tip: "删除这个版式",
    scope: "edit",
    when: onLayout,
    run: () => dropLayout(),
  },
  "snap-toggle": {
    name: ["自动对齐", "Snap"],
    tip: "拖动和改大小时自动贴线。按住 ⌥ 拖，这一次不贴",
    scope: "edit",
    on: () => snapOn,
    run: () => toggleSnap(),
  },
  "show-from-current": {
    name: ["从这一页放映", "Present from this slide"],
    icon: "play",
    keys: ["⌘Enter"],
    scope: "edit",
    inFields: true,
    when: onPages,
    run: () => play(false),
  },
  "show-from-start": {
    name: ["从头放映", "Present from the start"],
    keys: ["⇧⌘Enter"],
    scope: "edit",
    inFields: true,
    when: onPages,
    run: () => play(true),
  },
  "presenter-open": {
    name: ["讲者视图", "Presenter view"],
    tip: "讲者视图",
    keys: ["P"],
    scope: "any",
    when: ({ key }) =>
      mine() && onPages() && host.canShowNotes() && (!key || ui.view.at !== "edit"),
    run: () => host.openPresenter(),
  },
  "comment-panel-toggle": {
    name: ["批注", "Comments"],
    icon: "comment",
    scope: "edit",
    on: () => ui.side === "comments",
    run: () => flipSide("comments"),
  },
  "comment-show-resolved": {
    name: ["显示已解决", "Show resolved"],
    scope: "edit",
    on: resolvedShown,
    run: () => showResolvedToo(!resolvedShown()),
  },
  "comment-copy-all": {
    name: ["复制全部批注", "Copy all comments"],
    scope: "edit",
    run: () => copyComments(),
  },
  "history-open": {
    name: ["改动历史", "History"],
    icon: "clock",
    scope: "edit",
    run: () => revealSide("history"),
  },
  "receive-open": {
    name: ["收稿", "Take in changes"],
    tip: "收别人发来的 .deck 文件：同事改过的稿子、对方写的批注、别的稿子里的页",
    icon: "down",
    scope: "edit",
    run: () => askReceived(),
  },
  "view-edit": {
    name: ["编辑", "Edit"],
    scope: "edit",
    on: onPages,
    run: () => go({ at: "edit" }),
  },
  "view-overview": {
    name: ["总览", "Overview"],
    icon: "grid",
    keys: ["O", "Escape"],
    scope: "any",
    when: ({ key }) =>
      mine() &&
      onPages() &&
      !(key === "Escape" && ui.view.at === "show" && ui.view.from === "edit"),
    run: () => go({ at: "over" }),
  },
  "master-enter": {
    name: ["母版视图", "Master view"],
    tip: "看和改母版、各个版式（M）",
    keys: ["M"],
    scope: "edit",
    on: inMaster,
    run: () => go({ at: inMaster() ? "edit" : "master" }),
  },
  "master-pick": {
    name: ["上一张、下一张", "Previous, next"],
    keys: ["ArrowUp", "ArrowDown"],
    scope: "master",
    run: ({ key }) => host.show(host.current().index + (key === "ArrowUp" ? -1 : 1)),
  },
  "master-leave": {
    name: ["退出母版视图", "Leave Master view"],
    keys: ["Escape"],
    scope: "edit",
    when: inMaster,
    run: () => go({ at: "edit" }),
  },
  "view-right-toggle": {
    name: ["属性", "Properties"],
    icon: "sliders",
    scope: "edit",
    on: () => ui.side === "format",
    run: () => flipSide("format"),
  },
  "view-rail-toggle": {
    name: ["缩略图", "Thumbnails"],
    icon: "rail",
    tip: "收起或展开左边的缩略图",
    scope: "edit",
    on: () => ui.rail,
    run: () => setRail(!ui.rail),
  },
  "view-zoom-out": {
    name: ["缩小", "Zoom out"],
    icon: "minus",
    scope: "edit",
    run: () => zoomStep(-1),
  },
  "view-zoom-in": {
    name: ["放大", "Zoom in"],
    icon: "plus",
    scope: "edit",
    run: () => zoomStep(1),
  },
  "view-fit": {
    name: ["适应窗口", "Fit"],
    keys: ["⌘0"],
    scope: "edit",
    inFields: true,
    on: () => ui.zoom === null,
    run: () => zoomTo(null),
  },
  "view-zoom-full": {
    name: ["100%", "100%"],
    keys: ["⇧0"],
    scope: "edit",
    on: () => ui.zoom === 1,
    run: () => zoomTo(1),
  },
  "export-pptx": {
    name: ["导出 PPTX", "Export PPTX"],
    scope: "edit",
    when: onPages,
    grey: exporting,
    run: () => void openExport("pptx"),
  },
  "export-pdf": {
    name: ["导出 PDF", "Export PDF"],
    scope: "edit",
    when: onPages,
    grey: exporting,
    run: () => void openExport("pdf"),
  },
  "export-web": {
    name: ["导出网页", "Export web page"],
    scope: "edit",
    when: onPages,
    grey: exporting,
    run: () => void openExport("web"),
  },
  "export-review": {
    name: ["导出能写批注的网页", "Export a page to comment on"],
    tip: "对方只要有浏览器，就能在上面写批注，再发回来",
    scope: "edit",
    when: onPages,
    grey: exporting,
    run: () => void openExport("review"),
  },
  "export-deck": {
    name: ["打包给同事", "Pack for a colleague"],
    scope: "edit",
    when: onPages,
    grey: exporting,
    run: () => void openPack("deck"),
  },
  "export-changes": {
    name: ["发回改动", "Send changes back"],
    scope: "edit",
    when: () => onPages() && copied,
    grey: exporting,
    run: () => void openPack("changes"),
  },
  "print": {
    name: ["打印，或存成 PDF", "Print or save as PDF"],
    scope: "edit",
    when: onPages,
    run: () => window.print(),
  },

  "menu-more": {
    name: ["更多", "More"],
    icon: "more",
    scope: "edit",
    run: ({ at }) => moreMenu(at!),
  },
  "menu-view": {
    name: ["视图", "View"],
    menu: true,
    scope: "edit",
    run: ({ at }) => viewMenu(at!),
  },
  "menu-save": {
    name: ["保存以外的办法", "More ways"],
    icon: "caret",
    scope: "edit",
    run: ({ at }) => saveMenu(at!),
  },
  "menu-show": {
    name: ["放映方式", "Ways to present"],
    icon: "caret",
    scope: "edit",
    when: onPages,
    run: ({ at }) => showMenu(at!),
  },
  "menu-comment": {
    name: ["批注选项", "Comment options"],
    icon: "caret",
    scope: "edit",
    run: ({ at }) => commentMenu(at!),
  },
  "menu-export": {
    name: ["导出", "Export"],
    icon: "export",
    scope: "edit",
    run: ({ at }) => exportMenu(at!),
  },
  "menu-zoom": {
    name: ["缩放", "Zoom"],
    menu: true,
    scope: "edit",
    run: ({ at }) => zoomMenu(at!),
  },
  "page-context-menu": {
    name: ["更多", "More"],
    icon: "more",
    scope: "edit",
    when: onPages,
    run: ({ at }) => rowMenu(at!),
  },
  "section-context-menu": {
    name: ["更多", "More"],
    icon: "more",
    scope: "edit",
    when: onPages,
    run: ({ at }) => sectionMenu(at!),
  },
  "layout-context-menu": {
    name: ["更多", "More"],
    icon: "more",
    scope: "edit",
    when: inMaster,
    run: ({ at }) => rowMenu(at!),
  },
  "view-guides": {
    name: ["出血线", "Bleed guides"],
    keys: ["G"],
    scope: "any",
    when: () => ui.view.at !== "over" && mine() && !host.deck.review,
    on: () => document.body.classList.contains("guides"),
    run: () => toggleGuides(),
  },

  "show-goto-cancel": {
    name: ["不跳了", "Stop"],
    keys: ["Escape"],
    scope: "show",
    when: jumping,
    run: () => stopJump(),
  },
  "show-goto-number": {
    name: ["跳到第几页", "Go to a slide"],
    keys: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "Enter"],
    scope: "show",
    when: ({ key }) => key !== "Enter" || jumping(),
    run: ({ key }) => (key === "Enter" ? jump() : typeDigit(key!)),
  },
  "show-next": {
    name: ["下一页", "Next slide"],
    icon: "next",
    keys: ["ArrowRight", "ArrowDown", " ", "PageDown", "Enter"],
    scope: "show",
    run: () => host.turn(1),
  },
  "show-prev": {
    name: ["上一页", "Previous slide"],
    icon: "back",
    keys: ["ArrowLeft", "ArrowUp", "⇧ ", "PageUp", "Backspace"],
    scope: "show",
    run: () => host.turn(-1),
  },
  "show-bar-hide": {
    name: ["藏起工具条", "Hide or show controls"],
    keys: ["H"],
    scope: "show",
    run: () => toggleBar(),
  },
  "compare-flip": {
    name: ["换着看", "Flip between the two"],
    keys: ["Tab"],
    scope: "show",
    when: canFlip,
    run: () => flip(),
  },
  "show-exit": {
    name: ["回到编辑", "Back to editing"],
    keys: ["Escape"],
    scope: "show",
    when: ({ key }) => !key || (ui.view.at === "show" && ui.view.from === "edit"),
    run: () => backToEdit(),
  },
  "show-fullscreen": {
    name: ["全屏", "Full screen"],
    icon: "screen",
    keys: ["F"],
    scope: "any",
    when: () => mine() && (ui.view.at === "over" || ui.view.at === "show"),
    on: full,
    run: () => switchScreen(),
  },

  "comment-new": {
    name: ["新建批注", "New comment"],
    icon: "plus",
    tip: "新建批注（⇧⌘M）。选中了东西就挂在它上面；没选就点页面上一处或拖一个框（C）",
    keys: ["⇧⌘M", "C"],
    scope: "any",
    inFields: true,
    when: onPages,
    on: picking,
    run: () => newComment(),
  },
  "ask-open": {
    name: ["问 AI", "Ask AI"],
    icon: "ask",
    keys: ["/"],
    scope: "edit",
    when: onPages,
    on: () => ui.asking,
    run: () => (ui.asking ? closeAsk() : openAsk()),
  },
  "ask-point": {
    name: ["指一样东西", "Point at something"],
    icon: "aim",
    scope: "edit",
    when: () => ui.asking,
    on: pointing,
    run: () => (pointing() ? backToLine() : enter({ is: "pick", for: "ask" })),
  },
  "lang-switch": {
    name: ["换语言", "Switch language"],
    icon: "globe",
    menu: true,
    keys: ["L"],
    scope: "any",
    when: () => mine() && host.deck.langs.length > 1,
    run: ({ at }) => (at ? languageMenu(at) : nextLanguage()),
  },
  "audience-switch": {
    name: ["换给谁看", "Switch version"],
    icon: "eye",
    menu: true,
    keys: ["V"],
    scope: "any",
    when: () => host.versions().length > 1,
    run: ({ at }) => (at ? audienceMenu(at) : nextVersion()),
  },
  "audience-first": {
    name: ["回到第一个版本", "Back to the first version"],
    scope: "edit",
    when: () => host.versions().length > 1,
    run: () => pickVersion(host.versions()[0]!.id),
  },
  "notes-toggle": {
    name: ["讲稿", "Notes"],
    icon: "notes",
    keys: ["N"],
    scope: "any",
    when: () => mine() && onPages() && host.canShowNotes(),
    on: () => host.notesOpen() && host.versionHasNotes(),
    run: () => toggleNotes(),
  },
  "view-shortcuts": {
    name: ["快捷键", "Shortcuts"],
    icon: "keyboard",
    keys: ["?", "？"],
    scope: "any",
    when: mine,
    run: () => openShortcuts(),
  },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;
export const commands = Object.entries(COMMANDS) as readonly (readonly [CommandId, Command])[];
export const commandOf = (id: CommandId): Command => COMMANDS[id];

export function perform(id: CommandId, press: Press = {}): void {
  commandOf(id).run(press);
  marks();
  setTimeout(refresh, 0);
}
export const usable = (id: CommandId, press: Press = {}) => commandOf(id).when?.(press) ?? true;
export const idle = (id: CommandId) => !usable(id) || (commandOf(id).grey?.() ?? false);

type Names = Readonly<Record<string, string>>;
const SPOKEN: Names = {
  " ": "空格",
  Enter: "回车",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};
const DRAWN: Names = { ...SPOKEN, Enter: "↩", Delete: "⌫", Backspace: "⌫" };
const spell = (chord: string, names: Names) =>
  chord.replace(/[A-Z][a-zA-Z]+$| $/, key => names[key] ?? key);
export const drawnKey = (id: CommandId, chord: string | undefined = commandOf(id).keys?.[0]) =>
  chord ? spell(chord, DRAWN) : "";
export const spokenKeys = (id: CommandId): string[] =>
  (commandOf(id).keys ?? []).map(chord => spell(chord, chord.includes("⌘") ? DRAWN : SPOKEN));

export function tipOf(id: CommandId): string {
  const { tip, name } = commandOf(id),
    key = drawnKey(id);
  return tip ?? name[0] + (key && `（${key}）`);
}
export function menuItem(id: CommandId, more: Partial<Choice> = {}): Choice {
  const { name, on, tip } = commandOf(id);
  return {
    id,
    label: name[0],
    key: drawnKey(id),
    tip,
    off: idle(id),
    on: on?.() ?? false,
    run: at => perform(id, { at }),
    ...more,
  };
}
export const tickItem = (id: CommandId, more: Partial<Choice> = {}): Choice =>
  menuItem(id, { ticked: commandOf(id).on?.() ?? false, ...more });
