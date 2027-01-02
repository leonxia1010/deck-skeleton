import type { Document, Element } from "@xmldom/xmldom";
import { NS } from "./package.ts";
import { roundInt, UnicodeEncodeError, ValueError } from "../python.ts";

export const EMU_PER_PT = 12700;

export const FILL_TAGS = [
  "a:noFill",
  "a:solidFill",
  "a:gradFill",
  "a:blipFill",
  "a:pattFill",
  "a:grpFill",
] as const;
export const FILL_NAMES = FILL_TAGS.map(tag => tag.slice(tag.indexOf(":") + 1));

type Prefix = keyof typeof NS;
export type Tag = `${Prefix}:${string}`;
type Attrs = Readonly<Record<string, string | number | bigint>>;

const NOT_XML_CHAR = /[^\t\n\r\u{20}-\u{d7ff}\u{e000}-\u{fffd}\u{10000}-\u{10ffff}]/u;
const SURROGATE = /^[\ud800-\udfff]$/;

export function inverted(table: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(table).map(([name, value]) => [value, name]));
}

export function emu(points: number): number {
  return roundInt(points * EMU_PER_PT);
}

export function encodable(value: string): string {
  const chars = [...value];
  const start = chars.findIndex(char => SURROGATE.test(char));
  if (start >= 0) {
    let end = start + 1;
    while (end < chars.length && SURROGATE.test(chars[end]!)) end += 1;
    const what =
      end - start === 1
        ? `character '\\u${chars[start]!.charCodeAt(0).toString(16)}' in position ${start}`
        : `characters in position ${start}-${end - 1}`;
    throw new UnicodeEncodeError(`'utf-8' codec can't encode ${what}: surrogates not allowed`);
  }
  return value;
}

export function isXmlText(value: string): boolean {
  return !NOT_XML_CHAR.test(value);
}

export function xmlText(value: string): string {
  if (!isXmlText(value))
    throw new ValueError(
      "All strings must be XML compatible: Unicode or ASCII, no NULL bytes or control characters",
    );
  return value;
}

export function xmlCompatible(value: string): string {
  return xmlText(encodable(value));
}

export function xmlValue(value: string | number | bigint): string {
  if (typeof value === "string") return xmlCompatible(value);
  return typeof value === "number" && Number.isInteger(value)
    ? BigInt(value).toString()
    : String(value);
}

export function setText(element: Element, value: string): void {
  while (element.firstChild) element.removeChild(element.firstChild);
  element.appendChild(element.ownerDocument!.createTextNode(xmlCompatible(value)));
}

export function clear(element: Element): void {
  while (element.firstChild) element.removeChild(element.firstChild);
  for (const attribute of Array.from(element.attributes)) element.removeAttributeNode(attribute);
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
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, xmlValue(value));
  return element;
}

export function sub(parent: Element, tag: Tag, attrs: Attrs = {}): Element {
  const element = make(parent.ownerDocument!, tag, attrs);
  parent.appendChild(element);
  return element;
}

export function elements(parent: Element): Element[] {
  const found: Element[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling)
    if (node.nodeType === node.ELEMENT_NODE) found.push(node as Element);
  return found;
}

export function findAll(parent: Element, tag: Tag): Element[] {
  return elements(parent).filter(node => is(node, tag));
}

export function find(parent: Element, tag: Tag): Element | undefined {
  return elements(parent).find(node => is(node, tag));
}

export function fillNode(parent: Element | undefined): Element | undefined {
  return parent && elements(parent).find(child => FILL_NAMES.includes(child.localName ?? ""));
}

export function* walk(root: Element): Generator<Element> {
  yield root;
  for (const node of elements(root)) yield* walk(node);
}

export function dropBlankText(root: Element): Element {
  for (const element of walk(root)) {
    if (!elements(element).length) continue;
    for (let node = element.firstChild; node;) {
      const next = node.nextSibling;
      if (node.nodeType === node.TEXT_NODE && !/[^ \t\n\r]/.test(node.nodeValue ?? ""))
        element.removeChild(node);
      node = next;
    }
  }
  return root;
}

export function* iter(root: Element, tags: readonly Tag[]): Generator<Element> {
  for (const node of walk(root)) if (tags.some(tag => is(node, tag))) yield node;
}

function declared(element: Element, attribute: string): string | null {
  for (
    let node: Element | null = element;
    node;
    node = node.parentNode?.nodeType === node.ELEMENT_NODE ? (node.parentNode as Element) : null
  ) {
    if (node.hasAttribute(attribute)) return node.getAttribute(attribute);
  }
  return null;
}

export function adopt(node: Element): Element {
  const parent = node.parentNode as Element;
  for (const attribute of Array.from(node.attributes)) {
    if (
      (attribute.name === "xmlns" || attribute.name.startsWith("xmlns:")) &&
      declared(parent, attribute.name) === attribute.value
    )
      node.removeAttributeNode(attribute);
  }
  return node;
}

export function append(parent: Element, node: Element): Element {
  parent.appendChild(node);
  return adopt(node);
}

export function addNext(anchor: Element, node: Element): void {
  anchor.parentNode!.insertBefore(node, anchor.nextSibling);
  adopt(node);
}

export function insert(parent: Element, index: number, node: Element): void {
  parent.insertBefore(node, elements(parent)[index] ?? null);
  adopt(node);
}

export function insertBefore(parent: Element, node: Element, successors: readonly Tag[]): Element {
  parent.insertBefore(
    node,
    elements(parent).find(sibling => successors.some(tag => is(sibling, tag))) ?? null,
  );
  return adopt(node);
}

export function getOrAdd(parent: Element, tag: Tag, successors: readonly Tag[] = []): Element {
  return find(parent, tag) ?? insertBefore(parent, make(parent.ownerDocument!, tag), successors);
}

export function remove(node: Element): void {
  node.parentNode?.removeChild(node);
}

export function removeChildren(parent: Element, tags: readonly Tag[]): void {
  for (const tag of tags) findAll(parent, tag).forEach(remove);
}
