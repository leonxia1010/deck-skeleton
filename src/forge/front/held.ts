import { textKey } from "./address.js";
import { fillable, isKeep, kindOf, lockedOne, picked } from "./canvas.js";
import { rawOf } from "./doc.js";
import { cur, textOf, wordsOf } from "./text.js";

type Block = HTMLElement;
export type One = {
  readonly is: "one";
  readonly node: Block;
  readonly kind: "words" | "table" | "image" | "shape" | "other";
  readonly words: HTMLElement | null;
  readonly list: boolean;
  readonly typing: "words" | "cell" | null;
};
export type Held =
  | { readonly is: "nothing" }
  | { readonly is: "locked"; readonly node: Block; readonly layout: string | null }
  | { readonly is: "kept"; readonly node: Block }
  | { readonly is: "several"; readonly nodes: readonly Block[] }
  | One;

const KINDS: Readonly<Record<string, One["kind"]>> = {
  tbox: "words",
  table: "table",
  image: "image",
};

export const sortOf = (node: Element): One["kind"] =>
  KINDS[kindOf(node) ?? ""] ?? (fillable([node]).length ? "shape" : "other");
function oneOf(node: Block, typing: One["typing"]): One {
  const kind = sortOf(node);
  const unit =
      kind !== "table" && textKey(rawOf(node) ?? {}) ? (wordsOf(node) as HTMLElement | null) : null,
    words = unit && (typing || textOf(unit)) ? unit : null;
  const paras = [...(words?.querySelectorAll(".p") ?? [])];
  return {
    is: "one",
    node,
    kind,
    words,
    typing,
    list: paras.length > 0 && paras.every(p => p.querySelector(":scope > .bu")),
  };
}
export const pickedBlocks = () => picked() as unknown as Block[];
export const lockedBlock = () => lockedOne() as Block | null;
export function held(): Held {
  const unit = (cur as { readonly el: HTMLElement } | null)?.el;
  if (unit)
    return oneOf(
      unit.closest<Block>(".b[data-id]")!,
      unit.hasAttribute("data-cell") ? "cell" : "words",
    );
  const nodes = pickedBlocks(),
    [node] = nodes,
    locked = lockedBlock();
  if (locked) return { is: "locked", node: locked, layout: locked.getAttribute("data-layout") };
  if (!node) return { is: "nothing" };
  if (nodes.length > 1) return { is: "several", nodes };
  return isKeep(node) ? { is: "kept", node } : oneOf(node, null);
}
export const heldKey = (now: Held): string =>
  [
    now.is,
    ...(now.is === "nothing" ? [] : now.is === "several" ? now.nodes : [now.node]).map(node =>
      typeof node === "string" ? node : node.dataset.id,
    ),
    now.is === "one" && now.typing,
  ].join();
