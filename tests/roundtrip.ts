import type { Element } from "@xmldom/xmldom";
import { strFromU8 } from "fflate";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { children, forge, readRendered, type Rendered, shapes, workdir } from "./forge.ts";
import { type Done, REPO, spawn } from "./harness.ts";

export type Raw = Record<string, any>;
type Assets = Readonly<Record<string, Uint8Array | string>>;
export type Imported = Done & { dir: string; pages: Raw[]; files: string[] };

export const FORGE_CLI = join(REPO, "src", "forge", "cli.ts");
const EMU_NAMES = new Set([
  "x",
  "y",
  "cx",
  "cy",
  "w",
  "h",
  "marL",
  "indent",
  "lIns",
  "rIns",
  "tIns",
  "bIns",
  "blurRad",
  "dist",
  "marR",
  "marT",
  "marB",
]);
const IGNORED = new Set(["id", "name", "lang", "altLang", "descr", "spid"]);
const hollow = (path: Element) =>
  children(path.parentNode!.parentNode!.parentNode as Element).some(
    kid => kid.localName === "noFill",
  );
const said = (node: Element, name: string) =>
  !IGNORED.has(name) &&
  !name.startsWith("xmlns") &&
  !(node.localName === "path" && name === "fill" && hollow(node));

export function importDeck(pptx: Uint8Array | string, ...args: string[]): Imported {
  const work = workdir(),
    dir = join(work, "稿子");
  const source = typeof pptx === "string" ? pptx : join(work, "原稿.pptx");
  if (typeof pptx !== "string") writeFileSync(source, pptx);
  const done = spawn([process.execPath, FORGE_CLI, "new", dir, "--from", source, ...args], work);
  if (done.code !== 0) return { ...done, dir, pages: [], files: [] };
  const files = readdirSync(join(dir, "pages")).sort();
  return {
    ...done,
    dir,
    files,
    pages: files.map(file => JSON.parse(readFileSync(join(dir, "pages", file), "utf8"))),
  };
}

export function exportDeck(dir: string, version = "internal", ...flags: string[]): Rendered {
  const output = join(dir, `${[version, ...flags].join("")}.pptx`);
  const done = spawn(
    [process.execPath, FORGE_CLI, "pptx", "--version", version, ...flags, "-o", output, dir],
    dir,
  );
  if (done.code !== 0) throw new Error(`转 PPTX 失败：${done.err || done.out}`);
  return readRendered(output, done);
}

export function roundTrip(
  document: Raw,
  assets: Assets = {},
): { before: Rendered; back: Imported; after: Rendered } {
  const work = workdir(),
    input = join(work, "in.forge"),
    output = join(work, "out.pptx");
  writeFileSync(input, JSON.stringify(document));
  for (const [name, content] of Object.entries(assets)) {
    mkdirSync(dirname(join(work, name)), { recursive: true });
    writeFileSync(join(work, name), content);
  }
  const done = forge([input, "-o", output], work);
  if (done.code !== 0) throw new Error(`出 PPTX 失败：${done.err || done.out}`);
  const back = importDeck(output);
  if (back.code !== 0) throw new Error(`导入失败：${back.err || back.out}`);
  return { before: readRendered(output, done), back, after: exportDeck(back.dir) };
}

export function drawn(rendered: Rendered, slide: number): unknown[] {
  const root = rendered.slides[slide]!,
    rels = () => rendered.rels(slide + 1);
  return shapes(root).map(shape => plain(shape, rendered, rels));
}

export function moves(rendered: Rendered, slide: number): unknown[] {
  const root = rendered.slides[slide]!,
    order = new Map(
      shapes(root).map((shape, k) => [children(children(shape)[0]!)[0]!.getAttribute("id"), k]),
    );
  const at = (node: Element): unknown[] => [
    node.localName,
    Object.fromEntries(
      Array.from(node.attributes).map(({ name, value }) => [
        name,
        name === "spid" ? order.get(value) : value,
      ]),
    ),
    ...children(node).map(at),
  ];
  return children(root)
    .filter(node => ["transition", "AlternateContent", "timing"].includes(node.localName!))
    .map(at);
}

function plain(
  node: Element,
  rendered: Rendered,
  rels: () => ReturnType<Rendered["rels"]>,
): unknown[] {
  const attributes = Array.from(node.attributes)
    .filter(({ name }) => said(node, name))
    .map(({ name, value }): [string, unknown] => {
      if (name.startsWith("r:")) return [name, target(rels()[value]!, rendered)];
      if (node.localName === "alpha") return [name, Math.round(Number(value) / 1000)];
      return [name, EMU_NAMES.has(name) ? Math.round(Number(value) / 1270) / 10 : value];
    });
  if (
    node.localName === "bodyPr" &&
    !children(node.parentNode as Element).some(paragraph =>
      children(paragraph).some(part => part.localName === "r" || part.localName === "fld"),
    )
  )
    return [node.localName];
  const kids = children(node).map(kid => plain(kid, rendered, rels));
  const text = kids.length ? "" : (node.textContent ?? "");
  return [
    node.localName,
    Object.fromEntries(attributes.sort(([a], [b]) => (a < b ? -1 : 1))),
    ...(text ? [text] : []),
    ...kids,
  ];
}

function target(rel: { target: string; external: boolean }, rendered: Rendered): string {
  if (rel.external) return rel.target;
  const part = posix.join("ppt/slides", rel.target);
  if (part.startsWith("ppt/charts/"))
    return strFromU8(rendered.files[part]!)
      .replaceAll("<c:legendPos/>", '<c:legendPos val="r"/>')
      .replaceAll("><", ">\n<");
  return part.startsWith("ppt/media/")
    ? createHash("sha256").update(rendered.files[part]!).digest("hex")
    : "part";
}
