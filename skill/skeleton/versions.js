(function () {
  'use strict';
  var D = window.DECK, V = D.versions || [], bar = document.getElementById('bar');
  if (!V.length) return;
  // 直接双击打开的本地网页共用同一个浏览器存储，键里带上文件路径，两份稿子互不影响
  var KEY = 'deck-version:' + location.pathname;
  function zh() { return /^zh/.test(document.documentElement.lang); }

  var groups = [], cur = null;
  V.forEach(function (v) {
    var g = null;
    groups.forEach(function (x) { if (x.all[0].id === v.same) g = x; });
    if (g) g.all.push(v); else groups.push({ v: v, all: [v] });
  });
  var notesOnly = groups.length === 2 && V.every(function (v) { return v.body === V[0].body; }) && !groups[0].v.notes !== !groups[1].v.notes;
  function name(g, isZh) {
    if (notesOnly) return g.v.notes ? (isZh ? '带讲稿' : 'With notes') : (isZh ? '不带讲稿' : 'No notes');
    return g.all.map(function (v) { return (isZh ? v.name.zh : v.name.en) || v.id; }).join(isZh ? '、' : ', ');
  }
  function groupOf(id) {
    for (var k = 0; k < groups.length; k++) for (var j = 0; j < groups[k].all.length; j++) if (groups[k].all[j].id === id) return groups[k];
    return null;
  }
  function has(el, who) { var f = el.getAttribute('data-for'); return !f || f.split(/\s+/).indexOf(who) >= 0; }

  var btn = null;
  function apply(g, first) {
    cur = g;
    var v = g.v;
    document.body.setAttribute('data-aud', v.audience);
    document.body.classList.toggle('v-nonotes', !v.notes);
    D.noteFilter = function (html) {
      if (!v.notes) return '';
      var box = document.createElement('div');
      box.innerHTML = html;
      [].forEach.call(box.querySelectorAll('[data-for]'), function (n) { if (has(n, v.notes)) n.removeAttribute('data-for'); else n.remove(); });
      return box.textContent.trim() ? box.innerHTML : '';
    };
    D.setFilter(function (sec) { return has(sec, v.audience); });
    D.langs.forEach(function (l) {
      D.list(l).forEach(function (sec, k) { var n = sec.querySelector(':scope > .pgno'); if (n) n.textContent = k + 1; });
    });
    if (btn) { btn.setAttribute('data-zh', name(g, true)); btn.setAttribute('data-en', name(g, false)); D.labels(); }
    D.fit();
    if (first) return;
    try { localStorage.setItem(KEY, v.id); } catch (e) {}
    document.dispatchEvent(new CustomEvent('deck:version', { detail: v.id }));
  }

  D.version = function () { return cur ? cur.v.id : null; };
  D.setVersion = function (id) { var g = groupOf(id); if (g && g !== cur) apply(g); };

  function next() {
    apply(groups[(groups.indexOf(cur) + 1) % groups.length]);
    D.toast(name(cur, zh()) + (zh() ? '｜' + D.list().length + ' 页' : ' | ' + D.list().length + ' slides'), 2000);
  }

  if (groups.length > 1) {
    btn = document.createElement('button');
    btn.id = 'verb';
    btn.setAttribute('data-key', 'V');
    btn.onclick = next;
    bar.insertBefore(btn, document.getElementById('lang'));
    (D.extraKeys = D.extraKeys || []).push(['V', '换一种版本看：' + groups.map(function (g) { return name(g, true); }).join('、'),
      'Switch version: ' + groups.map(function (g) { return name(g, false); }).join(', ')]);
    addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
      if (e.key === 'v' || e.key === 'V') { e.preventDefault(); next(); }
    });
  }

  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  apply(groupOf(saved) || groups[0], true);
  D.fromHash();
})();
