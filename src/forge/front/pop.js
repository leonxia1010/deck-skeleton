import { el } from "./dom.js";
import { tools } from "./text.js";

export var warnEl = el("div");
warnEl.id = "ed-warn";
export function near(node, rect, below) {
  node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + "px";
  var top = below ? rect.bottom + 8 : rect.top - node.offsetHeight - 8;
  if (top < 8) top = rect.bottom + 8;
  node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + "px";
}
export function mountPop() {
  [tools, warnEl].forEach(function (n) {
    document.body.appendChild(n);
  });
  document.addEventListener("mousedown", function (e) {
    if (!warnEl.contains(e.target)) warnEl.classList.remove("open");
  });
}
