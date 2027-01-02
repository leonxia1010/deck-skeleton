import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { linkedOut, linkLine, readIn } from "../deck/assets.ts";
import { DeckError } from "../deck/error.ts";
import { type Deck, DECK_FILE, layersOf } from "./deck.ts";

export const markOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const fingerprint = (path: string) => markOf(readFileSync(path));

export function templateOf(root: string, template: string): string {
  const path = resolve(root, template);
  readIn(root, path);
  if (!existsSync(path) || !statSync(path).isFile())
    throw new DeckError(`deck.json 的 pptx.template 指的文件不存在：${template}`);
  return realpathSync(path);
}

export class NotImported extends DeckError {}

export function requireImported(deck: Deck): void {
  const template = deck.config.pptx.template;
  if (template && deck.imported === null)
    throw new NotImported(
      `deck.json 写了模板 ${template}，还没导入。先跑：bun skeleton/cli.js import-template ${template}`,
    );
}

export function drift(deck: Deck): string | null {
  const template = deck.config.pptx.template;
  if (!template || deck.imported === null) return null;
  const path = resolve(deck.root, template);
  if (linkedOut(deck.root, path))
    return `模板文件 ${linkLine(deck.root, path)}。网页照样拼，转 PPTX 要把文件本身放进稿子`;
  if (!existsSync(path)) return `模板文件 ${template} 不在了。网页照样拼，转 PPTX 要用它`;
  if (fingerprint(path) !== deck.imported)
    return `模板文件 ${template} 和上次导入时不一样。稿子没变；要用新模板，跑 bun skeleton/cli.js import-template ${template} --replace`;
  return null;
}

export function keptLine(deck: Deck): string | null {
  const kept = layersOf(deck).flatMap(([where, layer]) =>
    (layer.blocks.get(deck.langs[0]!) ?? [])
      .filter(b => b.keep !== undefined)
      .map(
        b =>
          `${layerName(where)}的「${typeof b.name === "string" && b.name ? b.name : `原件 ${b.keep}`}」`,
      ),
  );
  return kept.length
    ? `原件 ${kept.length} 个：${kept.join("、")}。PPTX 里原样保留，网页上是带名字的虚线框；只能删，不能挪、不能改`
    : null;
}

function layerName(where: string): string {
  const name = where.slice(`${DECK_FILE} 的 `.length);
  return name === "master" ? "母版" : `版式「${name.slice("layouts.".length)}」`;
}
