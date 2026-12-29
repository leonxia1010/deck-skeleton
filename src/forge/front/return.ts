import type { Manifest } from "../parcel.ts";
import { inName } from "../shown.ts";
import type { ReviewMark } from "../build.ts";
import { nameField, postDraft } from "./comment-box.ts";
import { postDrafts } from "./comment-list.ts";
import { copyComments } from "./comments.ts";
import { el, t } from "./dom.js";
import { action } from "./fields.ts";
import * as host from "./host.ts";
import { closeModal, openModal } from "./modal.ts";
import { drawBanner, say, stand } from "./notice.ts";
import { callMe, each, flush, me, sign, state, unkept } from "./threads.js";

const LINGER = 60_000;

function saveFile({ base, by: baseBy, title, skeleton, file }: ReviewMark, by: string): void {
  const { ...comments } = state,
    manifest: Manifest = {
      header: {
        v: 1,
        kind: "comments",
        ts: new Date().toISOString(),
        by,
        title,
        skeleton,
        base,
        baseBy,
        after: [],
      },
      tree: {},
      comments,
    };
  const url = URL.createObjectURL(
      new Blob([JSON.stringify(manifest)], { type: "application/octet-stream" }),
    ),
    link = el("a") as HTMLAnchorElement;
  link.href = url;
  link.download = `${file}-${inName(by)}的批注.deck`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), LINGER);
}

function sendBack(): void {
  postDraft();
  postDrafts();
  void flush();
  let some = false;
  each(() => (some = true));
  if (!some) return say(t("还没有写批注", "No comments yet"));
  openModal("return", t("发回批注", "Send comments back"), (body, foot) => {
    const form = el("form") as HTMLFormElement,
      label = el("label", "fe-fact"),
      done = (run: () => void) => {
        if (me()) sign(me());
        void flush();
        run();
        closeModal();
      };
    const save = action(
      t("存成文件", "Save as a file"),
      () =>
        done(() => {
          saveFile(host.deck.review!, me());
          say(t("存好了，把这个文件发回去", "Saved. Send this file back"));
        }),
      "",
      "fe-main",
    );
    const draw = () => {
      save.disabled = !me();
      save.title = me() ? "" : t("先写你的名字", "Write your name first");
    };
    const typed = nameField(name => {
      callMe(name);
      draw();
    });
    form.onsubmit = e => {
      e.preventDefault();
      save.click();
    };
    label.append(el("span", "", t("你的名字", "Your name")), typed);
    form.append(label);
    body.append(form);
    foot.append(
      action(t("复制成文字", "Copy as text"), () => done(copyComments), "", "fe-plain"),
      save,
    );
    draw();
    (me() ? save : typed).focus();
  });
}

export function mountReturn(): void {
  stand(() => ({
    text: unkept
      ? t(
          "这个浏览器存不下批注，关掉页面就没了。写完马上点「发回批注」",
          "This browser cannot keep your comments. They are gone once you close this page. Click “Send comments back” right after writing",
        )
      : t("按 C 写批注，写完点「发回批注」", "Press C to comment, then click “Send comments back”"),
    way: [t("发回批注", "Send comments back"), sendBack],
    bad: unkept,
  }));
  document.addEventListener("deck:comments", drawBanner);
  host.fit();
}
