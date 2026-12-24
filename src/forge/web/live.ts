type Stop = () => void;
type Start = (el: HTMLElement) => Stop | void;
type Rule = { selector: string; start: Start; running: Map<HTMLElement, Stop | void> };
type Deck = { web?: Record<string, string>; still?: () => void; whenLive?: (selector: string, start: Start) => Stop };

function forgeLive(): void {
  const D = (globalThis as unknown as { DECK: Deck }).DECK;
  const stage = document.getElementById("stage")!, body = document.body;
  const rules = new Set<Rule>();
  const frames = new Set<HTMLIFrameElement>();
  let frozen = false, settling = false, printing = false;
  const quiet = () => frozen || body.classList.contains("sh") || body.classList.contains("pv") || stage.classList.contains("fz-glide");
  const seen = (el: HTMLElement) => el.getClientRects().length > 0 && !el.closest(".fz-wait");
  function settle(starting: boolean): void {
    if (settling || printing) return;
    settling = true;
    try {
      const slide = quiet() ? null : stage.querySelector<HTMLElement>(":scope > .slide.on");
      for (const { selector, start, running } of rules) {
        const live = slide ? [slide, ...slide.querySelectorAll<HTMLElement>(selector)].filter(el => el.matches(selector) && seen(el)) : [];
        for (const [el, stop] of [...running]) {
          if (live.includes(el)) continue;
          running.delete(el);
          if (stop) stop();
        }
        if (starting) for (const el of live) if (!running.has(el)) running.set(el, start(el));
      }
    } finally {
      settling = false;
    }
  }
  D.whenLive = (selector, start) => {
    const rule: Rule = { selector, start, running: new Map() };
    rules.add(rule);
    settle(true);
    return () => {
      rules.delete(rule);
      for (const stop of rule.running.values()) if (stop) stop();
    };
  };
  const still = D.still;
  D.still = () => {
    frozen = true;
    if (still) still();
    settle(false);
  };
  document.addEventListener("deck:show", () => settle(false), true);
  addEventListener("beforeprint", () => void (printing = true));
  addEventListener("afterprint", () => void (printing = false));
  const watch = new MutationObserver(() => settle(true));
  watch.observe(body, { attributes: true, attributeFilter: ["class", "data-aud"] });
  watch.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });

  D.whenLive(".fz-web", host => {
    const page = D.web && D.web[host.dataset.web!];
    if (!page) return;
    const root = host.shadowRoot || host.attachShadow({ mode: "open" }), frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads");
    frame.allow = "autoplay; fullscreen";
    frame.srcdoc = page;
    root.innerHTML = "<style>iframe{position:absolute;inset:0;width:100%;height:100%;border:0}slot{display:none}@media print{iframe{display:none}slot{display:contents}}</style><slot></slot>";
    root.append(frame);
    frames.add(frame);
    return () => {
      frames.delete(frame);
      root.innerHTML = "<slot></slot>";
    };
  });
  addEventListener("message", ({ data, source }) => {
    if (!data || data.kind !== "deck-key" || ![...frames].some(frame => frame.contentWindow === source)) return;
    body.dispatchEvent(new KeyboardEvent("keydown", { key: data.key, code: data.code, shiftKey: data.shift, bubbles: true, cancelable: true }));
  });
}

function forgeGuest(): void {
  const TYPED = "input:not([type=range],[type=checkbox],[type=radio],[type=button],[type=submit],[type=reset],[type=color],[type=file]),textarea,select,[contenteditable]";
  const CONTROL = "input,button,a,summary,video,audio";
  let byPointer = false;
  addEventListener("pointerdown", () => {
    byPointer = true;
  }, true);
  addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Tab") byPointer = false;
    if (event.key === "Tab" || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const at = event.target instanceof Element ? event.target : null, control = !!at?.closest(CONTROL);
    if (at?.closest(TYPED) || (control && !byPointer)) return;
    if (control) event.preventDefault();
    setTimeout(() => {
      if (control || !event.defaultPrevented) parent.postMessage({ kind: "deck-key", key: event.key, code: event.code, shift: event.shiftKey }, "*");
    });
  });
}

export const LIVE_SCRIPT = `(${forgeLive.toString()})();`;
export const GUEST_SCRIPT = `<script>(${forgeGuest.toString()})();</script>`;
