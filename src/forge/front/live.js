import { D, t } from './dom.js';
import { busyTyping, typed } from './comments.js';
import { dirty, drawLater, drawNow, flush, rev } from './threads.js';

var mtime = null;
var needReload = false, fonts = null;

function onlyOurEdits(j) {
  return j.mtime === D.knownMtime || (j.tokens && j.tokens.every(function (x) { return D.applied && D.applied[x]; }));
}
function editing() { return (D.busy && D.busy()) || (D.unsaved && D.unsaved()) || !!typed(); }
export function watch() {
  setInterval(function () {
    fetch('api/mtime').then(function (r) { return r.json(); }).then(function (j) {
      if (mtime === null) { mtime = D.servedMtime || j.mtime; fonts = j.fonts; if (mtime === j.mtime) return; }
      if (j.mtime !== mtime) {
        mtime = j.mtime;
        if (!onlyOurEdits(j)) needReload = true;
      }
      if (j.error && j.error !== D.buildError) D.toast(t('写进去了，但重拼失败：', 'Saved, but the rebuild failed: ') + j.error, 8000);
      D.buildError = j.error;
      if (needReload) { if (!editing()) (dirty ? flush() : Promise.resolve()).then(function () { location.reload(); }); return; }
      if (j.review !== rev && !dirty) flush();
      else if (drawLater && !busyTyping()) drawNow();
      if (j.fonts !== fonts) {
        fonts = j.fonts;
        fetch('api/fonts').then(function (r) { return r.text(); }).then(function (css) {
          var s = document.getElementById('live-fonts') || document.head.appendChild(document.createElement('style'));
          s.id = 'live-fonts';
          s.textContent = css;
        });
      }
    }).catch(function () {});
  }, 1000);
}
