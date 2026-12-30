import { t } from "./dom.js";

type Answer = { readonly error?: string; readonly git?: string };

let refusal: Answer | null = null;

export function refuse(answer: Answer): void {
  refusal = answer;
}
export function saidIn({ error, git }: Answer): string | undefined {
  return git === undefined
    ? error
    : t(
        `这份稿子的存档读不出来，现在改了可能留不下存档。页面都没动，照样能看。把这段话发给你的 AI：${git}`,
        `The snapshots of this deck cannot be read, so a change made now might leave no snapshot. The slides are untouched and you can still look at them. Give this message to your AI: ${git}`,
      );
}
export const whyShut = (): string | null =>
  refusal && t("改稿打不开，", "Editing is off. ") + saidIn(refusal);
