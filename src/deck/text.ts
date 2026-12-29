import { textOf, type Section } from "./html.ts";

export type At = { e: number; tag: string; text: string; before: string; after: string };

const CONTEXT = 30;

export function norm(text: string): string {
  return text.replace(/[ \t\n\r\f]+/g, " ").replace(/^ | $/g, "");
}

export function at(sec: Section, k: number): At {
  const node = sec.els[k]!;
  const [before, after] = sec.around(node);
  return {
    e: k,
    tag: node.tag,
    text: norm(textOf(node)),
    before: before.slice(-CONTEXT),
    after: after.slice(0, CONTEXT),
  };
}
