import type { Live, Start, Stop } from "./live.ts";

type Deck = Live & { web?: Record<string, string>; repaint: () => void };
type Page = {
  when: (id: string, start: Start) => void;
  block: (id: string) => HTMLElement | null;
  runs: (id: string) => HTMLElement[];
  calm: boolean;
};

export const EFFECT_GIVEN = ["page", "setTimeout", "setInterval", "requestAnimationFrame"] as const;

function forgeEffects(given: readonly string[]): void {
  const D = (globalThis as unknown as { DECK: Deck }).DECK;
  const own = (id: string) => `.b[data-id="${CSS.escape(id)}"]:not([data-master])`;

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
    const still = [...slide.childNodes], sheet = document.createElement("style"), dropped: Stop[] = [];
    let gone = false;
    slide.replaceChildren(...still.map(node => node.cloneNode(true)), sheet);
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

    function tried<T>(job: () => T): T | undefined {
      try {
        return job();
      } catch (error) {
        console.error(`${js} 出错了：`, error);
      }
    }
    const page: Page = {
      when: (id, job) => void dropped.push(D.whenLive(own(id), el => {
        const stop = tried(() => job(el));
        return () => void (typeof stop === "function" && tried(stop));
      })),
      block: id => slide.querySelector<HTMLElement>(own(id)),
      runs: id => [...slide.querySelectorAll<HTMLElement>(`${own(id)} [data-r]`)],
      calm: matchMedia("(prefers-reduced-motion: reduce)").matches,
    };
    const later = (job: () => void, ms?: number) => setTimeout(() => gone || job(), ms);
    const every = (job: () => void, ms?: number) => {
      const timer = setInterval(() => (gone ? clearInterval(timer) : job()), ms);
      return timer;
    };
    const frame = (job: FrameRequestCallback) => requestAnimationFrame(now => gone || job(now));
    if (script !== undefined) tried(() => new Function(...given, `${script}\n//# sourceURL=${js}`)(page, later, every, frame));
    return () => {
      gone = true;
      dropped.forEach(drop => drop());
      document.removeEventListener("deck:version", renumber);
      if (acting()) slide.replaceChildren(...still);
      Reflect.deleteProperty(slide, "cloneNode");
      D.repaint();
    };
  };
}

export const EFFECTS_SCRIPT = `(${forgeEffects.toString()})(${JSON.stringify(EFFECT_GIVEN)});`;
