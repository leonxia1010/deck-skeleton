import { EFFECT_MS } from "../../pptx/animation.ts";
import { MORPH_MS, morphClasses } from "../../pptx/morph.ts";
import { num } from "../../num.ts";
import type { Live } from "./live.ts";
import { forgeMorph } from "./morph.ts";
import { px } from "./paint.ts";
import { forgeTips } from "./tips.ts";

type Deck = Live & {
  langs: string[];
  step?: (d: number) => boolean;
  stepAt?: () => number;
  setStep?: (n: number) => void;
  restep?: () => void;
  repaint?: () => void;
  still?: () => void;
  current?: () => { el: HTMLElement; index: number };
  all: (lang: string) => HTMLElement[];
  inVersion?: (section: HTMLElement) => boolean;
  at?: (node: Element) => { e: string | null; tag: string; text: string };
  renumber?: () => void;
  stillOf?: (node: Element) => Element;
};
type Host = typeof globalThis & { DECK: Deck; forgeBreakLines: (...roots: ParentNode[]) => void };

function forgeShell(): void {
  const host = globalThis as Host;
  const D = host.DECK;
  const stage = document.getElementById("stage")!;
  D.at = node => ({
    e: node.getAttribute("data-id"),
    tag: node.tagName.toLowerCase(),
    text: (D.stillOf?.(node) ?? node).textContent ?? "",
  });
  function number(): void {
    stage
      .querySelectorAll('.slide[data-layer] [data-field="page"]')
      .forEach(n => (n.textContent = "‹#›"));
    const inVersion = D.inVersion;
    if (!inVersion) return;
    D.langs.forEach(lang => {
      let k = 0;
      D.all(lang).forEach(section => {
        if (section.hasAttribute("data-layer")) return;
        const on = inVersion(section);
        if (on) k++;
        section
          .querySelectorAll('[data-field="page"]')
          .forEach(n => (n.textContent = on ? String(k) : ""));
      });
    });
  }
  function lay(): void {
    stage.classList.add("fz-lay");
    host.forgeBreakLines(stage);
    stage.classList.remove("fz-lay");
    number();
  }
  D.renumber = number;
  document.addEventListener("deck:version", number);
  const parsed =
    document.readyState === "loading"
      ? new Promise(done => document.addEventListener("DOMContentLoaded", done))
      : Promise.resolve();
  void parsed.then(lay);
  void Promise.all([parsed, document.fonts.ready]).then(() => {
    if (document.fonts.size) lay();
    D.hush("load", false);
  });
}

function forgeMotion(
  effectMs: number,
  morph: typeof forgeMorph,
  morphMs: number,
  morphClass: Readonly<Record<string, string>>,
): void {
  const D = (globalThis as Host).DECK;
  const stage = document.getElementById("stage")!;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const FAR = 1e5;
  type Item = { el: HTMLElement; step: number; enter: string; from: string };
  type Entry = { from: HTMLElement; effect: string; had: number };
  let here: HTMLElement | null = null,
    place = -1,
    at = 0,
    frozen = false,
    backward = false,
    entered = false,
    reached = 0;
  let playing: Animation[] = [],
    ending: (() => void) | null = null,
    entry: Entry | null = null;
  const live = () => !frozen && !document.body.classList.contains("sh");
  function filled(p: Element): boolean {
    const bare = (n: Element) => (n.textContent ?? "").replace(/\u200b/g, "").length;
    let n = bare(p);
    p.querySelectorAll(".bu").forEach(b => (n -= bare(b)));
    return n > 0;
  }
  function seen(b: HTMLElement): boolean {
    const audience = document.body.dataset.aud,
      list = b.dataset.for;
    return (
      !b.hasAttribute("data-off") && (!audience || !list || list.split(/\s+/).includes(audience))
    );
  }
  function items(slide: HTMLElement): Item[] {
    const out: Item[] = [];
    slide.querySelectorAll<HTMLElement>(":scope > .b[data-step]").forEach(b => {
      if (!seen(b)) return;
      const step = Number(b.dataset.step),
        enter = b.dataset.enter ?? "fade",
        from = b.dataset.from ?? "bottom";
      const lines =
        b.dataset.build === "paragraph"
          ? [...b.querySelectorAll<HTMLElement>(".tb .p")].filter(filled)
          : [];
      if (!lines.length) {
        out.push({ el: b, step, enter, from });
        return;
      }
      b.querySelectorAll<HTMLElement>(":scope > :not(.tb)").forEach(el =>
        out.push({ el, step, enter, from }),
      );
      lines.forEach((el, k) => out.push({ el, step: step + k, enter, from }));
    });
    return out;
  }
  const steps = (slide: HTMLElement) =>
    [...new Set(items(slide).map(item => item.step))].sort((a, b) => a - b);
  function finish(): void {
    playing.forEach(a => a.finish());
    playing = [];
    const end = ending;
    ending = null;
    end?.();
  }
  function land(): void {
    finish();
    entry = null;
    D.hush("turn", false);
  }
  function paint(): void {
    if (!here) return;
    const list = steps(here);
    reached = at ? list[at - 1]! : 0;
    items(here).forEach(item => item.el.classList.toggle("fz-wait", live() && item.step > reached));
    if (live() && list.length) here.dataset.reached = String(reached);
    else delete here.dataset.reached;
  }
  function clear(slide: HTMLElement): void {
    slide.querySelectorAll(".fz-wait").forEach(el => el.classList.remove("fz-wait"));
    delete slide.dataset.reached;
  }
  function play(el: HTMLElement, frames: Keyframe[]): void {
    playing.push(el.animate(frames, { duration: effectMs }));
  }
  const grown = (m: DOMMatrix) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  function edge(n: Element): number {
    const m = n instanceof SVGGraphicsElement ? n.getScreenCTM() : null,
      drawn = m ? getComputedStyle(n) : null;
    if (!m || !drawn || drawn.stroke === "none") return 0;
    const heads = [drawn.markerStart, drawn.markerEnd].map(url =>
      document.getElementById(/#([^")]+)/.exec(url)?.[1] ?? ""),
    );
    const head = Math.max(
      0,
      ...heads.map(e => (e instanceof SVGMarkerElement ? e.markerWidth.baseVal.value / 2 : 0)),
    );
    return (parseFloat(drawn.strokeWidth) / 2 + head) * grown(m);
  }
  function tips(n: Element): DOMRect[] {
    const m = n instanceof SVGPathElement ? n.getScreenCTM() : null,
      drawn = m ? getComputedStyle(n) : null;
    if (!m || !drawn || drawn.stroke === "none" || drawn.strokeLinejoin !== "miter") return [];
    const half = parseFloat(drawn.strokeWidth) / 2,
      most = parseFloat(drawn.strokeMiterlimit),
      out: DOMRect[] = [],
      d = n.getAttribute("d") ?? "";
    if (/[a-df-zST]/.test(d)) return [];
    type Side = { to: number[]; leave: number[]; arrive: number[] };
    let sides: Side[] = [],
      start = [0, 0],
      at = [0, 0];
    const minus = (a: number[], b: number[]) => [a[0]! - b[0]!, a[1]! - b[1]!],
      heading = (...ways: number[][]) => ways.find(way => way[0] || way[1]) ?? [0, 0];
    const go = (to: number[], leave = minus(to, at), arrive = leave) => {
      if (to[0] !== at[0] || to[1] !== at[1]) sides.push({ to, leave, arrive });
      at = to;
    };
    const arc = ([rx, ry, turn, large, sweep, x, y]: number[]): [number[], number[]] => {
      const cos = Math.cos((turn! * Math.PI) / 180),
        sin = Math.sin((turn! * Math.PI) / 180),
        [dx, dy] = [(at[0]! - x!) / 2, (at[1]! - y!) / 2],
        [px, py] = [cos * dx + sin * dy, cos * dy - sin * dx];
      const grow = Math.max(1, Math.hypot(px / rx!, py / ry!)),
        [a, b] = [Math.abs(rx!) * grow, Math.abs(ry!) * grow];
      const k =
          (large === sweep ? -1 : 1) *
          Math.sqrt(Math.max(0, (a * a * b * b) / (a * a * py * py + b * b * px * px) - 1)),
        [cx, cy] = [(k * a * py) / b, (-k * b * px) / a];
      const along = (qx: number, qy: number) =>
          [(-a * qy) / b, (b * qx) / a].map(v => (sweep ? v : -v)),
        back = ([tx, ty]: number[]) => [cos * tx! - sin * ty!, sin * tx! + cos * ty!];
      return [back(along(px - cx, py - cy)), back(along(-px - cx, -py - cy))];
    };
    const close = (closed: boolean) => {
      if (closed) go(start);
      sides.forEach((b, k) => {
        const a = k ? sides[k - 1]! : closed ? sides.at(-1)! : b;
        if (a === b) return;
        const unit = (way: number[]) => way.map(v => v / Math.hypot(...way));
        const [u, v] = [unit(a.arrive), unit(b.leave)],
          away = minus(u, v),
          far = Math.hypot(...away),
          reach = half / Math.sqrt((1 + u[0]! * v[0]! + u[1]! * v[1]!) / 2);
        if (!far || !(reach <= half * most)) return;
        const tip = new DOMPoint(
          a.to[0]! + (away[0]! / far) * reach,
          a.to[1]! + (away[1]! / far) * reach,
        ).matrixTransform(m);
        out.push(new DOMRect(tip.x, tip.y, 0, 0));
      });
      sides = [];
    };
    for (const [, command, rest] of d.matchAll(/([MLHVCQAZ])([^MLHVCQAZ]*)/g)) {
      const given = (rest!.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? []).map(Number),
        size = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7 }[command!] ?? 1;
      if (command === "Z") close(true);
      for (let k = 0; command !== "Z" && k + size <= given.length; k += size) {
        const p = given.slice(k, k + size),
          to = command === "H" ? [p[0]!, at[1]!] : command === "V" ? [at[0]!, p[0]!] : p.slice(-2),
          [first, last] = [p.slice(0, 2), p.slice(-4, -2)];
        if (command === "M" && !k) {
          close(false);
          start = at = to;
        } else if (command === "Q" || command === "C")
          go(
            to,
            heading(minus(first, at), minus(last, at), minus(to, at)),
            heading(minus(to, last), minus(to, first), minus(to, at)),
          );
        else if (command === "A") go(to, ...arc(p));
        else go(to);
      }
    }
    close(false);
    return out;
  }
  function drawn(nodes: Element[]): DOMRect[] {
    return nodes.flatMap(n => {
      const r = n.getBoundingClientRect(),
        by = edge(n);
      return r.width || r.height
        ? [new DOMRect(r.left - by, r.top - by, r.width + 2 * by, r.height + 2 * by), ...tips(n)]
        : [];
    });
  }
  function hull(parts: DOMRect[]): DOMRect | null {
    if (!parts.length) return null;
    const left = Math.min(...parts.map(r => r.left)),
      top = Math.min(...parts.map(r => r.top));
    return new DOMRect(
      left,
      top,
      Math.max(...parts.map(r => r.right)) - left,
      Math.max(...parts.map(r => r.bottom)) - top,
    );
  }
  const span = (nodes: Element[]) => hull(drawn(nodes));
  function posed(el: Element | null): DOMMatrix {
    let turned = new DOMMatrix();
    for (let n = el; n && n !== here; n = n.parentElement) {
      const own = getComputedStyle(n).transform;
      if (own !== "none") turned = new DOMMatrix(own).multiply(turned);
    }
    turned.e = turned.f = 0;
    return turned;
  }
  function cast(g: Element, k: number): DOMRect[] {
    const drop = /drop-shadow\(.*?(-?[\d.e+-]+)px (-?[\d.e+-]+)px ([\d.e+-]+)px\)/.exec(
        getComputedStyle(g).filter,
      ),
      lit = drop && span([...g.children].filter(n => n.tagName !== "defs"));
    if (!drop || !lit) return [];
    const m = posed(g),
      by = m.transformPoint({ x: Number(drop[1]) * k, y: Number(drop[2]) * k }),
      far = 3 * Number(drop[3]) * k * grown(m);
    return [
      new DOMRect(
        lit.left + by.x - far,
        lit.top + by.y - far,
        lit.width + 2 * far,
        lit.height + 2 * far,
      ),
    ];
  }
  function within(el: Element | null, k: number): (x: number, y: number) => [string, string] {
    const back = posed(el).inverse(),
      len = (v: number) => `${Math.round(v * 100) / 100}px`;
    return (x, y) => {
      const p = back.transformPoint({ x: x / k, y: y / k });
      return [len(p.x), len(p.y)];
    };
  }
  function shapes(el: HTMLElement): HTMLElement[] {
    const inner = [...el.children].filter(
      (n): n is HTMLElement => n instanceof HTMLElement && n.matches(".b"),
    );
    return span([el]) || !inner.length ? [el] : inner.flatMap(shapes);
  }
  function enter(item: Item): void {
    const { el, enter: kind, from } = item;
    if (getComputedStyle(el).getPropertyValue("--enter").trim() === "none") return;
    if (kind === "fade") shapes(el).forEach(one => play(one, [{ opacity: 0 }, { opacity: 1 }]));
    if (!here || !["zoom", "fly", "wipe"].includes(kind)) return;
    const s = here.getBoundingClientRect(),
      k = s.width / here.offsetWidth || 1;
    for (const one of shapes(el)) arrive(one, kind, from, s, k);
  }
  function arrive(el: HTMLElement, kind: string, from: string, s: DOMRect, k: number): void {
    const own = el.getBoundingClientRect(),
      cut = [...el.querySelectorAll(".b, .p, table.t, svg.g > :not(defs)")],
      thrown = [...el.querySelectorAll("svg.g")].flatMap(g => cast(g, k));
    const ink = hull([...drawn([el, ...cut]), ...thrown]) ?? own;
    if (kind === "zoom")
      play(el, [
        { scale: 0, opacity: 0 },
        { scale: 1, opacity: 1 },
      ]);
    if (kind === "fly") {
      const offset: Record<string, [number, number]> = {
        bottom: [0, s.bottom - ink.top],
        top: [0, s.top - ink.bottom],
        left: [s.left - ink.right, 0],
        right: [s.right - ink.left, 0],
      };
      const [x, y] = offset[from] ?? offset.bottom!;
      play(el, [
        { translate: within(el.parentElement, k)(x, y).join(" ") },
        { translate: "0px 0px" },
      ]);
    }
    if (kind === "wipe") {
      const midX = own.left + own.width / 2,
        midY = own.top + own.height / 2;
      const inside = within(el, k),
        corner = (x: number, y: number) =>
          inside(x - midX, y - midY)
            .map(v => `calc(50% + ${v})`)
            .join(" ");
      const shown = (left: number, top: number, right: number, bottom: number) =>
        `polygon(${[corner(left, top), corner(right, top), corner(right, bottom), corner(left, bottom)].join(",")})`;
      const left = ink.left - FAR,
        top = ink.top - FAR,
        right = ink.right + FAR,
        bottom = ink.bottom + FAR;
      const sweep: Record<string, [string, string]> = {
        bottom: [shown(left, ink.bottom, right, bottom), shown(left, ink.top, right, bottom)],
        top: [shown(left, top, right, ink.top), shown(left, top, right, ink.bottom)],
        left: [shown(left, top, ink.left, bottom), shown(left, top, ink.right, bottom)],
        right: [shown(ink.right, top, right, bottom), shown(ink.left, top, right, bottom)],
      };
      const [start, end] = sweep[from] ?? sweep.bottom!;
      play(el, [{ clipPath: start }, { clipPath: end }]);
    }
  }
  function moved(): void {
    document.dispatchEvent(new CustomEvent("deck:step", { detail: at }));
  }
  function go(n: number, animate: boolean): void {
    if (!here) return;
    const list = steps(here),
      was = at,
      next = Math.max(0, Math.min(list.length, n));
    if (next === was) return;
    land();
    at = next;
    paint();
    if (!animate || at !== was + 1 || calm.matches) return;
    D.settle();
    items(here)
      .filter(item => item.step === list[at - 1])
      .forEach(enter);
  }
  function turn(to: HTMLElement, next: Entry): void {
    const { from, effect, had } = (entry = next);
    const present = (upto: number) => (b: HTMLElement) =>
      seen(b) && !(Number(b.dataset.step) > upto);
    if (effect === "morph") {
      const moved = morph(from, to, present(had), present(reached), morphMs, morphClass);
      playing.push(...moved.playing);
      ending = moved.end;
    } else {
      from.classList.add("fz-out");
      stage.classList.add("fz-turn");
      ending = () => {
        from.classList.remove("fz-out");
        stage.classList.remove("fz-turn");
      };
    }
    if (effect === "fade") play(to, [{ opacity: 0 }, { opacity: 1 }]);
    if (effect === "push") {
      play(to, [{ translate: "100% 0" }, { translate: "0 0" }]);
      play(from, [{ translate: "0 0" }, { translate: "-100% 0" }]);
    }
    const mine = ending,
      last = playing.at(-1);
    const done = () => ending === mine && land();
    if (last) last.finished.then(done, done);
    else land();
  }
  D.step = d => {
    backward = false;
    entered = false;
    if (!live() || !here) return false;
    const count = steps(here).length;
    if (d > 0 && at >= count) return false;
    if (d < 0 && at <= 0) {
      backward = true;
      return false;
    }
    go(at + d, d > 0);
    moved();
    return true;
  };
  D.stepAt = () => {
    const now = D.current?.();
    if (now) shown(now);
    return at;
  };
  D.setStep = n => {
    const arriving = entered && entry,
      animate = live() && !entered;
    entered = false;
    if (!here || !arriving) return go(n, animate);
    const next = Math.max(0, Math.min(steps(here).length, n));
    if (next === at) return;
    finish();
    at = next;
    paint();
    turn(here, arriving);
  };
  D.restep = () => {
    land();
    at = 0;
    paint();
  };
  D.repaint = paint;
  D.still = () => {
    frozen = true;
    D.hush("still", true);
    land();
    stage.querySelectorAll<HTMLElement>(":scope > .slide").forEach(clear);
  };
  function shown({ el, index }: { el: HTMLElement; index: number }): void {
    const wasBack = backward;
    backward = false;
    if (el === here) return;
    D.hush("turn", true);
    finish();
    entry = null;
    const from = here,
      had = reached,
      count = steps(el).length;
    here = el;
    entered = true;
    at = Math.min(from && index === place ? at : wasBack ? count : 0, count);
    paint();
    const back = index === place - 1 && from?.dataset.transition === "morph";
    const effect = index === place + 1 ? el.dataset.transition : back ? "morph" : undefined;
    if (from && effect && live() && !calm.matches) turn(el, { from, effect, had });
    if (from) clear(from);
    place = index;
    if (!entry || effect !== "morph") D.hush("turn", false);
  }
  document.addEventListener("deck:version", () => {
    if (!here) return;
    const was = at;
    at = steps(here).filter(step => step <= reached).length;
    paint();
    if (at !== was) moved();
  });
  document.addEventListener("deck:show", event =>
    shown((event as CustomEvent<{ el: HTMLElement; index: number }>).detail),
  );
  addEventListener("beforeprint", land);
  const now = D.current?.();
  if (now) shown(now);
}

export const SHELL_SCRIPT = `(${forgeShell.toString()})();\n(${forgeMotion.toString()})(${EFFECT_MS}, ${forgeMorph.toString()}, ${MORPH_MS}, ${JSON.stringify(morphClasses())});\n(${forgeTips.toString()})();`;

export const shellCss = ([width, height]: readonly [number, number]) =>
  [
    `#stage,#guides{width:${num(width)}px;height:${num(height)}px}`,
    `#ov .thumb{height:calc(var(--tw,384px)*${num(height / width)})}`,
    `#ov h3{flex:0 0 100%;display:flex;gap:8px;margin:6px 0 -6px;color:#ddd;font:500 15px/1.4 -apple-system,"PingFang SC",sans-serif}`,
    "#ov h3>span{font-weight:400;color:#999}",
    "#stage>.slide{position:absolute;left:0;top:0}",
    "#stage .fz-wait{visibility:hidden}",
    "#stage>.slide.fz-out{display:block}",
    "#stage>.slide.on{z-index:1}",
    "#stage.fz-turn{overflow:hidden}",
    ".fz-ghost{display:none}",
    "#stage .fz-ghost{display:block;position:absolute;left:0;top:0;pointer-events:none}",
    "#stage .fz-mix{isolation:isolate}",
    "#stage .fz-mix>*{position:absolute;left:0;top:0;mix-blend-mode:plus-lighter}",
    "#stage .fz-gone{visibility:hidden}",
    "@media print{#stage .fz-wait{visibility:visible}}",
    `#fe-tip{position:fixed;z-index:80;max-width:280px;padding:4px 8px;border-radius:6px;background:rgba(25,25,25,.92);color:#fff;font:12px/16px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.18)}`,
    "#stage.fz-lay>.slide,#stage.fz-lay [data-for],#stage>.slide.fz-lay,#stage>.slide.fz-lay [data-for]{display:block!important}",
    "#guides .fz-v{top:0;bottom:0;width:0;border-left:2px solid #e0218a}",
    "#guides .fz-h{left:0;right:0;height:0;border-top:2px solid #e0218a}",
  ].join("\n");

export function guideLines(guides: readonly unknown[] | null): { orient: "v" | "h"; at: string }[] {
  return (guides ?? []).flatMap(g => {
    if (typeof g !== "object" || g === null) return [];
    const { orient, pos } = g as { orient?: unknown; pos?: unknown };
    if (typeof pos !== "number") return [];
    return [{ orient: orient === "h" ? "h" : "v", at: px(pos) }];
  });
}
