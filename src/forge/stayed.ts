import { recorded, STAYED } from "./recorded.ts";

export const stayed = (left: readonly string[]): string =>
  recorded(STAYED, { names: left.join("、") });
