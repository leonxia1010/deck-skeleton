export type Words = readonly [zh: string, en: string];
type Table = Readonly<Record<string, Words>>;
type Holes = Readonly<Record<string, string | number>>;
type Names = Readonly<Record<string, string>>;
type Heard = Readonly<Record<string, string>>;
type Phrase = { readonly pattern: RegExp; readonly holes: readonly string[]; readonly en: string };

export const CHANGED = {
  "text": ["改字", "Edited text"],
  "bbox": ["挪位置", "Moved"],
  "line": ["改线", "Changed the line"],
  "fill": ["改填充", "Changed the fill"],
  "set": ["改样式", "Changed the style"],
  "image": ["换图", "Replaced the picture"],
  "add": ["加一样", "Added"],
  "paste": ["粘贴", "Pasted"],
  "delete": ["删一样", "Deleted"],
  "para-add": ["加一段", "Added a paragraph"],
  "para-del": ["删一段", "Deleted a paragraph"],
  "para-move": ["挪一段", "Moved a paragraph"],
  "row-add": ["加一行", "Added a row"],
  "row-del": ["删一行", "Deleted a row"],
  "row-move": ["挪一行", "Moved a row"],
  "chart": ["改图表", "Edited the chart"],
  "layout": ["换版式", "Changed the layout"],
  "transition": ["改切换", "Changed the transition"],
  "rename": ["版式改名", "Renamed the layout"],
  "layout-add": ["新建版式", "Added a layout"],
  "layout-copy": ["复制版式", "Duplicated a layout"],
  "layout-del": ["删除版式", "Deleted a layout"],
  "page-add": ["新建页", "Added a slide"],
  "page-copy": ["复制页", "Duplicated a slide"],
  "page-del": ["删页", "Deleted a slide"],
  "page-order": ["调顺序", "Reordered the slides"],
  "page-hide": ["隐藏", "Hid a slide"],
  "page-show": ["取消隐藏", "Unhid a slide"],
  "page-section": ["改节", "Changed a section"],
  "for": ["标给谁看", "Set who sees it"],
  "page-for": ["标给谁看", "Set who sees it"],
  "web-text": ["改了网页块里的字", "Edited text in a web block"],
  "web-source": ["改了网页块的源码", "Edited a web block’s source"],
  "notes": ["改讲稿", "Edited the notes"],
  "look": ["换风格", "Changed the look"],
  "variant-add": ["加方案", "Added a variant"],
  "variant-use": ["换方案", "Switched the variant"],
  "variant-del": ["删方案", "Deleted a variant"],
  "variant-note": ["改方案的说明", "Changed a variant’s note"],
  "variant-order": ["调方案的顺序", "Reordered the variants"],
  "ai-undo": ["撤销 AI 的改动", "Undid the AI’s changes"],
  "restore": ["退回", "Restored"],
  "take": ["收稿", "Took in"],
} as const satisfies Table;
export const STYLED = {
  font_size: ["改字号", "Changed the text size"],
  alignment: ["改对齐", "Changed the alignment"],
  line_spacing: ["改行距", "Changed the line spacing"],
  corner_radius: ["改圆角", "Changed the corner radius"],
  opacity: ["改透明度", "Changed the opacity"],
  stroke: ["改边线颜色", "Changed the outline colour"],
  line_width: ["改边线粗细", "Changed the outline width"],
  dash: ["改虚实", "Changed the outline dash"],
} as const satisfies Table;
export const ADDED = {
  tbox: ["加文字框", "Added a text box"],
  line: ["加线", "Added a line"],
  table: ["加表格", "Added a table"],
  image: ["加图片", "Added a picture"],
  html: ["加网页块", "Added a web block"],
  shape: ["加形状", "Added a shape"],
} as const satisfies Table;
export const CHART = {
  axis: ["{edge}从{was}改成{now}", "Changed {edge} from {was} to {now}"],
  type: ["换成{kind}", "Switched to {kind}"],
  series: ["「{name}」这组数改名「{to}」", "Renamed the series “{name}” to “{to}”"],
  category: ["类别「{name}」改名「{to}」", "Renamed the category “{name}” to “{to}”"],
  cell: [
    "「{row}」的「{name}」从 {was} 改成 {now}",
    "Changed “{row}”, “{name}” from {was} to {now}",
  ],
  unit: ["单位改成「{name}」", "Set the unit to “{name}”"],
  unitless: ["去掉单位", "Removed the unit"],
  labels: ["标出数", "Showed the values"],
  unlabelled: ["不标数", "Hid the values"],
  categoryAdded: ["加类别「{name}」", "Added the category “{name}”"],
  categoryDeleted: ["删掉类别「{name}」", "Deleted the category “{name}”"],
  seriesAdded: ["加一组数「{name}」", "Added the series “{name}”"],
  seriesDeleted: ["删掉「{name}」这组数", "Deleted the series “{name}”"],
} as const satisfies Table;
export const CHART_TOO = {
  freed: ["，{edge}从{was}改成{now}", ", {edge} from {was} to {now}"],
  counted: ["，原来的 {was} 记成 {now}", ", {was} is now {now}"],
} as const satisfies Table;
export const CHART_KINDS = {
  bar: ["柱状图", "a bar chart"],
  line: ["折线图", "a line chart"],
  area: ["面积图", "an area chart"],
  pie: ["饼图", "a pie chart"],
  doughnut: ["环形图", "a doughnut chart"],
} as const satisfies Table;
export const CHART_EDGES = {
  min: ["刻度的最小值", "the axis minimum"],
  max: ["刻度的最大值", "the axis maximum"],
} as const satisfies Table;
export const CHART_VALUES = {
  empty: ["空", "empty"],
  auto: ["自动", "auto"],
} as const satisfies Table;
export const LISTS = {
  ul: ["圆点", "bulleted"],
  ol: ["数字", "numbered"],
} as const satisfies Table;
export const SAID = {
  resized: ["改大小", "Resized"],
  pasted: ["粘贴 {n} 样", "Pasted {n}"],
  component: ["加组件「{title}」", "Added the component “{title}”"],
  look: ["换成「{title}」风格", "Switched to the “{title}” look"],
  style: ["换成样式「{name}」", "Applied the text style “{name}”"],
  list: ["改成{list}列表", "Made a {list} list"],
  listless: ["不用列表", "Removed the list"],
  stillSwapped: ["换静止图", "Replaced the still picture"],
  stillRemoved: ["去掉静止图", "Removed the still picture"],
  sectionAdded: ["新建节", "Added a section"],
  sectionRemoved: ["删节", "Removed a section"],
  sectionRenamed: ["节改名", "Renamed a section"],
  everyone: ["都能看", "For everyone"],
  only: ["只给{readers}看", "Only for {readers}"],
  undone: ["撤销 {name} 的改动", "Undid {name}’s changes"],
  wholeRestored: ["整份退回", "Restored the whole deck"],
  pageRestored: ["退回一页", "Restored one slide"],
  erased: ["全部替换：{name} → ", "Removed “{name}”"],
  replaced: ["全部替换：{name} → {to}", "“{name}” → “{to}”"],
} as const satisfies Table;
export const STAYED: Words = [
  "{names} 别的页也在用，没动",
  "other slides also use {names}, left as is",
];
export const LABELS = {
  stayed: [`{before}，${STAYED[0]}`, `{before}; ${STAYED[1]}`],
  restored: ["到 {time} 的存档", "to the snapshot of {time}"],
  variantUsed: ["方案 {from} → 方案 {n}", "variant {from} → variant {n}"],
  variantAdded: ["方案 {n}，照方案 {from} 加的", "variant {n}, from variant {from}"],
  variantNoted: ["方案 {n}：{note}", "variant {n}: {note}"],
  variantUnnoted: ["方案 {n} 的说明去掉了", "variant {n}, note removed"],
  variantMoved: ["方案 {n} 挪到第 {at} 个", "variant {n} moved to place {at}"],
  variantDeleted: ["方案 {n}", "variant {n}"],
  pageDeleted: ["删掉这一页", "this slide"],
  pageCopied: ["照 {name} 复制", "from {name}"],
  sectionMoved: ["调了顺序：挪了「{name}」这一节", "moved the section “{name}”"],
  pagesMoved: ["调了顺序：挪了 {names}", "moved {names}"],
  pageBlank: ["新建空白页", "blank"],
  pageSampled: ["照样页「{title}」新建", "from the sample “{title}”"],
  pageHidden: ["隐藏这一页", "this slide"],
  pageShown: ["取消隐藏", "this slide"],
  sectionStarted: ["从这一页开始「{name}」", "starts “{name}” here"],
  sectionEnded: ["「{name}」，页都留着", "“{name}”, its slides stay"],
  page: ["整页", "the whole slide"],
  colours: ["主题色和文字样式的颜色", "theme colours and text style colours"],
  notes: ["讲稿「{name}」", "notes “{name}”"],
  blocks: ["块 {names}", "block {names}"],
  swapped: ["「{was}」→「{now}」", "“{was}” → “{now}”"],
  named: ["「{name}」", "“{name}”"],
} as const satisfies Table;
export const TAKEN = {
  other: ["《{deck}》的第 {n} 页", "slide {n} of “{deck}”"],
  dropped: ["{who}删的第 {n} 页", "slide {n}, deleted by {who}"],
  changed: ["{who}的第 {n} 页", "slide {n} from {who}"],
  added: ["{who}加的「{name}」", "“{name}”, added by {who}"],
  part: ["{who}的{part}", "{part} from {who}"],
  kept: ["第 {n} 页留了我的", "kept mine for slide {n}"],
  declined: ["没收{who}的「{name}」", "declined “{name}” from {who}"],
  keptPart: ["{part}留了我的", "kept mine: {part}"],
} as const satisfies Table;
export const PARTS = {
  order: ["页的顺序", "the slide order"],
  sections: ["分节", "the sections"],
  orderAndSections: ["页的顺序和分节", "the slide order and the sections"],
  theme: ["主题", "the theme"],
  master: ["母版", "the master"],
  guides: ["参考线", "the guides"],
  settings: ["设置", "the settings"],
  layout: ["版式「{name}」", "the layout “{name}”"],
  style: ["样式「{name}」", "the style “{name}”"],
} as const satisfies Table;
export const SOMEONE: Words = ["同事", "a colleague"];
export const PLACES = {
  master: ["母版", "Master"],
  layout: ["版式 {name}", "Layout {name}"],
  deck: ["整份稿子", "Whole deck"],
  variant: ["{name} 的方案 {n}", "{name}, variant {n}"],
} as const satisfies Table;
export const SPOTS = {
  oneAndGone: ["第 {one} 页和删掉的页", "slide {one} and deleted slides"],
  both: ["第 {names} 页和删掉的页", "slides {names} and deleted slides"],
  one: ["第 {one} 页", "slide {one}"],
  pages: ["第 {names} 页", "slides {names}"],
  gone: ["删掉的页", "deleted slides"],
} as const satisfies Table;
export const LANGS = {
  zh: ["中文", "Chinese"],
  en: ["英文", "English"],
} as const satisfies Table;
export const TOLD = {
  tookWith: [
    "拿了《{deck}》的第 {n} 页，放在第 {page} 页，带上了{parts}",
    "Took slide {n} of “{deck}”, now slide {page}, with {parts}",
  ],
  took: [
    "拿了《{deck}》的第 {n} 页，放在第 {page} 页",
    "Took slide {n} of “{deck}”, now slide {page}",
  ],
  copied: ["{langs}是照{lang}抄的，还没翻", "{langs}: copied from {lang}, not translated yet"],
  left: [
    "版式里有 {n} 样是那份模板的原件，带不过来",
    "Parts of the layout that stay with the other template: {n}",
  ],
  unseenSome: [
    "有 {n} 处标了只给 {names} 看，这份稿子没有这个版本，哪个版本都看不到",
    "Marked only for {names}, a version this deck does not have, so no version shows them: {n}",
  ],
  unseen: [
    "标了只给 {names} 看，这份稿子没有这个版本，哪个版本都看不到",
    "Marked only for {names}, a version this deck does not have, so no version shows it",
  ],
  sizes: [
    "那份稿子的页面是 {from}，这一份是 {to}，大小不一样，拿不过来",
    "Slides of that deck are {from}, slides of this one are {to}. Slides of another size cannot come over",
  ],
  commentsAt: ["收到{who}的 {n} 条批注，在{spots}", "Comments from {who}: {n}, on {spots}"],
  comments: ["收到{who}的 {n} 条批注", "Comments from {who}: {n}"],
  noComments: ["{who}发回的文件里没有新的批注", "Nothing new in the file from {who}"],
  stray: [
    "有 {n} 串批注写在那个网页上没有的页，没收进来",
    "Threads left out, on slides that page does not have: {n}",
  ],
  torn: ["有 {n} 串批注写坏了，没收进来", "Broken threads left out: {n}"],
} as const satisfies Table;
export const NONE: Words = ["无", "None"];
export const FOLLOW: Words = ["跟整份稿", "Same as the deck"];
export const TRANSITIONS = {
  none: NONE,
  fade: ["淡入", "Fade"],
  push: ["推入", "Push"],
  morph: ["平滑", "Morph"],
} as const satisfies Table;
export const TITLES = {
  cover: ["封面", "Cover"],
  agenda: ["目录", "Agenda"],
  section: ["章节页", "Section"],
  points: ["结论加依据", "Point and reasons"],
  compare: ["两栏对比", "Two columns"],
  columns: ["三栏", "Three columns"],
  chart: ["图表加结论", "Chart and point"],
  picture: ["图片加说明", "Picture and text"],
  "text-box": ["文字盒", "Text box"],
  "number-card": ["数字卡", "Number card"],
  timeline: ["时间线", "Timeline"],
  process: ["流程", "Process"],
  "price-table": ["报价表", "Price table"],
  quote: ["引语", "Quote"],
  green: ["墨绿", "Green"],
  navy: ["深蓝", "Navy"],
  mono: ["黑白", "Black and white"],
} as const satisfies Table;

const HOLE = /\{(\w+)\}/;
const filled = (template: string, holes: Holes): string =>
  template
    .split(HOLE)
    .map((part, k) => (k % 2 ? String(holes[part]) : part))
    .join("");
export const recorded = ([zh]: Words, holes: Holes = {}): string => filled(zh, holes);
export const chinese = <T extends Table>(table: T) =>
  Object.fromEntries(Object.entries(table).map(([key, [zh]]) => [key, zh])) as {
    readonly [K in keyof T]: string;
  };

const phrase = ([zh, en]: Words): Phrase => {
  const parts = zh.split(HOLE);
  return {
    pattern: new RegExp(
      `^${parts
        .map((part, k) =>
          k % 2
            ? part === "before"
              ? "(.+)"
              : "(.*?)"
            : part.replace(/[$.*+?^(){}|[\]\\]/g, "\\$&"),
        )
        .join("")}$`,
      "s",
    ),
    holes: parts.filter((_, k) => k % 2),
    en,
  };
};
const phrases = (...tables: readonly Table[]): Phrase[] =>
  tables.flatMap(table => Object.values(table)).map(phrase);
const names = (...tables: readonly Table[]): Names =>
  Object.fromEntries(tables.flatMap(table => Object.values(table)));
const heard = ({ pattern, holes }: Phrase, text: string): Heard | null => {
  const found = pattern.exec(text);
  return found && Object.fromEntries(holes.map((hole, k) => [hole, found[k + 1]!]));
};

const WHATS = [
    ...Object.values(CHART_TOO).map(([zh, en]) => phrase([`{before}${zh}`, `{before}${en}`])),
    ...phrases(CHANGED, STYLED, ADDED, CHART, SAID),
  ],
  LABELLED = phrases(LABELS),
  PLACED = phrases(PLACES),
  TOOK = phrases(TAKEN),
  PARTED = phrases(PARTS),
  SPOTTED = phrases(SPOTS),
  HEARD = [
    ...Object.values(TOLD).map(([zh, en]) => phrase([`{before}。${zh}`, `{before}. ${en}`])),
    ...phrases(TOLD),
  ],
  REPLACED = phrase(SAID.replaced);
const ONE_OF: Readonly<Record<string, Names>> = {
  kind: names(CHART_KINDS),
  edge: names(CHART_EDGES),
  list: names(LISTS),
};
const TITLED = names(TITLES),
  VALUES = names(CHART_VALUES),
  SWAPPED: Readonly<Record<string, Names>> = {
    transition: names(TRANSITIONS, { FOLLOW }),
    layout: names({ NONE }),
  };

const called = (known: Names, name: string): string =>
  Object.hasOwn(known, name) ? known[name]! : name;
const each = (list: string, turned: (name: string) => string): string =>
  list.split("、").map(turned).join(", ");

function english(
  known: readonly Phrase[],
  text: string,
  values: Names = {},
  readers: Names = {},
): string | null {
  const turned = (hole: string, said: string): string | null => {
    if (hole === "before") return english(known, said, values, readers);
    if (Object.hasOwn(ONE_OF, hole)) return ONE_OF[hole]![said] ?? null;
    if (hole === "readers") return each(said, name => called(readers, name));
    if (hole === "names") return each(said, name => name);
    if (hole === "one") return /^\d+$/.test(said) ? said : null;
    if (hole === "title") return called(TITLED, said);
    if (hole === "who") return called(names({ SOMEONE }), said);
    if (hole === "part") return english(PARTED, said);
    if (hole === "parts") return each(said, part => english(PARTED, part) ?? part);
    if (hole === "spots") return english(SPOTTED, said);
    if (hole === "lang" || hole === "langs")
      return each(said.trim(), name => called(names(LANGS), name));
    return hole === "was" || hole === "now" ? called(values, said.trim()) : said;
  };
  for (const one of known) {
    const holes = heard(one, text);
    if (!holes) continue;
    const said = Object.entries(holes).map(([hole, value]) => [hole, turned(hole, value)] as const);
    if (said.every((pair): pair is readonly [string, string] => pair[1] !== null))
      return filled(one.en, Object.fromEntries(said));
  }
  return null;
}
export const whatInEnglish = (what: string, readers: Names): string =>
  english(WHATS, what, VALUES, readers) ?? what;
export const labelInEnglish = (op: string, label: string): string =>
  english(op === "take" ? TOOK : LABELLED, label, SWAPPED[op]) ?? label;
export const placeInEnglish = (place: string): string => english(PLACED, place) ?? place;
export const toldInEnglish = (told: string): string => english(HEARD, told) ?? told;
export const replacedIn = (what: string): Heard | null => heard(REPLACED, what);
