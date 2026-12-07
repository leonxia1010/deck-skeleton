import { DOMParser, type Element } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { forgeDir, SAMPLES } from "../scripts/decks.ts";
import { type Done, IMPL, REPO, spawn, tempDir } from "./harness.ts";

export const EMU = 12700;
const NS: Readonly<Record<string, string>> = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
};
const SHAPES = new Set(["sp", "grpSp", "graphicFrame", "cxnSp", "pic", "contentPart"]);
export const FIXTURES = join(import.meta.dir, "fixtures", "forge");

function findForge(): string | undefined {
  try {
    return forgeDir(undefined, SAMPLES);
  } catch {
    return undefined;
  }
}

const FORGE = IMPL === "python" ? findForge() : undefined;
export const CANNOT_RUN = IMPL === "python" && FORGE === undefined;

export type Rendered = Readonly<{ slides: Element[]; warnings: string[]; rels: (slide: number) => Record<string, { target: string; external: boolean }>; files: Record<string, Uint8Array> }>;

export function forge(args: readonly string[], cwd: string): Done {
  const program = IMPL === "python" ? ["uv", "run", "--quiet", "--project", FORGE!, "pptx-forge"] : [process.execPath, join(REPO, "src", "cli.ts"), "forge"];
  return spawn([...program, ...args], cwd);
}

export function parse(bytes: Uint8Array): Element {
  return new DOMParser().parseFromString(strFromU8(bytes), "application/xml").documentElement!;
}

let root: string | undefined;

export function workdir(): string {
  if (root === undefined || !existsSync(root)) root = tempDir("forge-");
  return mkdtempSync(join(root, "render-"));
}

type Assets = Readonly<Record<string, Uint8Array | string>>;

function place(source: string, assets: Assets) {
  const dir = workdir();
  const input = join(dir, "in.forge");
  writeFileSync(input, source);
  for (const [name, content] of Object.entries(assets)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return { dir, input, output: join(dir, "out.pptx") };
}

export function attempt(source: string, assets: Assets = {}): Done & { wrote: boolean } {
  const { dir, input, output } = place(source, assets);
  return { ...forge([input, "-o", output], dir), wrote: existsSync(output) };
}

export function renderSource(source: string, assets: Assets = {}): Rendered {
  const { dir, input, output } = place(source, assets);
  const done = forge([input, "-o", output], dir);
  if (done.code !== 0) throw new Error(`DECK_IMPL=${IMPL} 出 PPTX 失败：${done.err || done.out}`);
  return readRendered(output, done);
}

export function readRendered(output: string, done: Done): Rendered {
  const files = unzipSync(readFileSync(output));
  const slides = Object.keys(files)
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]))
    .map(name => parse(files[name]!));
  const warnings = done.err.split("\n").flatMap(line => (line.startsWith("warning: ") ? [line.slice("warning: ".length)] : []));
  const rels = (slide: number) => {
    const root = parse(files[`ppt/slides/_rels/slide${slide}.xml.rels`]!);
    return Object.fromEntries(children(root).map(rel => [rel.getAttribute("Id")!, { target: rel.getAttribute("Target")!, external: rel.getAttribute("TargetMode") === "External" }]));
  };
  return { slides, warnings, rels, files };
}

export function renderFixture(name: string): Rendered {
  return renderSource(readFileSync(join(FIXTURES, name), "utf8"));
}

export function render(blocks: unknown[], header: Record<string, unknown> = {}, assets: Assets = {}): Rendered & { slide: Element } {
  const document = { schema_version: "forge.v1", unit: "pt", width: 960, height: 540, margin: [0, 0, 0, 0], ...header, panels: [{ blocks }] };
  const rendered = renderSource(JSON.stringify(document), assets);
  return { ...rendered, slide: rendered.slides[0]! };
}

export function children(element: Element | undefined): Element[] {
  const found: Element[] = [];
  for (let node = element?.firstChild; node; node = node.nextSibling) if (node.nodeType === node.ELEMENT_NODE) found.push(node as Element);
  return found;
}

function matches(element: Element, step: string): boolean {
  const [prefix, local] = step.split(":") as [string, string];
  return element.namespaceURI === NS[prefix] && element.localName === local;
}

export function findAll(element: Element | undefined, path: string): Element[] {
  if (path.startsWith(".//")) {
    const step = path.slice(3);
    const found: Element[] = [];
    const visit = (node: Element) => children(node).forEach(kid => (matches(kid, step) && found.push(kid), visit(kid)));
    if (element) visit(element);
    return found;
  }
  return path.split("/").reduce<Element[]>((current, step) => current.flatMap(node => children(node).filter(kid => matches(kid, step))), element ? [element] : []);
}

export function find(element: Element | undefined, path: string): Element | undefined {
  return findAll(element, path)[0];
}

export function names(element: Element | undefined): string[] {
  return children(element).map(kid => kid.localName!);
}

export function attrs(element: Element | undefined): Record<string, string> {
  return Object.fromEntries(Array.from(element?.attributes ?? []).map(attribute => [attribute.name, attribute.value]));
}

export function shapes(slide: Element): Element[] {
  return children(find(slide, "p:cSld/p:spTree")).filter(kid => kid.namespaceURI === NS.p && SHAPES.has(kid.localName!));
}

export function groupShapes(group: Element): Element[] {
  return children(group).filter(kid => kid.namespaceURI === NS.p && SHAPES.has(kid.localName!));
}

function transform(shape: Element): Element | undefined {
  return find(shape, "p:spPr/a:xfrm") ?? find(shape, "p:grpSpPr/a:xfrm") ?? find(shape, "p:xfrm");
}

export function box(shape: Element): number[] {
  const frame = transform(shape);
  const numbers = [find(frame, "a:off")?.getAttribute("x"), find(frame, "a:off")?.getAttribute("y"), find(frame, "a:ext")?.getAttribute("cx"), find(frame, "a:ext")?.getAttribute("cy")];
  return numbers.map(value => Math.round((Number(value) / EMU) * 100) / 100);
}

export function text(shape: Element): string {
  return findAll(shape, "p:txBody/a:p")
    .map(paragraph => children(paragraph).map(kid => (kid.localName === "br" ? "\v" : kid.localName === "r" || kid.localName === "fld" ? (find(kid, "a:t")?.textContent ?? "") : "")).join(""))
    .join("\n");
}

export function rId(element: Element | undefined): string | null {
  return element?.getAttributeNS(NS.r!, "id") ?? null;
}
