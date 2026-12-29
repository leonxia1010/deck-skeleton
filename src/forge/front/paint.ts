import * as host from "./host.ts";

export type Paint = { readonly css: string; readonly label: string };
const channel = (n: string) => Math.round(+n).toString(16).padStart(2, "0");
export function paintOfText(rgb: string): Paint {
  const [r, g, b] = rgb.match(/[\d.]+/g) ?? [];
  return b
    ? { css: rgb, label: `#${[r!, g!, b].map(channel).join("")}`.toUpperCase() }
    : { css: "", label: "" };
}
export function paintOfFill(value: unknown): Paint {
  if (value == null || value === "none") return { css: "", label: "无填充" };
  if (typeof value !== "string") return { css: "", label: "渐变" };
  const [, digits] = /^#([\da-f]{6}|[\da-f]{8})$/i.exec(value) ?? [],
    theme = getComputedStyle(host.current().el);
  const named = (name: string) => theme.getPropertyValue(`--${name}`).trim();
  const whole = digits?.length === 6 ? `#${digits}` : digits ? "" : named(value.slice(1)),
    hex = whole || (digits ? `#${digits.slice(2)}` : named(value.slice(3))),
    alpha = whole ? "" : value.slice(1, 3);
  if (!hex) return { css: "", label: value.includes(",") ? "渐变" : value };
  return {
    css: hex + alpha,
    label: hex.toUpperCase() + (alpha && ` ${Math.round((parseInt(alpha, 16) / 255) * 100)}%`),
  };
}
