import { type CommandId, commandOf, drawnKey, usable } from "./commands.ts";
import { local } from "./doc.js";
import { el, t } from "./dom.js";
import { openModal } from "./modal.ts";

type Row = readonly [name: string, how: string | readonly CommandId[], says?: string];
const SECTIONS: readonly (readonly [string, readonly Row[]])[] = [
  [
    "选中和移动",
    [
      ["选中", "点一下"],
      ["选组里的一样", "直接点它"],
      ["加选、去掉", "⇧ 点"],
      ["框选", "空白处拖"],
      ["加着框选", "⇧ 拖"],
      ["不选了", ["select-clear"]],
      ["挪位置", "拖"],
      ["挪 1 磅", ["move-nudge"]],
      ["挪 10 磅", ["move-nudge-big"]],
      ["这一次不贴线", "⌥ 拖"],
      ["改大小", "拖边和角"],
      ["改线的长短", "拖线的一头"],
      ["拖到一半不挪了", ["move-cancel"]],
      ["删掉", ["block-delete"]],
      ["换图", "双击图片"],
      ["复制", ["block-copy"]],
      ["剪切", ["block-cut"]],
      ["粘贴", ["block-paste"]],
      ["再来一份", ["block-duplicate"]],
    ],
  ],
  [
    "改字",
    [
      ["改字", "双击"],
      ["选中后改字", ["text-edit-enter"]],
      ["改完", ["text-edit-exit"]],
      ["加一条、加一段", ["text-split-paragraph"]],
      ["段里换行", ["text-line-break"]],
      ["和上一段并起来", ["text-merge-paragraph"], "段首退格"],
      ["挪这块字", "拖它的边"],
      ["加粗", ["text-bold"]],
      ["斜体", ["text-italic"]],
      ["下划线", ["text-underline"]],
      ["加链接", ["text-link-add"]],
      ["撤销打的字", ["text-undo-typing"]],
      ["重做打的字", ["text-redo-typing"]],
    ],
  ],
  [
    "缩略图",
    [
      ["加选、去掉", "⌘ 点"],
      ["选一段", "⇧ 点"],
      ["全选", ["page-select-all"]],
      ["新建一页", ["page-new-quick"]],
      ["复制", ["page-duplicate"]],
      ["往前、往后挪", ["page-reorder-key"]],
      ["换顺序", "拖"],
      ["收起、展开一节", "点节名"],
      ["改节名", "双击节名"],
      ["挪整节", "拖节名"],
      ["删掉", ["page-delete"]],
      ["第一页、最后一页", ["page-first-last"]],
      ["上一个、下一个方案", ["take-step"]],
      ["母版里上一张、下一张", ["master-pick"]],
    ],
  ],
  [
    "整份稿",
    [
      ["保存", ["save", "web-source-save"]],
      ["撤销", ["undo"]],
      ["重做", ["redo"]],
      ["查找替换", ["find-open"]],
      ["按标题找页", ["page-find"]],
      ["写批注", ["comment-new"]],
      ["问 AI", ["ask-open"]],
      ["批注整页，挑位置时", ["comment-on-page"]],
      ["适应窗口", ["view-fit"]],
      ["按原大小看", ["view-zoom-full"]],
      ["没有 ⌘ 的键盘", "用 Ctrl"],
    ],
  ],
  [
    "看",
    [
      ["总览，什么都没选时", ["view-overview"]],
      ["母版视图", ["master-enter"]],
      ["讲稿", ["notes-toggle"]],
      ["出血线", ["view-guides"]],
      ["换语言", ["lang-switch"]],
      ["换给谁看", ["audience-switch"]],
      ["快捷键", ["view-shortcuts"]],
      ["回到普通视图", ["master-leave", "view-overview-close"]],
      ["菜单里上一项、下一项", ["menu-step"]],
      [
        "关掉菜单、对话框、批注",
        [
          "menu-close",
          "page-new-dialog-cancel",
          "comment-close",
          "comment-pick-cancel",
          "ask-close",
          "panel-leave-field",
        ],
      ],
    ],
  ],
  [
    "放映",
    [
      ["从这一页放", ["show-from-current"]],
      ["从头放", ["show-from-start"]],
      ["下一页", ["show-next"], "→ ↓ 空格 回车"],
      ["上一页", ["show-prev"], "← ↑ ⇧空格 退格"],
      ["跳到第几页", ["show-goto-number"], "数字，再回车"],
      ["打错了，不跳了", ["show-goto-cancel"]],
      ["讲者视图", ["presenter-open"]],
      ["全屏", ["show-fullscreen"]],
      ["藏起工具条", ["show-bar-hide"]],
      ["对比时换着看", ["compare-flip"]],
      ["停下", ["show-exit"]],
      ["手指翻页", "左右滑，点两边"],
    ],
  ],
];

const FAMILY: readonly (readonly [RegExp, string])[] = [
  [/^⇧Arrow/, "⇧ 方向键"],
  [/^Arrow(Left|Right)/, "方向键"],
];
function keysOf(id: CommandId): string[] {
  const chords = commandOf(id).keys ?? [],
    family = chords.length === 4 && FAMILY.find(([like]) => chords.some(chord => like.test(chord)));
  if (family) return [family[1]];
  return chords
    .filter((chord, at) => chord !== "？" && !(at && chord.startsWith("⌥")))
    .map(chord => drawnKey(id, chord));
}

const VIEWING: readonly CommandId[] = [
  "show-next",
  "show-prev",
  "show-goto-number",
  "page-first-last",
  "view-overview",
  "comment-new",
  "notes-toggle",
  "presenter-open",
  "lang-switch",
  "audience-switch",
  "show-fullscreen",
  "show-bar-hide",
  "view-guides",
  "view-shortcuts",
];
function forViewers(): HTMLElement {
  const section = el("section");
  for (const id of VIEWING.filter(id => usable(id))) {
    const row = el("p"),
      keys =
        id === "show-goto-number"
          ? t("数字，再回车", "Number, then ↩")
          : keysOf(id).join(t("，", ", ")).replace("空格", t("空格", "Space"));
    row.dataset.cmd = id;
    row.append(el("span", "", t(...commandOf(id).name)), el("kbd", "", keys));
    section.append(row);
  }
  return section;
}

export function openShortcuts(): void {
  openModal("shortcuts", local ? "快捷键" : t("快捷键", "Shortcuts"), body => {
    if (!local) return body.append(forViewers());
    for (const [title, rows] of SECTIONS) {
      const section = el("section");
      section.append(el("h4", "", title));
      for (const [name, how, says] of rows) {
        const row = el("p");
        if (typeof how !== "string") row.dataset.cmd = how.join(" ");
        row.append(
          el("span", "", name),
          el(
            "kbd",
            "",
            typeof how === "string" ? how : (says ?? [...new Set(how.flatMap(keysOf))].join("，")),
          ),
        );
        section.append(row);
      }
      body.append(section);
    }
  });
}
