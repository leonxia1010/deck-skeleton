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
  STYLED,
  TAKEN,
  TITLES,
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
    ["name", "to", "was", "now", "row", "from", "n", "time", "page"].map(hole => [hole, hole]),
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
