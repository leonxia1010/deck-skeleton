import { el } from './dom.js';
import { showing } from './doc.js';
import { tools } from './text.js';

export var box = el('div'), warnEl = el('div');
box.id = 'ed-box';
warnEl.id = 'ed-warn';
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
export function mountPop() {
  [tools, box, warnEl].forEach(function (n) { document.body.appendChild(n); });
  document.addEventListener('mousedown', function (e) {
    if (box.classList.contains('open') && !box.contains(e.target) && !showing) closeBox();
    if (!warnEl.contains(e.target)) warnEl.classList.remove('open');
  });
}
