import type { Line } from "../webline.ts";
import { el } from "./dom.js";

export type LineField = HTMLElement & { value: string };
type Met = { readonly at: number | null; readonly text: string };

const partAt = (node: Element | null) => {
  const k = (node as HTMLElement | null)?.dataset.k;
  return k === undefined ? null : +k;
};
const gapAt = (node: Element) => +(node as HTMLElement).dataset.gap! - 0.5;

function met(node: Node): Met[] {
  if (node instanceof Text) return [{ at: partAt(node.parentElement), text: node.data }];
  if (!(node instanceof HTMLElement)) return [];
  if (node.dataset.gap !== undefined) return [{ at: gapAt(node), text: "" }];
  if (node.tagName === "BR") return [{ at: partAt(node.parentElement), text: "\n" }];
  return [...node.childNodes].flatMap(met);
}

function typedIn(field: Element, line: Line): Line {
  const all = [...field.childNodes].flatMap(met),
    there = new Set(all.map(({ at }) => at)),
    texts = line.map(() => "");
  const homeOf = (n: number) => {
    const before = all.slice(0, n).findLast(({ at }) => at !== null)?.at ?? -1,
      after = all.slice(n).find(({ at }) => at !== null)?.at ?? line.length,
      removed = line.findIndex((_, k) => k > before && k < after && !there.has(k));
    return removed >= 0 ? removed : before in line ? before : after;
  };
  all.forEach(({ at, text }, n) => {
    if (text) texts[at ?? homeOf(n)] += text;
  });
  return line.map((part, k) => ({ ...part, text: texts[k]! }));
}

function drawn(line: Line): HTMLElement[] {
  return line.flatMap(({ text, styled, gap }, k) => {
    const words = el("span", styled && line.length > 1 ? "fe-own" : "", text);
    words.dataset.k = `${k}`;
    if (!gap) return [words];
    const space = el("span", "", " ");
    space.dataset.gap = `${k}`;
    space.contentEditable = "false";
    return [space, words];
  });
}

export function lineField(): LineField {
  const field = el("div", "fe-web-words") as LineField;
  let line: Line = [],
    gaps: HTMLElement[] = [];
  try {
    field.contentEditable = "plaintext-only";
  } catch {
    field.contentEditable = "true";
  }
  field.spellcheck = false;
  field.setAttribute("role", "textbox");
  field.setAttribute("aria-multiline", "true");
  Object.defineProperty(field, "value", {
    get: () => JSON.stringify(typedIn(field, line)),
    set: (value: string) => {
      line = JSON.parse(value) as Line;
      const nodes = drawn(line);
      gaps = nodes.filter(node => node.dataset.gap !== undefined);
      field.replaceChildren(...nodes);
    },
  });
  const keepGaps = () => {
    for (const gap of gaps.filter(gap => !field.contains(gap))) {
      const left = [...field.querySelectorAll("[data-k]")],
        next = left.find(node => partAt(node)! > gapAt(gap)),
        last = left.findLast(node => partAt(node)! < gapAt(gap));
      if (next && last) next.before(gap);
    }
  };
  field.addEventListener("input", e => {
    if (!(e as InputEvent).isComposing) keepGaps();
  });
  field.addEventListener("compositionend", keepGaps);
  field.addEventListener("beforeinput", e => {
    if (e.inputType.startsWith("format")) e.preventDefault();
  });
  field.addEventListener("paste", e => {
    e.preventDefault();
    const plain = el("div", "", e.clipboardData!.getData("text/plain").replace(/\r\n?/g, "\n"));
    document.execCommand("insertHTML", false, plain.innerHTML);
  });
  return field;
}
