import type { Document, Element } from "@xmldom/xmldom";
import { NS } from "./package.ts";
import { roundInt } from "./python.ts";

export const EMU_PER_PT = 12700;

export const FILL_TAGS = ["a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill"] as const;

type Prefix = keyof typeof NS;
export type Tag = `${Prefix}:${string}`;
type Attrs = Readonly<Record<string, string | number>>;

export function emu(points: number): number {
  return roundInt(points * EMU_PER_PT);
}

function namespace(tag: Tag): string {
  return NS[tag.slice(0, tag.indexOf(":")) as Prefix];
}

function localName(tag: Tag): string {
  return tag.slice(tag.indexOf(":") + 1);
}

export function is(node: Element, tag: Tag): boolean {
  return node.namespaceURI === namespace(tag) && node.localName === localName(tag);
}

export function make(doc: Document, tag: Tag, attrs: Attrs = {}): Element {
  const element = doc.createElementNS(namespace(tag), tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
  return element;
}

export function sub(parent: Element, tag: Tag, attrs: Attrs = {}): Element {
  const element = make(parent.ownerDocument!, tag, attrs);
  parent.appendChild(element);
  return element;
}

export function elements(parent: Element): Element[] {
  const found: Element[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling) if (node.nodeType === node.ELEMENT_NODE) found.push(node as Element);
  return found;
}

export function findAll(parent: Element, tag: Tag): Element[] {
  return elements(parent).filter(node => is(node, tag));
}

export function find(parent: Element, tag: Tag): Element | undefined {
  return elements(parent).find(node => is(node, tag));
}

export function* walk(root: Element): Generator<Element> {
  yield root;
  for (const node of elements(root)) yield* walk(node);
}

export function* iter(root: Element, tags: readonly Tag[]): Generator<Element> {
  for (const node of walk(root)) if (tags.some(tag => is(node, tag))) yield node;
}

export function addNext(anchor: Element, node: Element): void {
  anchor.parentNode!.insertBefore(node, anchor.nextSibling);
}

export function insert(parent: Element, index: number, node: Element): void {
  parent.insertBefore(node, elements(parent)[index] ?? null);
}

export function insertBefore(parent: Element, node: Element, successors: readonly Tag[]): Element {
  parent.insertBefore(node, elements(parent).find(sibling => successors.some(tag => is(sibling, tag))) ?? null);
  return node;
}

export function remove(node: Element): void {
  node.parentNode?.removeChild(node);
}

export function removeChildren(parent: Element, tags: readonly Tag[]): void {
  for (const tag of tags) findAll(parent, tag).forEach(remove);
}
