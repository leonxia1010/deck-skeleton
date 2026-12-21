import { escapeHtml, num, px } from "./paint.ts";

type Deck = {
  langs: string[];
  step?: (d: number) => boolean;
  stepAt?: () => number;
  setStep?: (n: number) => void;
  restep?: () => void;
  still?: () => void;
  current?: () => { el: HTMLElement; index: number };
  all: (lang: string) => HTMLElement[];
  inVersion?: (section: HTMLElement) => boolean;
  at?: (node: Element) => { e: string | null; tag: string; text: string };
  renumber?: () => void;
};
type Host = typeof globalThis & { DECK: Deck; forgeBreakLines: (root?: ParentNode) => void };

function forgeShell(): void {
  const host = globalThis as Host;
  const D = host.DECK;
  const stage = document.getElementById("stage")!;
  D.at = node => ({ e: node.getAttribute("data-id"), tag: node.tagName.toLowerCase(), text: node.textContent ?? "" });
  function number(): void {
    stage.querySelectorAll('.slide[data-layer] [data-field="page"]').forEach(n => (n.textContent = "‹#›"));
    const inVersion = D.inVersion;
    if (!inVersion) return;
    D.langs.forEach(lang => {
      let k = 0;
      D.all(lang).forEach(section => {
        if (section.hasAttribute("data-layer")) return;
        const on = inVersion(section);
        if (on) k++;
        section.querySelectorAll('[data-field="page"]').forEach(n => (n.textContent = on ? String(k) : ""));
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
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", lay);
  else lay();
  if (document.fonts) document.fonts.ready.then(lay);
}

function forgeMotion(): void {
  const D = (globalThis as Host).DECK;
  const stage = document.getElementById("stage")!;
  const MS = 500;
  const CLIP: Record<string, string> = { bottom: "inset(100% 0 0 0)", top: "inset(0 0 100% 0)", left: "inset(0 100% 0 0)", right: "inset(0 0 0 100%)" };
  type Item = { el: HTMLElement; step: number; enter: string; from: string };
  let here: HTMLElement | null = null, place = -1, at = 0, frozen = false, backward = false, entered = false, reached = 0;
  let playing: Animation[] = [];
  const live = () => !frozen && !document.body.classList.contains("sh");
  function filled(p: Element): boolean {
    const bare = (n: Element) => (n.textContent ?? "").replace(/\u200b/g, "").length;
    let n = bare(p);
    p.querySelectorAll(".bu").forEach(b => (n -= bare(b)));
    return n > 0;
  }
  function seen(b: HTMLElement): boolean {
    const audience = document.body.dataset.aud, list = b.dataset.for;
    return !audience || !list || list.split(/\s+/).includes(audience);
  }
  function items(slide: HTMLElement): Item[] {
    const out: Item[] = [];
    slide.querySelectorAll<HTMLElement>(":scope > .b[data-step]").forEach(b => {
      if (!seen(b)) return;
      const step = Number(b.dataset.step), enter = b.dataset.enter ?? "fade", from = b.dataset.from ?? "bottom";
      const lines = b.dataset.build === "paragraph" ? [...b.querySelectorAll<HTMLElement>(".tb .p")].filter(filled) : [];
      if (!lines.length) {
        out.push({ el: b, step, enter, from });
        return;
      }
      b.querySelectorAll<HTMLElement>(":scope > :not(.tb)").forEach(el => out.push({ el, step, enter, from }));
      lines.forEach((el, k) => out.push({ el, step: step + k, enter, from }));
    });
    return out;
  }
  const steps = (slide: HTMLElement) => [...new Set(items(slide).map(item => item.step))].sort((a, b) => a - b);
  function finish(): void {
    playing.forEach(a => a.finish());
    playing = [];
  }
  function paint(): void {
    if (!here) return;
    const list = steps(here);
    reached = at ? list[at - 1]! : 0;
    items(here).forEach(item => item.el.classList.toggle("fz-wait", live() && item.step > reached));
  }
  function clear(slide: HTMLElement): void {
    slide.querySelectorAll(".fz-wait").forEach(el => el.classList.remove("fz-wait"));
  }
  function play(el: HTMLElement, frames: Keyframe[]): void {
    playing.push(el.animate(frames, { duration: MS }));
  }
  function enter(item: Item): void {
    const { el, enter: kind, from } = item;
    if (kind === "fade") play(el, [{ opacity: 0 }, { opacity: 1 }]);
    if (kind === "zoom") play(el, [{ scale: 0, opacity: 0 }, { scale: 1, opacity: 1 }]);
    if (kind === "wipe") play(el, [{ clipPath: CLIP[from] ?? CLIP.bottom! }, { clipPath: "inset(0 0 0 0)" }]);
    if (kind === "fly" && here) {
      const s = here.getBoundingClientRect(), r = el.getBoundingClientRect(), k = s.width / here.offsetWidth || 1;
      const offset: Record<string, [number, number]> = { bottom: [0, s.bottom - r.top], top: [0, s.top - r.bottom], left: [s.left - r.right, 0], right: [s.right - r.left, 0] };
      const [x, y] = offset[from] ?? offset.bottom!;
      play(el, [{ translate: `${x / k}px ${y / k}px` }, { translate: "0px 0px" }]);
    }
  }
  function moved(): void {
    document.dispatchEvent(new CustomEvent("deck:step", { detail: at }));
  }
  function go(n: number, animate: boolean): void {
    if (!here) return;
    const list = steps(here), was = at, next = Math.max(0, Math.min(list.length, n));
    if (next === was) return;
    finish();
    at = next;
    paint();
    if (animate && at === was + 1) items(here).filter(item => item.step === list[at - 1]).forEach(enter);
  }
  function turn(from: HTMLElement, to: HTMLElement, effect: string): void {
    from.classList.add("fz-out");
    stage.classList.add("fz-turn");
    if (effect === "fade") play(to, [{ opacity: 0 }, { opacity: 1 }]);
    if (effect === "push") {
      play(to, [{ translate: "100% 0" }, { translate: "0 0" }]);
      play(from, [{ translate: "0 0" }, { translate: "-100% 0" }]);
    }
    const done = () => {
      from.classList.remove("fz-out");
      stage.classList.remove("fz-turn");
    };
    const last = playing.at(-1);
    if (last) last.finished.then(done, done);
    else done();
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
    const animate = live() && !entered;
    entered = false;
    go(n, animate);
  };
  D.restep = () => {
    finish();
    at = 0;
    paint();
  };
  D.still = () => {
    frozen = true;
    finish();
    stage.querySelectorAll<HTMLElement>(":scope > .slide").forEach(clear);
  };
  function shown({ el, index }: { el: HTMLElement; index: number }): void {
    const back = backward;
    backward = false;
    if (el === here) return;
    finish();
    const from = here, count = steps(el).length;
    if (from) clear(from);
    here = el;
    entered = true;
    at = Math.min(from && index === place ? at : back ? count : 0, count);
    const effect = el.dataset.transition;
    if (from && effect && index === place + 1 && live()) turn(from, el, effect);
    place = index;
    paint();
  }
  document.addEventListener("deck:version", () => {
    if (!here) return;
    const was = at;
    at = steps(here).filter(step => step <= reached).length;
    paint();
    if (at !== was) moved();
  });
  document.addEventListener("deck:show", event => shown((event as CustomEvent<{ el: HTMLElement; index: number }>).detail));
  const now = D.current?.();
  if (now) shown(now);
}

export const SHELL_SCRIPT = `(${forgeShell.toString()})();\n(${forgeMotion.toString()})();`;

export const shellCss = ([width, height]: readonly [number, number]) => [
  `#stage,#guides{width:${num(width)}px;height:${num(height)}px}`,
  `#ov .thumb{height:calc(var(--tw,384px)*${num(height / width)})}`,
  "#stage>.slide{position:absolute;left:0;top:0}",
  "#stage .fz-wait{visibility:hidden}",
  "#stage>.slide.fz-out{display:block}",
  "#stage>.slide.on{z-index:1}",
  "#stage.fz-turn{overflow:hidden}",
  "@media print{#stage .fz-wait{visibility:visible}}",
  "#stage.fz-lay>.slide,#stage.fz-lay [data-for]{display:block!important}",
  "#guides .fz-v{top:0;bottom:0;width:0;border-left:2px solid #e0218a}",
  "#guides .fz-h{left:0;right:0;height:0;border-top:2px solid #e0218a}",
].join("\n");

export function guidesHtml(guides: readonly unknown[] | null): string {
  const lines = (guides ?? []).flatMap(g => {
    if (typeof g !== "object" || g === null) return [];
    const { orient, pos } = g as { orient?: unknown; pos?: unknown };
    if (typeof pos !== "number") return [];
    return orient === "h" ? [`<i class="fz-h" style="top:${escapeHtml(px(pos))}"></i>`] : [`<i class="fz-v" style="left:${escapeHtml(px(pos))}"></i>`];
  });
  return `<div id="guides">${lines.join("")}</div>`;
}
