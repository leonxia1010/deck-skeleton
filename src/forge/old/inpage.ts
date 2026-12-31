export type Frame = {
  at: number;
  easing: string;
  props: Record<string, string>;
  implied: string[];
};
export type Timing = {
  delay: number;
  duration: number;
  iterations: number | null;
  direction: string;
  fill: string;
  easing: string;
};
export type Motion = {
  q: number;
  pseudo: string | null;
  step: number;
  shift: boolean;
  name: string;
  timing: Timing;
  frames: Frame[];
  base: Record<string, string>;
  odd: string;
};
export type Shift = { property: string; duration: string; easing: string; delay: string };
export type Hover = {
  trigger: number;
  subject: number;
  pseudo: string | null;
  props: Record<string, string>;
  shifts: Shift[];
};
export type Middle = { q: number; step: number; props: Record<string, string>; shifts: Shift[] };
export type Tally = { q: number; step: number; took: number; said: [at: number, text: string][] };
export type Pressed = { turned: boolean; slow: boolean };
export type Begun = { timings: Timing[]; running: boolean };
export type Asking = { q: number; pseudo: string | null; props: string[] };
export type Rest = {
  style: Record<string, string>;
  origin: [number, number];
  inner: { m: number[]; box: [number, number, number, number] } | null;
};
export type Turned = { q: number; pseudo: string | null; m: number[]; origin: [number, number] };
export type Stops = { at: number; color: string; alpha: number }[];
export type SvgPaint =
  | { color: string }
  | { from: [number, number]; to: [number, number]; box: boolean; m: number[]; stops: Stops }
  | "odd"
  | null;
export type Drawn = {
  q: number;
  tag: string;
  d: string;
  round: [cx: number, cy: number, rx: number, ry: number] | null;
  m: number[];
  opacity: number;
  fill: SvgPaint;
  stroke: SvgPaint;
  width: number;
  dash: number[];
  offset: number;
  unit: number;
  cap: string;
  odd: string;
};
export type Drawing = { q: number; parts: Drawn[]; odd: string; file: string };
export type Elem = {
  q: number;
  e: string | null;
  up: number;
  step: number | null;
  tag: string;
  cls: string[];
  attrs: Record<string, string>;
  natural: [number, number] | null;
  written: string | null;
  chart: ChartLook | null;
};
export type ChartLook = {
  colors: string[];
  mute: string;
  axis: string;
  color: string;
  family: string;
  label: number;
  value: number;
  gap: number | null;
  plot: [number, number, number, number] | null;
};
export type FontLook = [up: number, down: number, dot: number];
export type Face = { family: string; weight: string; style: string; src: string };
export type Passed = {
  tag: string;
  ref: string | null;
  named: { tag: string; cls: string[]; attrs: Record<string, string> };
  partly: boolean;
};
export type Passing = { words: string[]; pictures: Passed[] };
export type Hidden = { q: number; text: string };
export type Described = {
  elems: Elem[];
  motions: Motion[];
  middles: Middle[];
  tallies: Tally[];
  passing: Passing;
  hidden: Hidden[];
  unread: string[];
  hovers: Hover[];
  turned: Turned[];
  drawings: Drawing[];
  touched: number[];
  colors: Record<string, string>;
  fonts: Record<string, string>;
  faces: Face[];
  ascents: Record<string, FontLook>;
  rests: Record<string, Rest>;
};
export type Cutting = {
  roots: { q: number; shell: boolean; at: [number, number, number, number] }[];
  without: string[];
  hidden: number[];
  only: number | null;
  scripts: boolean;
};
export type Cut = { html: string; css: string; families: string[] };
export type LineAt = { id: string; x: number; y: number; w: number; h: number; text: string };

type Any = any;

function forgeOld(): void {
  const W = globalThis as Any,
    dynamic = /:(hover|focus-within|focus-visible|focus|active|visited)\b/g,
    pseudoElement = /::?(before|after|marker|first-line|first-letter|placeholder|selection)\b/g;
  const shown = () => document.querySelector("#stage > .slide.on") as HTMLElement;
  const frames = (): Any[] =>
    [...document.querySelectorAll("#stage > .slide.on .fz-web")].flatMap(host => [
      ...(host.shadowRoot?.querySelectorAll("iframe") ?? []),
    ]);
  const docs = (): Document[] => [
    document,
    ...frames().flatMap(frame => (frame.contentDocument ? [frame.contentDocument] : [])),
  ];
  const isMoving = (a: Any) => {
    const target = a.effect?.target as Element | undefined;
    return (
      !!target && (target.ownerDocument !== document || !!target.closest("#stage > .slide.on"))
    );
  };
  const moving = (): Any[] => docs().flatMap(d => d.getAnimations().filter(isMoving));
  const lasts = (a: Any) => Number.isFinite(Number(a.effect.getComputedTiming().endTime));
  const sleep = (ms: number) => new Promise(done => W.oldClock.later(done, ms));
  const drawn = () =>
    Promise.race([
      new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))),
      sleep(150),
    ]);
  const flat = (rules: Any, wrap: string[] = []): { rule: Any; wrap: string[] }[] =>
    [...rules].flatMap((rule: Any) => {
      if (rule.selectorText !== undefined || !rule.cssRules || rule.type === 7)
        return [{ rule, wrap }];
      const text = rule.cssText as string;
      return flat(rule.cssRules, [...wrap, text.slice(0, text.indexOf("{")).trim()]);
    });
  const sheets = () =>
    [...document.styleSheets].filter(
      s => !(s.ownerNode as Element | null)?.hasAttribute("data-forge"),
    );
  const readable = (sheet: Any): boolean => {
    try {
      return !!sheet.cssRules;
    } catch (e) {
      if (!(e instanceof DOMException)) throw e;
      return false;
    }
  };
  const rules = () =>
    sheets()
      .filter(readable)
      .flatMap(sheet => flat(sheet.cssRules));
  const applies = ({ wrap }: { wrap: string[] }) =>
    wrap.every(w =>
      w.startsWith("@media")
        ? matchMedia(w.slice(6)).matches
        : w.startsWith("@supports")
          ? CSS.supports(w.slice(9))
          : true,
    );
  const listed = (selector: string): string[] => {
    const out: string[] = [];
    let depth = 0,
      from = 0;
    [...selector].forEach((c, k) => {
      if ("([".includes(c)) depth++;
      if (")]".includes(c)) depth--;
      if (c === "," && !depth) {
        out.push(selector.slice(from, k));
        from = k + 1;
      }
    });
    return [...out, selector.slice(from)].map(s => s.trim());
  };
  const numbered = (el: Element) => Number(el.getAttribute("data-q"));
  const byNumber = (q: number) => document.querySelector(`#stage [data-q="${q}"]`) as HTMLElement;
  type Stand = {
    seen: boolean;
    area: boolean;
    within: boolean;
    text: string;
    look: Record<string, string>;
  };
  type Sight = Omit<Passed, "partly"> & {
    el: Element;
    owner: Element;
    value: string;
    drawn: boolean;
  };
  type View = { lines: string[][]; texts: ChildNode[]; sights: Sight[] };
  type Run = { el: Element; motion: Omit<Motion, "q"> };
  type Said = { el: Element; step: number; took: number; said: [at: number, text: string][] };
  const walk = {
    hash: "",
    slide: null as HTMLElement | null,
    at: 0,
    left: false,
    known: new Set<Any>(),
    fresh: new Map<Any, number>(),
    stands: [] as Map<Element, Stand>[],
    marks: [] as Map<Element, string>[],
    views: [] as View[],
    runs: [] as Run[],
    tallies: [] as Said[],
  };
  const seek = (time: number) => {
    for (const a of moving()) {
      if (walk.known.has(a)) continue;
      if (a.id === "fz-count") {
        a.finish();
        continue;
      }
      a.pause();
      a.currentTime = time - (walk.fresh.get(a) ?? 0);
    }
  };

  function calmVideos(): void {
    for (const d of docs())
      for (const video of d.querySelectorAll("video")) {
        video.pause();
        if (video.currentTime) video.currentTime = 0;
      }
  }

  async function turnTo(hash: string): Promise<void> {
    if (location.hash === hash) return;
    const turned = new Promise(done =>
      document.addEventListener("deck:show", done, { once: true }),
    );
    location.hash = hash;
    await Promise.race([turned, sleep(2000)]);
  }

  async function show(hash: string, presses: boolean[]): Promise<boolean> {
    document.body.classList.add("bare");
    const there = walk.hash === hash && shown() === walk.slide;
    if (there && !walk.left && walk.at && walk.at === presses.length) return true;
    if (walk.hash.split("/")[0] === hash.split("/")[0] && (walk.left || walk.at))
      await turnTo(hash.replace(/\d+/, n => (n === "1" ? "2" : "1")));
    await turnTo(hash);
    if (walk.at) W.DECK?.restep?.();
    if (!shown()) return false;
    Object.assign(walk, {
      hash,
      slide: shown(),
      at: 0,
      left: false,
      known: new Set(),
      fresh: new Map(),
    });
    await ready();
    for (const slow of presses) {
      if ((await press(slow)).turned) {
        await turnTo(hash);
        walk.left = false;
        await ready();
        break;
      }
      await rest();
    }
    walk.at = presses.length;
    for (let k = 0; presses.length && k < 100 && !arrived(); k++) {
      await sleep(30);
      await rest();
    }
    return true;
  }

  async function ready(): Promise<void> {
    const slide = shown();
    for (let k = 0; k < 100 && frames().some(f => !f.classList.contains("up")); k++)
      await sleep(30);
    await document.fonts.ready;
    await Promise.all(
      docs().flatMap(d => [
        d.fonts.ready,
        ...[...d.querySelectorAll("img")]
          .filter(img => d !== document || slide.contains(img))
          .map(img => img.decode().catch(() => undefined)),
        ...[...d.querySelectorAll("video")]
          .filter(video => d !== document || slide.contains(video))
          .map(video =>
            video.readyState >= 2 || video.error
              ? undefined
              : Promise.race([
                  new Promise(done => video.addEventListener("loadeddata", done, { once: true })),
                  sleep(3000),
                ]),
          ),
      ]),
    );
    calmVideos();
    await drawn();
  }

  const FORWARD = {
      key: "ArrowRight",
      code: "ArrowRight",
      keyCode: 39,
      which: 39,
      bubbles: true,
      cancelable: true,
    },
    QUIET_MS = 120,
    LONGEST_MS = 5000,
    AT_ONCE_MS = 60,
    FRAME_MS = 16;

  function gather(since: number): void {
    for (const a of moving()) {
      if (walk.known.has(a) || walk.fresh.has(a)) continue;
      const own = a.effect.target.ownerDocument === document,
        late = own ? Number(a.startTime ?? document.timeline.currentTime) - since : 0;
      walk.fresh.set(a, late > AT_ONCE_MS ? Math.round(late) : 0);
      a.pause();
    }
  }

  async function press(slow: boolean | null): Promise<Pressed> {
    await drawn();
    const slide = shown(),
      began = performance.now(),
      since = Number(document.timeline.currentTime),
      changed = new Map<Element, [at: number, text: string][]>();
    let turned = false,
      waited = false,
      last = began;
    const heard = () => (turned = true),
      watch = new MutationObserver(all => {
        last = performance.now();
        for (const el of new Set(
          all.flatMap(({ type, target }) =>
            type === "attributes"
              ? []
              : [target.nodeType === 1 ? (target as Element) : target.parentElement!],
          ),
        ))
          (changed.get(el) ?? changed.set(el, []).get(el)!).push([
            last - began,
            (el?.textContent ?? "").trim(),
          ]);
      });
    walk.known = new Set(moving());
    walk.fresh = new Map();
    document.addEventListener("deck:show", heard);
    watch.observe(slide, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    for (const type of ["keydown", "keyup"])
      document.body.dispatchEvent(new KeyboardEvent(type, FORWARD));
    await drawn();
    const stays = () => !turned && shown() === slide;
    if (stays()) {
      gather(since);
      await ready();
      gather(since);
    }
    while (
      stays() &&
      slow !== false &&
      performance.now() - began < LONGEST_MS &&
      (W.oldClock.waits(began) || performance.now() - last < QUIET_MS)
    ) {
      waited ||= W.oldClock.waits(began);
      await sleep(FRAME_MS);
      gather(since);
    }
    watch.disconnect();
    document.removeEventListener("deck:show", heard);
    if (!stays()) {
      walk.left = true;
      return { turned: true, slow: false };
    }
    walk.at++;
    if (slow === null)
      for (const [el, said] of changed)
        if (said.length > 1)
          walk.tallies.push({ el, step: walk.at, took: Math.round(said.at(-1)![0]), said });
    return { turned: false, slow: waited || last - began > AT_ONCE_MS };
  }

  const MIDDLE = [
      "visibility",
      "opacity",
      "transform",
      "translate",
      "rotate",
      "scale",
      "filter",
      "clip-path",
      "box-shadow",
      "color",
      "background-color",
      "border-top-color",
      "border-right-color",
      "border-bottom-color",
      "border-left-color",
      "fill",
      "stroke",
      "stroke-dashoffset",
      "text-decoration-line",
      "z-index",
    ],
    HANDED = new Set(["visibility", "color", "fill", "stroke"]),
    CLEAREST = 0.004;

  function shut(cs: CSSStyleDeclaration, w: number, h: number): boolean {
    if (/^(circle|ellipse)\(0(px|%)?[ )]/.test(cs.clipPath)) return true;
    const given = /^inset\(([^()]*?)( round .*)?\)$/.exec(cs.clipPath)?.[1]?.split(" ");
    if (!given) return false;
    const [t, r = t, b = t, l = r] = given,
      one = (text: string, whole: number) =>
        (parseFloat(text) || 0) * (text.endsWith("%") ? whole / 100 : 1);
    return one(t!, h) + one(b!, h) >= h || one(l!, w) + one(r!, w) >= w;
  }

  function undrawn(el: Any, cs: CSSStyleDeclaration): boolean {
    if (cs.strokeDasharray === "none" || cs.fill !== "none" || !el.getTotalLength) return false;
    const dash = parseFloat(cs.strokeDasharray),
      whole = el.pathLength?.baseVal || el.getTotalLength();
    return dash >= whole * 0.99 && Math.abs(parseFloat(cs.strokeDashoffset)) >= whole * 0.99;
  }

  const SHAPES = /^(path|rect|circle|ellipse|line|polyline|polygon|use|image)$/,
    UNDRAWN =
      "defs,symbol,clipPath,mask,marker,pattern,linearGradient,radialGradient,title,desc,metadata",
    ADDRESS = /url\("((?:[^"\\]|\\.)*)"\)/g,
    HELD = /^(VIDEO|CANVAS|IFRAME|OBJECT|EMBED)$/,
    BY_DESIGN =
      "script,style,template,noscript,datalist,rp,aside.notes,.master,.pgno,svg title,svg desc,svg metadata",
    outermost = (el: Element): Element => {
      let top = el;
      for (let up: Element | null = el; up; up = up.parentElement)
        if (up.tagName === "svg") top = up;
      return top;
    };

  const ownText = (el: Element): string =>
    [...el.childNodes].flatMap(n => (n.nodeType === 3 ? [n.textContent!.trim()] : [])).join("");

  type Frame = { l: number; t: number; r: number; b: number };
  type Frames = { flow: Frame; placed: Frame; fixed: Frame };
  type Line = { said: string[] };

  const flows = (display: string) => /^(inline|contents)$/.test(display),
    away = (position: string) => position === "absolute" || position === "fixed",
    sameText = (text: string) => text.replace(/\s+/g, "");

  const pins = (cs: CSSStyleDeclaration): boolean =>
    [
      cs.transform,
      cs.translate,
      cs.rotate,
      cs.scale,
      cs.perspective,
      cs.filter,
      cs.backdropFilter,
    ].some(value => value && value !== "none") ||
    /paint|layout|strict|content/.test(cs.contain) ||
    /transform|filter|perspective/.test(cs.willChange);

  const counted = new Map<Element, number>(),
    countOf = (el: Element): number => counted.get(el) ?? counted.set(el, counted.size).get(el)!;

  function inkless(el: Element, cs: CSSStyleDeclaration): boolean {
    if (!/^rgba\(.*, 0\)$|\/ 0\)$/.test(cs.webkitTextFillColor)) return false;
    for (let up: Element | null = el; up; up = up.parentElement)
      if (getComputedStyle(up).backgroundClip.includes("text")) return false;
    return true;
  }

  function inFrame(rects: Iterable<DOMRect>, { l, t, r, b }: Frame, thin = false): boolean {
    return [...rects].some(
      ({ left, top, right, bottom, width, height }) =>
        (thin ? width || height : width && height) &&
        Math.min(right, r) - Math.max(left, l) >= (thin ? 0 : 0.01) &&
        Math.min(bottom, b) - Math.max(top, t) >= (thin ? 0 : 0.01),
    );
  }

  function sightsOf(el: Any, cs: CSSStyleDeclaration, frame: Frame): Sight[] {
    const all: Sight[] = [],
      owner = el.closest("svg") ? outermost(el) : el,
      rects = [el.getBoundingClientRect()],
      add = (tag: string, ref: string | null, value: string, drawn = false) =>
        all.push({
          el,
          owner,
          tag,
          ref,
          value,
          drawn,
          named: {
            tag: owner.tagName.toLowerCase(),
            cls: [...owner.classList],
            attrs: { id: owner.id, "data-m": owner.getAttribute("data-m") ?? "" },
          },
        });
    if (owner !== el) {
      if (!SHAPES.test(el.tagName) || el.closest(UNDRAWN)) return [];
      if (cs.fill === "none" && cs.stroke === "none" && !/^(use|image)$/.test(el.tagName))
        return [];
      const own = [...el.attributes]
        .filter(({ name }) => !/^(class|style|id|data-.*)$/.test(name))
        .map(({ name, value }) => `${name}=${value}`);
      if (inFrame(rects, frame, true)) add("svg", null, [el.tagName, ...own].join(" "), true);
      return all;
    }
    if (!inFrame(rects, frame)) return [];
    if (el.tagName === "IMG") {
      if (el.naturalWidth) add("img", el.currentSrc || el.src, el.currentSrc || el.src);
    } else if (HELD.test(el.tagName)) {
      const ref = el.currentSrc || el.src || el.data || null;
      add(el.tagName.toLowerCase(), ref, ref ?? `#${countOf(el)}`, !ref);
    }
    for (const kind of [null, "::before", "::after"]) {
      const own = getComputedStyle(el, kind),
        text = `${own.backgroundClip}` === "text" ? "none" : own.backgroundImage,
        said = `${text} ${kind ? own.content : ""}`,
        refs = [...said.matchAll(ADDRESS)].map(m => m[1]!);
      if (kind && (own.content === "none" || own.display === "none")) continue;
      if (own.visibility !== "visible") continue;
      for (const ref of refs) add("img", ref, ref);
      if (!refs.length && text !== "none") add("ground", null, `${kind ?? ""}${text}`, true);
    }
    return all;
  }

  function survey(): { all: Map<Element, Stand>; marks: Map<Element, string>; view: View } {
    const all = new Map<Element, Stand>(),
      marks = new Map<Element, string>(),
      view: View = { lines: [], texts: [], sights: [] };
    const fresh = (): string[] => {
      const said: string[] = [];
      view.lines.push(said);
      return said;
    };
    const go = (el: Element, above: number, frames: Frames, dark: boolean, line: Line): void => {
      const cs = getComputedStyle(el),
        frame =
          cs.position === "fixed"
            ? frames.fixed
            : cs.position === "absolute"
              ? frames.placed
              : frames.flow,
        { left, top, right, bottom, width, height } = el.getBoundingClientRect(),
        opacity = above * Number(cs.opacity),
        closed = dark || cs.display === "none" || shut(cs, width, height) || undrawn(el, cs),
        seen = !closed && cs.visibility === "visible" && opacity > CLEAREST;
      const look = Object.fromEntries(MIDDLE.map(name => [name, cs.getPropertyValue(name)]));
      if (cs.display === "none") look.visibility = "hidden";
      all.set(el, {
        seen,
        area: width * height > 0,
        within: right > frame.l && left < frame.r && bottom > frame.t && top < frame.b,
        text: ownText(el),
        look,
      });
      marks.set(el, el.getAttribute("class") + "|" + el.getAttribute("style"));
      const inner =
          cs.overflowX === "visible"
            ? frame
            : {
                l: Math.max(frame.l, left),
                t: Math.max(frame.t, top),
                r: Math.min(frame.r, right),
                b: Math.min(frame.b, bottom),
              },
        pinned = pins(cs),
        within: Frames = {
          flow: inner,
          placed: pinned || cs.position !== "static" ? inner : frames.placed,
          fixed: pinned ? inner : frames.fixed,
        },
        flat = flows(cs.display),
        own: Line = flat ? line : { said: fresh() },
        inked = seen && !inkless(el, cs);
      if (seen) view.sights.push(...sightsOf(el, cs, frame));
      const beside = (kind: string): void => {
        const now = getComputedStyle(el, kind),
          words = spokenAs(el, kind);
        if (!words || !seen || Number(now.opacity) <= CLEAREST) return;
        if (flows(now.display)) own.said.push(words);
        else {
          fresh().push(words);
          if (!away(now.position)) own.said = fresh();
        }
      };
      beside("::before");
      for (const kid of el.childNodes) {
        if (kid instanceof Element) go(kid, opacity, within, closed, own);
        else if (kid.nodeType === 3 && inked && kid.textContent!.trim()) {
          const range = document.createRange();
          range.selectNodeContents(kid);
          if (!inFrame(range.getClientRects(), inner)) continue;
          own.said.push(kid.textContent!);
          view.texts.push(kid);
        }
      }
      beside("::after");
      if (!flat && !away(cs.position)) line.said = fresh();
    };
    const whole = { l: 0, t: 0, r: 1920, b: 1080 };
    go(shown(), 1, { flow: whole, placed: whole, fixed: whole }, false, { said: fresh() });
    view.lines = view.lines.filter(said => said.length);
    return { all, marks, view };
  }

  function less<T>(mine: readonly T[], theirs: readonly T[], key: (one: T) => string): T[] {
    const left = new Map<string, number>();
    for (const one of theirs) left.set(key(one), (left.get(key(one)) ?? 0) + 1);
    return mine.filter(one => {
      const count = left.get(key(one)) ?? 0;
      left.set(key(one), count - 1);
      return count <= 0;
    });
  }

  const joinedLine = (line: readonly string[]) => sameText(line.join(""));

  function wordsGone(then: View, end: View): string[] {
    const lost = less(then.lines, end.lines, joinedLine).flatMap(line =>
        line.map(piece => ({ line, piece })),
      ),
      found = less(end.lines, then.lines, joinedLine).flatMap(line =>
        line.map(piece => ({ line, piece })),
      ),
      gone = Map.groupBy(
        less(lost, found, ({ piece }) => sameText(piece)),
        ({ line }) => line,
      );
    return [...gone].flatMap(([line, all]) =>
      all.length === line.length ? [line.join("")] : all.map(({ piece }) => piece),
    );
  }

  function sightsGone(then: View, end: View): Sight[] {
    const apart = (mine: View, theirs: View): Sight[] => {
      const on = Map.groupBy(theirs.sights, ({ el }) => el);
      return mine.sights.filter(
        ({ el, tag, value, drawn }) =>
          !on.get(el)?.some(one => one.tag === tag && (drawn || one.value === value)),
      );
    };
    return less(apart(then, end), apart(end, then), ({ value }) => value);
  }

  function passingIn(): Passing {
    const end = walk.views.at(-1)!,
      before = walk.views.slice(0, -1),
      words = new Map<string, string>(),
      pictures = new Map<string, Passed>();
    for (const text of before.flatMap(view => wordsGone(view, end)))
      if (!words.has(sameText(text))) words.set(sameText(text), text);
    for (const { owner, tag, ref, named } of before.flatMap(view => sightsGone(view, end))) {
      const partly = tag === "svg" && end.sights.some(one => one.owner === owner),
        one = { tag, ref, named, partly };
      pictures.set(ref ?? JSON.stringify(one), one);
    }
    return { words: [...words.values()], pictures: [...pictures.values()] };
  }

  function hiddenIn(slide: HTMLElement): Hidden[] {
    const lines: { q: number; said: string[] }[] = [],
      seen = new Set(walk.views.flatMap(({ texts }) => texts)),
      named = new Set(passingIn().words.map(sameText));
    const fresh = () => {
      const one = { q: 0, said: [] as string[] };
      lines.push(one);
      return one;
    };
    const go = (el: Element, dark: boolean, above: { now: (typeof lines)[number] }): void => {
      if (el.matches(BY_DESIGN)) return;
      const cs = getComputedStyle(el),
        shut = dark || cs.display === "none" || cs.contentVisibility === "hidden",
        flat = flows(cs.display),
        own = flat ? above : { now: fresh() };
      for (const kid of el.childNodes) {
        if (kid instanceof Element) go(kid, shut, own);
        else if (kid.nodeType === 3 && kid.textContent!.trim() && !seen.has(kid))
          if (shut || cs.visibility !== "visible") {
            if (!own.now.said.length) own.now.q = numbered(el);
            own.now.said.push(kid.textContent!);
          }
      }
      if (!flat && !away(cs.position)) above.now = fresh();
    };
    go(slide, false, { now: fresh() });
    return lines
      .map(({ q, said }) => ({ q, text: said.join("") }))
      .filter(({ text }) => text && !named.has(sameText(text)));
  }

  const filesIn = ({ sights }: View): string =>
    JSON.stringify(sights.map(({ ref }) => ref).filter(Boolean));

  function stand(): boolean {
    const { all, marks, view } = survey(),
      was = walk.stands.at(-1),
      changed =
        !was ||
        was.size !== all.size ||
        filesIn(view) !== filesIn(walk.views.at(-1)!) ||
        [...all].some(([el, now]) => JSON.stringify(now) !== JSON.stringify(was.get(el)));
    walk.stands.push(all);
    walk.marks.push(marks);
    walk.views.push(view);
    return changed;
  }

  const ends = new Map<HTMLElement, Map<Element, Stand>>();

  function arrived(): boolean {
    const end = ends.get(shown());
    if (!end) return true;
    const { all } = survey();
    return [...end].every(([el, { seen }]) => all.get(el)?.seen === seen);
  }

  function upTo(steps: number): void {
    ends.set(walk.slide!, walk.stands[steps]!);
    walk.stands.length = walk.marks.length = walk.views.length = steps + 1;
    walk.runs = walk.runs.filter(({ motion }) => motion.step <= steps);
    walk.tallies = walk.tallies.filter(({ step }) => step <= steps);
  }

  function out(el: Element, k: number): boolean {
    const now = walk.stands[k]!.get(el),
      end = walk.stands.at(-1)!.get(el)!;
    return !!now && now.seen && (now.area || !end.area) && (now.within || !end.within || !end.area);
  }

  function stepOf(el: Element): number | null {
    if (!walk.stands.at(-1)?.get(el)?.seen) return null;
    const first = walk.stands.findIndex((_, k) => out(el, k));
    return first > 0 ? first : null;
  }

  function middlesOf(slide: HTMLElement): Middle[] {
    const last = walk.stands.length - 1;
    return [slide, ...slide.querySelectorAll("*")].flatMap(el => {
      const end = walk.stands[last]?.get(el);
      if (!last || !end?.seen) return [];
      return walk.stands.slice(stepOf(el) ?? 0, last).flatMap((stand, k): Middle[] => {
        const now = stand.get(el),
          up = el.parentElement!,
          [was, is] = [stand.get(up), walk.stands[last]!.get(up)],
          fixed = immovable(el, null),
          props = MIDDLE.filter(
            name =>
              now &&
              !(fixed && MOVES.has(name)) &&
              now.look[name] !== end.look[name] &&
              !(
                HANDED.has(name) &&
                was?.look[name] === now.look[name] &&
                is?.look[name] === end.look[name]
              ),
          );
        return props.length
          ? [
              {
                q: numbered(el),
                step: k + (stepOf(el) ?? 0),
                props: Object.fromEntries(props.map(name => [name, now!.look[name]!])),
                shifts: shiftsOf(el, null),
              },
            ]
          : [];
      });
    });
  }

  async function at(time: number): Promise<void> {
    seek(time);
    await drawn();
    seek(time);
    await drawn();
  }

  async function rest(): Promise<void> {
    for (let k = 0; k < 8; k++) {
      const left = moving().filter(a => a.playState !== "finished");
      if (!left.length) break;
      for (const a of left)
        if (lasts(a)) a.finish();
        else a.cancel();
      await drawn();
    }
    calmVideos();
    await pictured();
    await drawn();
  }

  async function pictured(): Promise<void> {
    const loading = () =>
      [...shown().querySelectorAll("img")].some(img => !img.complete && img.loading !== "lazy");
    for (let k = 0; k < 100 && loading(); k++) await sleep(30);
  }

  function tag(): number {
    document.querySelectorAll("style[data-still]").forEach(node => node.remove());
    document.querySelectorAll("[data-q]").forEach(node => node.removeAttribute("data-q"));
    const all = [shown(), ...shown().querySelectorAll("*")];
    all.forEach((el, k) => el.setAttribute("data-q", String(k)));
    return all.length;
  }

  const originOf = (el: Element, pseudo: string | null) =>
    getComputedStyle(el, pseudo).transformOrigin.split(" ").slice(0, 2).map(parseFloat) as [
      number,
      number,
    ];

  function resolved(el: Element, name: string, value: string): string {
    if (/^(transform|translate|rotate|scale)$/.test(name) && !value.includes("var(")) return value;
    const { style } = el as HTMLElement,
      was = style.cssText;
    style.setProperty("transition", "none", "important");
    style.setProperty("animation", "none", "important");
    style.setProperty(name, value, "important");
    const said = getComputedStyle(el).getPropertyValue(name);
    style.cssText = `${was};transition:none!important;animation:none!important`;
    getComputedStyle(el).getPropertyValue(name);
    style.cssText = was;
    return said;
  }

  const MOVES = new Set(["transform", "translate", "rotate", "scale"]),
    immovable = (el: Element, pseudo: string | null): boolean =>
      el instanceof HTMLElement &&
      !pseudo &&
      getComputedStyle(el).display === "inline" &&
      !/^(IMG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED|INPUT|SELECT|TEXTAREA)$/.test(el.tagName);

  function motionOf(a: Any, step: number): Omit<Motion, "q"> {
    const effect = a.effect,
      timing = effect.getTiming(),
      name = String(a.animationName ?? a.transitionProperty ?? a.id ?? "");
    const custom = a.animationName
      ? rules().find(({ rule }) => rule.type === 7 && rule.name === name)?.rule
      : undefined;
    const extra = new Map<number, Record<string, string>>(),
      declared = new Map<number, Set<string>>();
    for (const frame of custom?.cssRules ?? [])
      for (const key of frame.keyText.split(",")) {
        const at = parseFloat(key) / 100;
        declared.set(at, new Set([...(declared.get(at) ?? []), ...frame.style]));
        const own = [...frame.style].filter((p: string) => p.startsWith("--"));
        if (own.length)
          extra.set(
            parseFloat(key) / 100,
            Object.fromEntries(own.map(p => [p, frame.style.getPropertyValue(p).trim()])),
          );
      }
    const shift = !!step && !a.animationName,
      whole = shift && timing.easing !== "linear" ? (timing.easing as string) : null;
    const stood = a.currentTime,
      fixed = immovable(effect.target, effect.pseudoElement),
      measured = (name: string, value: string, offset: number): string => {
        if (!a.transitionProperty || !value.includes("px")) return value;
        a.currentTime = timing.delay + offset * Number(timing.duration);
        return getComputedStyle(effect.target, effect.pseudoElement).getPropertyValue(name);
      };
    const frames = (effect.getKeyframes() as Any[]).map(
      ({ offset: _, computedOffset, easing, composite: __, ...given }) => {
        const props: Record<string, string> = Object.fromEntries(
          Object.entries(given).flatMap(([key, value]) => {
            const name = key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
            return fixed && MOVES.has(name)
              ? []
              : [[name, measured(name, String(value), computedOffset)]];
          }),
        );
        return {
          at: computedOffset as number,
          easing: whole ?? (easing as string),
          props: { ...props, ...extra.get(computedOffset) },
          implied: custom
            ? Object.keys(props).filter(name => !declared.get(computedOffset)?.has(name))
            : [],
        };
      },
    );
    if (a.currentTime !== stood) a.currentTime = stood;
    return {
      pseudo: effect.pseudoElement ?? null,
      step,
      shift,
      name,
      timing: {
        delay: timing.delay + (walk.fresh.get(a) ?? 0),
        duration: Number(timing.duration) || 0,
        iterations: Number.isFinite(timing.iterations) ? timing.iterations : null,
        direction: timing.direction,
        fill: shift ? "backwards" : timing.fill,
        easing: timing.easing,
      },
      frames,
      base: {},
      odd:
        !a.animationName && !step
          ? "脚本放的动效"
          : a.timeline !== document.timeline
            ? "跟着滚动走的动效"
            : (timing.easing !== "linear" && (!shift || frames.length > 2)) ||
                (effect.getKeyframes() as Any[]).some(f => /add|accumulate/.test(f.composite))
              ? "叠加的动效"
              : "",
    };
  }

  function basesOf(motions: readonly Motion[]): Motion[] {
    const css = document.createElement("style");
    css.setAttribute("data-forge", "");
    css.textContent =
      "#stage *,#stage *::before,#stage *::after{animation:none!important;transition:none!important}";
    document.head.append(css);
    const out = motions.map(motion => {
      const cs = getComputedStyle(byNumber(motion.q), motion.pseudo),
        names = new Set(motion.frames.flatMap(f => Object.keys(f.props)));
      return {
        ...motion,
        base: Object.fromEntries([...names].map(n => [n, cs.getPropertyValue(n).trim()])),
      };
    });
    css.remove();
    return out;
  }

  function shiftsOf(el: Element, pseudo: string | null): Shift[] {
    const cs = getComputedStyle(el, pseudo),
      part = (text: string) => listed(text),
      [names, times, easings, waits] = [
        cs.transitionProperty,
        cs.transitionDuration,
        cs.transitionTimingFunction,
        cs.transitionDelay,
      ].map(part);
    return names!.flatMap((property, k) => {
      const duration = times![k % times!.length]!,
        delay = waits![k % waits!.length]!;
      return parseFloat(duration) + parseFloat(delay) > 0
        ? [{ property, duration, easing: easings![k % easings!.length]!, delay }]
        : [];
    });
  }

  function hoversOf(slide: HTMLElement): Hover[] {
    const out = new Map<string, Hover>();
    for (const given of rules()) {
      const { rule } = given;
      if (!rule.selectorText?.includes(":hover") || !applies(given)) continue;
      for (const selector of listed(rule.selectorText)) {
        if (!selector.includes(":hover")) continue;
        const pseudo = /::?(before|after)\b/.exec(selector)?.[1],
          plain = selector.replace(pseudoElement, "").replace(dynamic, "") || "*",
          upTo = selector.slice(0, selector.lastIndexOf(":hover") + 6),
          compound = /^[^\s>+~]*/.exec(selector.slice(upTo.length))![0],
          holder = (upTo + compound).replace(pseudoElement, "").replace(dynamic, "") || "*";
        for (const subject of [slide, ...slide.querySelectorAll("*")]) {
          if (!subject.matches(plain)) continue;
          const trigger =
            subject.closest(holder) ??
            [...slide.querySelectorAll(holder)].find(el => el.parentElement!.contains(subject));
          if (!trigger || !slide.contains(trigger)) continue;
          const own = pseudo ? `::${pseudo}` : null,
            key = `${numbered(trigger)} ${numbered(subject)} ${own}`,
            had: Hover = out.get(key) ?? {
              trigger: numbered(trigger),
              subject: numbered(subject),
              pseudo: own,
              props: {},
              shifts: shiftsOf(subject, own),
            };
          for (const p of [...rule.style] as string[])
            if (p !== "cursor")
              had.props[p] = resolved(subject, p, rule.style.getPropertyValue(p).trim());
          out.set(key, had);
        }
      }
    }
    return [...out.values()].filter(h => Object.keys(h.props).length);
  }

  function localMatrix(cs: CSSStyleDeclaration, w: number, h: number): DOMMatrix {
    const m = new DOMMatrix();
    const length = (text: string | undefined, whole: number) =>
      !text ? 0 : text.endsWith("%") ? (parseFloat(text) / 100) * whole : parseFloat(text);
    if (cs.translate !== "none") {
      const [x, y] = cs.translate.split(" ");
      m.translateSelf(length(x, w), length(y, h));
    }
    if (cs.rotate !== "none") m.rotateSelf(parseFloat(cs.rotate));
    if (cs.scale !== "none") {
      const [x, y] = cs.scale.split(" ").map(Number);
      m.scaleSelf(x!, y ?? x!);
    }
    return cs.transform === "none" ? m : m.multiply(new DOMMatrix(cs.transform));
  }

  function turnedIn(slide: HTMLElement): Turned[] {
    const out: Turned[] = [];
    for (const el of [slide, ...slide.querySelectorAll("*")]) {
      if (el.parentElement?.closest("svg")) continue;
      for (const pseudo of [null, "::before", "::after"]) {
        const cs = getComputedStyle(el, pseudo);
        if (pseudo && (cs.content === "none" || cs.content === "normal")) continue;
        if ([cs.transform, cs.translate, cs.rotate, cs.scale].every(v => v === "none")) continue;
        const [w, h] = [parseFloat(cs.width) || 0, parseFloat(cs.height) || 0],
          box = el as HTMLElement,
          m = localMatrix(
            cs,
            pseudo ? w : box.offsetWidth || w,
            pseudo ? h : box.offsetHeight || h,
          ),
          [x, y] = cs.transformOrigin.split(" ").map(parseFloat);
        out.push({
          q: numbered(el),
          pseudo,
          m: m.is2D ? [m.a, m.b, m.c, m.d, m.e, m.f] : [],
          origin: [x!, y!],
        });
      }
    }
    return out;
  }

  const ink = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  function plainColor(text: string): string {
    ink.clearRect(0, 0, 1, 1);
    ink.fillStyle = "#000";
    ink.fillStyle = text;
    ink.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${a! / 255})`;
  }

  function svgPaint(value: string, alpha: number): SvgPaint {
    if (value === "none") return null;
    const named = /^url\(["']?#([^"')]+)["']?\)/.exec(value);
    if (!named) {
      if (value.startsWith("url")) return "odd";
      const [r, g, b, a = "1"] = plainColor(value).match(/[\d.]+/g)!;
      return Number(a) * alpha > 0
        ? { color: `rgba(${r}, ${g}, ${b}, ${Number(a) * alpha})` }
        : null;
    }
    let node = document.getElementById(named[1]!) as Any;
    if (!node || node.tagName !== "linearGradient" || node.spreadMethod.baseVal > 1) return "odd";
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map(k => {
      const own = node[k].baseVal;
      return own.unitType === 2 ? own.valueInSpecifiedUnits / 100 : own.value;
    });
    const box = node.gradientUnits.baseVal === 2,
      turn = node.gradientTransform.baseVal.consolidate()?.matrix;
    if (!box && [node.x1, node.x2, node.y1, node.y2].some((v: Any) => v.baseVal.unitType === 2))
      return "odd";
    for (let hop = 0; hop < 5 && !node.querySelector("stop"); hop++) {
      const next = document.getElementById(node.href.baseVal.slice(1));
      if (!next) return "odd";
      node = next;
    }
    return {
      from: [x1, y1],
      to: [x2, y2],
      box,
      m: turn ? [turn.a, turn.b, turn.c, turn.d, turn.e, turn.f] : [1, 0, 0, 1, 0, 0],
      stops: [...node.querySelectorAll("stop")].map((stop: Any) => {
        const cs = getComputedStyle(stop);
        return {
          at: stop.offset.baseVal,
          color: plainColor(cs.stopColor),
          alpha: Number(cs.stopOpacity) * alpha,
        };
      }),
    };
  }

  const LOOKS = [
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-dasharray",
    "stroke-dashoffset",
    "opacity",
    "visibility",
    "display",
    "clip-path",
    "clip-rule",
    "mask",
    "filter",
    "stop-color",
    "stop-opacity",
    "mix-blend-mode",
    "vector-effect",
    "paint-order",
    "transform",
    "transform-origin",
    "transform-box",
  ];

  function alone(svg: SVGSVGElement): string {
    const copy = svg.cloneNode(true) as SVGSVGElement,
      box = svg.getBoundingClientRect(),
      olds = [svg, ...svg.querySelectorAll("*")],
      news = [copy, ...copy.querySelectorAll("*")];
    const dressed = (from: Element, to: Element, top: boolean) => {
      const cs = getComputedStyle(from);
      for (const name of LOOKS) {
        const value = cs.getPropertyValue(name);
        if (top && /^(transform|display|opacity|filter|clip-path|mask)/.test(name)) continue;
        if (value) (to as SVGElement).style.setProperty(name, value);
      }
      for (const name of ["class", "data-q", "data-e", "data-t"]) to.removeAttribute(name);
    };
    olds.forEach((from, k) => dressed(from, news[k]!, k === 0));
    copy.querySelectorAll("text, script").forEach(node => node.remove());
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    if (!copy.hasAttribute("viewBox"))
      copy.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    copy.setAttribute("width", String(box.width));
    copy.setAttribute("height", String(box.height));
    const text = () => new XMLSerializer().serializeToString(copy);
    for (let hop = 0; hop < 5; hop++) {
      const missing = [...text().matchAll(/(?:url\(["']?(?:&quot;)?#|href=["']#)([\w-]+)/g)]
        .map(m => m[1]!)
        .filter(id => !copy.querySelector(`#${CSS.escape(id)}`));
      if (!missing.length) break;
      const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
      copy.prepend(defs);
      for (const id of new Set(missing)) {
        const from = document.getElementById(id);
        if (!from) return "";
        const to = from.cloneNode(true) as Element,
          inner = [to, ...to.querySelectorAll("*")];
        [from, ...from.querySelectorAll("*")].forEach((node, k) => dressed(node, inner[k]!, false));
        defs.append(to);
      }
    }
    return text();
  }

  function shapeOf(el: Any): Pick<Drawn, "d" | "round"> | null {
    const v = (name: string) => el[name].baseVal.value as number;
    if (el.tagName === "path") return { d: el.getAttribute("d") ?? "", round: null };
    if (el.tagName === "line")
      return { d: `M${v("x1")} ${v("y1")}L${v("x2")} ${v("y2")}`, round: null };
    if (el.tagName === "polyline" || el.tagName === "polygon") {
      const points = [...el.points].map((p: Any) => `${p.x} ${p.y}`);
      return {
        d: points.length ? `M${points.join("L")}${el.tagName === "polygon" ? "Z" : ""}` : "",
        round: null,
      };
    }
    if (el.tagName === "circle" || el.tagName === "ellipse") {
      const cs = getComputedStyle(el),
        [cx, cy] = [v("cx"), v("cy")],
        [rx, ry] =
          el.tagName === "circle"
            ? [
                parseFloat(cs.getPropertyValue("r")) || v("r"),
                parseFloat(cs.getPropertyValue("r")) || v("r"),
              ]
            : [v("rx"), v("ry")];
      return {
        d: `M${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}Z`,
        round: [cx, cy, rx, ry],
      };
    }
    if (el.tagName === "rect") {
      const [x, y, w, h] = [v("x"), v("y"), v("width"), v("height")],
        given = [v("rx"), v("ry")] as const,
        rx = Math.min(given[0] || given[1], w / 2),
        ry = Math.min(given[1] || given[0], h / 2);
      return {
        d: rx
          ? `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
          : `M${x} ${y}H${x + w}V${y + h}H${x}Z`,
        round: null,
      };
    }
    return null;
  }

  function drawingOf(svg: SVGSVGElement): Drawing {
    const parts: Drawn[] = [];
    let odd = "";
    for (const el of svg.querySelectorAll("*") as Any) {
      if (el.closest(UNDRAWN)) continue;
      if (
        /^(g|a|text|tspan|textPath|title|desc|metadata|style|script|animate.*|set)$/.test(
          el.tagName,
        )
      ) {
        if (/^(animate|set|textPath)/.test(el.tagName)) odd ||= el.tagName;
        const cs = getComputedStyle(el);
        if (cs.clipPath !== "none" || cs.maskImage !== "none" || cs.filter !== "none")
          odd ||= "clip";
        continue;
      }
      const cs = getComputedStyle(el),
        shape = shapeOf(el);
      if (cs.visibility === "hidden" || !el.checkVisibility()) continue;
      if (!shape) {
        odd ||= el.tagName;
        continue;
      }
      const m = el.getScreenCTM()!;
      let opacity = 1;
      for (let up: Any = el; up && up !== svg; up = up.parentElement)
        opacity *= Number(getComputedStyle(up).opacity);
      const strokeWidth = parseFloat(cs.strokeWidth) || 0,
        joined = cs.markerStart + cs.markerMid + cs.markerEnd;
      const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1,
        still = cs.vectorEffect === "non-scaling-stroke",
        whole = el.pathLength?.baseVal ?? 0,
        unit = (whole ? el.getTotalLength() / whole : 1) * (still ? 1 : scale);
      parts.push({
        q: numbered(el),
        tag: el.tagName,
        ...shape,
        m: [m.a, m.b, m.c, m.d, m.e, m.f],
        opacity,
        fill: svgPaint(cs.fill, Number(cs.fillOpacity)),
        stroke: strokeWidth ? svgPaint(cs.stroke, Number(cs.strokeOpacity)) : null,
        width: strokeWidth * (still ? 1 : scale),
        dash:
          cs.strokeDasharray === "none"
            ? []
            : cs.strokeDasharray.split(/[\s,]+/).map(v => parseFloat(v) * unit),
        offset: (parseFloat(cs.strokeDashoffset) || 0) * unit,
        unit,
        cap: cs.strokeLinecap,
        odd:
          joined !== "nonenonenone"
            ? "marker"
            : cs.clipPath !== "none" || cs.maskImage !== "none" || cs.filter !== "none"
              ? "clip"
              : cs.fillRule === "evenodd" && (shape.d.match(/[Mm]/g) ?? []).length > 1
                ? "evenodd"
                : "",
      });
    }
    return { q: numbered(svg), parts, odd, file: alone(svg) };
  }

  function touchedIn(slide: HTMLElement, source: string): number[] {
    const was = new DOMParser().parseFromString(source, "text/html"),
      own = (el: Element) =>
        [...el.attributes]
          .filter(a => !["data-q", "class"].includes(a.name))
          .map(a => `${a.name}=${a.value}`)
          .sort()
          .join("|"),
      classes = (el: Element) =>
        [...el.classList]
          .filter(c => c !== "on")
          .sort()
          .join(" "),
      said = (el: Element) =>
        [...el.childNodes]
          .map(n => (n.nodeType === 3 ? n.textContent!.trim() : n.nodeName))
          .join("|");
    const dressed = (old: Element, el: Element) =>
        own(old) !== own(el) || classes(old) !== classes(el),
      told = new Set(walk.tallies.map(({ el }) => el)),
      stepped = (el: Element) =>
        walk.stands.length
          ? walk.stands.length > 1 &&
            (stepOf(el) !== null || new Set(walk.marks.map(marks => marks.get(el))).size > 1)
          : !el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const heard = W.oldHeard as Set<Element>,
      out: number[] = [];
    for (const el of slide.querySelectorAll("*")) {
      if (el.tagName === "SCRIPT") continue;
      if (
        el.tagName === "CANVAS" ||
        heard.has(el) ||
        [...el.attributes].some(a => a.name.startsWith("on"))
      ) {
        out.push(numbered(el));
        continue;
      }
      const key = el.getAttribute("data-e");
      if (key === null) continue;
      const old = was.querySelector(`[data-e="${key}"]`);
      if (!old || said(old) !== said(el) ? !told.has(el) : dressed(old, el) && !stepped(el))
        out.push(numbered(el));
    }
    return out;
  }

  function chartOf(el: Element): ChartLook | null {
    if (!el.hasAttribute("data-chart")) return null;
    const cs = getComputedStyle(el),
      drawn = el.querySelector(".ch") ?? el,
      own = getComputedStyle(drawn),
      color = (name: string) => plainColor(cs.getPropertyValue(name).trim() || "#888"),
      wide = (selector: string) =>
        drawn.querySelector(selector)?.getBoundingClientRect().width ?? 0,
      tall = (selector: string) =>
        drawn.querySelector(selector)?.getBoundingClientRect().height ?? 0,
      across = !!drawn.classList.contains("ch-hbar"),
      size = across ? tall : wide,
      bar = size(".ch-bar");
    return {
      colors: [1, 2, 3, 4, 5, 6].map(k => color(`--chart-${k}`)),
      mute: color("--chart-mute"),
      axis: color("--chart-axis"),
      color: plainColor(own.color),
      family: own.fontFamily,
      label: parseFloat(cs.getPropertyValue("--chart-label-size")) || parseFloat(own.fontSize),
      value: parseFloat(cs.getPropertyValue("--chart-value-size")) || parseFloat(own.fontSize),
      gap: bar
        ? Math.max(0, Math.min(500, Math.round(((size(".ch-cat") - size(".ch-cols")) / bar) * 100)))
        : null,
      plot: null,
    };
  }

  const touchedBy = (slide: HTMLElement, source: string): number[] =>
    /<script\b/i.test(source) || /\son[a-z]+\s*=/i.test(source) || slide.querySelector("canvas")
      ? touchedIn(slide, source)
      : [];

  function began(): Timing[] {
    const all = moving().filter(a => !walk.known.has(a));
    walk.runs.push(...all.map(a => ({ el: a.effect.target, motion: motionOf(a, walk.at) })));
    return walk.runs
      .filter(({ motion }) => motion.step === walk.at)
      .map(({ motion }) => motion.timing);
  }

  function begin(source: string): Begun {
    Object.assign(walk, { stands: [], marks: [], views: [], runs: [], tallies: [] });
    tag();
    return { timings: began(), running: touchedBy(shown(), source).length > 0 };
  }

  function describe(source: string, asked: { colors: string[]; fonts: string[] }): Described {
    const slide = shown(),
      root = getComputedStyle(slide),
      all = [slide, ...slide.querySelectorAll("*")];
    const motions = basesOf(
        walk.runs
          .filter(({ el }) => slide.contains(el))
          .map(({ el, motion }) => ({ q: numbered(el), ...motion })),
      ),
      hovers = hoversOf(slide),
      touched = touchedBy(slide, source),
      tallies = walk.tallies.flatMap(({ el, ...tally }) =>
        slide.contains(el) ? [{ q: numbered(el), ...tally }] : [],
      );
    const ascents: Record<string, FontLook> = {};
    for (const el of all)
      for (const pseudo of [null, "::before", "::after"]) {
        const cs = getComputedStyle(el, pseudo),
          key = `${cs.fontFamily}|${cs.fontWeight}|${cs.fontStyle}`;
        if (ascents[key]) continue;
        ink.font = `${cs.fontStyle} ${cs.fontWeight} 100px ${cs.fontFamily}`;
        const m = ink.measureText("A"),
          dot = ink.measureText("•");
        ascents[key] = [
          m.fontBoundingBoxAscent / 100,
          m.fontBoundingBoxDescent / 100,
          (dot.actualBoundingBoxRight - dot.actualBoundingBoxLeft) / 200,
        ];
      }
    const natural = (el: Element): [number, number] | null =>
      el instanceof HTMLImageElement
        ? [el.naturalWidth, el.naturalHeight]
        : el instanceof HTMLVideoElement
          ? [el.videoWidth, el.videoHeight]
          : null;
    return {
      elems: all.map(el => ({
        q: numbered(el),
        e: el.getAttribute("data-e"),
        up: el === slide ? -1 : numbered(el.parentElement!),
        step: stepOf(el),
        tag: el.tagName.toLowerCase(),
        cls: [...el.classList],
        attrs: {
          ...Object.fromEntries([...el.attributes].map(a => [a.name, a.value])),
          ...(el instanceof HTMLImageElement ? { src: el.currentSrc || el.src } : {}),
        },
        natural: natural(el),
        written: el.getAttribute("src"),
        chart: chartOf(el),
      })),
      motions,
      middles: middlesOf(slide),
      tallies,
      passing: passingIn(),
      hidden: hiddenIn(slide),
      unread: sheets()
        .filter(sheet => !readable(sheet))
        .map(({ href }) => href ?? ""),
      hovers,
      touched,
      turned: [],
      drawings: [],
      rests: {},
      colors: Object.fromEntries(
        asked.colors.map(n => [n, plainColor(root.getPropertyValue(n).trim() || "transparent")]),
      ),
      fonts: Object.fromEntries(asked.fonts.map(n => [n, root.getPropertyValue(n)])),
      faces: rules().flatMap(({ rule }) =>
        rule.type === 5
          ? [
              {
                family: rule.style.getPropertyValue("font-family").replace(/^["']|["']$/g, ""),
                weight: rule.style.getPropertyValue("font-weight") || "400",
                style: rule.style.getPropertyValue("font-style") || "normal",
                src: rule.style.getPropertyValue("src"),
              },
            ]
          : [],
      ),
      ascents,
    };
  }

  function restOf({ q, pseudo, props }: Asking): Rest {
    const el = byNumber(q) as Element,
      cs = getComputedStyle(el, pseudo),
      svg = el.closest("svg");
    return {
      style: Object.fromEntries(props.map(p => [p, cs.getPropertyValue(p).trim()])),
      origin: originOf(el, pseudo),
      inner: svg && svg !== el ? innerOf(el as Any, cs) : null,
    };
  }

  function innerOf(el: Any, cs: CSSStyleDeclaration): NonNullable<Rest["inner"]> {
    const { a, b, c, d, e, f } = el.parentElement.getScreenCTM(),
      { x, y, width, height } = el.getBBox();
    return {
      m: [a, b, c, d, e, f],
      box:
        cs.getPropertyValue("transform-box") === "fill-box"
          ? [x, y, width, height]
          : [0, 0, width, height],
    };
  }

  async function neutral(
    asked: Asking[],
  ): Promise<Pick<Described, "turned" | "drawings" | "rests">> {
    await rest();
    const slide = shown(),
      rests = Object.fromEntries(asked.map(one => [`${one.q}${one.pseudo ?? ""}`, restOf(one)])),
      css = document.createElement("style");
    css.setAttribute("data-forge", "");
    css.setAttribute("data-still", "");
    css.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.append(css);
    const turned = turnedIn(slide);
    css.textContent += turned
      .map(
        ({ q, pseudo }) =>
          `#stage [data-q="${q}"]${pseudo ?? ""}{transform:matrix(1,0,0,1,0,0)!important;translate:none!important;rotate:none!important;scale:none!important}`,
      )
      .join("\n");
    await drawn();
    const outer = [...slide.querySelectorAll("svg")].filter(
      svg => !svg.parentElement!.closest("svg"),
    );
    return { turned, rests, drawings: outer.map(svg => drawingOf(svg as SVGSVGElement)) };
  }

  const animatedOn = (el: Element, all: ReturnType<typeof rules>): Set<string> => {
    const names = listed(getComputedStyle(el).animationName);
    return new Set(
      all.flatMap(({ rule }) =>
        rule.type === 7 && names.includes(rule.name)
          ? [...rule.cssRules].flatMap((frame: Any) => [...frame.style] as string[])
          : [],
      ),
    );
  };

  function cut({ roots, without, hidden, only, scripts }: Cutting): Cut {
    const slide = shown(),
      root = new Map(roots.map(one => [byNumber(one.q), one] as const)),
      chain = new Set<Element>();
    for (const el of root.keys())
      for (let up = el.parentElement; up && up.id !== "stage"; up = up.parentElement) chain.add(up);
    const all = rules(),
      ordered = all.some(({ rule }) =>
        /:(nth|first|last|only)-|[+~]/.test(rule.selectorText ?? ""),
      );
    const kept: Element[] = [];
    const clean = (copy: Element) => {
      for (const el of [copy, ...copy.querySelectorAll("*")])
        for (const name of ["data-q", "data-e", "data-t", "data-page", "data-ppt", "data-live"])
          el.removeAttribute(name);
      return copy;
    };
    const above = (el: Element): { filter: string; opacity: number } => {
      const up = el.parentElement;
      if (!up || !slide.contains(up)) return { filter: "", opacity: 1 };
      const cs = getComputedStyle(up),
        over = above(up),
        own = cs.filter === "none" ? "" : cs.filter;
      return {
        filter: [own, over.filter].filter(Boolean).join(" "),
        opacity: Number(cs.opacity) * over.opacity,
      };
    };
    const place = (el: Element): Node | null => {
      const one = root.get(el as HTMLElement);
      if (one) {
        const copy = el.cloneNode(!one.shell) as HTMLElement;
        kept.push(el, ...(one.shell ? [] : el.querySelectorAll("*")));
        for (const selector of without) copy.querySelectorAll(selector).forEach(n => n.remove());
        const copied = (q: number): HTMLElement | null =>
          numbered(el) === q ? copy : copy.querySelector(`[data-q="${q}"]`);
        if (only !== null) {
          const kid = byNumber(only);
          for (const one of [el, ...el.querySelectorAll("*")]) {
            const sight =
              kid.contains(one) && getComputedStyle(one).visibility === "visible"
                ? "visible"
                : "hidden";
            copied(numbered(one))?.style.setProperty("visibility", sight, "important");
          }
        }
        for (const q of hidden)
          for (const el of [byNumber(q), ...byNumber(q).querySelectorAll("*")])
            copied(numbered(el))?.style.setProperty("visibility", "hidden", "important");
        if (!scripts) copy.querySelectorAll("script").forEach(n => n.remove());
        const [x, y, w, h] = one.at,
          stirred = animatedOn(el, all),
          set = (name: string, value: string) =>
            copy.style.setProperty(name, value, stirred.has(name) ? "" : "important");
        set("position", "absolute");
        set("left", `${x}px`);
        set("top", `${y}px`);
        set("right", "auto");
        set("bottom", "auto");
        set("width", `${w}px`);
        set("height", `${h}px`);
        set("margin", "0");
        set("box-sizing", "border-box");
        for (const name of ["min-width", "min-height"]) set(name, "0");
        for (const name of ["max-width", "max-height"]) if (!stirred.has(name)) set(name, "none");
        if (one.shell) {
          const now = getComputedStyle(el);
          for (const name of stirred) copy.style.setProperty(name, now.getPropertyValue(name));
          for (const name of ["animation", "transition"]) set(name, "none");
        }
        const over = above(el);
        if (over.filter)
          set("filter", `${getComputedStyle(el).filter} ${over.filter}`.replace(/^none /, ""));
        if (over.opacity < 1)
          set("opacity", String(Number(getComputedStyle(el).opacity) * over.opacity));
        const shape = getComputedStyle(el).display;
        if (shape.startsWith("inline"))
          set("display", shape === "inline" ? "block" : shape.slice(7));
        return copy;
      }
      if (chain.has(el)) {
        const copy = el.cloneNode(false) as HTMLElement;
        kept.push(el);
        copy.style.setProperty("display", "contents", "important");
        for (const kid of el.children) {
          const placed = place(kid);
          if (placed) copy.append(placed);
        }
        return copy;
      }
      if (!ordered || /^(SCRIPT|STYLE)$/.test(el.tagName)) return null;
      const copy = document.createElement(el.tagName);
      copy.setAttribute("class", el.getAttribute("class") ?? "");
      copy.hidden = true;
      copy.style.setProperty("display", "none", "important");
      return copy;
    };
    const stage = document.createElement("div");
    stage.id = "stage";
    stage.style.setProperty("display", "contents", "important");
    const placed = clean(place(slide) as Element);
    placed.classList.add("on");
    stage.append(placed);
    const walker = document.createTreeWalker(stage, NodeFilter.SHOW_COMMENT),
      notes: Node[] = [];
    while (walker.nextNode()) notes.push(walker.currentNode);
    notes.forEach(n => (n as ChildNode).remove());
    if (scripts && !root.has(slide))
      for (const script of slide.querySelectorAll("script"))
        if (![...root.keys()].some(el => el.contains(script))) stage.append(script.cloneNode(true));

    const on = new Set(kept),
      hits = (selector: string) => {
        const bare = selector.replace(pseudoElement, "").replace(dynamic, "").trim() || "*";
        try {
          return [slide, ...document.querySelectorAll(bare)].some(
            el => on.has(el) && el.matches(bare),
          );
        } catch {
          return false;
        }
      };
    const wraps = (text: string, wrap: string[]) =>
        wrap.reduceRight((inner, w) => `${w}{${inner}}`, text),
      picked: string[] = [],
      vars: { text: (used: Set<string>) => string }[] = [],
      moves = new Map<string, string>(),
      props = new Map<string, string>(),
      faces = new Map<string, string[]>();
    for (const { rule, wrap } of all) {
      if (rule.type === 7) moves.set(rule.name, rule.cssText);
      else if (rule.selectorText === undefined) {
        const face = rule.type === 5;
        if (face) {
          const family = rule.style.getPropertyValue("font-family").replace(/^["']|["']$/g, "");
          if (!/url\(["']?data:/.test(rule.cssText))
            faces.set(family, [...(faces.get(family) ?? []), rule.cssText]);
        } else if (rule.cssText.startsWith("@property")) props.set(rule.name, rule.cssText);
      } else {
        const tops = listed(rule.selectorText).filter(s => /^(:root|html|body)$/.test(s));
        if (tops.length) {
          const names = [...rule.style] as string[];
          vars.push({
            text: used => {
              const own = names.filter(n => used.has(n));
              return own.length
                ? wraps(
                    `${tops.join(",")}{${own.map(n => `${n}:${rule.style.getPropertyValue(n)}`).join(";")}}`,
                    wrap,
                  )
                : "";
            },
          });
        } else if (listed(rule.selectorText).some(hits)) picked.push(wraps(rule.cssText, wrap));
      }
    }
    const body = stage.outerHTML,
      used = new Set<string>();
    let said = picked.join("\n") + body;
    const animated = [...moves].filter(([name]) =>
      new RegExp(`(^|[^\\w-])${CSS.escape(name)}([^\\w-]|$)`).test(said),
    );
    said += animated.map(([, text]) => text).join("\n");
    for (let before = -1; before !== used.size;) {
      before = used.size;
      for (const [name] of said.matchAll(/--[\w-]+/g)) used.add(name);
      for (const { text } of vars) said += text(used);
    }
    const outer = getComputedStyle(document.getElementById("stage")!),
      handed = [
        "color",
        "font-family",
        "font-weight",
        "font-style",
        "line-height",
        "letter-spacing",
        "text-align",
        "text-rendering",
        "font-kerning",
        "font-feature-settings",
        "font-variant-numeric",
        "white-space",
        "word-break",
        "overflow-wrap",
        "line-break",
        "text-spacing-trim",
      ].map(name => `${name}:${outer.getPropertyValue(name)}`),
      rootSize = getComputedStyle(document.documentElement).fontSize;
    const families = [...new Set(kept.flatMap(el => listed(getComputedStyle(el).fontFamily)))].map(
      f => f.replace(/^["']|["']$/g, ""),
    );
    return {
      html: body,
      css: [
        ...families.flatMap(f => faces.get(f) ?? []),
        ...[...props].filter(([name]) => used.has(name)).map(([, text]) => text),
        ...vars.map(({ text }) => text(used)).filter(Boolean),
        `html{font-size:${rootSize}}#stage{font-size:${outer.fontSize};${handed.join(";")}}`,
        ...picked,
        ...animated.map(([, text]) => text),
      ].join("\n"),
      families,
    };
  }

  function lines(): LineAt[] {
    const out: LineAt[] = [];
    for (const block of shown().querySelectorAll<HTMLElement>(".b[data-id]")) {
      if (block.dataset.kind === "group" || block.dataset.kind === "chart") continue;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const rows: (LineAt & { cell: Element | null })[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode,
          holder = node.parentElement!,
          cell = holder.closest("td");
        if (
          holder.closest(".b") !== block ||
          holder.closest("svg,.bu") ||
          !node.textContent!.trim()
        )
          continue;
        const range = document.createRange(),
          text = node.textContent!;
        for (let from = 0; from < text.length;) {
          range.setStart(node, from);
          range.setEnd(node, from + 1);
          let r = range.getBoundingClientRect(),
            to = from + 1;
          const top = r.top;
          for (; to < text.length; to++) {
            range.setEnd(node, to + 1);
            const more = range.getClientRects(),
              last = more[more.length - 1];
            if (last?.width && Math.abs(last.top - top) > 2) break;
            r = range.getBoundingClientRect();
          }
          const said = text.slice(from, to);
          if (said.trim() && r.width) {
            const row = rows.find(
              l =>
                l.cell === cell &&
                Math.abs(l.y + l.h / 2 - (r.top + r.height / 2)) < Math.max(l.h, r.height) / 3,
            );
            if (row) {
              const right = Math.max(row.x + row.w, r.right),
                bottom = Math.max(row.y + row.h, r.bottom);
              row.x = Math.min(row.x, r.left);
              row.y = Math.min(row.y, r.top);
              row.w = right - row.x;
              row.h = bottom - row.y;
              row.text += said;
            } else
              rows.push({
                cell,
                id: block.dataset.id!,
                x: r.left,
                y: r.top,
                w: r.width,
                h: r.height,
                text: said,
              });
          }
          from = to;
        }
      }
      out.push(...rows.map(({ cell: _, ...row }) => row));
    }
    return out;
  }

  const plain = (text: string) => text.replace(/\s+/g, "");
  const spokenAs = (el: Element, kind: string): string => {
    const { content, visibility, display } = el.ownerDocument.defaultView!.getComputedStyle(
      el,
      kind,
    );
    return visibility === "hidden" || display === "none"
      ? ""
      : [...content.replace(ADDRESS, "").matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]!).join("");
  };
  const spokenBy = (el: Element): string => spokenAs(el, "::before") + spokenAs(el, "::after");

  const seenText = (top: Element, without: readonly Element[] = []): string => {
    const view = top.ownerDocument.defaultView!,
      walker = top.ownerDocument.createTreeWalker(
        top,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      ),
      out: string[] = [];
    for (let node: Node | null = top; node; node = walker.nextNode()) {
      const text = node.nodeType === 3,
        holder = text ? node.parentElement! : (node as Element);
      if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(holder.tagName) || !holder.checkVisibility()) continue;
      if (without.some(el => el.contains(holder))) continue;
      if (!text) out.push(spokenBy(holder));
      else if (view.getComputedStyle(holder).visibility !== "hidden") out.push(node.textContent!);
    }
    return plain(out.join(""));
  };

  function said(): { page: string[]; webs: Record<string, string> } {
    return {
      page: [...shown().querySelectorAll(".p")].map(p =>
        seenText(p, [...p.querySelectorAll(".bu")]),
      ),
      webs: Object.fromEntries(
        [...shown().querySelectorAll<HTMLElement>(".fz-web")].map(host => [
          (host.closest(".b") as HTMLElement).dataset.id!,
          seenText((host.shadowRoot!.querySelector("iframe") as Any).contentDocument.body),
        ]),
      ),
    };
  }

  function spots(numbers: number[]): Record<string, [number, number]> {
    return Object.fromEntries(
      numbers.flatMap(q => {
        const el = byNumber(q),
          { left, top, width, height } = el.getBoundingClientRect();
        for (const [a, b] of [
          [0.5, 0.5],
          [0.5, 0.1],
          [0.1, 0.5],
          [0.9, 0.9],
        ] as const) {
          const [x, y] = [left + width * a, top + height * b];
          if (el.contains(document.elementFromPoint(x, y))) return [[q, [x, y]] as const];
        }
        return [];
      }),
    );
  }

  const vars = (names: string[]): Record<string, string> => {
    const root = getComputedStyle(document.documentElement);
    return Object.fromEntries(names.map(name => [name, root.getPropertyValue(name).trim()]));
  };

  const textIn = (q: number, without: number[] = []): string =>
    seenText(byNumber(q), without.map(byNumber));
  const spokenIn = (q: number): string => plain(spokenBy(byNumber(q)));

  const joined = (all: Element[]): [number, number, number, number] | null => {
    const boxes = all.map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
    if (!boxes.length) return null;
    const [x, y] = [Math.min(...boxes.map(r => r.left)), Math.min(...boxes.map(r => r.top))];
    return [
      x,
      y,
      Math.max(...boxes.map(r => r.right)) - x,
      Math.max(...boxes.map(r => r.bottom)) - y,
    ];
  };

  const oldPlot = (q: number) =>
    joined([...byNumber(q).querySelectorAll(".ch-bar,.ch-pie svg path,.ch-area polyline")]);

  function plots(): Record<string, [number, number, number, number]> {
    const marker = (el: Element) =>
      el.tagName === "rect" &&
      Math.abs(Number(el.getAttribute("width")) - Number(el.getAttribute("height"))) < 0.01 &&
      Number(el.getAttribute("width")) < 14;
    return Object.fromEntries(
      [...shown().querySelectorAll<HTMLElement>('.b[data-kind="chart"]')].flatMap(block => {
        const box = joined(
          [...block.querySelectorAll("svg.g rect,svg.g path,svg.g polyline")].filter(
            el => !el.closest("defs") && !marker(el),
          ),
        );
        return box ? [[block.dataset.id!, box] as const] : [];
      }),
    );
  }

  W.forgeOld = {
    spots,
    spokenIn,
    oldPlot,
    plots,
    said,
    vars,
    textIn,
    show,
    begin,
    press,
    began,
    stand,
    upTo,
    at,
    rest,
    tag,
    describe,
    neutral,
    cut,
    lines,
  };
}

function forgeOldEarly(): void {
  const W = globalThis as Any;
  const heard = new Set<EventTarget>(),
    listen = EventTarget.prototype.addEventListener;
  W.oldHeard = heard;
  const due = new Map<unknown, { made: number; at: number }>(),
    { setTimeout: later, setInterval: every, clearTimeout: stop, clearInterval: end } = W;
  const noted = (id: unknown, ms: unknown) => {
    const made = performance.now();
    due.set(id, { made, at: made + (Number(ms) || 0) });
    return id;
  };
  W.setTimeout = (job: Any, ms?: number, ...given: Any) => {
    const id = later.call(
      W,
      typeof job === "function"
        ? (...said: Any) => {
            due.delete(id);
            job(...said);
          }
        : job,
      ms,
      ...given,
    );
    return noted(id, ms);
  };
  W.setInterval = (job: Any, ms?: number, ...given: Any) =>
    noted(every.call(W, job, ms, ...given), ms);
  W.clearTimeout = (id: unknown) => (due.delete(id), stop.call(W, id));
  W.clearInterval = (id: unknown) => (due.delete(id), end.call(W, id));
  W.oldClock = {
    later: later.bind(W),
    waits: (since: number) =>
      [...due.values()].some(({ made, at }) => made >= since && at < performance.now() + 3000),
  };
  EventTarget.prototype.addEventListener = function (...given: Any) {
    if (this instanceof Element) heard.add(this);
    return listen.apply(this, given);
  };
  const set = Element.prototype.setAttribute;
  HTMLIFrameElement.prototype.setAttribute = function (name: string, value: string) {
    if (name !== "sandbox") set.call(this, name, value);
  };
  listen.call(document, "DOMContentLoaded", () => {
    const css = document.createElement("style");
    css.setAttribute("data-forge", "");
    css.textContent =
      "*{-webkit-font-smoothing:antialiased!important}html{background:transparent!important}";
    document.documentElement.append(css);
  });
}

export const EARLY = `(${forgeOldEarly.toString()})();`;
export const IN_PAGE = `(${forgeOld.toString()})();`;
