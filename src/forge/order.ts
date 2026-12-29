export const KINDS = { pptx: "PPTX", pdf: "PDF", web: "网页" } as const;
export type Kind = keyof typeof KINDS;
export const phrase = (before: string, kind: Kind, after = "") =>
  kind === "web"
    ? [before, KINDS.web, after].join("")
    : [before, KINDS[kind], after].filter(Boolean).join(" ");
export type Snapshot = {
  readonly id: string;
  readonly name?: string;
  readonly ts: string;
  readonly when: string;
};
export const called = ({ name, when }: Snapshot): string =>
  name === undefined ? `${when} 的存档` : `存档「${name}」（${when}）`;
export const notNow = (at: Snapshot): string =>
  `导出的是${at.name === undefined ? " " : ""}${called(at)}，不是现在的样子`;
export type Order = {
  readonly kind: Kind;
  readonly version: string;
  readonly lang: string;
  readonly withNotes: boolean;
};
export type Made = {
  readonly file: string;
  readonly ours: string | null;
  readonly warnings: readonly string[];
};
type Asked = { readonly kind: Kind; readonly at?: Snapshot };
export type Told =
  | { readonly state: "idle" }
  | (Asked & { readonly state: "running"; readonly seconds: number })
  | (Asked & Made & { readonly state: "done"; readonly name: string })
  | (Asked & { readonly state: "failed"; readonly error: string });
