export type Overflow = {
  n: number;
  page: string;
  id: string;
  taller: number;
  wider: number;
  table: boolean;
};

function measure(lang: string, scale: number): Overflow[] {
  const SLACK = 1;
  const HANG = /[\s，。、；：！？）」』”’,.]/;
  const stage = document.getElementById("stage")!;
  stage.style.transform = "none";
  stage.querySelectorAll<HTMLElement>(".b, .tb").forEach(node => (node.style.transform = "none"));
  const slides = Array.from(stage.querySelectorAll<HTMLElement>(`.slide[lang="${lang}"]`));
  slides.forEach(s => s.classList.remove("on"));
  const out: Overflow[] = [];
  slides.forEach((slide, k) => {
    slide.classList.add("on");
    slide.querySelectorAll<HTMLElement>(".tb").forEach(box => {
      const block = box.closest<HTMLElement>("[data-id]");
      if (!block || !box.textContent!.trim()) return;
      const style = getComputedStyle(box),
        r = box.getBoundingClientRect();
      const inner = {
        top: r.top + parseFloat(style.paddingTop),
        bottom: r.bottom - parseFloat(style.paddingBottom),
        left: r.left + parseFloat(style.paddingLeft),
        right: r.right - parseFloat(style.paddingRight),
      };
      let top = Infinity,
        bottom = -Infinity,
        left = Infinity,
        right = -Infinity;
      box.querySelectorAll<HTMLElement>(".p").forEach(p => {
        const pr = p.getBoundingClientRect();
        top = Math.min(top, pr.top);
        bottom = Math.max(bottom, pr.bottom);
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (
          let node = walker.nextNode() as Text | null;
          node;
          node = walker.nextNode() as Text | null
        ) {
          for (let i = 0; i < node.data.length; i++) {
            if (HANG.test(node.data[i]!)) continue;
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const t = range.getBoundingClientRect();
            if (t.width < 0.5) continue;
            left = Math.min(left, t.left);
            right = Math.max(right, t.right);
          }
        }
      });
      if (top === Infinity) return;
      const taller = (Math.max(0, bottom - inner.bottom) + Math.max(0, inner.top - top)) / scale;
      const wider =
        left === Infinity
          ? 0
          : (Math.max(0, right - inner.right) + Math.max(0, inner.left - left)) / scale;
      if (taller > SLACK || wider > SLACK)
        out.push({
          n: k + 1,
          page: slide.getAttribute("data-page") ?? String(k + 1),
          id: block.getAttribute("data-id")!,
          taller,
          wider,
          table: false,
        });
    });
    slide.querySelectorAll<HTMLElement>("table.t").forEach(table => {
      const block = table.closest<HTMLElement>("[data-id]");
      if (!block) return;
      const taller = (table.offsetHeight - block.offsetHeight) / scale;
      if (taller > SLACK)
        out.push({
          n: k + 1,
          page: slide.getAttribute("data-page") ?? String(k + 1),
          id: block.getAttribute("data-id")!,
          taller,
          wider: 0,
          table: true,
        });
    });
    slide.classList.remove("on");
  });
  return out;
}

export const overflowScript = (lang: string, scale: number) =>
  `(${measure.toString()})(${JSON.stringify(lang)}, ${scale})`;

export function overflowText(o: Overflow): string {
  const pt = (v: number) => `${Math.round(v * 2) / 2} pt`;
  if (o.table) return `块 ${o.id} 的表格被字撑高，比框高 ${pt(o.taller)}`;
  const parts = [
    o.taller > 1 ? `比框高 ${pt(o.taller)}` : "",
    o.wider > 1 ? `比框宽 ${pt(o.wider)}` : "",
  ].filter(Boolean);
  return `块 ${o.id} 的字超出自己的框：${parts.join("，")}`;
}
