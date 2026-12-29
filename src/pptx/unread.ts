import type { Element } from "@xmldom/xmldom";
import { elements, find, findAll, type Tag, walk } from "./oxml.ts";
import { slotOf } from "./placeholder.ts";

type Nodes = readonly Element[];
type Said = string | readonly string[] | null;
type Judges<T> = Readonly<Record<string, string | ((found: T, nodes: Nodes) => Said)>>;
type Rule = Readonly<{
  carried: ReadonlySet<string>;
  attributes: Judges<string>;
  children: Judges<Element>;
  parts: Readonly<Record<string, Rule>>;
}>;

export const FILL_NAMES = new Set([
  "noFill",
  "solidFill",
  "gradFill",
  "blipFill",
  "pattFill",
  "grpFill",
]);
export const COLOR_CHANGES = [
  "alpha",
  "alphaMod",
  "alphaOff",
  "lumMod",
  "lumOff",
  "satMod",
  "satOff",
  "hueMod",
  "hueOff",
  "shade",
  "tint",
  "inv",
  "gray",
  "comp",
] as const;
export type ColorChange = (typeof COLOR_CHANGES)[number];
const COLORS = ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"] as const;
const EFFECTS: Readonly<Record<string, string>> = {
  glow: "发光",
  softEdge: "柔化边缘",
  reflection: "倒影",
  innerShdw: "内阴影",
  prstShdw: "预设阴影",
  blur: "模糊",
  fillOverlay: "填充叠加",
};
const FLAT_CAMERAS = new Set(["orthographicFront", "perspectiveFront"]);
const PLAIN_MATERIALS = new Set(["", "warmMatte"]);
const DRAWN_DASHES = new Set(["", "solid", "dash", "sysDot"]);
const THICK_EMU = 38100;
const LINE_SERIES_EMU = 28575;
const AXIS_EMU = 9525;
const AUTO_TILT = "-60000000";
const PLAIN_STYLES = new Set(["2", "102"]);

const unknown = (name: string) => `「${name}」这项设置`;
const on = (label: string) => (value: string) => (["1", "true"].includes(value) ? label : null);
const nonzero = (label: string) => (value: string) => (Number(value) ? label : null);
const except = (plain: string, label: string) => (value: string) =>
  plain.split(" ").includes(value) ? null : label;

function rule(carried: string, more: Partial<Omit<Rule, "carried">> = {}): Rule {
  return { carried: new Set(carried.split(" ")), attributes: {}, children: {}, parts: {}, ...more };
}

export function unread(
  given: readonly (Element | undefined)[],
  { carried, attributes, children, parts }: Rule,
): string[] {
  const nodes = given.filter(node => node !== undefined);
  const values = new Map<string, string>(),
    slots = new Map<string | null, Element[]>();
  for (const node of nodes) {
    for (const { name, value } of Array.from(node.attributes))
      if (!name.includes(":") && name !== "xmlns" && !values.has(name)) values.set(name, value);
    const own = Map.groupBy(elements(node), slotOf);
    for (const [slot, kids] of own) if (!slots.has(slot)) slots.set(slot, kids);
  }
  const judged = <T>(name: string, found: T, judge: Judges<T>[string] | undefined): Said =>
    judge === undefined ? unknown(name) : typeof judge === "string" ? judge : judge(found, nodes);
  const said = [
    ...[...values]
      .filter(([name]) => !carried.has(`@${name}`))
      .map(([name, value]) => judged(name, value, attributes[name])),
    ...[...slots.values()]
      .flat()
      .filter(kid => !carried.has(kid.localName!))
      .map(kid => {
        const name = kid.localName!;
        return parts[name] ? unread([kid], parts[name]) : judged(name, kid, children[name]);
      }),
  ];
  return [...new Set(said.flatMap(item => item ?? []))];
}

const attribute = (nodes: Nodes, name: string) =>
  nodes.map(node => node.getAttribute(name)).find(Boolean) ?? "";
const fillIn = (node: Element | undefined) =>
  node && elements(node).find(kid => FILL_NAMES.has(kid.localName!));
const inked = (node: Element | undefined) =>
  ![undefined, "noFill"].includes(fillIn(node)?.localName ?? undefined);
export const isVisible = (properties: Element | undefined) =>
  inked(properties) || inked(properties && find(properties, "a:ln"));
const lined = (label: string) => (node: Element) => (inked(node) ? label : null);

const EXTENSION = rule(
  "@uri creationId decorative hiddenFill hiddenLine hiddenEffects hiddenScene3d hiddenSp3d shadowObscured useLocalDpi imgProps svgBlip hlinkClr compatExt",
  {
    children: {
      lineSketchStyleProps: node =>
        [...walk(node)].some(kid => kid.localName === "lineSketchNone") ? null : "手绘的线条",
    },
  },
);
const EXTENSIONS = rule("", { parts: { ext: EXTENSION } });

const COLOR = rule(`@val @lastClr @r @g @b @hue @sat @lum ${COLOR_CHANGES.join(" ")}`, {
  children: Object.fromEntries(
    [
      "hue",
      "sat",
      "lum",
      "red",
      "redMod",
      "redOff",
      "green",
      "greenMod",
      "greenOff",
      "blue",
      "blueMod",
      "blueOff",
      "gamma",
      "invGamma",
    ].map(name => [name, "颜色的细调"]),
  ),
});
const COLORED = Object.fromEntries(COLORS.map(name => [name, COLOR]));
const whole = (node: Element) =>
  ["l", "t", "r", "b"].every(side => !Number(node.getAttribute(side)));
const pointed = (node: Element) =>
  [
    ["l", "r"],
    ["t", "b"],
  ].every(
    sides => sides.reduce((sum, side) => sum + Number(node.getAttribute(side)), 0) === 100000,
  );
const GRADIENT = rule("@rotWithShape", {
  attributes: { flip: except("none", "渐变的来回重复") },
  children: { tileRect: node => (whole(node) ? null : "渐变的平铺") },
  parts: {
    gsLst: rule("", { parts: { gs: rule("@pos", { parts: COLORED }) } }),
    lin: rule("@ang", {
      attributes: {
        scaled: (value, nodes) =>
          ["1", "true"].includes(value) && Number(attribute(nodes, "ang")) % 5400000
            ? "渐变跟着形状拉斜的角度"
            : null,
      },
    }),
    path: rule("@path", {
      children: { fillToRect: node => (pointed(node) ? null : "渐变中间那一块的大小") },
    }),
  },
});
const recolored = (label: string) => (node: Element) =>
  node.attributes.length && Array.from(node.attributes).every(({ value }) => !Number(value))
    ? null
    : label;
const BLIP = rule("@cstate alphaModFix", {
  children: {
    grayscl: "灰度",
    duotone: "双色调",
    biLevel: "只剩黑白两色的效果",
    lum: recolored("亮度和对比度"),
    hsl: recolored("色相和饱和度"),
    tint: recolored("染色"),
    clrChange: "去掉的背景色",
    clrRepl: "换色",
    blur: "模糊",
    fillOverlay: "填充叠加",
    ...Object.fromEntries(
      ["alphaBiLevel", "alphaCeiling", "alphaFloor", "alphaInv", "alphaMod", "alphaRepl"].map(
        name => [name, "透明度的处理"],
      ),
    ),
  },
  parts: { extLst: EXTENSIONS },
});
export const PICTURE_FILL = rule("@dpi @rotWithShape srcRect stretch tile", {
  parts: { blip: BLIP },
});
const FILLS: Readonly<Record<string, Rule>> = {
  solidFill: rule("", { parts: COLORED }),
  gradFill: GRADIENT,
  blipFill: PICTURE_FILL,
};

export function unreadFill(fill: Element | undefined): string[] {
  const found = fill && FILLS[fill.localName!];
  return found ? unread([fill], found) : [];
}

const LINE_FILLS = "noFill solidFill gradFill pattFill";
const COMPOUND = {
  cmpd: except("sng", "双线、粗细线这类边线"),
  algn: except("ctr", "画在框里侧的边线"),
};
const thick = (label: string) => (_: unknown, nodes: Nodes) =>
  Number(attribute(nodes, "w")) >= THICK_EMU ? label : null;
const arrow = (node: Element) =>
  !["", "none"].includes(node.getAttribute("type") ?? "") &&
  ["w", "len"].some(side => !["", "med"].includes(node.getAttribute(side) ?? ""))
    ? "箭头的大小"
    : null;
export const STROKE = rule(`@w ${LINE_FILLS} round`, {
  attributes: { ...COMPOUND, cap: except("flat rnd", "方头的线端") },
  children: {
    prstDash: node => (DRAWN_DASHES.has(node.getAttribute("val") ?? "") ? null : "虚线的长短样式"),
    custDash: "虚线的长短样式",
    miter: thick("粗边线的尖角"),
    bevel: thick("粗边线的切角"),
    headEnd: arrow,
    tailEnd: arrow,
  },
  parts: { extLst: EXTENSIONS },
});
export const CELL_LINE = rule(
  `@w @cap ${LINE_FILLS} prstDash custDash round miter bevel headEnd tailEnd extLst`,
  { attributes: COMPOUND },
);

export const SHADOW = rule("@blurRad @dist @dir @algn @rotWithShape", {
  attributes: {
    sx: except("100000", "阴影的缩放和倾斜"),
    sy: except("100000", "阴影的缩放和倾斜"),
    kx: nonzero("阴影的缩放和倾斜"),
    ky: nonzero("阴影的缩放和倾斜"),
  },
  parts: COLORED,
});

export function unreadEffects(holder: Element | undefined, shadowed: boolean): string[] {
  const list = holder && find(holder, "a:effectLst"),
    graph = holder && find(holder, "a:effectDag");
  const others = (list ? elements(list) : []).flatMap(effect =>
    effect.localName === "outerShdw"
      ? shadowed
        ? unread([effect], SHADOW)
        : ["阴影"]
      : [EFFECTS[effect.localName!] ?? unknown(effect.localName!)],
  );
  return [...others, ...(graph && elements(graph).length ? ["特效"] : [])];
}

export function isSolid(holder: Element | undefined): boolean {
  const scene = holder && find(holder, "a:scene3d"),
    body = holder && find(holder, "a:sp3d"),
    camera = scene && find(scene, "a:camera"),
    turned = camera && find(camera, "a:rot");
  const tilted =
    !!camera &&
    (!FLAT_CAMERAS.has(camera.getAttribute("prst") ?? "") ||
      (!!turned &&
        ["lat", "lon", "rev"].some(angle => Number(turned.getAttribute(angle)) % 21600000)));
  const bevelled = (edge: Element) => ["w", "h"].every(side => edge.getAttribute(side) !== "0");
  const deep =
    !!body &&
    (["extrusionH", "contourW"].some(side => Number(body.getAttribute(side))) ||
      !PLAIN_MATERIALS.has(body.getAttribute("prstMaterial") ?? "") ||
      [...findAll(body, "a:bevelT"), ...findAll(body, "a:bevelB")].some(bevelled));
  return tilted || deep;
}

const NON_VISUAL = rule(
  "@id @name @descr @title @hidden hlinkClick extLst cNvSpPr cNvPicPr cNvCxnSpPr cNvGraphicFramePr cNvGrpSpPr nvPr",
  {
    parts: {
      cNvPr: rule("@id @name @descr @title @hidden hlinkClick extLst", {
        children: { hlinkHover: "鼠标放上去的动作" },
      }),
    },
  },
);
const PROPERTIES = rule(
  "@bwMode xfrm custGeom prstGeom solidFill noFill gradFill pattFill grpFill blipFill ln effectLst effectDag scene3d sp3d",
  { parts: { extLst: EXTENSIONS } },
);
const DRAWN_SHAPES = "sp cxnSp pic grpSp graphicFrame contentPart AlternateContent";
const SHAPE_RULES: Readonly<Record<string, Rule>> = {
  sp: rule("@macro @textlink @fLocksText @fPublished @modelId style txBody txXfrm extLst", {
    attributes: { useBgFill: on("用页面底色做的填充") },
    parts: { nvSpPr: NON_VISUAL, spPr: PROPERTIES },
  }),
  cxnSp: rule("@macro @fPublished style extLst", {
    parts: { nvCxnSpPr: NON_VISUAL, spPr: PROPERTIES },
  }),
  pic: rule("@macro @fPublished style extLst", {
    children: {
      blipFill: node =>
        find(node, "a:tile")
          ? [...unread([node], PICTURE_FILL), "平铺"]
          : unread([node], PICTURE_FILL),
    },
    parts: { nvPicPr: NON_VISUAL, spPr: PROPERTIES },
  }),
  grpSp: rule(`extLst ${DRAWN_SHAPES}`, { parts: { nvGrpSpPr: NON_VISUAL, grpSpPr: PROPERTIES } }),
  graphicFrame: rule("@macro @fPublished @bwMode xfrm graphic extLst", {
    parts: { nvGraphicFramePr: NON_VISUAL },
  }),
};

export function unreadShape(shape: Element): string[] {
  const found = SHAPE_RULES[shape.localName!];
  return found ? unread([shape], found) : [unknown(shape.localName!)];
}

function turnedShape([body]: Nodes): boolean {
  const shape = body!.parentNode?.parentNode as Element | null,
    properties = shape && find(shape, "p:spPr"),
    xfrm = properties && find(properties, "a:xfrm");
  return !!Number(xfrm?.getAttribute("rot"));
}

export const BODY = rule(
  "@wrap @lIns @tIns @rIns @bIns @numCol @spcCol @anchorCtr @spcFirstLastPara @fromWordArt @forceAA @compatLnSpc noAutofit normAutofit spAutoFit flatTx",
  {
    attributes: {
      rot: nonzero("字单独转过的角度"),
      vert: except("horz vert vert270 eaVert mongolianVert wordArtVert", "竖排的方向"),
      anchor: except("t ctr b", "上下撑满的排法"),
      vertOverflow: except("overflow", "把超出框的字截掉的设置"),
      horzOverflow: except("overflow", "把超出框的字截掉的设置"),
      upright: (value, nodes) =>
        ["1", "true"].includes(value) && turnedShape(nodes) ? "形状转了、字不跟着转的设置" : null,
      rtlCol: (value, nodes) =>
        ["1", "true"].includes(value) && Number(attribute(nodes, "numCol")) > 1
          ? "从右往左的分栏"
          : null,
    },
    children: {
      prstTxWarp: node => (node.getAttribute("prst") === "textNoShape" ? null : "弯曲的艺术字"),
      scene3d: node => (isSolid(node.parentNode as Element) ? "立体字" : null),
      sp3d: node => (isSolid(node.parentNode as Element) ? "立体字" : null),
    },
    parts: { extLst: EXTENSIONS },
  },
);

export const TEXT = rule("pPr r br fld endParaRPr", {
  children: {
    m: "公式",
    AlternateContent: node =>
      [...walk(node)].some(kid => kid.localName === "m") ? "公式" : unknown("AlternateContent"),
  },
});

export const PARAGRAPH = rule(
  "@marL @indent @lvl @algn @defTabSz @eaLnBrk @latinLnBrk @hangingPunct lnSpc spcBef spcAft buClr buClrTx buSzPts buSzPct buSzTx buFont buFontTx buNone buChar buAutoNum buBlip tabLst defRPr extLst",
  {
    attributes: {
      fontAlgn: except("auto base", "大小字在一行里的上下对齐"),
      marR: nonzero("右边的缩进"),
      rtl: on("从右往左的排法"),
    },
  },
);

const textEffects = (node: Element) =>
  elements(node).map(
    effect =>
      `字的${effect.localName === "outerShdw" ? "阴影" : (EFFECTS[effect.localName!] ?? "特效")}`,
  );
export const RUN = rule(
  "@kumimoji @lang @altLang @sz @b @i @kern @spc @baseline @noProof @dirty @err @smtClean @smtId @bmk noFill grpFill uLnTx uFillTx latin ea cs sym hlinkClick rtl",
  {
    attributes: {
      u: except("none sng", "下划线的样式"),
      strike: except("noStrike sngStrike", "双删除线"),
      cap: except("none all", "小型大写"),
      normalizeH: on("统一的字高"),
    },
    children: {
      ln: lined("字的描边"),
      gradFill: "字的渐变色（只留了第一种颜色）",
      blipFill: "用图片填的字色",
      pattFill: "用图案填的字色",
      highlight: "字的高亮底色",
      uLn: lined("下划线自己的颜色"),
      uFill: "下划线自己的颜色",
      effectLst: textEffects,
      effectDag: textEffects,
      hlinkMouseOver: "鼠标放上去的动作",
    },
    parts: { solidFill: rule("", { parts: COLORED }), extLst: EXTENSIONS },
  },
);

const TABLE_FILLS = Object.fromEntries(
  ["solidFill", "gradFill", "blipFill", "pattFill"].map(name => [name, "整张表的底色"]),
);
const shadowOf = (label: string) => (node: Element) => (elements(node).length ? label : null);
export const TABLE = rule("", {
  parts: {
    tblPr: rule(
      "@firstRow @firstCol @lastRow @lastCol @bandRow @bandCol tableStyleId noFill extLst",
      {
        attributes: { rtl: on("从右往左的列") },
        children: {
          ...TABLE_FILLS,
          tableStyle: "写在表格自己身上的样式",
          effectLst: shadowOf("表格的阴影"),
          effectDag: shadowOf("表格的阴影"),
        },
      },
    ),
    tblGrid: rule("extLst", { parts: { gridCol: rule("@w extLst") } }),
    tr: rule("@h extLst", {
      parts: {
        tc: rule("@rowSpan @gridSpan @hMerge @vMerge @id txBody extLst", {
          parts: {
            tcPr: rule(
              "@marL @marR @marT @marB @vert @anchor @horzOverflow lnL lnR lnT lnB noFill solidFill gradFill blipFill pattFill headers extLst",
              {
                attributes: { anchorCtr: on("格里的字整体居中") },
                children: {
                  lnTlToBr: lined("格里的斜线"),
                  lnBlToTr: lined("格里的斜线"),
                  cell3D: "立体的格",
                },
              },
            ),
          },
        }),
      },
    }),
  },
});

const STYLE_LINES = "left right top bottom insideH insideV";
export const TABLE_REGION = rule("", {
  parts: {
    tcTxStyle: rule(`@b @i fontRef font extLst ${COLORS.join(" ")}`),
    tcStyle: rule("fillRef", {
      children: { fill: node => elements(node).flatMap(unreadFill), cell3D: "立体的格" },
      parts: {
        tcBdr: rule(STYLE_LINES, {
          children: {
            tl2br: node =>
              inked(find(node, "a:ln")) || find(node, "a:lnRef") ? "格里的斜线" : null,
            tr2bl: node =>
              inked(find(node, "a:ln")) || find(node, "a:lnRef") ? "格里的斜线" : null,
          },
        }),
      },
    }),
  },
});

export const SHEET = rule("@name bg custDataLst extLst", {
  children: { controls: "ActiveX 控件" },
  parts: { spTree: rule(`nvGrpSpPr grpSpPr extLst ${DRAWN_SHAPES}`) },
});
export const PAGE = rule(
  "@show @showMasterSp @showMasterPhAnim clrMapOvr transition timing hf extLst AlternateContent",
  { parts: { cSld: SHEET } },
);

const value = (parent: Element | undefined, tag: Tag, fallback: string) =>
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
        fill = fillIn(node);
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
    bare = all.some(one => !fillIn(find(one, "c:spPr")));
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
  return !(line && !inked(line) && fillIn(line));
};
const GRID: Judges<Element> = {
  majorGridlines: node => {
    if (!gridded(node)) return null;
    if (node.parentNode!.localName !== "valAx") return "类别轴上的网格线";
    const look = find(node, "c:spPr"),
      line = look && find(look, "a:ln"),
      fill = fillIn(line);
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
  return fillIn(line)?.localName === "noFill";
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
