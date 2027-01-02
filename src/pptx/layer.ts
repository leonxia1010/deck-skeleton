import type { Element } from "@xmldom/xmldom";
import { createHash } from "node:crypto";
import { elements, fillNode, find, walk } from "./oxml.ts";
import { NS, type PartName, REL } from "./package.ts";
import { timingTargets } from "./timing.ts";
import type { Presentation } from "./presentation.ts";
import type { Block, JsonObject } from "./schema.ts";
import {
  core,
  findShapeTree,
  hiddenShapes,
  holderOf,
  nonVisual,
  shapeId,
  shapesIn,
  shapeTree,
} from "./shape-tree.ts";
import type { Theme } from "./theme.ts";
import { SHEET, unread, unreadEffects, unreadFill, unreadShape } from "./unread.ts";
import {
  type Draft,
  type Frame,
  type Kept,
  label,
  type LayerImage,
  lose,
  notes,
  number,
  type Reader,
  readerOf,
  ROOT,
  round,
  type Scope,
  seenOn,
  type ShapeReader,
  type Slot,
  Unreadable,
  warnOnce,
  yes,
} from "./reader.ts";
import {
  adjustment,
  type Box,
  boxOf,
  drawnByName,
  type Geometry,
  geometryOf,
  insetsOf,
  lineBlock,
  LINES,
  outlineOf,
  paths,
  type Placed,
  placed,
  turn,
} from "./read-geometry.ts";
import { type Text, textOf } from "./read-text.ts";
import { effectOf, fillOf, lineOf, readFill, themeFill } from "./read-paint.ts";
import { toneIn } from "./read-color.ts";

export type Convert = (type: string, bytes: Uint8Array, name: string) => LayerImage | string | null;
export type Layer = Readonly<{
  bg: string | null;
  bgImage: string | null;
  blocks: readonly Block[];
  images: ReadonlyMap<string, LayerImage>;
  kept: readonly Kept[];
  pageNumber: Slot | null;
  warnings: readonly string[];
}>;

const SVG_NS = "http://schemas.microsoft.com/office/drawing/2016/SVG/main";
export const WEB_IMAGES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
export const IMAGE_DIR = "assets/master";
const FRAMES: Readonly<Record<string, string>> = {
  "http://schemas.openxmlformats.org/drawingml/2006/table": "表格",
  "http://schemas.openxmlformats.org/drawingml/2006/chart": "图表",
  "http://schemas.microsoft.com/office/drawing/2014/chartex": "图表",
  "http://schemas.openxmlformats.org/drawingml/2006/diagram": "SmartArt",
};
const REPLACED: Readonly<Record<string, string>> = {
  am3d: "能转动的 3D 模型（搬的是它的一张图）",
  p14: "墨迹的笔画（搬的是它的一张图）",
  aink: "墨迹的笔画（搬的是它的一张图）",
  a14: "公式（搬的是它的一张图）",
};

export function readPart(
  presentation: Presentation,
  part: PartName,
  where: string,
  theme: Theme,
  on: PartName = part,
): Layer {
  const pkg = presentation.pkg;
  const root = pkg.xml(part).documentElement!;
  const master = root.localName === "sldMaster" ? part : pkg.related(part, REL.slideMaster)[0]!;
  const reader = seenOn(readerOf(presentation, master, theme, null), pkg.xml(on).documentElement!);
  const scope: Scope = { part, where, frame: ROOT, groupFill: undefined };
  const own = background(root, scope, reader);
  const blocks = tree(root, scope, reader);
  animations(root, blocks, scope, reader);
  lose(reader, where, [...unread([find(root, "p:cSld")], SHEET), ...unseen(root)]);
  return {
    bg: own !== null && "paint" in own ? own.paint : null,
    bgImage: own !== null && "image" in own ? own.image : null,
    blocks,
    images: reader.images,
    kept: reader.kept,
    pageNumber: reader.numbers[0] ?? null,
    warnings: notes(reader),
  };
}

function tree(root: Element, scope: Scope, reader: Reader): Block[] {
  const shapes = findShapeTree(root);
  return shapes ? elements(shapes).flatMap(element => top(element, scope, reader)) : [];
}

function animations(root: Element, blocks: readonly Block[], scope: Scope, reader: Reader): void {
  const shapes = shapeTree(root);
  const named = new Map(
    [...walk(shapes)]
      .filter(node => node.localName === "cNvPr")
      .map(node => [Number(node.getAttribute("id")), node.getAttribute("name") ?? ""] as const),
  );
  const tops = new Map(shapesIn(shapes).map(shape => [shapeId(shape), nonVisual(shape)] as const));
  const ids = new Set(timingTargets(root).map(target => Number(target.getAttribute("spid"))));
  for (const id of ids) {
    const at = tops.get(id);
    if (at?.placeholder) continue;
    const count = blocks.filter(block => block.from === id || block.keep === id).length;
    if (count === 1) continue;
    const why = !named.has(id)
      ? "模板里没有这个形状"
      : !at
        ? "它在组里"
        : at.hidden
          ? "它是藏起来的"
          : count
            ? `它搬过来是 ${count} 块`
            : "它没搬过来";
    reader.warnings.push(`${scope.where}上「${named.get(id) || id}」的动画转 PPTX 时去掉：${why}`);
  }
}

function top(element: Element, scope: Scope, reader: Reader): Block[] {
  const shape = core(element);
  const { id, name, hidden, placeholder } = nonVisual(element);
  if (placeholder) {
    slot(shape, scope, reader);
    return [];
  }
  if (hidden) return [];
  try {
    return readShape(element, scope, reader).map(block => ({ from: id, ...block }));
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    reader.kept.push({ id, name: name || error.message, why: error.message });
    return [{ keep: id, name: name || error.message, bbox: boxOf(shape, scope) }];
  }
}

function slot(shape: Element, scope: Scope, reader: Reader): void {
  if (holderOf(shape)!.getAttribute("type") !== "sldNum") return;
  const properties = find(shape, "p:spPr");
  const box = placed(properties && find(properties, "a:xfrm"), scope.frame)?.box.map(round) ?? null;
  const sized = [...walk(shape)].find(
    node =>
      ["defRPr", "rPr", "endParaRPr"].includes(node.localName ?? "") && node.getAttribute("sz"),
  );
  reader.numbers.push({ bbox: box, size: sized ? Number(sized.getAttribute("sz")) / 100 : null });
}

function children(parent: Element, scope: Scope, reader: Reader): Block[] {
  const read = reader.page?.read ?? readShape;
  return elements(parent).flatMap(element => read(element, scope, reader));
}

export function readShape(element: Element, scope: Scope, reader: Reader): Block[] {
  const read = READERS[element.localName ?? ""];
  if (!read) return [];
  const blocks = read(element, scope, reader),
    shape = core(element),
    { hidden, placeholder } = nonVisual(element);
  if (!hidden && !placeholder)
    lose(
      reader,
      label(element, scope),
      element === shape ? unreadShape(element) : replaced(element),
    );
  return blocks;
}

function replaced(element: Element): string[] {
  const [choice, fallback] = ["Choice", "Fallback"].map(name =>
    elements(element).find(option => option.localName === name),
  );
  return choice && fallback
    ? [
        REPLACED[choice.getAttribute("Requires") ?? ""] ??
          "新版 PowerPoint 才有的画法（搬的是它自带的替代画面）",
      ]
    : [];
}

export function unseen(root: Element): string[] {
  const hidden = new Map(
    hiddenShapes(root).map(shape => {
      const { id, name } = nonVisual(shape);
      return [`${id} ${name}`, name] as const;
    }),
  );
  const names = [...hidden.values()]
    .filter(Boolean)
    .map(name => `「${name}」`)
    .join("、");
  return hidden.size ? [`藏起来的形状 ${hidden.size} 个${names && `（${names}）`}`] : [];
}

const READERS: Readonly<Record<string, ShapeReader>> = {
  sp: shape,
  cxnSp: shape,
  pic: picture,
  grpSp: group,
  graphicFrame: graphicFrame,
  contentPart: () => {
    throw new Unreadable("墨迹");
  },
  AlternateContent: (element, scope, reader) => {
    const options = elements(element);
    const pick =
      options.find(option => option.localName === "Fallback") ??
      options.find(option => option.localName === "Choice");
    return pick ? children(pick, scope, reader) : [];
  },
};

function shape(element: Element, scope: Scope, reader: Reader): Block[] {
  const { hidden, placeholder } = nonVisual(element);
  if (hidden || placeholder) return [];
  const properties = find(element, "p:spPr");
  const at = placed(properties && find(properties, "a:xfrm"), scope.frame);
  const where = label(element, scope);
  if (!at) {
    warnOnce(reader, `${where}没有写位置，没搬`);
    return [];
  }
  const style = find(element, "p:style");
  const geometry = geometryOf(properties),
    straight = geometry.kind === "preset" && LINES.has(geometry.name);
  const look: JsonObject = {
    ...(straight ? {} : fillOf(properties, style, scope, reader, where)),
    ...lineOf(properties, style, reader, where),
    ...effectOf(properties, style, reader, where, !straight),
  };
  const text = textOf(element, style, scope, reader, where, insetsOf(geometry, at));
  if (straight)
    return [
      ...lineBlock(at, look),
      ...(text.content === ""
        ? []
        : [{ tbox: text.content, bbox: [...at.box], ...turn(at), ...text.props }]),
    ];
  const behind = reader.page
    ? photoBehind(properties && find(properties, "a:blipFill"), geometry, at, scope, reader, where)
    : [];
  if (behind.length && text.content === "" && !Object.keys(look).length) return behind;
  return [...behind, ...outlined(element, geometry, at, look, text, reader, where)];
}

function outlined(
  element: Element,
  geometry: Geometry,
  at: Placed,
  look: JsonObject,
  text: Text,
  reader: Reader,
  where: string,
): Block[] {
  const [, , w, h] = at.box;
  const base: JsonObject = { bbox: [...at.box], ...turn(at), ...look, ...text.props };
  if (geometry.kind === "preset" && drawnByName(geometry)) {
    if (geometry.name === "rect")
      return [{ [reader.page && isTextBox(element) ? "tbox" : "rect"]: text.content, ...base }];
    if (geometry.name === "ellipse") return [{ ellipse: text.content, ...base }];
    return [{ preset: geometry.name, text: text.content, ...base }];
  }
  if (geometry.kind === "preset" && geometry.name === "roundRect")
    return [
      {
        rect: text.content,
        corner_radius: round(Math.min(w, h) * adjustment(geometry.adjust, "adj", 16667)),
        ...base,
      },
    ];
  const outline = outlineOf(geometry, w, h);
  if (!outline) {
    reader.warnings.push(
      `${where}是 PowerPoint 的「${geometry.kind === "preset" ? geometry.name : ""}」形状，搬成了矩形`,
    );
    return [{ rect: text.content, ...base }];
  }
  if (look.fill !== undefined && outline.layers.some(layer => !["norm", null].includes(layer.fill)))
    lose(reader, where, ["侧面的明暗"]);
  return paths(outline, base, text.content);
}

function isTextBox(element: Element): boolean {
  const own = find(elements(element)[0]!, "p:cNvSpPr");
  return yes(own, "txBox");
}

function picture(element: Element, scope: Scope, reader: Reader): Block[] {
  const { hidden, placeholder } = nonVisual(element);
  if (hidden || placeholder) return [];
  const properties = find(element, "p:spPr");
  const at = placed(properties && find(properties, "a:xfrm"), scope.frame);
  const fill = find(element, "p:blipFill");
  const blip = fill && find(fill, "a:blip");
  if (!at || !blip) return [];
  const where = label(element, scope),
    style = find(element, "p:style");
  const block = photo(fill, blip, geometryOf(properties), at, scope, reader);
  const border = lineOf(properties, style, reader, where),
    behind = fillNode(properties);
  effectOf(properties, style, reader, where, false);
  if (behind && behind.localName !== "noFill") lose(reader, where, ["图片背后的底色"]);
  return border.stroke === undefined
    ? [block]
    : [block, { rect: "", bbox: [...at.box], ...turn(at), ...border }];
}

function photo(
  fill: Element,
  blip: Element,
  geometry: Geometry,
  at: Placed,
  scope: Scope,
  reader: Reader,
): Block {
  const key = imageOf(blip, scope, reader);
  const stretch = find(fill, "a:stretch");
  const sides = (node: Element | undefined) =>
    ["l", "t", "r", "b"].map(side => number(node, side) / 100000) as [
      number,
      number,
      number,
      number,
    ];
  const [l, t, r, b] = sides(find(fill, "a:srcRect"));
  const [left, top, right, bottom] = sides(stretch && find(stretch, "a:fillRect"));
  const [x, y, w, h] = [
    at.box[0] + left * at.box[2],
    at.box[1] + top * at.box[3],
    at.box[2] * (1 - left - right),
    at.box[3] * (1 - top - bottom),
  ];
  const [fullW, fullH] = [w / (1 - l - r || 1), h / (1 - t - b || 1)];
  const block: Draft = {
    image: key,
    ...vectorOf(key, reader),
    bbox: [x - l * fullW, y - t * fullH, fullW, fullH],
    ...turn(at),
  };
  const clip = clipOf(geometry, at.box, [l, t, r, b, left, top, right, bottom].some(Boolean));
  if (clip) block.clip = clip;
  const transparency = find(blip, "a:alphaModFix");
  if (transparency) block.opacity = round(number(transparency, "amt", 100000) / 100000);
  return block;
}

function clipOf(geometry: Geometry, box: Box, cropped: boolean): JsonObject | null {
  const [, , w, h] = box;
  if (geometry.kind === "preset" && geometry.name === "ellipse")
    return { ellipse: "", bbox: [...box] };
  if (geometry.kind === "preset" && geometry.name === "roundRect")
    return {
      rect: "",
      corner_radius: round(Math.min(w, h) * adjustment(geometry.adjust, "adj", 16667)),
      bbox: [...box],
    };
  const outline = !(geometry.kind === "preset" && geometry.name === "rect")
    ? outlineOf(geometry, w, h)?.layers.find(layer => layer.fill !== null)
    : undefined;
  if (outline) return { path: outline.d, bbox: [...box] };
  return cropped ? { rect: "", bbox: [...box] } : null;
}

function photoBehind(
  fill: Element | undefined,
  geometry: Geometry,
  at: Placed,
  scope: Scope,
  reader: Reader,
  where: string,
): Block[] {
  const blip = fill && find(fill, "a:blip");
  if (!blip) return [];
  try {
    if (!find(fill, "a:tile")) return [photo(fill, blip, geometry, at, scope, reader)];
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
  }
  warnOnce(reader, `${where}用图片填充，填充没搬`);
  return [];
}

export const markOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 12);

function vectorOf(key: string, { images }: Reader): JsonObject {
  const { bytes, original } = images.get(key)!;
  if (!original) return {};
  const file = `${key.slice(0, key.lastIndexOf("."))}.${original.kind}`;
  images.set(file, { type: `image/x-${original.kind}`, bytes: original.bytes });
  return { vector: { file, of: markOf(bytes) } };
}

function imageOf(blip: Element, scope: Scope, reader: Reader): string {
  const pkg = reader.presentation.pkg;
  const svg = blip.getElementsByTagNameNS(SVG_NS, "svgBlip")[0];
  const id = (svg ?? blip).getAttributeNS(NS.r, "embed") || blip.getAttributeNS(NS.r, "embed");
  if (!id) throw new Unreadable(reader.page ? "链到文件外面的图片" : "链到模板外面的图片");
  const rel = pkg.rels(scope.part).find(item => item.id === id);
  if (!rel || rel.external) throw new Unreadable("找不到的图片");
  const target = rel.target as PartName;
  const name = `${reader.page?.imageDir ?? IMAGE_DIR}/${markOf(pkg.data(target))}`;
  const image = webImage(reader.presentation, target, name),
    key = `${name}.${WEB_IMAGES[image.type]}`;
  reader.images.set(key, image);
  return key;
}

function webImage({ pkg, convert }: Presentation, part: PartName, name: string): LayerImage {
  const type = pkg.contentType(part),
    bytes = pkg.data(part);
  if (WEB_IMAGES[type]) return { type, bytes };
  const image = convert(type, bytes, name) ?? `${part.slice(part.lastIndexOf(".") + 1)} 图片`;
  if (typeof image === "string") throw new Unreadable(image);
  return image;
}

function group(element: Element, scope: Scope, reader: Reader): Block[] {
  if (nonVisual(element).hidden) return [];
  const properties = find(element, "p:grpSpPr");
  const xfrm = properties && find(properties, "a:xfrm");
  const at = placed(xfrm, scope.frame);
  effectOf(properties, undefined, reader, label(element, scope), false);
  const own = fillNode(properties);
  const groupFill = own ? readFill(own, reader, undefined) : scope.groupFill;
  const fill = groupFill?.kind === "group" ? scope.groupFill : groupFill;
  if (!at) return children(element, { ...scope, groupFill: fill }, reader);
  const [offset, extent] = [find(xfrm!, "a:chOff"), find(xfrm!, "a:chExt")];
  const [x, y, w, h] = at.box;
  const sx = number(extent, "cx") ? w / number(extent, "cx") : scope.frame.sx;
  const sy = number(extent, "cy") ? h / number(extent, "cy") : scope.frame.sy;
  const local = !!reader.page || !!round(at.rot) || at.flipH || at.flipV;
  const frame: Frame = {
    sx,
    sy,
    dx: (local ? 0 : x) - number(offset, "x") * sx,
    dy: (local ? 0 : y) - number(offset, "y") * sy,
  };
  const members = children(element, { ...scope, frame, groupFill: fill }, reader);
  if (!members.length) return [];
  return [
    local
      ? { group: members, local_coord: true, bbox: [...at.box], ...turn(at) }
      : { group: members },
  ];
}

function graphicFrame(element: Element): Block[] {
  const { hidden } = nonVisual(element);
  if (hidden) return [];
  const data = element.getElementsByTagNameNS(NS.a, "graphicData")[0];
  throw new Unreadable(FRAMES[data?.getAttribute("uri") ?? ""] ?? "嵌入的对象");
}

type Background = Readonly<{ paint: string } | { image: string }>;

export function background(root: Element, scope: Scope, reader: Reader): Background | null {
  const data = find(root, "p:cSld");
  const bg = data && find(data, "p:bg");
  if (!bg) return null;
  const properties = find(bg, "p:bgPr");
  const reference = find(bg, "p:bgRef");
  const fill = properties ? fillNode(properties) : reference && themeFill(reference, reader);
  if (!fill) return reference ? { paint: "#FFFFFF" } : null;
  lose(reader, `${scope.where}底色`, [
    ...unreadFill(fill),
    ...(properties ? unreadEffects(properties, false) : []),
  ]);
  const read = readFill(fill, reader, reference && toneIn(reference, reader, undefined));
  if (read.kind === "paint") return { paint: read.paint };
  if (read.kind === "none") return { paint: "#FFFFFF" };
  if (read.kind === "image") {
    const blip = find(read.blip, "a:blip");
    try {
      if (!blip) return null;
      const key = imageOf(blip, scope, reader);
      if (find(read.blip, "a:tile"))
        reader.warnings.push(`${scope.where}的底色图片是平铺的，搬成了拉伸铺满`);
      return { image: key };
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      reader.warnings.push(`${scope.where}的底色是${error.message}，没搬`);
      return null;
    }
  }
  reader.warnings.push(
    `${scope.where}的底色是${read.kind === "unsupported" ? read.what : "组合的填充"}，没搬`,
  );
  return null;
}
