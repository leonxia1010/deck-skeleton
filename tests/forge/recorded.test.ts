import { expect, test } from "bun:test";
import {
  ADDED,
  CHANGED,
  CHART,
  CHART_EDGES,
  CHART_KINDS,
  LABELS,
  labelInEnglish,
  LISTS,
  PARTS,
  PLACES,
  placeInEnglish,
  recorded,
  SAID,
  SPOTS,
  STYLED,
  TAKEN,
  TITLES,
  TOLD,
  toldInEnglish,
  TRANSITIONS,
  whatInEnglish,
  type Words,
} from "../../src/forge/recorded.ts";

const READERS = { 对内: "Internal", 讲者: "Presenter" };
const HOLES = {
  kind: CHART_KINDS.doughnut[0],
  edge: CHART_EDGES.max[0],
  list: LISTS.ol[0],
  title: TITLES.navy[0],
  readers: "对内、讲者",
  names: "a、b",
  who: "同事",
  part: PARTS.theme[0],
  before: recorded(LABELS.restored, { time: "2026-01-02 03:04" }),
  ...Object.fromEntries(
    ["name", "to", "was", "now", "row", "from", "n", "time", "page", "note", "at"].map(hole => [
      hole,
      hole,
    ]),
  ),
};
const words = (...tables: Readonly<Record<string, Words>>[]) =>
  tables.flatMap(table => Object.values(table)).map(pair => recorded(pair, HOLES));
const what = (text: string) => whatInEnglish(text, READERS);

test("产品自己记的每一句都有英文：表里每一条填上名字再读，一个中文字也不剩", () => {
  const read = [
    ...words(CHANGED, STYLED, ADDED, CHART, SAID).map(what),
    ...words(LABELS).map(text => labelInEnglish("restore", text)),
    ...words(TAKEN).map(text => labelInEnglish("take", text)),
    ...Object.values(PARTS)
      .map(pair => recorded(TAKEN.part, { who: "同事", part: recorded(pair, HOLES) }))
      .map(text => labelInEnglish("take", text)),
    ...words(PLACES).map(placeInEnglish),
    ...Object.values(TITLES).map(([title]) => what(recorded(SAID.component, { title }))),
    ...Object.values(CHART_KINDS).map(([kind]) => what(recorded(CHART.type, { kind }))),
    ...Object.values(TRANSITIONS).map(([now]) =>
      labelInEnglish("transition", recorded(LABELS.swapped, { was: "跟整份稿", now })),
    ),
  ];
  expect(read.filter(text => /\p{Script=Han}|[「」，：、]/u.test(text))).toEqual([]);
});

test("收进来以后说的每一句都有英文；稿子名、人名、版本名照人写的样子", () => {
  const read = Object.values(TOLD).flatMap(pair =>
    Object.values(SPOTS).map(spots =>
      toldInEnglish(
        recorded(pair, {
          ...HOLES,
          deck: "East",
          who: "Wang",
          names: "partner、vip",
          langs: "英文、fr ",
          lang: "中文",
          parts: "版式「a」、样式「b」",
          spots: recorded(spots, { names: "2、5", one: 3 }),
        }),
      ),
    ),
  );
  expect(read.filter(text => /\p{Script=Han}|[「」，：、]/u.test(text))).toEqual([]);
  expect([
    toldInEnglish("拿了《华东的，方案》的第 3 页，放在第 6 页，带上了版式「Model」、样式「强调」"),
    toldInEnglish("收到王总的 5 条批注，在第 2、5 页和删掉的页"),
    toldInEnglish("英文、fr 是照中文抄的，还没翻"),
    toldInEnglish("有 2 处标了只给 partner 看，这份稿子没有这个版本，哪个版本都看不到"),
    toldInEnglish(
      "拿了《华东。方案》的第 3 页，放在第 6 页。英文是照中文抄的，还没翻。版式里有 2 样是那份模板的原件，带不过来",
    ),
    toldInEnglish("没见过的一句"),
  ]).toEqual([
    "Took slide 3 of “华东的，方案”, now slide 6, with the layout “Model”, the style “强调”",
    "Comments from 王总: 5, on slides 2, 5 and deleted slides",
    "English, fr: copied from Chinese, not translated yet",
    "Marked only for partner, a version this deck does not have, so no version shows them: 2",
    "Took slide 3 of “华东。方案”, now slide 6. English: copied from Chinese, not translated yet. Parts of the layout that stay with the other template: 2",
    "没见过的一句",
  ]);
});

test("批注只在一页上：英文写 slide，不写 slides", () => {
  expect([
    toldInEnglish("收到王总的 2 条批注，在第 2 页"),
    toldInEnglish("收到王总的 2 条批注，在第 12 页和删掉的页"),
    toldInEnglish("收到王总的 2 条批注，在第 2、12 页"),
  ]).toEqual([
    "Comments from 王总: 2, on slide 2",
    "Comments from 王总: 2, on slide 12 and deleted slides",
    "Comments from 王总: 2, on slides 2, 12",
  ]);
});

test("名字照人写的样子：像产品的话、带引号或正则符号的都不动", () => {
  expect([
    what("加类别「自动」"),
    what("全部替换：$& (a) → [b]"),
    what("全部替换：甲 → "),
    what("加组件「我的卡片」"),
    what("只给对内、董事会看"),
    labelInEnglish("rename", "「无」→「淡入」"),
    labelInEnglish("transition", "「无」→「淡入」"),
    labelInEnglish("ai-undo", "「标题短一点」"),
    labelInEnglish("take", "小王的第 3 页"),
    labelInEnglish("take", "同事加的「小王的第 3 页」"),
    placeInEnglish("版式 母版"),
  ]).toEqual([
    "Added the category “自动”",
    "“$& (a)” → “[b]”",
    "Removed “甲”",
    "Added the component “我的卡片”",
    "Only for Internal, 董事会",
    "“无” → “淡入”",
    "“None” → “Fade”",
    "“标题短一点”",
    "slide 3 from 小王",
    "“小王的第 3 页”, added by a colleague",
    "Layout 母版",
  ]);
});

test("一句后面还接着别的：图表顺带放开的刻度、换了写法的数，退回时留下没动的文件", () => {
  expect([
    what("单位改成「%」，原来的 0.5 记成 50%"),
    what("换成饼图，刻度的最小值从 5 改成自动，刻度的最大值从 90 改成自动"),
    what("去掉单位，原来的 50% 记成 50，刻度的最大值从 90 改成自动"),
    labelInEnglish(
      "restore",
      "到 2026-01-02 03:04 的存档，assets/a.png、assets/b.png 别的页也在用，没动",
    ),
  ]).toEqual([
    "Set the unit to “%”, 0.5 is now 50%",
    "Switched to a pie chart, the axis minimum from 5 to auto, the axis maximum from 90 to auto",
    "Removed the unit, 50% is now 50, the axis maximum from 90 to auto",
    "to the snapshot of 2026-01-02 03:04; other slides also use assets/a.png, assets/b.png, left as is",
  ]);
});

test("表里没有的话照记下的样子显示", () => {
  for (const text of ["手写的一句", "换成雷达图", "以前的说法「x」", ""])
    expect([what(text), labelInEnglish("text", text), placeInEnglish(text)]).toEqual([
      text,
      text,
      text,
    ]);
});
