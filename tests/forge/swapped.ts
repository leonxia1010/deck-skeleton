import { strFromU8, unzipSync } from "fflate";
import { editTemplate, emu, makeTemplate, NIGHT, twoMasters } from "../template.ts";
import { type SlideXml, sp, withSlides, words, xfrm } from "../slides.ts";

export type Colours = Record<string, string>;

export const DARK = "Content with Caption",
  BARE = "Picture with Caption",
  LIGHT = "Two Content",
  SAME = "Comparison";
export const MAP = { bg1: "tx1", tx1: "bg1", bg2: "tx2", tx2: "bg2" };
const PART = { [LIGHT]: 4, [SAME]: 5, blank: 7, [DARK]: 8, [BARE]: 9, [NIGHT]: 13 };

const OTHERS = [
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
]
  .map(name => `${name}="${name}"`)
  .join(" ");
export const override = (bg1: string, tx1: string, bg2: string, tx2: string) =>
  `<a:overrideClrMapping bg1="${bg1}" tx1="${tx1}" bg2="${bg2}" tx2="${tx2}" ${OTHERS}/>`;
export const SWAP = override("dk1", "lt1", "dk2", "lt2"),
  USUAL = override("lt1", "dk1", "lt2", "dk2");

export const LABELS: Record<number, string> = {
  30: "版式灰线",
  60: "版式浅块",
  90: "版式的字",
  120: "版式主色块",
  150: "版式标题",
  300: "占位符的字",
  340: "淡一点的块",
  380: "渐变块",
  420: "文字色块",
  600: "母版竖条",
  640: "母版淡条",
  680: "第二母版条",
};
const X = Object.fromEntries(Object.entries(LABELS).map(([x, label]) => [label, Number(x)]));
const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

export const colour = (name: string, change = "") =>
  `<a:solidFill><a:schemeClr val="${name}">${change}</a:schemeClr></a:solidFill>`;
export const lum = (mod: number, off = 0) =>
  `<a:lumMod val="${mod * 1000}"/>${off ? `<a:lumOff val="${off * 1000}"/>` : ""}`;
export const block = (id: number, label: string, look: string, body = "", visual = "", y = 200) =>
  sp(id, label, `${xfrm([X[label]!, y, 30, 40])}${visual ? "" : RECT}${look}`, body, visual);
const line = (id: number, label: string, look: string) =>
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${label}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm([X[label]!, 280, 30, 0])}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="127000">${look}</a:ln></p:spPr></p:cxnSp>`;

export const ground = (look: string) => `<p:bg><p:bgPr>${look}<a:effectLst/></p:bgPr></p:bg>`;
const onLayout =
  (colours: string, inside = "", bg = "") =>
  (xml: string) =>
    xml
      .replace("<p:spTree>", () => `${bg}<p:spTree>`)
      .replace("</p:spTree>", () => `${inside}</p:spTree>`)
      .replace(/<p:clrMapOvr>.*?<\/p:clrMapOvr>/s, `<p:clrMapOvr>${colours}</p:clrMapOvr>`);
const part = (name: keyof typeof PART) => `ppt/slideLayouts/slideLayout${PART[name]}.xml`;

export const MASTER_GROUND = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';
const STANDARD = `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" ${OTHERS}/>`;
const GRAY = block(31, "母版淡条", colour("bg1", lum(85)), "", "", 340);

type How = Readonly<{
  second?: boolean;
  ground?: string;
  gray?: boolean;
  dark?: string;
  blank?: string;
  map?: string;
}>;

export function template({
  second = true,
  ground: under = MASTER_GROUND,
  gray = true,
  dark = SWAP,
  blank,
  map,
}: How = {}): Uint8Array {
  const inside = [
    line(11, "版式灰线", colour("tx1", lum(75))),
    block(12, "版式浅块", colour("tx2"), "", "", 280),
    block(13, "版式的字", "<a:noFill/>", words("字"), "", 280),
    block(14, "版式主色块", colour("accent1"), "", "", 280),
  ].join("");
  return editTemplate(second ? twoMasters() : makeTemplate(), {
    "ppt/slideMasters/slideMaster1.xml": xml =>
      xml
        .replace(/<p:bg>.*?<\/p:bg>/s, under)
        .replace(
          "</p:spTree>",
          `${block(32, "母版竖条", colour("tx2"), "", "", 340)}${gray ? GRAY : ""}</p:spTree>`,
        )
        .replace(/<p:clrMap [^>]*>/, was => map ?? was),
    [part(DARK)]: xml =>
      onLayout(
        dark,
        inside,
        ground(colour("bg2")),
      )(xml).replace(
        /(<p:cNvPr id="2" name=")Title 1("\/>.*?<p:spPr>)<a:xfrm>.*?<\/a:xfrm>/s,
        `$1版式标题$2${xfrm([X["版式标题"]!, 20, 200, 40])}`,
      ),
    [part(BARE)]: onLayout(SWAP),
    [part(SAME)]: onLayout(USUAL),
    ...(second
      ? {
          [part(NIGHT)]: onLayout(SWAP),
          "ppt/slideMasters/slideMaster2.xml": xml =>
            xml
              .replace(/<p:clrMap [^>]*>/, STANDARD)
              .replace(/<p:bg>.*?<\/p:bg>/s, MASTER_GROUND)
              .replace(
                "</p:spTree>",
                `${block(33, "第二母版条", colour("tx2"), "", "", 340)}</p:spTree>`,
              ),
          "ppt/theme/theme2.xml": xml =>
            xml
              .replace(/<a:dk1>.*?<\/a:dk1>/s, '<a:dk1><a:srgbClr val="131313"/></a:dk1>')
              .replace(/<a:lt1>.*?<\/a:lt1>/s, '<a:lt1><a:srgbClr val="FAFAFA"/></a:lt1>'),
        }
      : {}),
    ...(blank ? { [part("blank")]: onLayout(blank) } : {}),
  });
}

const FADE =
  '<a:gradFill><a:gsLst><a:gs pos="0"><a:schemeClr val="tx1"/></a:gs><a:gs pos="100000"><a:schemeClr val="bg2"/></a:gs></a:gsLst><a:lin ang="0" scaled="0"/></a:gradFill>';
const inked = block(5, "文字色块", colour("tx1"));

export const SLIDES: readonly SlideXml[] = [
  {
    layout: PART[DARK],
    shapes: [
      block(2, "占位符的字", "", words("正文"), '<p:ph type="body" idx="2"/>'),
      block(3, "淡一点的块", colour("bg1", lum(95, 5))),
      block(4, "渐变块", FADE),
      inked,
    ].join(""),
  },
  { layout: PART[BARE], shapes: inked },
  { layout: PART[DARK], shapes: inked, colors: USUAL },
  { layout: PART[DARK], shapes: inked, colors: SWAP },
  { layout: PART[LIGHT], shapes: inked },
  { layout: PART[SAME], shapes: inked },
  {
    layout: PART[NIGHT],
    shapes: [
      block(2, "占位符的字", "", words("标题"), '<p:ph type="ctrTitle"/>'),
      block(3, "淡一点的块", colour("bg1", lum(95, 5))),
      inked,
    ].join(""),
  },
];

export const source = (how?: How, slides: readonly SlideXml[] = SLIDES) =>
  withSlides(slides, template(how));

const ON_DARK = {
  底: "1F497D",
  版式灰线: "BFBFBF",
  版式浅块: "EEECE1",
  版式的字: "FFFFFF",
  版式主色块: "4F81BD",
  母版竖条: "EEECE1",
};
const ON_LIGHT = { 底: "FFFFFF", 母版竖条: "1F497D", 母版淡条: "D9D9D9", 文字色块: "000000" };
export const SEEN: readonly Colours[] = [
  {
    ...ON_DARK,
    占位符的字: "FFFFFF",
    淡一点的块: "0D0D0D",
    渐变块: "FFFFFF>1F497D",
    文字色块: "FFFFFF",
  },
  { 底: "000000", 母版竖条: "EEECE1", 文字色块: "FFFFFF" },
  { 底: "EEECE1", 文字色块: "000000" },
  { ...ON_DARK, 文字色块: "FFFFFF" },
  ON_LIGHT,
  ON_LIGHT,
  {
    底: "131313",
    占位符的字: "FAFAFA",
    淡一点的块: "1F1F1F",
    文字色块: "FAFAFA",
    第二母版条: "EEECE1",
  },
];
export const only = (seen: Colours, labels: object): Colours =>
  Object.fromEntries(Object.keys(labels).map(label => [label, seen[label] ?? "没有"]));

type Files = Readonly<Record<string, string>>;
export const filesIn = (from: Uint8Array | Readonly<Record<string, Uint8Array>>): Files =>
  Object.fromEntries(
    Object.entries(from instanceof Uint8Array ? unzipSync(from) : from)
      .filter(([name]) => /\.(xml|rels)$/.test(name))
      .map(([name, data]) => [name, strFromU8(data)]),
  );

const related = (files: Files, name: string, kind: string): string => {
  const [, folder, file] = /^(.*)\/([^/]+)$/.exec(name)!,
    link = [...files[`${folder}/_rels/${file}.rels`]!.matchAll(/<Relationship [^>]*>/g)]
      .map(m => m[0])
      .find(item => item.includes(`/${kind}"`))!;
  return `ppt/${/Target="(?:\.\.\/|\/ppt\/)?([^"]+)"/.exec(link)![1]}`;
};
export const layoutOf = (files: Files, slide: number) =>
  files[related(files, `ppt/slides/slide${slide}.xml`, "slideLayout")]!;
const attributes = (tag: string): Colours =>
  Object.fromEntries([...tag.matchAll(/ (\w+)="([^"]*)"/g)].map(m => [m[1]!, m[2]!]));
export const overrideIn = (xml: string) =>
  /<a:overrideClrMapping[^>]*>/.exec(/<p:clrMapOvr>.*?<\/p:clrMapOvr>/s.exec(xml)?.[0] ?? "")?.[0];
const gray = (hex: string, of: (value: number) => number) =>
  hex
    .replace(/../g, pair =>
      Math.round(of(parseInt(pair, 16) / 255) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .toUpperCase();

export function pptxSeen(files: Files, slide: number): Colours {
  const name = `ppt/slides/slide${slide}.xml`,
    layout = related(files, name, "slideLayout"),
    master = related(files, layout, "slideMaster"),
    theme = files[related(files, master, "theme")]!;
  const [own, under, base] = [files[name]!, files[layout]!, files[master]!],
    map = attributes(overrideIn(own) ?? overrideIn(under) ?? /<p:clrMap [^>]*>/.exec(base)![0]);
  const slot = (value: string) =>
    /(?:lastClr|srgbClr val)="(\w{6})"/.exec(
      new RegExp(`<a:${value}>.*?</a:${value}>`, "s").exec(theme)![0],
    )![1]!;
  const shown = (xml: string): string => {
    const [, kind, value] = /<a:(schemeClr|srgbClr) val="(\w+)"/.exec(xml)!,
      number = (change: string, fallback: number) =>
        Number(new RegExp(`<a:${change} val="(\\d+)"`).exec(xml)?.[1] ?? fallback) / 100000;
    const hex = kind === "srgbClr" ? value! : slot(map[value!] ?? value!),
      [mod, off] = [number("lumMod", 100000), number("lumOff", 0)];
    return mod === 1 && !off ? hex : gray(hex, channel => channel * mod + off);
  };
  const colourOf = (shape: string): string => {
    const look = /<p:spPr[ >].*?<\/p:spPr>/s.exec(shape)?.[0] ?? "",
      stops = [...look.matchAll(/<a:gs .*?<\/a:gs>/gs)].map(m => m[0]);
    if (stops.length) return [stops[0]!, stops.at(-1)!].map(shown).join(">");
    const run = /<a:rPr[^>]*\/>|<a:rPr.*?<\/a:rPr>/s.exec(shape)?.[0] ?? "";
    return shown(
      /<a:solidFill>.*?<\/a:solidFill>/s.exec(
        look.replace(/<a:ln[ >].*?<\/a:ln>/s, was => (shape.startsWith("<p:cxnSp") ? was : "")),
      )?.[0] ??
        /<a:solidFill>.*?<\/a:solidFill>/s.exec(run)?.[0] ??
        '<a:schemeClr val="tx1"/>',
    );
  };
  const shapes = [...(/showMasterSp="0"/.test(under) ? [] : [base]), under, own].flatMap(xml =>
    [...xml.matchAll(/<p:(sp|cxnSp)>.*?<\/p:\1>/gs)].map(m => m[0]),
  );
  const placed = shapes.flatMap(shape => {
    const label = LABELS[Math.round(Number(/<a:off x="(-?\d+)"/.exec(shape)?.[1] ?? -1) / emu(1))];
    return label ? [[label, colourOf(shape)] as const] : [];
  });
  return {
    底: shown([own, under, base].map(xml => /<p:bg>.*?<\/p:bg>/s.exec(xml)?.[0]).find(Boolean)!),
    ...Object.fromEntries(placed),
  };
}

export const sectionsIn = (html: string, layer = false) =>
  html
    .match(/<section [\s\S]*?<\/section>/g)!
    .filter(section => /^<section [^>]* data-layer=/.test(section) === layer);

export function webSeen(html: string, section: string): Colours {
  const own = /^<section [^>]*? style="([^"]*)"/.exec(section)?.[1] ?? "",
    named = (css: string) =>
      [...css.matchAll(/--(\w+):\s*#(\w{6})/g)].map(m => [m[1]!, m[2]!] as const);
  const names = new Map([...named(/\.slide\{[^}]*--tx1:[^}]*\}/.exec(html)![0]), ...named(own)]);
  const shown = (value: string) =>
    value
      .replace(/^var\(--(\w+)\)$/, (_, name) => names.get(name)!)
      .replace(/^#/, "")
      .toUpperCase();
  const placed = section
    .split(/(?=<div class="b")/)
    .slice(1)
    .flatMap(piece => {
      const label = LABELS[Number(/left:(-?[\d.]+)px/.exec(piece)?.[1]) / 2],
        stops = [...piece.matchAll(/stop-color="([^"]+)"/g)].map(m => m[1]!);
      const paint =
        /<(?:path|line) .*?(?:fill|stroke)="(?!none)([^"]+)"/.exec(piece)?.[1] ??
        /[; ]color:([^;"]+)/.exec(piece)?.[1];
      return label
        ? [
            [
              label,
              stops.length ? [stops[0]!, stops.at(-1)!].map(shown).join(">") : shown(paint!),
            ] as const,
          ]
        : [];
    });
  return {
    底: shown(/background:\s*([^;"]+)/.exec(own)?.[1] ?? "var(--bg1)"),
    ...Object.fromEntries(placed),
  };
}
