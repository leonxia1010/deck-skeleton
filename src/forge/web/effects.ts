import type { Live, Start, Stop } from "./live.ts";

type Deck = Live & { web?: Record<string, string>; repaint: () => void };
type Page = {
  when: (id: string, start: Start) => void;
  block: (id: string) => HTMLElement | null;
  runs: (id: string) => HTMLElement[];
  calm: boolean;
};
type Life = { over: boolean; readonly ends: Stop[] };

export const EFFECT_GIVEN = ["page", "setTimeout", "setInterval", "requestAnimationFrame"] as const;

function forgeEffects(given: readonly string[]): void {
  const D = (globalThis as unknown as { DECK: Deck }).DECK;
  const own = (id: string) => `.b[data-id="${CSS.escape(id)}"]:not([data-master])`;
  const stills = new WeakMap<Element, Element>();

  function copyOf<T extends Node>(still: T): T {
    const made = still.cloneNode(true) as T, [news, olds] = [made, still].map(node => (node instanceof Element ? [node, ...node.querySelectorAll("*")] : []));
    news!.forEach((node, k) => stills.set(node, olds![k]!));
    return made;
  }

  function scoped(css: string): string {
    const sheet = new CSSStyleSheet(), text = (rules: CSSRule[]) => rules.map(rule => rule.cssText).join("\n");
    sheet.replaceSync(css);
    const named = (rule: CSSRule) => rule instanceof CSSKeyframesRule || rule instanceof CSSFontFaceRule || rule instanceof CSSPropertyRule;
    const rules = [...sheet.cssRules];
    return `${text(rules.filter(named))}\n@scope{${text(rules.filter(rule => !named(rule)))}}`;
  }

  D.dress = slide => {
    const { css = "", js = "" } = slide.dataset, style = D.web?.[css], script = D.web?.[js];
    if (style === undefined && script === undefined) return;
    const still = [...slide.childNodes], sheet = document.createElement("style");
    slide.replaceChildren(...still.map(copyOf), sheet);
    sheet.textContent = scoped(style ?? "");
    const acting = () => sheet.parentNode === slide;
    slide.cloneNode = deep => {
      const copy = Element.prototype.cloneNode.call(slide, deep && !acting()) as HTMLElement;
      if (deep && acting()) copy.append(...still.map(node => node.cloneNode(true)));
      return copy;
    };
    const numbers = (nodes: readonly ChildNode[]) => nodes.flatMap(node => (node instanceof Element ? [...node.querySelectorAll('[data-field="page"]')] : []));
    const renumber = () => {
      const now = numbers([...slide.childNodes]);
      numbers(still).forEach((field, k) => (field.textContent = now[k]?.textContent ?? ""));
    };
    document.addEventListener("deck:version", renumber);

    const visit: Life = { over: false, ends: [] };
    let life = visit;
    function within<T>(mine: Life, job: () => T): T {
      const was = life;
      life = mine;
      try {
        return job();
      } finally {
        life = was;
      }
    }
    function tried<T>(job: () => T): T | undefined {
      try {
        return job();
      } catch (error) {
        console.error(`${js} 出错了：`, error);
      }
    }
    function end(done: Life): void {
      done.over = true;
      within(done, () => done.ends.forEach(stop => tried(stop)));
    }
    function restore(block: HTMLElement): void {
      const was = stills.get(block);
      if (visit.over || !was || !slide.contains(block)) return;
      block.replaceWith(copyOf(was));
      D.repaint();
    }
    const page: Page = {
      when: (id, job) => {
        if (life.over) return;
        life.ends.push(D.whenLive(own(id), block => {
          const showing: Life = { over: false, ends: [] }, stop = within(showing, () => tried(() => job(block)));
          if (typeof stop === "function") showing.ends.push(stop);
          return () => {
            end(showing);
            restore(block);
          };
        }));
      },
      block: id => slide.querySelector<HTMLElement>(own(id)),
      runs: id => [...slide.querySelectorAll<HTMLElement>(`${own(id)} [data-r]`)],
      calm: matchMedia("(prefers-reduced-motion: reduce)").matches,
    };
    function during<A extends unknown[]>(job: (...given: A) => void): (...given: A) => void {
      const mine = life;
      return (...given) => {
        if (!mine.over) within(mine, () => job(...given));
      };
    }
    const later = <A extends unknown[]>(job: (...given: A) => void, ms?: number, ...given: A) => setTimeout(during(job), ms, ...given);
    const every = <A extends unknown[]>(job: (...given: A) => void, ms?: number, ...given: A) => {
      const mine = life, run = during(job), timer = setInterval(() => (mine.over ? clearInterval(timer) : run(...given)), ms);
      return timer;
    };
    const frame = (job: FrameRequestCallback) => requestAnimationFrame(during(job));
    if (script !== undefined) tried(() => new Function(...given, `${script}\n//# sourceURL=${js}`)(page, later, every, frame));
    return () => {
      end(visit);
      document.removeEventListener("deck:version", renumber);
      if (acting()) slide.replaceChildren(...still);
      Reflect.deleteProperty(slide, "cloneNode");
      D.repaint();
    };
  };
}

export const EFFECTS_SCRIPT = `(${forgeEffects.toString()})(${JSON.stringify(EFFECT_GIVEN)});`;
