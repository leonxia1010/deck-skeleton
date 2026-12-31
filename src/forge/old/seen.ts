import { type Chrome, evaluate } from "../../deck/chrome.ts";
import { type Matrix, IDENTITY, about, times } from "./matrix.ts";
import type { Asking, Described, Drawing, Elem } from "./inpage.ts";

export type Rect = readonly [x: number, y: number, w: number, h: number];
export type Style = Readonly<Record<string, string>>;
export type Laid = { rect: Rect; order: number; seq: number; style: Style };
export type Bit = {
  text: string;
  rects: { rect: Rect; from: number; length: number }[];
  holder: Node;
  pseudo: Pseudo | null;
  order: number;
  seq: number;
};
export type Pseudo = Laid & { kind: "before" | "after" | "marker"; m: Matrix | null; bits: Bit[] };
export type Node = Elem & {
  parent: Node | null;
  kids: Node[];
  laid: Laid | null;
  pseudos: Pseudo[];
  bits: Bit[];
  m: Matrix | null;
  drawing: Drawing | null;
};
export type Seen = Omit<Described, "elems" | "turned" | "drawings"> & {
  nodes: Node[];
  usedFonts: Map<number, string[]>;
};

export const STYLE = [
  "display",
  "position",
  "visibility",
  "opacity",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration-line",
  "text-transform",
  "text-shadow",
  "white-space-collapse",
  "text-wrap-mode",
  "writing-mode",
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "background-clip",
  "background-origin",
  "-webkit-text-fill-color",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "border-collapse",
  "box-shadow",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "justify-content",
  "align-items",
  "flex-direction",
  "overflow-x",
  "overflow-y",
  "clip-path",
  "object-fit",
  "object-position",
  "vertical-align",
  "filter",
  "mask-image",
  "mix-blend-mode",
  "backdrop-filter",
  "content",
  "z-index",
] as const;

const ALWAYS = [
  "transform",
  "translate",
  "rotate",
  "scale",
  "opacity",
  "color",
  "stroke-dasharray",
  "overflow-x",
];

type Session = { chrome: Chrome; id: string };

export type Asked = { colors: string[]; fonts: string[] };

export const describe = async (
  { chrome, id }: Session,
  source: string,
  asked: Asked,
): Promise<Described> =>
  (await evaluate(
    chrome,
    id,
    `forgeOld.tag(),forgeOld.describe(${JSON.stringify(source)},${JSON.stringify(asked)})`,
  )) as Described;

export async function see({ chrome, id }: Session, said: Described): Promise<Seen> {
  const asking = new Map<string, Asking>();
  for (const { q, pseudo, props } of [
    ...said.motions.map(m => ({
      ...m,
      props: [...new Set(m.frames.flatMap(f => Object.keys(f.props)))],
    })),
    ...said.middles.map(m => ({ q: m.q, pseudo: null, props: Object.keys(m.props) })),
    ...said.hovers.map(h => ({ q: h.subject, pseudo: h.pseudo, props: Object.keys(h.props) })),
  ]) {
    const key = `${q}${pseudo ?? ""}`,
      had = asking.get(key)?.props ?? [];
    asking.set(key, { q, pseudo, props: [...new Set([...had, ...props, ...ALWAYS])] });
  }
  const { turned, drawings, rests } = (await evaluate(
    chrome,
    id,
    `forgeOld.neutral(${JSON.stringify([...asking.values()])})`,
  )) as Pick<Described, "turned" | "drawings" | "rests">;
  const shot = await chrome.call(
    "DOMSnapshot.captureSnapshot",
    { computedStyles: STYLE, includePaintOrder: true, includeDOMRects: true },
    id,
  );
  const { nodes: raw, layout, textBoxes } = shot.documents[0],
    word = (k: number): string => shot.strings[k] ?? "";
  const attributeOf = (n: number, name: string): string | null => {
    const list = raw.attributes[n] ?? [];
    for (let k = 0; k < list.length; k += 2) if (word(list[k]) === name) return word(list[k + 1]);
    return null;
  };
  const nodes = said.elems.map((elem): Node => ({
    ...elem,
    parent: null,
    kids: [],
    laid: null,
    pseudos: [],
    bits: [],
    m: IDENTITY,
    drawing: drawings.find(d => d.q === elem.q) ?? null,
  }));
  for (const node of nodes) {
    node.parent = node.up < 0 ? null : nodes[node.up]!;
    node.parent?.kids.push(node);
  }
  const numberOf = new Map<number, number>(),
    backend = new Map<number, number>();
  raw.nodeName.forEach((_: number, n: number) => {
    const q = attributeOf(n, "data-q");
    if (q === null) return;
    numberOf.set(n, Number(q));
    backend.set(Number(q), raw.backendNodeId[n]);
  });
  const pseudoOf = new Map<number, string>(
    raw.pseudoType.index.map((n: number, k: number) => [n, word(raw.pseudoType.value[k])]),
  );
  const first = layout.nodeIndex.findIndex((n: number) => numberOf.get(n) === 0),
    [ox, oy, width] = layout.bounds[first] as number[],
    k = 1920 / width!;
  const place = ([x, y, w, h]: number[]): Rect => [(x! - ox!) * k, (y! - oy!) * k, w! * k, h! * k];
  const boxes = new Map<number, number[]>();
  textBoxes.layoutIndex.forEach((at: number, b: number) =>
    (boxes.get(at) ?? boxes.set(at, []).get(at)!).push(b),
  );
  const made = new Map<number, Pseudo>();
  const ranks = (layout.nodeIndex as number[])
    .map((_, at) => at)
    .toSorted((a, b) => layout.paintOrders[a] - layout.paintOrders[b] || a - b);
  const orderOf = new Map(ranks.map((at, rank) => [at, rank]));
  layout.nodeIndex.forEach((n: number, at: number) => {
    const style = Object.fromEntries(
        STYLE.map((name, s) => [name, word(layout.styles[at]?.[s] ?? -1)]),
      ),
      laid = { rect: place(layout.bounds[at]), order: orderOf.get(at)!, seq: at, style };
    const own = numberOf.get(n),
      kind = pseudoOf.get(n),
      text = layout.text[at] >= 0 ? word(layout.text[at]) : null;
    if (own !== undefined) {
      nodes[own]!.laid ??= laid;
      return;
    }
    const pseudo = kind as Pseudo["kind"] | undefined,
      up = pseudo ? raw.parentIndex[n] : null;
    if (pseudo && !made.has(n)) {
      const host = nodes[numberOf.get(up) ?? -1];
      if (!host) return;
      const one: Pseudo = { ...laid, kind: pseudo, m: IDENTITY, bits: [] };
      made.set(n, one);
      host.pseudos.push(one);
    }
    if (text === null) return;
    const holderAt = pseudo ? up : raw.parentIndex[n],
      holder = nodes[numberOf.get(holderAt) ?? -1];
    if (!holder) return;
    const bit: Bit = {
      text,
      rects: (boxes.get(at) ?? []).map(b => ({
        rect: place(textBoxes.bounds[b]),
        from: textBoxes.start[b],
        length: textBoxes.length[b],
      })),
      holder,
      pseudo: pseudo ? made.get(n)! : null,
      order: laid.order,
      seq: at,
    };
    if (bit.rects.length) (bit.pseudo ?? holder).bits.push(bit);
  });
  for (const { q, pseudo, m, origin } of turned) {
    const host = nodes[q]!,
      on = pseudo ? host.pseudos.find(p => `::${p.kind}` === pseudo) : host.laid;
    if (!on) continue;
    const local = m.length
      ? about(m as unknown as Matrix, on.rect[0] + origin[0], on.rect[1] + origin[1])
      : null;
    if (pseudo) (on as Pseudo).m = local;
    else host.m = local;
  }
  const turnedAt = new Set(turned.filter(t => !t.pseudo).map(t => t.q));
  for (const node of nodes) {
    const up = node.parent?.m ?? (node.parent ? null : IDENTITY);
    if (!turnedAt.has(node.q)) node.m = up;
    else node.m = up && node.m && times(up, node.m);
    for (const p of node.pseudos) p.m = node.m && p.m && times(node.m, p.m);
  }
  for (const { q, chart } of nodes)
    if (chart)
      chart.plot = (await evaluate(chrome, id, `forgeOld.oldPlot(${q})`)) as (typeof chart)["plot"];
  const usedFonts = await fontsUsed({ chrome, id }, nodes, backend);
  return { ...said, rests, nodes, usedFonts };
}

async function fontsUsed(
  { chrome, id }: Session,
  nodes: readonly Node[],
  backend: ReadonlyMap<number, number>,
): Promise<Map<number, string[]>> {
  const holders = nodes.filter(
      n => (n.bits.length || n.pseudos.some(p => p.bits.length)) && backend.has(n.q),
    ),
    out = new Map<number, string[]>();
  if (!holders.length) return out;
  await chrome.call("DOM.enable", {}, id);
  await chrome.call("CSS.enable", {}, id);
  await chrome.call("DOM.getDocument", { depth: 0 }, id);
  const { nodeIds } = await chrome.call(
    "DOM.pushNodesByBackendIdsToFrontend",
    { backendNodeIds: holders.map(n => backend.get(n.q)!) },
    id,
  );
  const known = new Map<string, string[]>();
  for (const [k, node] of holders.entries()) {
    const style = node.laid?.style ?? {},
      key = `${style["font-family"]}|${/[\u2e80-\uffef]/.test(node.bits.map(b => b.text).join("")) ? 1 : 0}`;
    let names = known.get(key);
    if (!names) {
      const { fonts } = await chrome.call(
        "CSS.getPlatformFontsForNode",
        { nodeId: nodeIds[k] },
        id,
      );
      names = (fonts as { familyName: string; glyphCount: number; isCustomFont: boolean }[])
        .toSorted((a, b) => b.glyphCount - a.glyphCount)
        .map(f => (f.isCustomFont ? `*${f.familyName}` : f.familyName));
      if (names.length) known.set(key, names);
    }
    out.set(node.q, names);
  }
  await chrome.call("CSS.disable", {}, id);
  return out;
}
