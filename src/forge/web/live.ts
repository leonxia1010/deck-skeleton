export type Quiet =
  | "load"
  | "presenter"
  | "edit"
  | "over"
  | "then"
  | "pick"
  | "print"
  | "turn"
  | "still";
export type Stop = () => void;
export type Start = (el: HTMLElement) => Stop | void;
export type Live = {
  hush: (why: Quiet, on: boolean) => void;
  settle: () => void;
  whenLive: (selector: string, start: Start) => Stop;
  dress?: Start;
};
type Rule = { selector: string; start: Start; running: Map<HTMLElement, Stop | void> };
type Deck = Live & { id: string; web?: Record<string, string> };

function forgeLive(): void {
  const D = (globalThis as unknown as { DECK: Deck }).DECK;
  const stage = document.getElementById("stage")!,
    overview = document.getElementById("ov")!;
  const presenter = window.name === `deck-pv:${D.id}`;
  const quiet = new Set<Quiet>(presenter ? ["load", "presenter"] : ["load"]);
  const rules = new Set<Rule>();
  const frames = new Set<HTMLIFrameElement>();
  let worn: { slide: HTMLElement; strip: Stop | void } | null = null,
    settling = false,
    again = false;

  const seen = (el: HTMLElement) => el.getClientRects().length > 0 && !el.closest(".fz-wait");
  function drop(rule: Rule, el: HTMLElement): void {
    const stop = rule.running.get(el);
    rule.running.delete(el);
    if (stop) stop();
  }
  function strip(): void {
    const was = worn;
    worn = null;
    if (was?.strip) was.strip();
  }
  function shown(): HTMLElement | null {
    const back = quiet.has("then");
    return [...quiet].some(why => !back || (why !== "then" && why !== "edit"))
      ? null
      : stage.querySelector<HTMLElement>(`:scope > .slide.${back ? "old" : "on"}`);
  }
  function pass(): void {
    const slide = shown();
    const live = ({ selector }: Rule) =>
      slide ? [...slide.querySelectorAll<HTMLElement>(selector)].filter(seen) : [];
    if (worn && worn.slide !== slide) strip();
    for (const rule of rules) {
      const now = live(rule);
      for (const el of [...rule.running.keys()]) if (!now.includes(el)) drop(rule, el);
    }
    if (!slide) return;
    worn ??= { slide, strip: D.dress?.(slide) };
    for (const rule of rules)
      for (const el of live(rule)) if (!rule.running.has(el)) rule.running.set(el, rule.start(el));
  }
  D.settle = () => {
    again = true;
    if (settling) return;
    settling = true;
    try {
      while (again) {
        again = false;
        pass();
      }
    } finally {
      settling = false;
    }
  };
  const soon = () => queueMicrotask(D.settle);
  D.hush = (why, on) => {
    const was = shown();
    if (on) quiet.add(why);
    else quiet.delete(why);
    const now = shown();
    if (was && was !== now) D.settle();
    if (now && was !== now) soon();
  };
  D.whenLive = (selector, start) => {
    const rule: Rule = { selector, start, running: new Map() };
    rules.add(rule);
    D.settle();
    return () => {
      rules.delete(rule);
      for (const el of [...rule.running.keys()]) drop(rule, el);
    };
  };
  addEventListener("beforeprint", () => D.hush("print", true));
  addEventListener("afterprint", () => D.hush("print", false));
  document.addEventListener("deck:swap", () => {
    strip();
    soon();
  });
  new MutationObserver(() => D.hush("over", overview.classList.contains("open"))).observe(
    overview,
    { attributes: true, attributeFilter: ["class"] },
  );
  const watch = new MutationObserver(D.settle);
  watch.observe(document.body, { attributes: true, attributeFilter: ["data-aud"] });
  watch.observe(stage, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class"],
  });

  D.whenLive(".fz-web", host => {
    const page = D.web && D.web[host.dataset.web!];
    if (!page) return;
    const root = host.shadowRoot || host.attachShadow({ mode: "open" }),
      frame = document.createElement("iframe");
    frame.setAttribute(
      "sandbox",
      "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads",
    );
    frame.allow = "autoplay; fullscreen";
    frame.srcdoc = page;
    frame.onload = () => (frame.className = "up");
    root.innerHTML =
      "<style>iframe{position:absolute;inset:0;width:100%;height:100%;border:0;visibility:hidden}.up{visibility:visible}.up+slot{display:none}@media print{iframe{display:none}.up+slot{display:contents}}</style><slot></slot>";
    root.lastElementChild!.before(frame);
    frames.add(frame);
    return () => {
      frames.delete(frame);
      root.innerHTML = "<slot></slot>";
    };
  });
  const WALKS = /^(Arrow(Left|Right|Up|Down)|Page(Up|Down)|Escape| )$/;
  function heeds(source: Window | null, key: string): boolean {
    const frame = [...frames].find(one => one.contentWindow === source),
      host = frame && (frame.getRootNode() as ShadowRoot).host;
    return !!host && (!host.closest(".slide.old") || (!quiet.has("edit") && WALKS.test(key)));
  }
  const known = (source: Window | null) =>
    !!source &&
    (source === window || (presenter ? source === window.opener : source.opener === window));
  addEventListener(
    "message",
    event => {
      const { data } = event,
        source = event.source as Window | null;
      if (known(source)) return;
      event.stopImmediatePropagation();
      if (!data || data.kind !== "deck-key" || /^v$/i.test(data.key) || !heeds(source, data.key))
        return;
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: data.key,
          code: data.code,
          shiftKey: data.shift,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    true,
  );
}

function forgeOpenShadows(): void {
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    return attach.call(this, { ...init, mode: "open" });
  };
}

function forgeGuest(): void {
  const TYPED =
    "input:not([type=range],[type=checkbox],[type=radio],[type=button],[type=submit],[type=reset],[type=color],[type=file]),textarea,select,[contenteditable]";
  const CONTROL = "input,button,a,summary,video,audio";
  let byPointer = false;
  addEventListener(
    "pointerdown",
    () => {
      byPointer = true;
    },
    true,
  );
  addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Tab") byPointer = false;
    if (
      event.key === "Tab" ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.defaultPrevented
    )
      return;
    const within = (what: string) =>
        event.composedPath().some(node => node instanceof Element && node.matches(what)),
      control = within(CONTROL);
    if (within(TYPED) || (control && !byPointer)) return;
    if (control) event.preventDefault();
    setTimeout(() => {
      if (control || !event.defaultPrevented)
        parent.postMessage(
          { kind: "deck-key", key: event.key, code: event.code, shift: event.shiftKey },
          "*",
        );
    });
  });
}

export const LIVE_SCRIPT = `(${forgeLive.toString()})();`;
export const OPEN_SHADOWS_SCRIPT = `<script>(${forgeOpenShadows.toString()})();</script>`;
export const GUEST_SCRIPT = `<script>(${forgeGuest.toString()})();</script>`;
