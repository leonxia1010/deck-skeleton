import { leaf } from "./shape.ts";

export const RADIUS = leaf("不小于 0 的数，单位 pt", (v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
