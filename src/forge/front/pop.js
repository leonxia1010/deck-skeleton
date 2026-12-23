import { el, keep } from './dom.js';
import { showing } from './doc.js';
import { tools } from './text.js';

export var box = el('div'), warnEl = el('div'), menu = el('div');
box.id = 'ed-box';
warnEl.id = 'ed-warn';
menu.id = 'sh-menu';
export function near(node, rect, below) {
  node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + 'px';
  var top = below ? rect.bottom + 8 : rect.top - node.offsetHeight - 8;
  if (top < 8) top = rect.bottom + 8;
  node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + 'px';
}
export function closeBox() { box.classList.remove('open'); box.innerHTML = ''; }
export function openBox(rect, lines, buttons) {
  box.innerHTML = '';
  lines.forEach(function (l) { box.appendChild(el('p', l[1] || '', l[0])); });
  var row = el('div', 'ed-row');
  buttons.forEach(function (b) {
    var btn = el('button', b[2] ? 'ed-main' : '', b[0]);
    btn.onclick = b[1];
    row.appendChild(btn);
  });
  box.appendChild(row);
  box.classList.add('open');
  near(box, rect, true);
}
export function openMenu(x, y, items) {
  menu.innerHTML = '';
  items.forEach(function (it) {
    var b = keep(el('button'));
    if (it[2] !== undefined) { var dot = el('i', 'sh-dot'); if (it[2]) dot.style.background = it[2]; b.appendChild(dot); }
    b.appendChild(document.createTextNode(it[0]));
    if (it[3]) b.setAttribute('data-cmd', it[3]);
    if (typeof it[1] === 'string') b.setAttribute('disabled', '');
    else b.onclick = function () { if (it[1](b) !== true) menu.classList.remove('open'); };
    menu.appendChild(b);
  });
  menu.classList.add('open');
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
}
export function under(btn, items) { var r = btn.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, items); }
export function twice(label, again, run) {
  return [label, function (b) {
    if (b.armed) { run(); return; }
    b.armed = true;
    b.lastChild.data = again;
    return true;
  }];
}

export var dlg = el('div');
dlg.id = 'sh-dlg';
export function closeDlg() { dlg.classList.remove('open'); dlg.innerHTML = ''; }
dlg.onmousedown = function (e) { if (e.target === dlg) closeDlg(); };
export function dialog(name, build) {
  var card = el('div', 'sh-dcard'), head = el('div', 'sh-dhead'), body = el('div', 'sh-dbody'), foot = el('div', 'sh-dfoot'), x = el('button', 'sh-x', '×'), cancel = el('button', 'sh-pill', '取消');
  head.appendChild(el('b', '', name));
  x.onclick = cancel.onclick = closeDlg;
  head.appendChild(x);
  [head, body, foot].forEach(function (n) { card.appendChild(n); });
  dlg.innerHTML = '';
  dlg.appendChild(card);
  dlg.classList.add('open');
  build(body, foot);
  foot.appendChild(cancel);
}

export function mountPop() {
  [tools, box, warnEl, menu].forEach(function (n) { document.body.appendChild(n); });
  document.addEventListener('mousedown', function (e) {
    if (box.classList.contains('open') && !box.contains(e.target) && !showing) closeBox();
    if (!warnEl.contains(e.target)) warnEl.classList.remove('open');
    if (!menu.contains(e.target)) menu.classList.remove('open');
  });
  document.body.appendChild(dlg);
}
