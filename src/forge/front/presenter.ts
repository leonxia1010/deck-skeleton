import { el, t } from "./dom.js";
import * as host from "./host.ts";

export function mountPresenter(): void {
  host.whenReady(() => {
    const seat = el("div", "fe-pv-seat"),
      at = el("p", "pv-label fe-pv-at");
    const [w, h] = host.deck.size;
    document.documentElement.style.setProperty("--fe-ratio", `${w / h}`);
    document.getElementById("pv")!.prepend(at, seat);
    const count = () => {
      const { index, lang, el: page } = host.current(),
        all = host.list(lang).length,
        left = page.querySelectorAll(".fz-wait").length;
      at.textContent = t(
        `第 ${index + 1} 页，共 ${all} 页${left ? `，还有 ${left} 样没出来` : ""}`,
        `Slide ${index + 1} of ${all}${left ? `, ${left} still to appear` : ""}`,
      );
    };
    host.hang({
      viewport: () => {
        const { left, top, width, height } = seat.getBoundingClientRect();
        return { x: left, y: top, w: width, h: height };
      },
    });
    for (const news of ["deck:show", "deck:step", "deck:version"])
      document.addEventListener(news, () => setTimeout(count));
    count();
    dispatchEvent(new Event("resize"));
  });
}
