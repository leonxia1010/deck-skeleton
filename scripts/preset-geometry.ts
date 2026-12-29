import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { PRESETS } from "../src/pptx/blocks/presets.ts";

const sources = process.argv.slice(2);
if (!sources.length) {
  console.error(
    "用法：bun scripts/preset-geometry.ts <presetShapeDefinitions.xml>...（同名形状用排在前面的文件里的）",
  );
  process.exit(1);
}
const out = join(import.meta.dir, "..", "src", "forge", "web", "preset-geometry.json");
const kids = (node: Element) =>
  Array.from(node.childNodes).filter((n): n is Element => n.nodeType === 1);
const one = (node: Element, tag: string) => kids(node).find(n => n.localName === tag);
const words = (text: string) => text.trim().split(/\s+/).join(" ");
const guides = (node: Element | undefined) =>
  node ? kids(node).map(gd => words(`${gd.getAttribute("name")} ${gd.getAttribute("fmla")}`)) : [];
const point = (pt: Element) => `${pt.getAttribute("x")} ${pt.getAttribute("y")}`;

function command(node: Element): string {
  const pts = kids(node).map(point).join(" ");
  if (node.localName === "moveTo") return `M ${pts}`;
  if (node.localName === "lnTo") return `L ${pts}`;
  if (node.localName === "quadBezTo") return `Q ${pts}`;
  if (node.localName === "cubicBezTo") return `C ${pts}`;
  if (node.localName === "arcTo")
    return `A ${["wR", "hR", "stAng", "swAng"].map(key => node.getAttribute(key)).join(" ")}`;
  if (node.localName === "close") return "Z";
  throw new Error(`没见过的路径写法 ${node.localName}`);
}

function path(node: Element) {
  const size = (key: string) =>
    node.hasAttribute(key) ? { [key]: Number(node.getAttribute(key)) } : {};
  const fill = node.getAttribute("fill");
  return {
    ...size("w"),
    ...size("h"),
    ...(fill && fill !== "norm" ? { fill } : {}),
    ...(node.getAttribute("stroke") === "false" ? { stroke: false } : {}),
    d: kids(node).map(command).join(" "),
  };
}

const POWERPOINT_TEXT_RECTS: Readonly<Record<string, string>> = { pie: "il it ir ib" };

const table: Record<string, unknown> = {};
const shapes = sources.flatMap(source =>
  kids(
    new DOMParser().parseFromString(readFileSync(source, "utf8").replace(/^\uFEFF/, ""), "text/xml")
      .documentElement!,
  ),
);
for (const shape of shapes) {
  if (!PRESETS.has(shape.localName!) || shape.localName! in table) continue;
  const rect = one(shape, "rect");
  table[shape.localName!] = {
    av: guides(one(shape, "avLst")),
    gd: guides(one(shape, "gdLst")),
    ...(rect
      ? {
          rect:
            POWERPOINT_TEXT_RECTS[shape.localName!] ??
            ["l", "t", "r", "b"].map(key => rect.getAttribute(key)).join(" "),
        }
      : {}),
    paths: kids(one(shape, "pathLst")!).map(path),
  };
}
const missing = [...PRESETS].filter(name => !(name in table));
if (missing.length) throw new Error(`定义里找不到：${missing.join(" ")}`);
writeFileSync(
  out,
  JSON.stringify(
    Object.fromEntries(
      Object.keys(table)
        .sort()
        .map(name => [name, table[name]]),
    ),
  ) + "\n",
);
console.log(`写好了 ${Object.keys(table).length} 个预设形状：${out}`);
