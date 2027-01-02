export var stage = document.getElementById("stage");
export var NAME = "deck-editor-name";

export function zh() {
  return /^zh/.test(document.documentElement.lang);
}
export function t(a, b) {
  return zh() ? a : b;
}
export function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
export function sectionOf(html) {
  var tpl = document.createElement("template"),
    held = {};
  tpl.innerHTML = html;
  [].forEach.call(tpl.content.querySelectorAll("[data-k]"), function (n) {
    held[n.getAttribute("data-k")] = n.getAttribute("src");
  });
  [].forEach.call(tpl.content.querySelectorAll("[data-dup]"), function (n) {
    n.setAttribute("src", held[n.getAttribute("data-dup")]);
  });
  return tpl.content.firstElementChild;
}
export function norm(s) {
  return s
    .replace(/​/g, "")
    .replace(/[ \t\n\r\f]+/g, " ")
    .replace(/^ | $/g, "");
}
export function who() {
  try {
    return (localStorage.getItem(NAME) || "").trim();
  } catch (e) {
    return "";
  }
}
export function isObj(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
export function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export function copy(v) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}
export function without(o, keys) {
  var out = {};
  Object.keys(o).forEach(function (k) {
    if (keys.indexOf(k) < 0) out[k] = o[k];
  });
  return out;
}
export function keep(b) {
  b.onmousedown = function (e) {
    e.preventDefault();
  };
  return b;
}
export function post(path, body) {
  return send(path, JSON.stringify(body), "application/json");
}
export function send(path, body, type) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": type || "application/octet-stream" },
    body: body,
  }).then(function (r) {
    return r.text().then(function (said) {
      return {
        code: r.status,
        body: /json/.test(r.headers.get("Content-Type")) ? JSON.parse(said) : { error: said },
      };
    });
  });
}
export function get(path) {
  return fetch(path).then(function (r) {
    return r.json().then(function (j) {
      return { code: r.status, body: j };
    });
  });
}
export function unsaid(error) {
  return { code: 0, body: { error: error } };
}
export function once(list) {
  return list.filter(function (x, k) {
    return list.indexOf(x) === k;
  });
}
export function isBare(target) {
  return target === document.body || target === document.documentElement;
}
export function onDesk(target) {
  return isBare(target) || stage.contains(target);
}
export function has(c) {
  return document.body.classList.contains(c);
}

export function num(v) {
  return parseFloat(v) || 0;
}
