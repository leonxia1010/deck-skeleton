type Glyph = { node: Text | Element; index: number; char: string; left: number; right: number; atomic: boolean };
type Item = Glyph | { hardBreak: true };
type Host = typeof globalThis & { forgeBreakLines?: (root?: ParentNode) => void; forgeLineSource?: WeakMap<Element, string> };

function breakLines(root: ParentNode = document): void {
  const CJK = /[⺀-鿿豈-﫿＀-￯　-〿가-힯]/;
  const NO_START = /[，。、；：！？）」』”’》〉】〕…%,.;:!?)\]}]/;
  const NO_END = /[（「『“‘《〈【〔(\[{]/;
  const HANG = /[，。、；：！？）」』”’,.]/;
  const SPACE = /[  \t]/;
  const EPS = 0.01;
  const host = globalThis as Host;
  const sources = (host.forgeLineSource ??= new WeakMap<Element, string>());

  function collect(paragraph: Element): Item[] {
    const out: Item[] = [];
    const walk = (node: Node): void => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          const text = child as Text;
          for (let index = 0; index < text.data.length; index++) {
            const range = document.createRange();
            range.setStart(text, index);
            range.setEnd(text, index + 1);
            const box = range.getBoundingClientRect();
            out.push({ node: text, index, char: text.data[index]!, left: box.left, right: box.right, atomic: false });
          }
        } else if (child.nodeType === 1) {
          const element = child as Element;
          if (element.tagName === "BR") out.push({ hardBreak: true });
          else if (element.classList.contains("bu")) {
            const box = element.getBoundingClientRect();
            out.push({ node: element, index: 0, char: "", left: box.left, right: box.right, atomic: true });
          } else walk(element);
        }
      }
    };
    walk(paragraph);
    return out;
  }

  function canBreakAfter(a: Glyph, b: Glyph | undefined): boolean {
    if (!b) return true;
    if (a.atomic || b.atomic) return false;
    if (NO_START.test(b.char) || NO_END.test(a.char)) return false;
    if (SPACE.test(a.char)) return !SPACE.test(b.char);
    return CJK.test(a.char) || CJK.test(b.char);
  }

  function breakParagraph(paragraph: HTMLElement): void {
    const box = paragraph.getBoundingClientRect();
    if (box.width <= 0 || paragraph.offsetWidth <= 0) return;
    const scale = box.width / paragraph.offsetWidth;
    const style = getComputedStyle(paragraph);
    const width = box.width - (parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) * scale;
    const indent = parseFloat(style.textIndent) * scale || 0;
    paragraph.style.whiteSpace = "pre";
    const breaks: Glyph[] = [];
    let line = 0;
    let segment: Glyph[] = [];
    const flush = (): void => {
      let start = 0;
      while (start < segment.length) {
        const room = width - (line === 0 ? indent : 0);
        const origin = segment[start]!.left;
        let best = -1;
        let index = start;
        for (; index < segment.length; index++) {
          let end = index;
          while (end > start && SPACE.test(segment[end]!.char)) end--;
          let edge = segment[end]!.right;
          if (HANG.test(segment[end]!.char) && end > start) edge = segment[end - 1]!.right;
          if (edge - origin > room + EPS) break;
          if (canBreakAfter(segment[index]!, segment[index + 1])) best = index;
        }
        if (index >= segment.length) break;
        if (best < start) best = Math.max(start, index - 1);
        breaks.push(segment[best]!);
        start = best + 1;
        line++;
      }
      segment = [];
      line++;
    };
    for (const item of collect(paragraph)) {
      if ("hardBreak" in item) flush();
      else segment.push(item);
    }
    flush();
    for (const glyph of breaks.reverse()) {
      if (glyph.atomic) {
        glyph.node.parentNode!.insertBefore(document.createElement("br"), glyph.node.nextSibling);
        continue;
      }
      const text = glyph.node as Text;
      const tail = text.splitText(glyph.index + 1);
      text.parentNode!.insertBefore(document.createElement("br"), tail);
      let keep = glyph.index;
      while (keep >= 0 && SPACE.test(text.data[keep]!)) keep--;
      text.data = text.data.slice(0, keep + 1);
    }
  }

  const paragraphs = Array.from(root.querySelectorAll<HTMLElement>(".p")).filter(paragraph => !paragraph.classList.contains("nw"));
  const turned = new Map<HTMLElement, string>();
  for (const paragraph of paragraphs) {
    for (let node = paragraph.parentElement; node && !node.classList.contains("slide"); node = node.parentElement) {
      if (node.style.transform && !turned.has(node)) turned.set(node, node.style.transform);
    }
  }
  turned.forEach((_, node) => (node.style.transform = "none"));
  for (const paragraph of paragraphs) {
    const saved = sources.get(paragraph);
    if (saved === undefined) sources.set(paragraph, paragraph.innerHTML);
    else paragraph.innerHTML = saved;
    paragraph.style.whiteSpace = "";
    breakParagraph(paragraph);
  }
  turned.forEach((transform, node) => (node.style.transform = transform));
}

export const LINEBREAK_SCRIPT = `(() => {
const breakLines = ${breakLines.toString()};
globalThis.forgeBreakLines = breakLines;
const run = () => breakLines(document);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
if (document.fonts) document.fonts.ready.then(run);
})();`;
