type Edges = { readonly left: number; readonly right: number };
type Glyph = { node: Text | Element; index: number; char: string; edges?: Edges; atomic: boolean };
type Item = Glyph | { hardBreak: true };
type Room = { paragraph: HTMLElement; width: number; indent: number; even: boolean };
type Host = typeof globalThis & { forgeBreakLines?: (...roots: ParentNode[]) => void; forgeLineSource?: WeakMap<Element, string> };

function breakLines(...roots: ParentNode[]): void {
  const CJK = /[⺀-鿿豈-﫿＀-￯　-〿가-힯]/;
  const NO_START = /[，。、；：！？）」』”’》〉】〕…%,.;:!?)\]}]/;
  const NO_END = /[（「『“‘《〈【〔(\[{]/;
  const HANG = /[，。、；：！？）」』”’,.]/;
  const SPACE = /[  \t]/;
  const LEFTWARD = /[\u0590-\u08ff\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufefc\ud802\ud803\ud83a\ud83b]/, TIGHT = /letter-spacing: ?-/;
  const EPS = 0.01;
  const host = globalThis as Host;
  const sources = (host.forgeLineSource ??= new WeakMap<Element, string>());

  const range = document.createRange();

  function collect(paragraph: Element): Item[] {
    const out: Item[] = [];
    const walk = (node: Node): void => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          const text = child as Text, { data } = text;
          for (let index = 0; index < data.length; index++) out.push({ node: text, index, char: data[index]!, atomic: false });
        } else if (child.nodeType === 1) {
          const element = child as Element;
          if (element.tagName === "BR") out.push({ hardBreak: true });
          else if (element.classList.contains("bu")) out.push({ node: element, index: 0, char: "", atomic: true });
          else walk(element);
        }
      }
    };
    walk(paragraph);
    return out;
  }

  function edgesOf(glyph: Glyph): Edges {
    if (glyph.edges) return glyph.edges;
    if (glyph.atomic) return (glyph.edges = (glyph.node as Element).getBoundingClientRect());
    range.setStart(glyph.node, glyph.index);
    range.setEnd(glyph.node, glyph.index + 1);
    return (glyph.edges = range.getBoundingClientRect());
  }

  function canBreakAfter(a: Glyph, b: Glyph | undefined): boolean {
    if (!b) return true;
    if (a.atomic || b.atomic) return false;
    if (NO_START.test(b.char) || NO_END.test(a.char)) return false;
    if (SPACE.test(a.char)) return !SPACE.test(b.char);
    return CJK.test(a.char) || CJK.test(b.char);
  }

  function columnsOf(paragraph: HTMLElement): HTMLElement | null {
    const holder = paragraph.parentElement!;
    return holder.style.columnCount ? holder : null;
  }

  function roomIn(paragraph: HTMLElement): Room | null {
    const style = getComputedStyle(paragraph), source = sources.get(paragraph)!, across = style.writingMode === "horizontal-tb", leftward = LEFTWARD.test(source);
    const holder = columnsOf(paragraph);
    if (holder && (!across || leftward)) return null;
    const box = holder ? paragraph.getClientRects()[0] : paragraph.getBoundingClientRect(), whole = holder ?? paragraph;
    if (!box || box.width <= 0 || whole.offsetWidth <= 0) return null;
    const scale = whole.getBoundingClientRect().width / whole.offsetWidth;
    return {
      paragraph,
      width: box.width - (parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) * scale,
      indent: parseFloat(style.textIndent) * scale || 0,
      even: across && !leftward && !TIGHT.test(source),
    };
  }

  function breaksIn({ paragraph, width, indent, even }: Room): Glyph[] {
    const breaks: Glyph[] = [];
    let line = 0, reach = even ? 32 : 0;
    let segment: Glyph[] = [];
    const edgeAt = (start: number, index: number): number => {
      let end = index;
      while (end > start && SPACE.test(segment[end]!.char)) end--;
      return edgesOf(segment[HANG.test(segment[end]!.char) && end > start ? end - 1 : end]!).right;
    };
    const endOfLine = (start: number): number => {
      const room = width - (line === 0 ? indent : 0), origin = edgesOf(segment[start]!).left;
      const fits = (index: number) => !(edgeAt(start, index) - origin > room + EPS);
      let last = start - 1, over = segment.length, probe = Math.min(start + reach, over - 1), step = 1;
      while (over - last > 1) {
        const fit = fits(probe), next = fit ? probe + step : probe - step;
        if (fit) last = probe;
        else over = probe;
        probe = next > last && next < over ? next : (last + over) >> 1;
        if (even) step *= 2;
      }
      if (even) reach = over - start;
      return over;
    };
    const flush = (): void => {
      let start = 0;
      while (start < segment.length) {
        const index = endOfLine(start);
        if (index >= segment.length) break;
        let best = index - 1;
        while (best >= start && !canBreakAfter(segment[best]!, segment[best + 1])) best--;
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
    return breaks;
  }

  function breakAfter(glyph: Glyph): void {
    if (glyph.atomic) {
      glyph.node.parentNode!.insertBefore(document.createElement("br"), glyph.node.nextSibling);
      return;
    }
    const text = glyph.node as Text;
    const tail = text.splitText(Math.min(glyph.index + 1, text.length));
    text.parentNode!.insertBefore(document.createElement("br"), tail);
    let keep = glyph.index;
    while (keep >= 0 && SPACE.test(text.data[keep]!)) keep--;
    text.data = text.data.slice(0, keep + 1);
  }

  function restore(paragraph: HTMLElement): void {
    const saved = sources.get(paragraph);
    if (saved === undefined) sources.set(paragraph, paragraph.innerHTML);
    else paragraph.innerHTML = saved;
    paragraph.style.whiteSpace = "";
  }

  function spills(holder: HTMLElement): boolean {
    const { right, bottom } = holder.getBoundingClientRect(), across = getComputedStyle(holder).writingMode === "horizontal-tb";
    return Array.from(holder.children).some(paragraph => Array.from(paragraph.getClientRects()).some(({ left, top }) => (across ? left > right - 1 : top > bottom - 1)));
  }

  const paragraphs = roots.flatMap(root => Array.from(root.querySelectorAll<HTMLElement>(".p"))).filter(paragraph => !paragraph.classList.contains("nw"));
  const turned = new Map<HTMLElement, string>();
  for (const paragraph of paragraphs) {
    for (let node = paragraph.parentElement; node && !node.classList.contains("slide"); node = node.parentElement) {
      if (node.style.transform && !turned.has(node)) turned.set(node, node.getAttribute("style")!);
    }
  }
  turned.forEach((_, node) => (node.style.transform = "none"));
  const holders = [...new Set(paragraphs.map(columnsOf))].filter(holder => holder !== null);
  for (const holder of holders.filter(({ style }) => style.columnFill === "balance")) Object.assign(holder.style, { columnFill: "auto", maxBlockSize: "100%" });
  paragraphs.forEach(restore);
  const rooms = paragraphs.map(roomIn).filter(room => room !== null);
  for (const { paragraph } of rooms) paragraph.style.whiteSpace = "pre";
  for (const breaks of rooms.map(breaksIn)) breaks.reverse().forEach(breakAfter);
  for (const holder of holders.filter(spills)) Object.assign(holder.style, { columnFill: "balance", maxBlockSize: "none" });
  turned.forEach((style, node) => node.setAttribute("style", style));
}

export const LINEBREAK = `globalThis.forgeBreakLines = ${breakLines.toString()};`;
export const LINEBREAK_SCRIPT = `(() => {
${LINEBREAK}
const run = () => globalThis.forgeBreakLines(document);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run();
if (document.fonts) document.fonts.ready.then(run);
})();`;
