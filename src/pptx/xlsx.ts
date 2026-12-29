import { strToU8 } from "fflate";
import { CONTENT_TYPE, NS, Package, REL } from "./package.ts";
import { formatGeneral, IndexError, PythonTypeError, SPACE, toInt, typeName } from "../python.ts";
import type { Json } from "./schema.ts";

export type SeriesColumn = Readonly<{
  name: string;
  values: readonly (number | null)[];
  numberFormat: Json;
}>;

type Content =
  | Readonly<{ kind: "number"; text: string }>
  | Readonly<{ kind: "string"; index: number }>
  | Readonly<{ kind: "blank" }>
  | Readonly<{ kind: "formula"; formula: string; array: boolean }>;
type Cell = Readonly<{ content: Content; format: number | null }>;

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const LAST_ROW = 1048575;
const LAST_COLUMN = 16383;
const MAX_STRING = 32767;
const MAX_URL = 2079;
const MAX_URLS = 65530;
const FIRST_CUSTOM_FORMAT = 164;
const CATEGORY_COLUMN_WIDTH = 10.7109375;
const GENERAL = "General";
const DYNAMIC_FUNCTIONS = [
  "ANCHORARRAY",
  "BYCOL",
  "BYROW",
  "CHOOSECOLS",
  "CHOOSEROWS",
  "DROP",
  "EXPAND",
  "FILTER",
  "HSTACK",
  "LAMBDA",
  "MAKEARRAY",
  "MAP",
  "RANDARRAY",
  "REDUCE",
  "SCAN",
  "SINGLE",
  "SEQUENCE",
  "SORT",
  "SORTBY",
  "SWITCH",
  "TAKE",
  "TEXTSPLIT",
  "TOCOL",
  "TOROW",
  "UNIQUE",
  "VSTACK",
  "WRAPCOLS",
  "WRAPROWS",
  "XLOOKUP",
];
const WORD_START = "(?<![\\p{L}\\p{N}_])";
const DYNAMIC = new RegExp(`${WORD_START}(?:${DYNAMIC_FUNCTIONS.join("|")})\\(`, "u");
const PREFIXED: readonly (readonly [RegExp, string])[] = DYNAMIC_FUNCTIONS.map(name => {
  const pattern = name === "SINGLE" ? "\\SINGLE\\(" : `${WORD_START}${name}\\(`;
  const prefix = name === "FILTER" || name === "SORT" ? "_xlfn._xlws." : "_xlfn.";
  return [new RegExp(pattern, "gu"), `${prefix}${name}(`] as const;
});
const URL = /^(?:(?:ftp|http)s?:\/\/|mailto:|(?:in|ex)ternal:|file:\/\/)/;
const EDGE_SPACE = new RegExp(`^[${SPACE}]|[${SPACE}]$`);

function truncated(text: string): string {
  if (text.length <= MAX_STRING) return text;
  let length = 0;
  let end = 0;
  for (const char of text) {
    length += char.length;
    if (length > MAX_STRING) break;
    end += char.length;
  }
  return text.slice(0, end);
}

function columnName(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

function preparedFormula(text: string): string {
  let formula = text.startsWith("{") ? text.slice(1) : text;
  if (formula.startsWith("=")) formula = formula.slice(1);
  if (formula.endsWith("}")) formula = formula.slice(0, -1);
  if (formula.includes("_xlfn.")) return formula;
  return PREFIXED.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    formula,
  );
}

function relativePath(path: string): boolean {
  if (path.startsWith("\\\\")) return false;
  if (!path.length) throw new IndexError("string index out of range");
  if (/^\p{L}/u.test(path)) {
    if (path.length < 2) throw new IndexError("string index out of range");
    if (path[1] === ":") return false;
  }
  return true;
}

function linkText(url: string): string {
  if (url.startsWith("mailto:")) return url.replace("mailto:", "");
  if (url.startsWith("internal:")) return url.replace("internal:", "");
  if (url.startsWith("file://") || url.startsWith("external:")) {
    const path = url
      .replace("external:", "file:///")
      .replace("file:///", "")
      .replace("file://", "")
      .replaceAll("/", "\\");
    relativePath(path);
    return path;
  }
  return url;
}

function escapeControls(text: string): string {
  return text
    .replace(/(_x[0-9a-fA-F]{4}_)/g, "_x005F$1")
    .replace(
      /[\x00-\x08\x0b-\x1f]/g,
      char => `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    )
    .replaceAll("￾", "_xFFFE_")
    .replaceAll("￿", "_xFFFF_");
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeAttribute(text: string): string {
  return escapeText(text).replaceAll('"', "&quot;").replaceAll("\n", "&#xA;");
}

class Sheet {
  private readonly rows = new Map<number, Map<number, Cell>>();
  private readonly strings: string[] = [];
  private readonly indexes = new Map<string, number>();
  private readonly formats: Json[] = [];
  private links = 0;
  private widened = false;

  format(numberFormat: Json): number {
    return this.formats.push(numberFormat) - 1;
  }

  widenFirstColumn(): void {
    this.widened = true;
  }

  write(row: number, column: number, token: string | number | null, format: number | null): number {
    if (token === null) return this.blank(row, column, format);
    if (typeof token === "number") return this.number(row, column, token, format);
    if (token === "") return this.blank(row, column, format);
    if (token.startsWith("=") || (token.startsWith("{=") && token.endsWith("}")))
      return this.formula(row, column, token, format);
    if (token.includes(":") && URL.test(token)) return this.url(row, column, token, format);
    return this.string(row, column, token, format);
  }

  writeColumn(
    row: number,
    column: number,
    tokens: readonly (number | null)[],
    format: number | null,
  ): void {
    for (const [offset, token] of tokens.entries())
      if (this.write(row + offset, column, token, format)) return;
  }

  save(): Uint8Array {
    const ids = this.formatIds();
    const xfs = [0n, ...new Set(ids.filter(id => id !== null))];
    const style = (format: number | null) => (format === null ? null : xfs.indexOf(ids[format]!));
    const book = Package.create();
    book.add("/xl/workbook.xml", CONTENT_TYPE.workbook, strToU8(this.workbookXml()));
    book.add("/xl/worksheets/sheet1.xml", CONTENT_TYPE.worksheet, strToU8(this.sheetXml(style)));
    book.add("/xl/styles.xml", CONTENT_TYPE.styles, strToU8(this.stylesXml(xfs, ids)));
    book.relate("/", REL.officeDocument, "/xl/workbook.xml");
    book.relate("/xl/workbook.xml", REL.worksheet, "/xl/worksheets/sheet1.xml");
    book.relate("/xl/workbook.xml", REL.styles, "/xl/styles.xml");
    if (this.strings.length) {
      book.add(
        "/xl/sharedStrings.xml",
        CONTENT_TYPE.sharedStrings,
        strToU8(this.sharedStringsXml()),
      );
      book.relate("/xl/workbook.xml", REL.sharedStrings, "/xl/sharedStrings.xml");
    }
    return book.save();
  }

  private outside(row: number, column: number): boolean {
    return row > LAST_ROW || column > LAST_COLUMN;
  }

  private put(row: number, column: number, content: Content, format: number | null): number {
    if (this.outside(row, column)) return -1;
    const cells = this.rows.get(row) ?? new Map<number, Cell>();
    this.rows.set(row, cells.set(column, { content, format }));
    return 0;
  }

  private blank(row: number, column: number, format: number | null): number {
    return format === null ? 0 : this.put(row, column, { kind: "blank" }, format);
  }

  private number(row: number, column: number, value: number, format: number | null): number {
    if (!Number.isFinite(value))
      throw new PythonTypeError(
        "NAN/INF not supported in write_number() without 'nan_inf_to_errors' Workbook() option",
      );
    return this.put(
      row,
      column,
      { kind: "number", text: formatGeneral(value, 16).toUpperCase() },
      format,
    );
  }

  private formula(row: number, column: number, text: string, format: number | null): number {
    if (this.outside(row, column)) return -1;
    const array = DYNAMIC.test(text) || (text.startsWith("{") && text.endsWith("}"));
    return this.put(
      row,
      column,
      { kind: "formula", formula: preparedFormula(text), array },
      format,
    );
  }

  private url(row: number, column: number, url: string, format: number | null): number {
    if (this.outside(row, column)) return -1;
    const hash = url.indexOf("#");
    const [link, anchor] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash + 1)];
    if (link.length > MAX_URL || anchor.length > MAX_URL) return -3;
    const text = linkText(url);
    this.links += 1;
    if (this.links > MAX_URLS) return -4;
    return this.string(row, column, text, format);
  }

  private string(row: number, column: number, text: string, format: number | null): number {
    if (this.outside(row, column)) return -1;
    const kept = truncated(text);
    let index = this.indexes.get(kept);
    if (index === undefined) {
      index = this.strings.push(kept) - 1;
      this.indexes.set(kept, index);
    }
    this.put(row, column, { kind: "string", index }, format);
    return kept === text ? 0 : -2;
  }

  private formatIds(): (bigint | null)[] {
    const used = new Set(
      [...this.rows.values()].flatMap(cells => [...cells.values()].map(cell => cell.format)),
    );
    const custom = new Map<string, bigint>();
    return this.formats.map((numberFormat, index) => {
      if (!used.has(index)) return null;
      if (typeof numberFormat !== "string") {
        if (typeof numberFormat === "object" && numberFormat !== null)
          throw new PythonTypeError(
            `int() argument must be a string, a bytes-like object or a real number, not '${typeName(numberFormat)}'`,
          );
        const id = toInt(numberFormat);
        return id === 0n ? 1n : id;
      }
      if (numberFormat === "0") return 1n;
      if (numberFormat === GENERAL) return 0n;
      const id = custom.get(numberFormat) ?? BigInt(FIRST_CUSTOM_FORMAT + custom.size);
      custom.set(numberFormat, id);
      return id;
    });
  }

  private workbookXml(): string {
    return `${DECLARATION}<workbook xmlns="${NS.ss}" xmlns:r="${NS.r}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  }

  private sheetXml(style: (format: number | null) => number | null): string {
    const columns = this.widened
      ? `<cols><col min="1" max="1" width="${CATEGORY_COLUMN_WIDTH}" customWidth="1"/></cols>`
      : "";
    const rows = [...this.rows.entries()]
      .sort(([a], [b]) => a - b)
      .map(([row, cells]) => {
        const body = [...cells.entries()]
          .sort(([a], [b]) => a - b)
          .map(([column, cell]) =>
            this.cellXml(`${columnName(column)}${row + 1}`, cell, style(cell.format)),
          )
          .join("");
        return `<row r="${row + 1}">${body}</row>`;
      });
    return `${DECLARATION}<worksheet xmlns="${NS.ss}">${columns}<sheetData>${rows.join("")}</sheetData></worksheet>`;
  }

  private cellXml(ref: string, cell: Cell, style: number | null): string {
    const attributes = `r="${ref}"${style === null ? "" : ` s="${style}"`}`;
    const content = cell.content;
    if (content.kind === "number") return `<c ${attributes}><v>${content.text}</v></c>`;
    if (content.kind === "string") return `<c ${attributes} t="s"><v>${content.index}</v></c>`;
    if (content.kind === "blank") return `<c ${attributes}/>`;
    const array = content.array ? ` t="array" ref="${ref}"` : "";
    return `<c ${attributes}><f${array}>${escapeText(content.formula)}</f><v>0</v></c>`;
  }

  private stylesXml(xfs: readonly bigint[], ids: readonly (bigint | null)[]): string {
    const custom = [
      ...new Set(ids.filter((id): id is bigint => id !== null && id >= FIRST_CUSTOM_FORMAT)),
    ];
    const codes = custom.map(
      id =>
        `<numFmt numFmtId="${id}" formatCode="${escapeAttribute(this.formats[ids.indexOf(id)] as string)}"/>`,
    );
    const numberFormats = codes.length
      ? `<numFmts count="${codes.length}">${codes.join("")}</numFmts>`
      : "";
    const cellFormats = xfs.map(
      id =>
        `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0"${id ? ' applyNumberFormat="1"' : ""}/>`,
    );
    return (
      `${DECLARATION}<styleSheet xmlns="${NS.ss}">${numberFormats}<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${cellFormats.length}">${cellFormats.join("")}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    );
  }

  private sharedStringsXml(): string {
    const items = this.strings.map(text => {
      const escaped = escapeControls(text);
      if (escaped.startsWith("<r>") && escaped.endsWith("</r>")) return `<si>${escaped}</si>`;
      const preserve = EDGE_SPACE.test(escaped) ? ' xml:space="preserve"' : "";
      return `<si><t${preserve}>${escapeText(escaped)}</t></si>`;
    });
    return `${DECLARATION}<sst xmlns="${NS.ss}" count="${this.strings.length}" uniqueCount="${this.strings.length}">${items.join("")}</sst>`;
  }
}

export function categoryWorkbook(
  categories: readonly string[],
  series: readonly SeriesColumn[],
): Uint8Array {
  const sheet = new Sheet();
  const categoryFormat = sheet.format(GENERAL);
  const depth = categories.length ? 1 : 0;
  if (depth) {
    sheet.widenFirstColumn();
    categories.forEach((label, offset) => sheet.write(offset + 1, 0, label, categoryFormat));
  }
  series.forEach((column, index) => {
    const format = sheet.format(column.numberFormat);
    sheet.write(0, index + depth, column.name, null);
    sheet.writeColumn(1, index + depth, column.values, format);
  });
  return sheet.save();
}
