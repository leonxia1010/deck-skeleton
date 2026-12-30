# 表格块

`forge-conventions.md` 的补充。表格转成 PPTX 后是 PowerPoint 自己的表格，字能在 PowerPoint 里改。

```json
{"id": "stores", "table": [{"tr": ["城市", "新店", "开业时间"], "fill": "#accent1", "st": "bold, #bg1"}, {"tr": ["上海", "4", "3 月起"]}, {"tr": ["合计", "12", ""], "fill": "#bg2", "st": "bold"}], "bbox": [56, 136, 520, 108], "col_widths": [200, 120, 200], "row_heights": [36, 36, 36], "st": "@body", "v_alignment": "center", "bw_bottom": 0.75, "stroke": "#40tx2"}
```

## 行和格

- `table` 是行的列表，从上往下。
- 一行写成 `{"tr": [格, 格, …], …}`，`…` 处能写只管这一行的键（见下面「线、底色和字」）。也能直接写 `[格, 格, …]`。
- 列数按最长的一行算。短的行后面补空格。
- 一格写成字，如 `"上海"`，`\n` 分段。
- 要给一格单独设写法时，写成 `{"text": "上海", …}`，或 `{"runs": […], …}`。`…` 处能写只管这一格的键。字的写法见 `forge-conventions.md` 的「字」。

## 列宽和行高

| 键 | 写法 | 效果 |
|---|---|---|
| `col_widths` | 每列的宽，pt，如 `[200, 120, 200]` | 个数要等于列数。表格实际的宽是各列加起来，不看 `bbox` 的宽 |
| `row_heights` | 每行的高，pt，如 `[36, 36, 36]` | 个数要等于行数。表格实际的高是各行加起来，不看 `bbox` 的高 |

- 不写 `row_heights`，各行平分 `bbox` 的高。
- 不写 `col_widths`，各列平分 `bbox` 的宽。
- 个数不对或里面不是数，按平分画，并打印「注意」。

## 线、底色和字

下面这些键能写在表格块上、行上、格上。写在块上管所有格，写在行上管这一行的格，写在格上只管这一格。里层的盖外层的。

| 键 | 写法 | 效果 |
|---|---|---|
| `fill` | 颜色 | 格的底色。写在块上是每一格都填，不是整张表的底 |
| `st` | 字的写法，能用 `@样式名` | 格里的字 |
| `alignment` | `"left"`、`"center"`、`"right"`、`"justify"`、`"distributed"` | 字左右怎么对齐。不写是 `left` |
| `v_alignment` | `"top"`、`"center"`、`"bottom"` | 字在格里上下怎么对齐。不写是 `top` |
| `margin` | `[左, 右, 上, 下]`，pt | 字离格边多远。不写和 PowerPoint 一样：左右 7.2pt，上下 3.6pt |
| `stroke` | 颜色 | 格线的颜色。不写是黑色 |
| `bw_left`、`bw_right`、`bw_top`、`bw_bottom` | 数，pt | 格的左、右、上、下边线有多粗。不写是 0，不画线 |

- 两格挨着的那条线，两边写的粗细不一样时，按粗的画。
- `line_spacing`、`space_before`、`space_after` 也能这样写，意思和 `forge-conventions.md` 的「字」一样。

## table_style：标题行、条纹、合计行

一整张表的样子写在块上的 `table_style` 里，按位置分块写。表格加一行、删一行，条纹自己接着排，合计行还是最后一行。

```json
"table_style": {
  "all": {"fill": "#bg2", "st": "#tx1", "stroke": "#bg1", "bw_inside_h": 1},
  "odd_rows": {"fill": "#20accent1"},
  "last_row": {"st": "bold", "bw_top": 2, "stroke": "#accent1"},
  "first_row": {"fill": "#accent1", "st": "bold, #bg1"}
}
```

| 键 | 管哪些格 |
|---|---|
| `all` | 整张表 |
| `odd_rows`、`even_rows` | 横的条纹：单数行、双数行 |
| `odd_cols`、`even_cols` | 竖的条纹：单数列、双数列 |
| `last_col`、`first_col` | 最后一列、第一列 |
| `last_row`、`first_row` | 合计行、标题行 |
| `bottom_right`、`bottom_left`、`top_right`、`top_left` | 四个角上的格 |

- 一格同时在几块里，照表里的顺序，写在下面的盖上面的。块、行、格上自己写的键再盖过 `table_style`。
- 写了 `first_row`，条纹从第二行开始数，标题行不算；`last_row`、`first_col`、`last_col` 也一样不算进条纹。只要它不算、不改样子，写 `{}`。
- 每一块里能写上面「线、底色和字」那张表里的键。`bw_left`、`bw_right`、`bw_top`、`bw_bottom` 在这里是这一块最外面的四条边；块里面格和格之间的线写 `bw_inside_h`（横的）和 `bw_inside_v`（竖的）。
- 线的颜色用写了这条线的那一块的 `stroke`。块、行、格上写了 `stroke`，用后写的。
- 转成 PPTX 后，每格的底色和线都直接写在格上。在 PowerPoint 里加一行，条纹不会自己接着排。
- 写了别的名字，那一块不管用，打印「注意」。

## 合并格

- 一格往右占几列，写 `"colspan": 2`。往下占几行，写 `"rowspan": 2`。
- 被它盖住的格写 `{"merged": true}`，位置留着，不要删掉。漏写 `merged`，这一格的字和线也不画；格里有字，打印「注意」。
- 两处合并不能叠在一起。先写的照合并，后写的那一格不合并，打印「注意」。
- 合并出了表格的边，这一格不合并，打印「注意」。

```json
{"tr": [{"text": "华东", "rowspan": 2}, "上海", "4"]},
{"tr": [{"merged": true}, "杭州", "2"]}
```

## 放的地方

表格不能放进写了 `"local_coord": true` 的 `group`。放进去，网页和 PPTX 里都不画，打印「注意」。

表格转不了。写了 `rot` 不起作用，网页和 PPTX 里都正着放，`build`、`check`、`pptx` 打印「注意」。
