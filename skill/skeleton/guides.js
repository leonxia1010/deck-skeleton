(function () {
  "use strict";
  var D = window.DECK,
    layer = document.createElement("div");
  layer.id = "guides";

  function line(name, text) {
    var el = document.createElement("i");
    el.className = name;
    if (text) el.appendChild(document.createElement("b")).textContent = text;
    return layer.appendChild(el);
  }

  if (D.guides)
    D.guides.forEach(function (g) {
      line(g.orient === "h" ? "fz-h" : "fz-v").style[g.orient === "h" ? "top" : "left"] = g.at;
    });
  else
    [["gl"], ["gr"], ["gt", "标题"], ["gt2"], ["gb", "内容"], ["gf", "页脚"]].forEach(function (l) {
      line(l[0], l[1]);
    });
  document.getElementById("stage").appendChild(layer);

  (D.extraKeys = D.extraKeys || []).push([
    "G",
    "显示或隐藏出血线",
    "Show or hide bleed guides",
    "?",
  ]);
  addEventListener("keydown", function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (document.getElementById("ov").classList.contains("open")) return;
    if (e.key === "g" || e.key === "G") document.body.classList.toggle("guides");
  });
})();
