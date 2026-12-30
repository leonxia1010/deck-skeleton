import { t } from "./dom.js";
import { busyTyping } from "./comments.ts";
import { hearListed } from "./history.js";
import { midway, unfinished } from "./midway.ts";
import { catchUp, swapsIn } from "./outside.ts";
import { dirty, drawLater, drawNow, flush, rev, unsent } from "./threads.js";
import { clearWarning, warn } from "./notice.ts";
import { ui } from "./ui.ts";
import * as host from "./host.ts";

var mtime = null;
var needReload = false,
  fonts = null,
  buildError;

function reopen() {
  void flush().then(function () {
    if (!unsent && !unfinished()) location.reload();
  });
}
export function watch() {
  setInterval(function () {
    fetch(ui.side === "history" ? "api/mtime?listed" : "api/mtime")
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
        if (j.listed !== undefined) hearListed(j.listed);
        if (swapsIn()) catchUp(news || needReload, reopen);
        else if (news || needReload) {
          needReload = true;
          if (!midway() && !unfinished()) reopen();
          return;
        }
        needReload = false;
        if (unsent || (j.review !== rev && !dirty)) void flush();
        else if (drawLater && !busyTyping()) drawNow();
        if (j.fonts !== fonts) {
          return fetch("api/fonts")
            .then(function (r) {
              return r.text();
            })
            .then(function (css) {
              var s =
                document.getElementById("live-fonts") ||
                document.head.appendChild(document.createElement("style"));
              s.id = "live-fonts";
              s.textContent = css;
              fonts = j.fonts;
            });
        }
      })
      .catch(function () {});
  }, 1000);
}
