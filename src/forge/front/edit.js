import { get, t } from "./dom.js";
import { mountCanvas, one, select } from "./canvas.js";
import { mountChrome } from "./chrome.ts";
import { mountComeback } from "./comeback.ts";
import { redrawSide } from "./comments.ts";
import { mountCompare } from "./compare.ts";
import { busy, discard, local, open, redo, save, sending, undo, unsaved, waiting } from "./doc.js";
import { mountFloat } from "./float.ts";
import { mountFind } from "./find.ts";
import { mountGoto } from "./goto.ts";
import { greet } from "./kept.ts";
import { mountReceived } from "./received.ts";
import { mountMidway } from "./midway.ts";
import { mountExport } from "./export.ts";
import { explain, mountNotice } from "./notice.ts";
import { mountOutside } from "./outside.ts";
import { mountOverview } from "./overview.ts";
import { mountPop } from "./pop.js";
import { mountPrint } from "./print.ts";
import { mountProps } from "./props.ts";
import { mountWebs } from "./webs.ts";
import { mountReturn } from "./return.ts";
import { drawBar, mountShow } from "./show.ts";
import { refuse, whyShut } from "./shut.ts";
import { askLink, bold, colour, commit, current, italic, start, sup, underline } from "./text.js";
import { mountTakes } from "./variants.ts";
import { editing, go, mountUi, query, rememberedLayer, reopenSide } from "./ui.ts";
import * as host from "./host.ts";

var startAt = location.hash;

function bar(why) {
  if (!query.has("show"))
    explain(function () {
      return why;
    });
}

export function mount() {
  mountPop();
  mountUi();
  mountMidway();
  mountCanvas();
  [mountOverview, mountShow, mountNotice].forEach(function (mount) {
    mount();
  });
  addEventListener("beforeunload", function (e) {
    if (unsaved()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  host.hang({
    busy: busy,
    unsaved: unsaved,
    ed: {
      waiting: function () {
        return waiting > 0 || sending;
      },
      start: start,
      commit: commit,
      cur: current,
      save: save,
      discard: discard,
      undo: undo,
      redo: redo,
      bold: bold,
      italic: italic,
      underline: underline,
      sup: sup,
      link: askLink,
      colour: colour,
    },
    shell: {
      view: function () {
        return editing() ? "edit" : "show";
      },
      set: function (at) {
        go({ at: at, from: null });
      },
      select: select,
      sel: one,
    },
  });
  if (host.deck.review) {
    host.hush("edit", false);
    mountReturn();
    return;
  }
  var asking = /^http/.test(location.protocol) && !query.has("show"),
    watching = function () {
      host.hush("edit", false);
    };
  host.hush("edit", asking);
  document.body.classList.toggle("fe-opening", asking);
  var asked = get("api/edit"),
    opened = function () {
      document.body.classList.remove("fe-opening");
    };
  asked.then(
    function (res) {
      if (res.code !== 200) {
        watching();
        refuse(res.body);
        explain(whyShut);
        redrawSide();
        return;
      }
      open(res.body);
      if (!local) {
        watching();
        bar(
          t(
            "要改，在开服务的那台电脑上用 127.0.0.1 或 localhost 打开。这里能看、能批注",
            "To edit, open this page as 127.0.0.1 or localhost on the computer running the server. Here you can view and comment",
          ),
        );
        return;
      }
      mountChrome();
      [
        mountFind,
        mountGoto,
        mountPrint,
        mountFloat,
        mountProps,
        mountWebs,
        mountCompare,
        mountReceived,
        mountOutside,
        mountTakes,
      ].forEach(function (mount) {
        mount();
      });
      document.body.classList.add("ed-can");
      mountExport();
      if (query.has("show")) {
        drawBar();
        return;
      }
      go({ at: "edit" });
      if (startAt) {
        try {
          window.history.replaceState(null, "", startAt);
        } catch (e) {}
        host.fromHash();
      }
      var keptLayer = rememberedLayer();
      if (keptLayer) go({ at: "master", layer: keptLayer });
      reopenSide();
      mountComeback();
      greet();
    },
    function () {
      watching();
      bar(
        t(
          "没开本地服务，这里只能看。批注只存在这个浏览器里",
          "No local server, so this is view only. Comments stay in this browser",
        ),
      );
    },
  );
  asked.then(opened, opened);
}
