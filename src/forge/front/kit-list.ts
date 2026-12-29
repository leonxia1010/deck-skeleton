import { get } from "./dom.js";

export type StyleSet = {
  readonly name: string;
  readonly title: string;
  readonly colors: Readonly<Record<string, string>>;
};
export type Sample = {
  readonly name: string;
  readonly title: { readonly zh: string; readonly en: string };
};

export let looks: readonly StyleSet[] = [];
export let samples: readonly Sample[] = [];

export async function loadKit(): Promise<void> {
  const got = await get("api/kit").catch(() => null);
  if (got?.code === 200) ({ looks, samples } = got.body);
}
