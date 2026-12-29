export const KINDS = { pptx: "PPTX", pdf: "PDF", web: "网页" } as const;
export type Kind = keyof typeof KINDS;
export const phrase = (before: string, kind: Kind, after = "") =>
  kind === "web"
    ? [before, KINDS.web, after].join("")
    : [before, KINDS[kind], after].filter(Boolean).join(" ");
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
export type Told =
  | { readonly state: "idle" }
  | { readonly state: "running"; readonly kind: Kind; readonly seconds: number }
  | (Made & { readonly state: "done"; readonly kind: Kind; readonly name: string })
  | { readonly state: "failed"; readonly kind: Kind; readonly error: string };
