import { t } from './dom.js';
import { busyTyping } from './comments.ts';
import { applied, unsaved } from './doc.js';
import { midway, restingInField } from './midway.ts';
import { dirty, drawLater, drawNow, flush, rev } from './threads.js';
import { clearWarning, tellOutside, warn } from './notice.ts';
import * as host from './host.ts';

var mtime = null;
var needReload = false, fonts = null, buildError;

function onlyOurEdits(j) {
  return j.tokens && j.tokens.every(function (x) { return applied[x]; }) && j.web.every(host.hasWeb);
}
function updateNow() { if (!unsaved()) sentThen(function () { location.reload(); }); }
function sentThen(run) { (dirty ? flush() : Promise.resolve()).then(run); }
export function watch() {
  setInterval(function () {
    fetch('api/mtime').then(function (r) { return r.json(); }).then(function (j) {
      if (mtime === null) { mtime = host.servedMtime() || j.mtime; fonts = j.fonts; if (mtime === j.mtime) return; }
      if (j.mtime !== mtime) {
        mtime = j.mtime;
        if (!onlyOurEdits(j)) needReload = true;
      }
      if (j.error && j.error !== buildError) warn(t('写进去了，但重拼失败：', 'Saved, but the rebuild failed: ') + j.error);
      else if (buildError && !j.error) clearWarning();
      buildError = j.error;
      tellOutside(needReload && restingInField() ? updateNow : null);
      if (needReload) { if (!midway()) sentThen(function () { if (!midway()) location.reload(); }); return; }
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
