type Block = HTMLElement;
type Side = { readonly el: Block; readonly key: string | null; readonly look: string };
type Size = { readonly w: number; readonly h: number };
type Fit = (from: Size, to: Size) => string;
type Present = (block: HTMLElement) => boolean;

export function forgeMorph(
  from: HTMLElement,
  to: HTMLElement,
  was: Present,
  is: Present,
  ms: number,
  CLASS: Readonly<Record<string, string>>,
): { playing: Animation[]; end: () => void } {
  const playing: Animation[] = [],
    undo: (() => void)[] = [];
  const sources = new Map<string, number>();
  const PAINTS = ["fill", "stroke", "strokeWidth", "strokeDasharray", "fillOpacity"] as const;
  const ENDS = ["marker-start", "marker-end"] as const;

  function play(el: Element, first: Keyframe, last: Keyframe): void {
    playing.push(el.animate([first, last], { duration: ms, easing: "cubic-bezier(.45,0,.25,1)" }));
  }
  function source(value: string | null): number {
    if (value === null) return -1;
    if (!sources.has(value)) sources.set(value, sources.size);
    return sources.get(value)!;
  }
  const swapped = [
    ...new Set([from, to].flatMap(page => [...page.style].filter(name => name.startsWith("--")))),
  ];
  const [leaving, arriving] = [from, to].map(
    page => new Map(swapped.map(name => [name, getComputedStyle(page).getPropertyValue(name)])),
  ) as [Map<string, string>, Map<string, string>];
  const coloursAt = (el: Element) => (from.contains(el) ? leaving : arriving);
  const seen = (el: Element, text: string) =>
    swapped.length
      ? text.replace(/var\((--\w+)\)/g, (written, name) => coloursAt(el).get(name) ?? written)
      : text;
  function look(el: Element): string {
    const said = (node: Element) =>
      [...node.attributes].map(({ name, value }) =>
        name === "id"
          ? ""
          : `${name}=${name === "src" ? source(value) : seen(el, value).replace(/url\(#[^)]+\)/g, "url(#)")}`,
      );
    return [
      el.textContent,
      ...[...el.querySelectorAll("*")].map(node => [node.tagName, ...said(node)].join(" ")),
    ].join("\n");
  }
  const css = (el: Element) => seen(el, el.getAttribute("style") ?? "");

  function sides(root: Element, present: Present): Side[] {
    return [...root.children].flatMap((el): Side[] => {
      if (!(el instanceof HTMLElement) || !el.matches(".b,[data-bg]") || !present(el)) return [];
      const { kind = "", id } = el.dataset,
        own = !el.matches("[data-master],[data-bg]");
      if (own && kind === "group" && !el.style.width) return sides(el, present);
      return [
        {
          el,
          key: own && id && kind !== "chart" ? `${CLASS[kind] ?? "shape"} ${id}` : null,
          look: `${kind} ${css(el)} ${source(el.getAttribute("src"))} ${look(el)}`,
        },
      ];
    });
  }

  function copy(el: Element): HTMLElement {
    const made = el.cloneNode(true) as HTMLElement;
    for (const [name, colour] of coloursAt(el)) made.style.setProperty(name, colour);
    for (const node of [made, ...made.querySelectorAll("*")]) {
      for (const name of [
        "data-id",
        "data-step",
        "data-for",
        "data-field",
        "data-master",
        "data-bg",
      ])
        node.removeAttribute(name);
      if (node.id) node.id += "z";
      for (const attribute of [...node.attributes])
        if (attribute.value.includes("url(#"))
          attribute.value = attribute.value.replace(/url\(#([^)]+)\)/g, "url(#$1z)");
    }
    return made;
  }
  function ghost(made: HTMLElement): HTMLElement {
    made.classList.add("fz-ghost");
    undo.push(() => made.remove());
    return made;
  }
  function hide(el: Element): void {
    el.classList.add("fz-gone");
    undo.push(() => el.classList.remove("fz-gone"));
  }

  const number = (value: string | undefined) => parseFloat(value ?? "") || 0;
  const corner = (el: HTMLElement | SVGElement) =>
    [number(el.style.left), number(el.style.top)] as const;
  const size = (el: HTMLElement): Size => ({
    w: number(el.style.width),
    h: number(el.style.height),
  });
  const ratio = (a: number, b: number) => (a && b ? a / b : 1);
  const stretch: Fit = (a, b) => `scale(${ratio(b.w, a.w)},${ratio(b.h, a.h)})`;

  function mix(
    a: Block,
    b: Block,
    olds: readonly Element[],
    news: readonly Element[],
    fits: readonly [there: string, back: string],
    place: (box: HTMLElement) => void,
  ): void {
    const box = ghost(document.createElement("div"));
    box.classList.add("fz-mix");
    const layer = (parts: readonly Element[], { w, h }: Size, first: Keyframe, last: Keyframe) => {
      const held = document.createElement("div");
      held.style.cssText = `width:${w}px;height:${h}px;transform-origin:0 0`;
      held.append(...parts.map(copy));
      box.append(held);
      play(held, first, last);
    };
    const both = olds.length && news.length,
      [there, back] = both ? fits : ["none", "none"];
    if (olds.length)
      layer(olds, size(a), { opacity: 1, transform: "none" }, { opacity: 0, transform: there });
    if (news.length)
      layer(news, size(b), { opacity: 0, transform: back }, { opacity: 1, transform: "none" });
    news.forEach(hide);
    place(box);
  }

  const path = (node: Element) =>
    node.tagName === "line"
      ? `M${node.getAttribute("x1")},${node.getAttribute("y1")} L${node.getAttribute("x2")},${node.getAttribute("y2")}`
      : (node.getAttribute("d") ?? "");
  function kindOf(node: Element): string {
    const style = getComputedStyle(node),
      paint = (value: string) =>
        value === "none" ? "none" : value.startsWith("url") ? "url" : "colour";
    return [
      path(node)
        .replace(/e-?\d/g, "")
        .replace(/[^a-z]/gi, ""),
      paint(style.fill),
      paint(style.stroke),
      ...ENDS.map(name => node.hasAttribute(name)),
    ].join(" ");
  }
  const paints = (el: Element) =>
    Object.fromEntries(PAINTS.map(name => [name, getComputedStyle(el)[name]]));
  const headOf = (svg: Element, line: Element, end: string) =>
    svg.querySelector<SVGMarkerElement>(
      `marker[id="${/#([^)]+)/.exec(line.getAttribute(end) ?? "")?.[1]}"]`,
    );
  const inked = (el: Element, ink: string) =>
    Object.fromEntries(
      Object.entries(paints(el)).map(([name, value]) => [
        name,
        (name === "fill" || name === "stroke") && value !== "none" ? ink : value,
      ]),
    );
  function reshapeHead(
    was: SVGMarkerElement | null,
    now: SVGMarkerElement | null,
    inks: readonly [string, string],
  ): void {
    const [old, shape] = [was, now].map(head => head?.firstElementChild);
    if (!was || !now || !old || !shape) return;
    const at = (head: SVGMarkerElement, scale: number) =>
      `translate(${now.getAttribute("refX")}px,${now.getAttribute("refY")}px) scale(${scale}) translate(${-number(head.getAttribute("refX")!)}px,${-number(head.getAttribute("refY")!)}px)`;
    const wide = (head: SVGMarkerElement) => number(head.getAttribute("markerWidth")!),
      grown = ratio(wide(was), wide(now));
    if (old.tagName === shape.tagName && path(old) === path(shape)) {
      play(
        shape,
        { ...paints(old), transform: at(was, grown) },
        { ...paints(shape), transform: at(now, 1) },
      );
      return;
    }
    const box = document.createElementNS("http://www.w3.org/2000/svg", "g"),
      gone = copy(old),
      fresh = copy(shape);
    box.classList.add("fz-mix");
    box.append(gone, fresh);
    shape.after(box);
    undo.push(() => box.remove());
    play(
      gone,
      { ...paints(old), opacity: 1, transform: at(was, grown) },
      { ...inked(old, inks[1]), opacity: 0, transform: at(was, 1) },
    );
    play(
      fresh,
      { ...inked(shape, inks[0]), opacity: 0, transform: at(now, grown) },
      { ...paints(shape), opacity: 1, transform: at(now, 1) },
    );
    hide(shape);
  }
  function reshape(a: SVGElement, b: SVGElement): boolean {
    const [olds, news] = [a, b].map(svg =>
      [...svg.children].filter(node => node.tagName !== "defs"),
    ) as [Element[], Element[]];
    if (
      !CSS.supports("d", 'path("M0,0")') ||
      a.style.transform ||
      b.style.transform ||
      olds.length !== news.length
    )
      return false;
    if (olds.some((node, k) => kindOf(node) !== kindOf(news[k]!) || kindOf(node).includes("url")))
      return false;
    const [ax, ay] = corner(a),
      [bx, by] = corner(b);
    play(
      b,
      { translate: `${ax - bx}px ${ay - by}px`, filter: getComputedStyle(a).filter },
      { translate: "0px 0px", filter: getComputedStyle(b).filter },
    );
    news.forEach((node, k) => {
      const before = paints(olds[k]!),
        after = paints(node);
      const first = { d: `path("${path(olds[k]!)}")`, ...before },
        last = { d: `path("${path(node)}")`, ...after };
      let drawn = node;
      if (node.tagName === "line") {
        drawn = document.createElementNS("http://www.w3.org/2000/svg", "path");
        for (const { name, value } of node.attributes)
          if (!/^[xy][12]$/.test(name)) drawn.setAttribute(name, value);
        drawn.setAttribute("d", path(node));
        node.after(drawn);
        hide(node);
        undo.push(() => drawn.remove());
      }
      play(drawn, first, last);
      for (const end of ENDS)
        reshapeHead(headOf(a, olds[k]!, end), headOf(b, node, end), [
          before.stroke!,
          after.stroke!,
        ]);
    });
    return true;
  }

  function anchor(text: HTMLElement): { x: number; y: number; font: number } {
    const [l, t] = corner(text),
      { w, h } = size(text),
      { paddingLeft, paddingRight, paddingTop, paddingBottom, justifyContent } = text.style;
    const line = text.querySelector<HTMLElement>(".p"),
      align = line?.style.textAlign;
    const [x1, x2, y1, y2] = [
      l + number(paddingLeft),
      l + w - number(paddingRight),
      t + number(paddingTop),
      t + h - number(paddingBottom),
    ];
    return {
      x: align === "right" ? x2 : align === "center" ? (x1 + x2) / 2 : x1,
      y: justifyContent === "flex-end" ? y2 : justifyContent === "center" ? (y1 + y2) / 2 : y1,
      font: number(line?.style.fontSize),
    };
  }
  function rescale(a: HTMLElement, b: HTMLElement): string {
    const p = anchor(a),
      q = anchor(b),
      k = ratio(q.font, p.font);
    return `translate(${q.x - p.x * k}px,${q.y - p.y * k}px) scale(${k})`;
  }

  function sameImage(a: Block, b: Block): boolean {
    const [m, n] = [a, b].map(el => el.querySelector<HTMLImageElement>(":scope>div>img")),
      p = size(a),
      q = size(b);
    if (
      !m ||
      !n ||
      m.getAttribute("src") !== n.getAttribute("src") ||
      css(m.parentElement!) !== css(n.parentElement!) ||
      m.style.transform !== n.style.transform
    )
      return false;
    const share = ({ style }: HTMLImageElement, { w, h }: Size) => [
      number(style.left) / w,
      number(style.top) / h,
      number(style.width) / w,
      number(style.height) / h,
    ];
    const old = share(m, p);
    return share(n, q).every((value, k) => Math.abs(value - old[k]!) < 0.01);
  }

  const angle = (transform: string) => number(/rotate\(([^)]+)deg\)/.exec(transform)?.[1]);
  function move(a: Block, b: Block): void {
    const [ax, ay] = corner(a),
      [bx, by] = corner(b),
      p = size(a),
      q = size(b);
    const last = angle(b.style.transform),
      first = angle(a.style.transform) + 360 * Math.round((last - angle(a.style.transform)) / 360);
    const turned = (el: Block, degrees: number) =>
      `rotate(${degrees}deg) ${el.style.transform.replace(/rotate\([^)]*\)/, "")}`;
    const spin = a.style.transform || b.style.transform;
    play(
      b,
      {
        translate: `${ax - bx}px ${ay - by}px`,
        ...(spin && { transform: turned(a, first), transformOrigin: `${p.w / 2}px ${p.h / 2}px` }),
      },
      {
        translate: "0px 0px",
        ...(spin && { transform: turned(b, last), transformOrigin: `${q.w / 2}px ${q.h / 2}px` }),
      },
    );
  }
  function tween(a: Block, b: Block): void {
    move(a, b);
    const part = <T extends Element>(el: Block, selector: string) =>
      el.querySelector<T>(`:scope>${selector}`);
    const differ = (x: Element | null, y: Element | null) =>
      (x || y) && !(x && y && css(x) === css(y) && look(x) === look(y));
    const [sa, sb, ta, tb] = [
      part<SVGElement>(a, "svg.g"),
      part<SVGElement>(b, "svg.g"),
      part<HTMLElement>(a, ".tb"),
      part<HTMLElement>(b, ".tb"),
    ];
    const listed = (el: Element | null) => (el ? [el] : []),
      p = size(a),
      q = size(b),
      stretched = [stretch(p, q), stretch(q, p)] as const;
    const picture = (sa || ta || sb || tb) === null;
    if (picture) {
      if (sameImage(a, b))
        play(
          b.firstElementChild!,
          { transform: stretched[1], transformOrigin: "0 0" },
          { transform: "none", transformOrigin: "0 0" },
        );
      else if (look(a) !== look(b))
        mix(a, b, [...a.children], [...b.children], stretched, box => b.prepend(box));
      return;
    }
    if (differ(sa, sb) && !(sa && sb && reshape(sa, sb)))
      mix(a, b, listed(sa), listed(sb), stretched, box => b.prepend(box));
    if (differ(ta, tb))
      mix(
        a,
        b,
        listed(ta),
        listed(tb),
        ta && tb ? [rescale(ta, tb), rescale(tb, ta)] : ["none", "none"],
        box => b.append(box),
      );
  }

  const olds = sides(from, was),
    news = sides(to, is),
    left = new Set(olds),
    met = new Map<Side, Side>();
  for (const now of news) {
    const old = olds.find(
      side =>
        left.has(side) && (now.key ? side.key === now.key : !side.key && side.look === now.look),
    );
    if (!old) continue;
    left.delete(old);
    met.set(old, now);
  }
  const ground = ghost(document.createElement("div")),
    paper = getComputedStyle(from);
  ground.style.cssText = `width:100%;height:100%;background-color:${paper.backgroundColor};background-image:${paper.backgroundImage}`;
  play(ground, { opacity: 1 }, { opacity: 0 });
  to.prepend(ground);
  let under: Element = ground;
  for (const old of olds) {
    const now = met.get(old);
    if (now) {
      under = now.el;
      if (now.look !== old.look) tween(old.el, now.el);
      continue;
    }
    const gone = ghost(copy(old.el));
    under.after(gone);
    under = gone;
    play(gone, { opacity: 1 }, { opacity: 0 });
  }
  const kept = new Set(met.values());
  for (const now of news) if (!kept.has(now)) play(now.el, { opacity: 0 }, { opacity: 1 });
  return { playing, end: () => undo.reverse().forEach(step => step()) };
}
