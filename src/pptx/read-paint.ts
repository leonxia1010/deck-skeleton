import type { Element } from "@xmldom/xmldom";
import { LINE_ENDS } from "./blocks/shapes.ts";
import { elements, EMU_PER_PT, fillNode, find, type Tag } from "./oxml.ts";
import { lookup } from "../python.ts";
import type { JsonObject } from "./schema.ts";
import { isSolid, STROKE, unread, unreadEffects, unreadFill } from "./unread.ts";
import { colorText, gradient, type Tone, toneIn } from "./read-color.ts";
import { type Draft, type Fill, lose, number, type Reader, round, type Scope } from "./reader.ts";

const DEFAULT_LINE_EMU = 9525;
const DASH: Readonly<Record<string, string>> = {
  dot: "dotted",
  sysDot: "dotted",
  dash: "dashed",
  sysDash: "dashed",
  lgDash: "dashed",
  dashDot: "dashed",
  lgDashDot: "dashed",
  lgDashDotDot: "dashed",
  sysDashDot: "dashed",
  sysDashDotDot: "dashed",
};

export function themeFill(reference: Element, reader: Reader): Element | undefined {
  const index = number(reference, "idx");
  return index >= 1001
    ? styleEntry(reader, "a:bgFillStyleLst", index - 1000)
    : styleEntry(reader, "a:fillStyleLst", index);
}

export function styleEntry(reader: Reader, list: Tag, index: number): Element | undefined {
  if (index < 1) return undefined;
  const found = reader.format && find(reader.format, list);
  return found && elements(found)[index - 1];
}

const FILLS: Readonly<
  Record<string, (element: Element, reader: Reader, placeholder: Tone | null | undefined) => Fill>
> = {
  noFill: () => ({ kind: "none" }),
  solidFill: (element, reader, placeholder) => {
    const tone = toneIn(element, reader, placeholder);
    return tone ? { kind: "paint", paint: colorText(tone) } : { kind: "none" };
  },
  gradFill: (element, reader, placeholder) => {
    const paint = gradient(element, reader, placeholder);
    return paint === null ? { kind: "none" } : { kind: "paint", paint };
  },
  blipFill: element => ({ kind: "image", blip: element }),
  pattFill: () => ({ kind: "unsupported", what: "图案填充" }),
  grpFill: () => ({ kind: "group" }),
};

export function readFill(
  element: Element,
  reader: Reader,
  placeholder: Tone | null | undefined,
): Fill {
  return (FILLS[element.localName ?? ""] ?? (() => ({ kind: "none" }) as Fill))(
    element,
    reader,
    placeholder,
  );
}

export function fillOf(
  properties: Element | undefined,
  style: Element | undefined,
  scope: Scope,
  reader: Reader,
  where: string,
): JsonObject {
  const own = fillNode(properties);
  const reference = style && find(style, "a:fillRef");
  const entry = own ?? (reference && themeFill(reference, reader));
  if (!entry) return {};
  lose(reader, where, unreadFill(entry));
  const fill = readFill(
    entry,
    reader,
    own ? undefined : reference && toneIn(reference, reader, undefined),
  );
  const resolved = fill.kind === "group" ? (scope.groupFill ?? { kind: "none" }) : fill;
  if (resolved.kind === "paint") return { fill: resolved.paint };
  if (resolved.kind === "image" && !(reader.page && own?.localName === "blipFill"))
    reader.warnings.push(`${where}用图片填充，填充没搬`);
  if (resolved.kind === "unsupported") reader.warnings.push(`${where}用${resolved.what}，填充没搬`);
  return {};
}

export function lineOf(
  properties: Element | undefined,
  style: Element | undefined,
  reader: Reader,
  where: string,
): JsonObject {
  const own = properties && find(properties, "a:ln"),
    reference = style && find(style, "a:lnRef");
  lose(reader, where, unreadStroke(own, reference, reader));
  return strokeOf(own, reference, reader);
}

export function unreadStroke(
  own: Element | undefined,
  reference: Element | undefined,
  reader: Reader,
  known = STROKE,
): string[] {
  const nodes = [own, reference && styleEntry(reader, "a:lnStyleLst", number(reference, "idx"))];
  const fill = nodes.map(fillNode).find(Boolean);
  if (!fill || fill.localName === "noFill") return [];
  return fill.localName === "pattFill"
    ? ["用图案画的边线"]
    : [...unreadFill(fill), ...unread(nodes, known)];
}

export function strokeOf(
  own: Element | undefined,
  reference: Element | undefined,
  reader: Reader,
): JsonObject {
  const base = reference && styleEntry(reader, "a:lnStyleLst", number(reference, "idx"));
  const ownFill = fillNode(own);
  const fill = ownFill ?? fillNode(base);
  if (!fill) return {};
  const read = readFill(
    fill,
    reader,
    ownFill ? undefined : reference && toneIn(reference, reader, undefined),
  );
  if (read.kind !== "paint") return {};
  const pick = (tag: Tag) => (own && find(own, tag)) ?? (base && find(base, tag));
  const attribute = (name: string) => own?.getAttribute(name) || base?.getAttribute(name) || "";
  const out: Draft = {
    stroke: read.paint,
    line_width: round(Number(attribute("w") || DEFAULT_LINE_EMU) / EMU_PER_PT),
  };
  const dash =
    DASH[pick("a:prstDash")?.getAttribute("val") ?? ""] ??
    (pick("a:custDash") ? "dashed" : undefined);
  if (dash) out.dash = dash;
  const ends = [pick("a:headEnd"), pick("a:tailEnd")].map(end => {
    const type = end?.getAttribute("type") ?? "";
    return lookup(LINE_ENDS, type) ? type : "none";
  });
  const rounded = attribute("cap") === "rnd";
  if (ends.some(end => end !== "none") || rounded)
    out.line_ends = [...ends, ...(rounded ? ["round"] : [])];
  return out;
}

export function effectOf(
  properties: Element | undefined,
  style: Element | undefined,
  reader: Reader,
  where: string,
  shadowed: boolean,
): JsonObject {
  const reference = style && find(style, "a:effectRef");
  const entry = reference && styleEntry(reader, "a:effectStyleLst", number(reference, "idx"));
  const pick = (...tags: Tag[]) =>
    properties && tags.some(tag => find(properties, tag)) ? properties : entry;
  const holder = pick("a:effectLst", "a:effectDag"),
    own = holder === properties,
    list = holder && find(holder, "a:effectLst");
  lose(reader, where, [
    ...unreadEffects(holder, shadowed),
    ...(isSolid(pick("a:scene3d", "a:sp3d")) ? ["立体效果"] : []),
  ]);
  if (!list || !shadowed) return {};
  const shadow = find(list, "a:outerShdw");
  const tone =
    shadow &&
    toneIn(shadow, reader, own ? undefined : reference && toneIn(reference, reader, undefined));
  if (!shadow || !tone) return {};
  return {
    shadow: {
      blur: round(number(shadow, "blurRad") / EMU_PER_PT),
      dist: round(number(shadow, "dist") / EMU_PER_PT),
      angle: round(number(shadow, "dir") / 60000),
      color: colorText(tone),
    },
  };
}
