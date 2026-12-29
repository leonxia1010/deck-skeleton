import type { Element } from "@xmldom/xmldom";
import { isDeepStrictEqual } from "node:util";
import { fillElement, isGradient, parsePaint, rgbOf } from "./color.ts";
import {
  type Draft,
  type Fill,
  isBlank,
  label,
  lose,
  number,
  paragraphsIn,
  placed,
  type Reader,
  readFill,
  ROOT,
  runSt,
  type Scope,
  sharedIndent,
  strokeOf,
  styleEntry,
  toneIn,
  Unreadable,
  unreadStroke,
  warnOnce,
} from "./layer.ts";
import { elements, EMU_PER_PT, find, findAll, make, sub, type Tag } from "./oxml.ts";
import { NS, parseXml, REL } from "./package.ts";
import type { Block, Json, JsonObject } from "./schema.ts";
import { mergeStyle, parseSt, type Style } from "./style.ts";
import {
  lineAt,
  type Region,
  REGIONS,
  type RegionName,
  regionsAt,
  type Side,
  type Span,
} from "./table-style.ts";
import { tidyProps, tidyText } from "./tidy.ts";
import {
  CELL_LINE,
  FILL_NAMES,
  TABLE,
  TABLE_REGION,
  unread,
  unreadEffects,
  unreadFill,
} from "./unread.ts";

type Line = Readonly<{ width: number; stroke: Json; dashed: boolean }>;

const SIDES: readonly (readonly [side: Side, own: Tag])[] = [
  ["left", "a:lnL"],
  ["right", "a:lnR"],
  ["top", "a:lnT"],
  ["bottom", "a:lnB"],
];
const EDGES: readonly (readonly [key: string, tag: Tag])[] = [
  ["bw_left", "a:left"],
  ["bw_right", "a:right"],
  ["bw_top", "a:top"],
  ["bw_bottom", "a:bottom"],
  ["bw_inside_h", "a:insideH"],
  ["bw_inside_v", "a:insideV"],
];
const FLAGGED: Readonly<Record<RegionName, readonly [part: Tag, flags: readonly string[]]>> = {
  all: ["a:wholeTbl", []],
  odd_rows: ["a:band1H", ["bandRow"]],
  even_rows: ["a:band2H", ["bandRow"]],
  odd_cols: ["a:band1V", ["bandCol"]],
  even_cols: ["a:band2V", ["bandCol"]],
  last_col: ["a:lastCol", ["lastCol"]],
  first_col: ["a:firstCol", ["firstCol"]],
  last_row: ["a:lastRow", ["lastRow"]],
  first_row: ["a:firstRow", ["firstRow"]],
  bottom_right: ["a:seCell", ["lastRow", "lastCol"]],
  bottom_left: ["a:swCell", ["lastRow", "firstCol"]],
  top_right: ["a:neCell", ["firstRow", "lastCol"]],
  top_left: ["a:nwCell", ["firstRow", "firstCol"]],
};
const COUNTED: ReadonlySet<string> = new Set(["first_row", "last_row", "first_col", "last_col"]);
const MEDIUM_STYLE_2: Readonly<Record<string, string>> = {
  "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}": "accent1",
  "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}": "accent2",
  "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}": "accent3",
  "{00A15C55-8517-42AA-B614-E9B94910E393}": "accent4",
  "{7DF18680-E054-41AD-8BC1-D1AEF772440D}": "accent5",
  "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}": "accent6",
};
const ANCHOR: Readonly<Record<string, string>> = { ctr: "center", b: "bottom" };
const LEVELS = 9;
const SHARED = [
  "fill",
  "st",
  "alignment",
  "line_spacing",
  "char_spacing",
  "v_alignment",
  "margin",
  "stroke",
  "bw_left",
  "bw_right",
  "bw_top",
  "bw_bottom",
] as const;

const on = (element: Element | undefined, name: string) =>
  ["1", "true", "on"].includes(element?.getAttribute(name) ?? "");
const round = (value: number) => Math.round(value * 100) / 100;

export function readTable(frame: Element, table: Element, scope: Scope, reader: Reader): Block[] {
  if (scope.frame !== ROOT) throw new Unreadable("组里的表格");
  const at = placed(find(frame, "p:xfrm"), scope.frame);
  const grid = find(table, "a:tblGrid");
  const columns = grid ? findAll(grid, "a:gridCol") : [],
    rows = findAll(table, "a:tr");
  if (!at || !columns.length || !rows.length) throw new Unreadable("空的表格");
  const where = label(frame, scope);
  lose(reader, where, unread([table], TABLE));
  const style = styleOf(table, reader, where);
  const cells = rows.map((row, r) =>
    findAll(row, "a:tc").map((cell, c): JsonObject => {
      if (on(cell, "hMerge") || on(cell, "vMerge")) return { merged: true };
      const [across, down] = [number(cell, "gridSpan", 1), number(cell, "rowSpan", 1)];
      const span = { top: r, bottom: r + down - 1, left: c, right: c + across - 1 };
      return {
        ...cellOf(
          cell,
          span,
          regionsAt(style, rows.length, columns.length, r, c),
          scope,
          reader,
          where,
        ),
        ...(across > 1 ? { colspan: across } : {}),
        ...(down > 1 ? { rowspan: down } : {}),
      };
    }),
  );
  const lines = cells.map(row => {
    const { shared, rest } = lift(row);
    return { tr: rest.map(plainCell), ...shared };
  });
  const { shared, rest } = lift(lines);
  const widths = columns.map(column => round(number(column, "w") * scope.frame.sx)),
    heights = rows.map(row => round(number(row, "h") * scope.frame.sy));
  const total = (sizes: readonly number[]) => sizes.reduce((sum, size) => sum + size, 0);
  return [
    {
      table: rest.map(row => (Object.keys(row).length === 1 ? row.tr! : row)),
      bbox: [at.box[0], at.box[1], total(widths), total(heights)],
      col_widths: widths,
      row_heights: heights,
      ...(style ? { table_style: style } : {}),
      ...shared,
    },
  ];
}

function lift(nodes: readonly JsonObject[]): Readonly<{ shared: JsonObject; rest: JsonObject[] }> {
  const real = nodes.filter(node => !node.merged);
  const keys = SHARED.filter(
    key =>
      real.length &&
      real.every(node => node[key] !== undefined && isDeepStrictEqual(node[key], real[0]![key])),
  );
  const shared = Object.fromEntries(keys.map(key => [key, real[0]![key]!]));
  return {
    shared,
    rest: nodes.map(node =>
      Object.fromEntries(Object.entries(node).filter(([key]) => !(key in shared))),
    ),
  };
}

function plainCell(cell: JsonObject): Json {
  return Object.keys(cell).length === 1 && typeof cell.text === "string" ? cell.text : cell;
}

function cellOf(
  cell: Element,
  span: Span,
  regions: readonly Region[],
  scope: Scope,
  reader: Reader,
  where: string,
): JsonObject {
  const properties = find(cell, "a:tcPr");
  return {
    ...textOf(cell, properties, regions, scope, reader, where),
    ...fillOf(properties, regions, reader, where),
    ...bordersOf(properties, span, regions, reader, where),
  };
}

function textOf(
  cell: Element,
  properties: Element | undefined,
  regions: readonly Region[],
  scope: Scope,
  reader: Reader,
  where: string,
): JsonObject {
  const worn = regions.reduce<Style>((style, { look }) => mergeStyle(style, parseSt(look.st)), {});
  const body = find(cell, "a:txBody");
  const paragraphs = (
    body
      ? paragraphsIn(
          body,
          null,
          scope,
          { ...reader, textStyles: [levels(cell, worn), ...reader.textStyles] },
          where,
        )
      : []
  ).map(paragraph => undressed(paragraph, worn));
  const inset = sharedIndent(paragraphs, reader, where) / EMU_PER_PT;
  if (properties?.getAttribute("vert") && properties.getAttribute("vert") !== "horz")
    warnOnce(reader, `${where}有竖排的格，搬成了横排`);
  const sides = ["marL", "marR", "marT", "marB"].map((name, k) =>
    round(number(properties, name, k < 2 ? 91440 : 45720) / EMU_PER_PT),
  );
  const box = tidyProps({
    v_alignment: ANCHOR[properties?.getAttribute("anchor") ?? ""] ?? "top",
    margin: [sides[0]! + inset, ...sides.slice(1)],
  });
  if (isBlank(paragraphs))
    return { text: "", ...(paragraphs[0] ? { st: paragraphs[0].st! } : {}), ...box };
  const { content, props } = tidyText(paragraphs, false);
  const only = content as JsonObject;
  return {
    ...(typeof content === "string"
      ? { text: content }
      : Object.keys(only).length === 1 && only.runs
        ? { runs: only.runs }
        : { text: Array.isArray(content) ? content : [content] }),
    ...props,
    ...box,
  };
}

function levels(cell: Element, { bold, italic, color, font, eaFont }: Style): Element {
  const doc = cell.ownerDocument!,
    list = make(doc, "a:lstStyle");
  for (let index = 1; index <= LEVELS; index += 1) {
    const defaults = sub(sub(list, `a:lvl${index}pPr`), "a:defRPr", {
      b: bold ? 1 : 0,
      i: italic ? 1 : 0,
    });
    if (color && !isGradient(color)) defaults.appendChild(fillElement(doc, color));
    if (font) sub(defaults, "a:latin", { typeface: font });
    if (eaFont) sub(defaults, "a:ea", { typeface: eaFont });
  }
  return list;
}

function undressed(paragraph: Draft, worn: Style): Draft {
  const plain = (st: Json | undefined): string => {
    const own = parseSt(st);
    const kept = String(st)
      .split(", ")
      .filter(
        token =>
          !Object.entries(parseSt(token)).every(([key, value]) =>
            isDeepStrictEqual(worn[key as keyof Style], value),
          ),
      );
    return [
      ...kept,
      ...(["bold", "italic"] as const)
        .filter(flag => worn[flag] && !own[flag])
        .map(flag => `-${flag}`),
    ].join(", ");
  };
  return {
    ...paragraph,
    st: plain(paragraph.st),
    runs: (paragraph.runs as readonly JsonObject[]).map(run => ({ ...run, st: plain(run.st) })),
  };
}

function fillOf(
  properties: Element | undefined,
  regions: readonly Region[],
  reader: Reader,
  where: string,
): JsonObject {
  const own = properties && elements(properties).find(node => FILL_NAMES.has(node.localName ?? ""));
  lose(reader, where, unreadFill(own));
  const fill = own && readFill(own, reader, undefined);
  if (fill?.kind === "paint") return { fill: fill.paint };
  if (fill?.kind === "image" || fill?.kind === "unsupported")
    warnOnce(reader, `${where}有格用${fill.kind === "image" ? "图片填充" : fill.what}，填充没搬`);
  return fill?.kind === "none" &&
    (regions.findLast(({ look }) => look.fill !== undefined)?.look.fill ?? "none") !== "none"
    ? { fill: "none" }
    : {};
}

function bordersOf(
  properties: Element | undefined,
  span: Span,
  regions: readonly Region[],
  reader: Reader,
  where: string,
): JsonObject {
  const sides = SIDES.map(([side, tag]) => {
    const own = properties && find(properties, tag),
      styled = lineAt(regions, side, span),
      width = styled?.width ?? 0;
    lose(reader, where, unreadStroke(own, undefined, reader, CELL_LINE));
    const written = !!own && elements(own).some(node => FILL_NAMES.has(node.localName ?? ""));
    const line = written
      ? lineIn(own, undefined, reader)
      : width
        ? { width, stroke: styled!.stroke!, dashed: false }
        : null;
    return { key: `bw_${side}`, line, told: written && (!!line || width > 0) };
  });
  const told = Object.fromEntries(
    sides.filter(({ told }) => told).map(({ key, line }) => [key, line?.width ?? 0]),
  );
  if (!Object.values(told).some(Boolean)) return told;
  const drawn = sides.flatMap(({ line }) => line ?? []),
    { stroke } = mainLine(drawn);
  if (drawn.some(line => line.stroke !== stroke))
    warnOnce(reader, `${where}有格的几条边线颜色不一样，一格只能有一种，用了最粗那条的`);
  if (drawn.some(line => line.dashed)) warnOnce(reader, `${where}的格线是虚线，搬成了实线`);
  return { stroke, ...told };
}

const mainLine = (lines: readonly Line[]) =>
  lines.reduce((best, line) => (line.width > best.width ? line : best));

function lineIn(
  own: Element | undefined,
  reference: Element | undefined,
  reader: Reader,
): Line | null {
  const { stroke, line_width: width, dash } = strokeOf(own, reference, reader);
  return stroke === undefined ? null : { stroke, width: Number(width), dashed: dash !== undefined };
}

function styleOf(table: Element, reader: Reader, where: string): JsonObject | null {
  const properties = find(table, "a:tblPr");
  const id = properties && find(properties, "a:tableStyleId")?.textContent?.trim();
  if (!id) return null;
  const style = styleNamed(id, reader);
  if (!style) {
    warnOnce(reader, `${where}用的表格样式没有写在文件里，样式里的底色、边线和粗体没搬`);
    return null;
  }
  const background = find(style, "a:tblBg"),
    behind = background ? groundOf(background, reader, where) : null;
  const effect =
    background &&
    (find(background, "a:effect") ??
      styleEntry(reader, "a:effectStyleLst", number(find(background, "a:effectRef"), "idx")));
  if (unreadEffects(effect, false).length) lose(reader, where, ["表格的阴影"]);
  const looks = REGIONS.filter(name =>
    FLAGGED[name][1].every(flag => on(properties, flag)),
  ).flatMap((name): [RegionName, JsonObject][] => {
    const part = find(style, FLAGGED[name][0]);
    const look = part
      ? regionLook(part, name === "all", behind, reader, where)
      : name === "all" && behind
        ? { fill: behind }
        : {};
    return COUNTED.has(name) || Object.keys(look).length ? [[name, look]] : [];
  });
  return looks.some(([, look]) => Object.keys(look).length) ? Object.fromEntries(looks) : null;
}

function styleNamed(id: string, { presentation: { pkg, part } }: Reader): Element | undefined {
  const [styles] = pkg.related(part, REL.tableStyles);
  const written =
    styles &&
    findAll(pkg.xml(styles).documentElement!, "a:tblStyle").find(
      item => item.getAttribute("styleId") === id,
    );
  const accent = MEDIUM_STYLE_2[id];
  return written ?? (accent ? mediumStyle2(accent) : undefined);
}

function mediumStyle2(accent: string): Element {
  const solid = (color: string, tint = "") =>
    `<a:solidFill><a:schemeClr val="${color}">${tint}</a:schemeClr></a:solidFill>`;
  const line = (side: string, width: number) =>
    `<a:${side}><a:ln w="${width}" cmpd="sng">${solid("lt1")}</a:ln></a:${side}>`;
  const words = (color: string, bold: string) =>
    `<a:tcTxStyle${bold}><a:fontRef idx="minor"/><a:schemeClr val="${color}"/></a:tcTxStyle>`;
  const part = (name: string, text: string, borders: string, fill: string) =>
    `<a:${name}>${text}<a:tcStyle><a:tcBdr>${borders}</a:tcBdr><a:fill>${fill}</a:fill></a:tcStyle></a:${name}>`;
  const strong = (name: string, borders = "") =>
    part(name, words("lt1", ' b="on"'), borders, solid(accent));
  const band = (name: string) => part(name, "", "", solid(accent, '<a:tint val="40000"/>'));
  const edges = ["left", "right", "top", "bottom", "insideH", "insideV"]
    .map(side => line(side, 12700))
    .join("");
  return parseXml(
    `<a:tblStyle xmlns:a="${NS.a}">${part("wholeTbl", words("dk1", ""), edges, solid(accent, '<a:tint val="20000"/>'))}${band("band1H")}${band("band1V")}${strong("lastCol")}${strong("firstCol")}${strong("lastRow", line("top", 38100))}${strong("firstRow", line("bottom", 38100))}</a:tblStyle>`,
  ).documentElement!;
}

function groundOf(background: Element, reader: Reader, where: string): string | null {
  const fill = fillIn(background, reader),
    paint = fill?.kind === "paint" ? parsePaint(fill.paint) : null;
  if (fill?.kind === "image" || fill?.kind === "unsupported")
    warnOnce(
      reader,
      `${where}的整张表的底用${fill.kind === "image" ? "图片填充" : fill.what}，没搬`,
    );
  if (!paint || !isGradient(paint)) return fill?.kind === "paint" ? fill.paint : null;
  warnOnce(reader, `${where}的整张表的底是渐变色，搬成了其中第一种颜色`);
  return `#${rgbOf(paint.stops[0]!, reader.theme.colors)}`;
}

function over(paint: string, ground: string | null, { theme }: Reader): string {
  const [top, under] = [parsePaint(paint), ground && parsePaint(ground)];
  if (!top || !under || isGradient(top) || isGradient(under) || top.alpha === 1 || under.alpha < 1)
    return paint;
  const [above, below] = [rgbOf(top, theme.colors), rgbOf(under, theme.colors)];
  const channels = [0, 2, 4].map(at =>
    Math.round(
      parseInt(above.slice(at, at + 2), 16) * top.alpha +
        parseInt(below.slice(at, at + 2), 16) * (1 - top.alpha),
    ),
  );
  return `#${channels
    .map(channel => channel.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

function regionLook(
  part: Element,
  whole: boolean,
  ground: string | null,
  reader: Reader,
  where: string,
): JsonObject {
  lose(
    reader,
    where,
    unread([part], TABLE_REGION).map(what => `样式里${what}`),
  );
  const text = find(part, "a:tcTxStyle"),
    look = find(part, "a:tcStyle"),
    borders = look && find(look, "a:tcBdr");
  const st = text ? wordsIn(text, reader) : "";
  const fill = look && fillIn(look, reader);
  if (fill?.kind === "image" || fill?.kind === "unsupported")
    warnOnce(
      reader,
      `${where}的表格样式用${fill.kind === "image" ? "图片填充" : fill.what}，填充没搬`,
    );
  const lines = EDGES.flatMap(([key, tag]) => {
    const holder = borders && find(borders, tag);
    if (!holder) return [];
    const [line, reference] = [find(holder, "a:ln"), find(holder, "a:lnRef")];
    lose(reader, where, unreadStroke(line, reference, reader, CELL_LINE));
    return [[key, lineIn(line, reference, reader)] as const];
  });
  const drawn = lines.flatMap(([, line]) => line ?? []);
  if (drawn.some(line => line.stroke !== drawn[0]!.stroke))
    warnOnce(reader, `${where}的表格样式里有几条边线颜色不一样，一块只能有一种，用了最粗那条的`);
  if (drawn.some(line => line.dashed)) warnOnce(reader, `${where}的格线是虚线，搬成了实线`);
  return {
    ...(fill?.kind === "paint"
      ? { fill: over(fill.paint, ground, reader) }
      : ground && (whole || fill?.kind === "none")
        ? { fill: ground }
        : fill?.kind === "none"
          ? { fill: "none" }
          : {}),
    ...(st ? { st } : {}),
    ...(drawn.length ? { stroke: mainLine(drawn).stroke } : {}),
    ...Object.fromEntries(lines.map(([key, line]) => [key, line?.width ?? 0])),
  };
}

function wordsIn(text: Element, reader: Reader): string {
  const defaults = make(
    text.ownerDocument!,
    "a:defRPr",
    Object.fromEntries(
      (["b", "i"] as const).map(name => [name, text.getAttribute(name) === "on" ? 1 : 0]),
    ),
  );
  for (const face of elements(find(text, "a:font") ?? defaults))
    defaults.appendChild(face.cloneNode(true));
  const tone = toneIn(text, reader, undefined);
  const tokens = runSt(
    undefined,
    [undefined, undefined, defaults],
    { slot: find(text, "a:fontRef")?.getAttribute("idx") ?? "none", tone },
    1,
    reader,
  )
    .text.split(", ")
    .slice(1);
  const off = (
    [
      ["b", "bold"],
      ["i", "italic"],
    ] as const
  )
    .filter(([name]) => text.getAttribute(name) === "off")
    .map(([, flag]) => `-${flag}`);
  return [...tokens.filter(token => tone || !token.startsWith("#")), ...off].join(", ");
}

function fillIn(look: Element, reader: Reader): Fill | undefined {
  const holder = find(look, "a:fill"),
    reference = find(look, "a:fillRef");
  const [own] = holder ? elements(holder) : [];
  if (own) return readFill(own, reader, undefined);
  const entry = reference && styleEntry(reader, "a:fillStyleLst", number(reference, "idx"));
  return entry && readFill(entry, reader, toneIn(reference!, reader, undefined));
}
