type Stop = () => void;
type Start = (el: HTMLElement) => Stop | void;
type Deck = { web?: Record<string, string>; whenLive: (selector: string, start: Start) => Stop; repaint: () => void };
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

  function start(slide: HTMLElement): Stop | void {
    const { css = "", js = "" } = slide.dataset, style = D.web?.[css], script = D.web?.[js];
    if (style === undefined && script === undefined) return;
    const still = [...slide.childNodes], sheet = document.createElement("style"), dropped: Stop[] = [];
    const copies = () => still.map(node => node.cloneNode(true));
    let gone = false, held: ChildNode[] = [];
    sheet.textContent = scoped(style ?? "");
    slide.replaceChildren(...copies(), sheet);
    const acting = () => sheet.parentNode === slide;
    slide.cloneNode = deep => {
      const copy = Element.prototype.cloneNode.call(slide, deep && !acting()) as HTMLElement;
      if (deep && acting()) copy.append(...copies());
      return copy;
    };
    const rest = () => {
      if (!acting()) return;
      held = [...slide.childNodes];
      slide.replaceChildren(...still);
    };
    const back = () => {
      if (held.length) slide.replaceChildren(...held);
      held = [];
    };
    const numbers = (nodes: readonly ChildNode[]) => nodes.flatMap(node => (node instanceof Element ? [...node.querySelectorAll('[data-field="page"]')] : []));
    const renumber = () => {
      const now = numbers([...slide.childNodes]);
      numbers(still).forEach((field, k) => (field.textContent = now[k]?.textContent ?? ""));
    };
    document.addEventListener("deck:version", renumber);
    addEventListener("beforeprint", rest);
    addEventListener("afterprint", back);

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
      removeEventListener("beforeprint", rest);
      removeEventListener("afterprint", back);
      rest();
      Reflect.deleteProperty(slide, "cloneNode");
      D.repaint();
    };
  }
  const watch = () => D.whenLive("[data-css],[data-js]", start);
  const begin = () => void document.fonts.ready.then(() => {
    let drop = watch();
    document.addEventListener("deck:swap", () => {
      drop();
      drop = watch();
    });
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();
}

export const EFFECTS_SCRIPT = `(${forgeEffects.toString()})(${JSON.stringify(EFFECT_GIVEN)});`;
