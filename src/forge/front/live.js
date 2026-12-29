import { t } from "./dom.js";
import { busyTyping } from "./comments.ts";
import { midway, unfinished } from "./midway.ts";
import { catchUp, swapsIn } from "./outside.ts";
import { dirty, drawLater, drawNow, flush, rev } from "./threads.js";
import { clearWarning, warn } from "./notice.ts";
import * as host from "./host.ts";

var mtime = null;
var needReload = false,
  fonts = null,
  buildError;

function reopen() {
  (dirty ? flush() : Promise.resolve()).then(function () {
    if (!unfinished()) location.reload();
  });
}
export function watch() {
  setInterval(function () {
    fetch("api/mtime")
      .then(function (r) {
        return r.json();
      })
      .then(function (j) {
        if (mtime === null) {
          mtime = host.servedMtime() || j.mtime;
          fonts = j.fonts;
        }
        var news = j.mtime !== mtime;
        mtime = j.mtime;
        if (j.error && j.error !== buildError)
          warn(t("写进去了，但重拼失败：", "Saved, but the rebuild failed: ") + j.error);
        else if (buildError && !j.error) clearWarning();
        buildError = j.error;
        if (swapsIn()) catchUp(news || needReload, reopen);
        else if (news || needReload) {
          needReload = true;
          if (!midway() && !unfinished()) reopen();
          return;
        }
        needReload = false;
        if (j.review !== rev && !dirty) flush();
        else if (drawLater && !busyTyping()) drawNow();
        if (j.fonts !== fonts) {
          fonts = j.fonts;
          fetch("api/fonts")
            .then(function (r) {
              return r.text();
            })
            .then(function (css) {
              var s =
                document.getElementById("live-fonts") ||
                document.head.appendChild(document.createElement("style"));
              s.id = "live-fonts";
              s.textContent = css;
            });
        }
      })
      .catch(function () {});
  }, 1000);
}
