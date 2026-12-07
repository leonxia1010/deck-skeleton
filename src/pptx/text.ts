import type { Element } from "@xmldom/xmldom";
import { find, insert, iter, make } from "./oxml.ts";

export const LATIN_LANG = "en-US";

export function markLanguage(root: Element, lang: string): void {
  for (const holder of [...iter(root, ["a:r", "a:br", "a:fld"])]) {
    if (!find(holder, "a:rPr")) insert(holder, 0, make(root.ownerDocument!, "a:rPr"));
  }
  for (const properties of [...iter(root, ["a:rPr", "a:endParaRPr", "a:defRPr"])]) {
    properties.setAttribute("lang", lang);
    properties.setAttribute("altLang", LATIN_LANG);
  }
}
