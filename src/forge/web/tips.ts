export function forgeTips(): void {
  const WAIT = 350,
    WARM = 400,
    GAP = 8,
    EDGE = 6;
  const tip = document.createElement("div");
  let owner: HTMLElement | null = null,
    spent: HTMLElement | null = null,
    timer = 0,
    closed = -Infinity;
  function place(target: HTMLElement): void {
    const at = target.getBoundingClientRect(),
      { width, height } = tip.getBoundingClientRect(),
      menu = target.closest(".fe-menu")?.getBoundingClientRect();
    if (menu) {
      const beside = menu.right + GAP;
      tip.style.left = `${Math.max(beside + width + EDGE <= innerWidth ? beside : menu.left - GAP - width, EDGE)}px`;
      tip.style.top = `${Math.max(Math.min(at.top, innerHeight - height - EDGE), EDGE)}px`;
      return;
    }
    const below = at.bottom + GAP,
      top = below + height + EDGE <= innerHeight ? below : at.top - GAP - height;
    const left = Math.min(
      Math.max(at.left + at.width / 2 - width / 2, EDGE),
      innerWidth - width - EDGE,
    );
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(top, EDGE)}px`;
  }
  function show(): void {
    if (!owner?.isConnected) return drop();
    tip.textContent = owner.dataset.tip!;
    tip.hidden = false;
    place(owner);
  }
  function drop(): void {
    clearTimeout(timer);
    if (owner) {
      if (!owner.title) owner.title = owner.dataset.tip!;
      delete owner.dataset.tip;
      owner = null;
    }
    if (!tip.hidden) closed = performance.now();
    tip.hidden = true;
  }
  function aim(target: HTMLElement | null): void {
    if (target !== spent) spent = null;
    if (target === owner) return;
    drop();
    if (!target || target === spent || !target.title) return;
    owner = target;
    target.dataset.tip = target.title;
    if (!target.hasAttribute("aria-label")) target.setAttribute("aria-label", target.title);
    target.removeAttribute("title");
    timer = window.setTimeout(show, performance.now() - closed < WARM ? 0 : WAIT);
  }
  const described = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>("[title], [data-tip]") : null;
  function press(): void {
    spent = owner;
    drop();
  }

  tip.id = "fe-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.append(tip);
  document.addEventListener(
    "pointerover",
    e => e.pointerType !== "touch" && aim(described(e.target)),
  );
  document.addEventListener("pointerdown", press, true);
  document.addEventListener("keydown", press, true);
  document.addEventListener("wheel", drop, { capture: true, passive: true });
  document.addEventListener(
    "focusin",
    e => (e.target as Element).matches(":focus-visible") && aim(described(e.target)),
  );
  document.addEventListener("focusout", drop);
  document.documentElement.addEventListener("pointerleave", drop);
  addEventListener("blur", drop);
}
