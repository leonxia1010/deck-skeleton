import type { Element } from "@xmldom/xmldom";
import { elements, fillNode, find, findAll, type Tag, walk } from "./oxml.ts";
import {
  inked,
  isSolid,
  type Judges,
  type Rule,
  rule,
  RUN,
  unread,
  unreadEffects,
  unreadFill,
} from "./unread.ts";

const LINE_SERIES_EMU = 28575;
const AXIS_EMU = 9525;
const AUTO_TILT = "-60000000";
const PLAIN_STYLES = new Set(["2", "102"]);
export const value = (parent: Element | undefined, tag: Tag, fallback: string) =>
  (parent && find(parent, tag))?.getAttribute("val") ?? fallback;
const flag = (node: Element | undefined) =>
  !!node && !["0", "false"].includes(node.getAttribute("val") ?? "1");
const set = (label: string) => (node: Element) => (flag(node) ? label : null);
const valued =
  (plain: string, label: string, absent = "") =>
  (node: Element) =>
    plain.split(" ").includes(node.getAttribute("val") ?? absent) ? null : label;
const arranged = (label: string) => (node: Element) =>
  [...walk(node)].some(kid => kid.localName === "manualLayout") ? label : null;
const dressed = (label: string) => (node: Element) => [
  ...(inked(node) || inked(find(node, "a:ln")) ? [`${label}的底色和边线`] : []),
  ...glowing(node),
];
const glowing = (node: Element): string[] => [
  ...(unreadEffects(node, false).length ? ["图形的阴影和发光"] : []),
  ...(isSolid(node) ? ["图形的立体效果"] : []),
];
const ownDash = (line: Element | undefined) =>
  !!line &&
  (!!find(line, "a:custDash") ||
    !["", "solid"].includes(find(line, "a:prstDash")?.getAttribute("val") ?? ""));

function written(node: Element): string[] {
  const body = find(node, "a:bodyPr"),
    paragraph = find(node, "a:p"),
    properties = paragraph && find(paragraph, "a:pPr"),
    run = properties && find(properties, "a:defRPr");
  const tilted =
    !!body &&
    (!["", "0", AUTO_TILT].includes(body.getAttribute("rot") ?? "") ||
      !["", "horz"].includes(body.getAttribute("vert") ?? ""));
  return [...(tilted ? ["斜着或竖着的字"] : []), ...(run ? unread([run], RUN) : [])];
}

const series =
  (line: boolean) =>
  (node: Element): string[] => {
    const stroke = find(node, "a:ln");
    const own = line
      ? [
          ...(inked(stroke) && ![0, LINE_SERIES_EMU].includes(Number(stroke!.getAttribute("w")))
            ? ["线的粗细"]
            : []),
          ...(ownDash(stroke) ? ["线的虚线样式"] : []),
        ]
      : inked(stroke)
        ? ["柱子和色块的边线"]
        : [];
    return [...own, ...glowing(node)];
  };

const SHOWN: readonly Tag[] = [
  "c:showVal",
  "c:showPercent",
  "c:showCatName",
  "c:showSerName",
  "c:showLegendKey",
];
const showsAny = (labels: Element) =>
  !flag(find(labels, "c:delete")) && SHOWN.some(tag => flag(find(labels, tag)));
const LABELS = (line: boolean) =>
  rule(
    "numFmt showVal showCatName showSerName showPercent showBubbleSize separator showLeaderLines leaderLines delete dLbl",
    {
      children: {
        spPr: dressed("标签"),
        txPr: written,
        dLblPos: valued(line ? "r" : "outEnd inEnd ctr bestFit", "标签的位置"),
        showLegendKey: set("标签里的图例色块"),
        extLst: node =>
          [...walk(node)].some(kid => kid.localName === "showDataLabelsRange" && flag(kid))
            ? "标签里取自单元格的字"
            : null,
      },
    },
  );
function onBlank(label: Element, series: Element): boolean {
  const values = find(series, "c:val"),
    at = value(label, "c:idx", "");
  return (
    flag(find(label, "c:delete")) &&
    !!values &&
    ![...walk(values)].some(kid => kid.localName === "pt" && kid.getAttribute("idx") === at)
  );
}
const labels =
  (line: boolean) =>
  (node: Element): string[] => {
    const [shown, single] = [
      showsAny(node),
      findAll(node, "c:dLbl").filter(label => !onBlank(label, node.parentNode as Element)),
    ];
    return [
      ...(single.length && (shown || single.some(showsAny)) ? ["单独改过的标签"] : []),
      ...(shown ? unread([node], LABELS(line)) : []),
    ];
  };

const MARKER = rule("size extLst", {
  children: {
    symbol: node =>
      node.getAttribute("val") === "picture" ? "用图片做的标记点（画成了圆点）" : null,
    spPr: node => {
      const line = find(node, "a:ln"),
        fill = fillNode(node);
      return [
        ...unreadFill(fill),
        ...(["blipFill", "pattFill"].includes(fill?.localName ?? "") ? ["标记点的填充"] : []),
        ...(inked(line) &&
        (![0, AXIS_EMU].includes(Number(line!.getAttribute("w"))) || ownDash(line))
          ? ["标记点边线的粗细和虚线"]
          : []),
        ...glowing(node),
      ];
    },
  },
});
export function isMarked(series: Element, plot: Element): boolean {
  const own = find(series, "c:marker");
  return own ? value(own, "c:symbol", "auto") !== "none" : flag(find(plot, "c:marker"));
}
const alike = (node: Element, other: Element | undefined) => String(node) === String(other ?? "");
const POINT = (line: boolean) =>
  rule("idx bubble3D invertIfNegative pictureOptions extLst", {
    children: {
      marker: node =>
        line && !alike(node, find(node.parentNode!.parentNode as Element, "c:marker"))
          ? "单独改过的标记点"
          : null,
      explosion: valued("0", "炸开的块"),
      spPr: series(line),
    },
  });
const SERIES = (line: boolean) =>
  rule("idx order tx cat val shape extLst", {
    children: {
      marker: node =>
        line && value(node, "c:symbol", "auto") !== "none" ? unread([node], MARKER) : null,
      smooth: node => (line && flag(node) ? "平滑的曲线" : null),
      explosion: valued("0", "炸开的块"),
      invertIfNegative: node =>
        flag(node) &&
        [...walk(node.parentNode as Element)].some(
          kid =>
            kid.localName === "v" &&
            kid.parentNode!.parentNode!.parentNode!.parentNode!.localName === "val" &&
            Number(kid.textContent) < 0,
        )
          ? "负数反过来的颜色"
          : null,
      trendline: "趋势线",
      errBars: "误差线",
      pictureOptions: "图片填充的排法",
      spPr: series(line),
      dLbls: labels(line),
    },
    parts: { dPt: POINT(line) },
  });
const varied = (plain: boolean) => (node: Element) => {
  const all = findAll(node.parentNode as Element, "c:ser"),
    bare = all.some(one => !fillNode(find(one, "c:spPr")));
  return flag(node) === plain || (!plain && all.length > 1) || !bare
    ? null
    : plain
      ? "每一块都用同一种颜色"
      : "每根柱子一种颜色";
};
const plot = (carried: string, line: boolean, children: Judges<Element> = {}, round = false) =>
  rule(`axId extLst ${carried}`, {
    children: {
      varyColors: varied(round),
      grouping: node => (node.getAttribute("val") === "percentStacked" ? "百分比堆叠" : null),
      dropLines: "垂直线",
      hiLowLines: "高低连线",
      upDownBars: "涨跌柱",
      serLines: "系列之间的连线",
      dLbls: labels(line),
      ...children,
    },
    parts: line ? {} : { ser: SERIES(false) },
  });
const spaced = (bars: Element) => {
  const usual = ["stacked", "percentStacked"].includes(value(bars, "c:grouping", "clustered"))
    ? 100
    : 0;
  return findAll(bars, "c:ser").length > 1 && Number(value(bars, "c:overlap", "0")) !== usual
    ? "柱子之间的重叠或间隔"
    : null;
};
const PLOTS: Readonly<Record<string, Rule>> = {
  barChart: plot("barDir gapWidth", false, {
    grouping: node =>
      find(node.parentNode as Element, "c:overlap") ? null : spaced(node.parentNode as Element),
    overlap: node => spaced(node.parentNode as Element),
  }),
  lineChart: plot("marker smooth", true, { ser: node => unread([node], SERIES(true)) }),
  areaChart: plot("", false),
  pieChart: plot("", false, { firstSliceAng: valued("0", "第一块从哪个角度开始", "0") }, true),
  doughnutChart: plot(
    "",
    false,
    {
      firstSliceAng: valued("0", "第一块从哪个角度开始", "0"),
      holeSize: valued("50", "圆环中间的洞的大小"),
    },
    true,
  ),
};

const gridded = (node: Element) => {
  const look = find(node, "c:spPr"),
    line = look && find(look, "a:ln");
  return !(line && !inked(line) && fillNode(line));
};
const GRID: Judges<Element> = {
  majorGridlines: node => {
    if (!gridded(node)) return null;
    if (node.parentNode!.localName !== "valAx") return "类别轴上的网格线";
    const look = find(node, "c:spPr"),
      line = look && find(look, "a:ln"),
      fill = fillNode(line);
    const odd =
      !!line && (![0, AXIS_EMU].includes(Number(line.getAttribute("w"))) || ownDash(line));
    return [
      ...(odd ? ["网格线的粗细和虚线"] : []),
      ...(fill && fill.localName !== "solidFill" ? ["网格线的渐变色"] : []),
      ...(look ? glowing(look) : []),
    ];
  },
  minorGridlines: node => (gridded(node) ? "次要网格线" : null),
};
const isShare = (area: Element) => {
  const bars = find(area, "c:barChart");
  return !!bars && value(bars, "c:grouping", "") === "percentStacked";
};
const SCALING = rule("min max extLst", {
  children: { logBase: "对数刻度", orientation: valued("minMax", "反着的轴", "minMax") },
});
const axisHidden = (axis: Element) => {
  const look = find(axis, "c:spPr"),
    line = look && find(look, "a:ln");
  return fillNode(line)?.localName === "noFill";
};
const tick = (plain: string, absent: string) => (node: Element) =>
  axisHidden(node.parentNode as Element) ? null : valued(plain, "刻度线的样式", absent)(node);
const AXIS = rule(
  "axId delete crossAx auto lblOffset noMultiLvlLbl baseTimeUnit minorUnit minorTimeUnit extLst",
  {
    children: {
      ...GRID,
      title: "轴标题",
      axPos: valued("b l", "轴放在哪一边"),
      crosses: valued("autoZero", "轴放在哪一边"),
      crossesAt: "轴放在哪一边",
      numFmt: node =>
        node.parentNode!.localName === "valAx" &&
        !(
          node.getAttribute("formatCode") === "0%" &&
          isShare(node.parentNode!.parentNode as Element)
        ) &&
        ["0", "false"].includes(node.getAttribute("sourceLinked") ?? "") &&
        node.getAttribute("formatCode") !== "General"
          ? "轴上数字的格式"
          : null,
      majorTickMark: tick("out", "cross"),
      minorTickMark: tick("none", "cross"),
      tickLblPos: valued("nextTo none", "轴上的字放在哪", "nextTo"),
      lblAlgn: valued("ctr", "轴上的字怎么对齐", "ctr"),
      tickLblSkip: "隔几个标一次字的设置",
      tickMarkSkip: "隔几个标一次字的设置",
      majorUnit: "刻度的间隔",
      majorTimeUnit: "刻度的间隔",
      dispUnits: "轴上数字的单位",
      crossBetween: node =>
        node.getAttribute("val") ===
        (find(node.parentNode!.parentNode as Element, "c:areaChart") ? "midCat" : "between")
          ? null
          : "数据离轴的空当",
      spPr: node => {
        const line = find(node, "a:ln");
        return [
          ...(inked(line) &&
          (![0, AXIS_EMU].includes(Number(line!.getAttribute("w"))) || ownDash(line))
            ? ["轴线的粗细和虚线"]
            : []),
          ...glowing(node),
        ];
      },
      txPr: written,
    },
    parts: { scaling: SCALING },
  },
);
const GONE_AXIS = rule(
  [
    ...AXIS.carried,
    ...Object.keys(AXIS.children).filter(name => !(name in GRID) && name !== "title"),
  ].join(" "),
  { children: { ...GRID, title: "轴标题" }, parts: { scaling: SCALING } },
);
const axis = (node: Element) => unread([node], flag(find(node, "c:delete")) ? GONE_AXIS : AXIS);

const BLANKS: Readonly<Record<string, string>> = { areaChart: "zero" };
function gaps(node: Element): string | null {
  const area = find(node.parentNode as Element, "c:plotArea")!,
    name = elements(area).find(kid => PLOTS[kid.localName!])?.localName ?? "";
  const missing = [...walk(area)]
    .filter(kid => kid.localName === "val" && kid.parentNode!.localName === "ser")
    .some(kid =>
      [...walk(kid)].some(
        cache =>
          cache.localName === "numCache" &&
          Number(value(cache, "c:ptCount", "0")) > findAll(cache, "c:pt").length,
      ),
    );
  return missing &&
    name !== "barChart" &&
    (node.getAttribute("val") ?? "zero") !== (BLANKS[name] ?? "gap")
    ? "缺数据的地方怎么连"
    : null;
}
function styled(node: Element): string | null {
  const style = [...walk(node)].find(kid => kid.localName === "style")?.getAttribute("val") ?? "2";
  return !PLAIN_STYLES.has(style) &&
    [...walk(node.parentNode as Element)].some(
      kid => kid.localName === "ser" && !find(kid, "c:spPr"),
    )
    ? "图表样式自带的配色"
    : null;
}
const TITLE = rule("tx txPr extLst", {
  children: {
    layout: arranged("标题的位置"),
    overlay: set("压在图上的标题"),
    spPr: dressed("标题"),
  },
});
const LEGEND = rule("extLst", {
  children: {
    legendPos: valued("l r t b", "图例放在右上角", "r"),
    legendEntry: "图例里删掉的项",
    layout: arranged("图例的位置"),
    overlay: set("压在图上的图例"),
    spPr: dressed("图例"),
    txPr: written,
  },
});
export const CHART = rule(
  "date1904 lang pivotSource protection externalData printSettings txPr extLst",
  {
    children: {
      roundedCorners: set("圆角的外框"),
      userShapes: "画在图表上的形状",
      clrMapOvr: "图表自己换过的主题色",
      spPr: glowing,
      style: styled,
      AlternateContent: styled,
    },
    parts: {
      chart: rule(
        "autoTitleDeleted pivotFmts view3D floor sideWall backWall plotVisOnly showDLblsOverMax extLst",
        {
          children: { dispBlanksAs: gaps },
          parts: {
            title: TITLE,
            legend: LEGEND,
            plotArea: rule("extLst", {
              children: {
                layout: arranged("图形区的位置和大小"),
                dTable: "数据表",
                spPr: dressed("图形区"),
                catAx: axis,
                valAx: axis,
                dateAx: axis,
                serAx: axis,
              },
              parts: PLOTS,
            }),
          },
        },
      ),
    },
  },
);
