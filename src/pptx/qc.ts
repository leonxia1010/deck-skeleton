import { formatG } from "../python.ts";

export type Placed = Readonly<{
  slide: number;
  path: string;
  id: string | null;
  bbox: readonly [number, number, number, number];
  hasText: boolean;
}>;

function placeOf({ slide, path, id }: Placed): string {
  const layer = /^layouts\/(.+?)\/\d/.exec(path);
  const where = slide ? `第 ${slide} 页` : layer ? `版式「${layer[1]}」` : "母版";
  return `${where}的${id === null ? `一块（${path}）` : `块 ${id} `}`;
}

export function checkBounds(
  placed: Iterable<Placed>,
  width: number,
  height: number,
  tolerance = 0.5,
): string[] {
  const warnings: string[] = [];
  for (const item of placed) {
    if (!item.hasText) continue;
    const [left, top, itemWidth, itemHeight] = item.bbox;
    const outside =
      left < -tolerance ||
      top < -tolerance ||
      left + itemWidth > width + tolerance ||
      top + itemHeight > height + tolerance;
    if (outside)
      warnings.push(
        `${placeOf(item)}超出画布：位置和大小 [${item.bbox.map(formatG).join(", ")}]，画布 ${formatG(width)}×${formatG(height)}，单位 pt。伸到外面的部分放映时看不到`,
      );
  }
  return warnings;
}
