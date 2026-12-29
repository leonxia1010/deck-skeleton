type Format = Readonly<{
  prefix: string;
  pattern: string;
  suffix: string;
  percent: boolean;
  end: number;
}>;

const PIECE = /"([^"]*)"?|\\([^])|([^])/g;
const NUMBER = /general|[#0,]*0(?:\.[0#]+)?|#(?:,##)?#?(?:\.[0#]+)?/i;
const GENERAL = "General";
const LITERAL = "\0";

function read(code: string): Format | null {
  let shown = "",
    bare = "";
  const spots: number[] = [];
  for (const { 0: whole, 1: quoted, 2: escaped, 3: plain, index } of code.matchAll(PIECE)) {
    if (plain === ";") break;
    const text = quoted ?? escaped ?? plain!;
    shown += text;
    bare += plain ?? LITERAL.repeat(text.length);
    for (let k = 0; k < text.length; k++) spots.push(k ? index + whole.length : index);
  }
  const found = NUMBER.exec(bare);
  if (!found) return null;
  const [pattern] = found,
    from = found.index,
    to = from + pattern.length;
  return {
    prefix: shown.slice(0, from),
    pattern,
    suffix: shown.slice(to),
    percent: bare.includes("%", to),
    end: spots[to - 1]! + 1,
  };
}

const plain = (value: number) => String(Number(value.toPrecision(10)));
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export function formatNumber(value: number, code: string): string {
  const format = read(code);
  if (!format) return plain(value);
  const { prefix, pattern, suffix, percent } = format,
    scaled = percent ? value * 100 : value,
    size = Math.abs(scaled);
  const fixed =
    pattern.toLowerCase() === "general"
      ? plain(size)
      : size.toFixed(pattern.split(".")[1]?.length ?? 0);
  const [whole, fraction] = fixed.split(".") as [string, string | undefined];
  const body = (pattern.includes(",") ? group(whole) : whole) + (fraction ? `.${fraction}` : "");
  return `${scaled < 0 && Number(fixed) !== 0 ? "-" : ""}${prefix}${body}${suffix}`;
}

export const unitOf = (code: string): string => read(code)?.suffix ?? "";

export const isPercent = (code: string): boolean => read(code)?.percent ?? false;

export function withUnit(code: string, unit: string): string {
  if (unitOf(code) === unit) return code;
  const format = read(code),
    head = format ? code.slice(0, format.end) : GENERAL,
    stays = format?.percent && unit.startsWith("%");
  const words = stays ? unit.slice(1) : unit;
  return head + (stays ? "%" : "") + (words ? `"${words}"` : "");
}
