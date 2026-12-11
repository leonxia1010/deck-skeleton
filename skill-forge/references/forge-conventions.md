# forge 稿子写法约定

这份约定只讲格式：文件怎么放，块怎么写，颜色、字、页码怎么引用。版面和内容怎么做，这里不管。

示范稿在 `skill-forge/template/`。照着它写。

## 文件

```
稿子目录/
  deck.json          标题、版本、导出名、底版
  deck.forge         全稿共用：尺寸、语言、主题色和字体、样式名、参考线、母版
  pages/03-plan.forge  一页一个文件
  assets/            图片
```

- forge 文件是 JSON。
- 页面文件名开头的数字只管顺序。后面那段是页面名字，批注按它存。调顺序只改数字，名字不动。
- 排法固定：顶层的键一行一个，一块一行，一条讲稿一行，`group` 里的块一行一个。改完跑一次 `fmt`，它把排法理好，补上缺的 id，只写有变化的文件：

  ```sh
  bun skeleton/cli.js fmt
  ```

## 一页

```json
{
  "master": true,
  "zh": {
    "title": "开店清单",
    "blocks": [
      {"id": "title", "tbox": "上半年先开 7 家", "bbox": [56, 52, 800, 36], "st": "@title"}
    ],
    "notes": [
      {"text": "重点讲上海四家。"}
    ]
  },
  "en": {
    "title": "Store list",
    "blocks": [
      {"id": "title", "tbox": "7 stores in the first half", "bbox": [56, 52, 800, 36], "st": "@title"}
    ],
    "notes": []
  }
}
```

- `deck.forge` 的 `langs` 里每种语言，每页都要有一份。不想放的页写 `"hidden": true`。
- `title`：这一页的短标题，不画在页面上。页面上看得见的标题另写一块。
- `"master": false`：这一页不放母版。
- `"for": ["internal"]`：整页只给这些人看。
- `"bg_color"`：这一页的底色，也写主题色名字，如 `"#bg2"`。

## 块

块就是 forge 的块：`tbox`（字）、`rect` 和其他形状、`image`、`table`、`chart`、`line`、`group`。`bbox` 是 `[左, 上, 宽, 高]`，单位 pt，从页面左上角算。页面大小在 `deck.forge` 的 `width`、`height`。

forge 版的块多三样：

- **`id`**：块的名字。批注、改动记录、两种语言配对都按它认。一种语言里不能重复。新块可以不写，`pptx` 和 `fmt` 会补上 `b1`、`b2` 这样的 id。
- **`for`**：只给哪些人看，如 `["internal"]`。不写就是人人都看。每个版本给谁看，在 `deck.json` 的 `versions` 里定。默认三版：对外 `external`、对内 `internal`、讲者 `presenter`。
- **`st` 里的 `@样式名`**：见下面「字」。

改稿时：

- 直接改 forge 文件。改字、改位置、改颜色，都在原来那块上改，`id` 不动。
- 删一块就删那一行。加一块就加一行。
- 不要整页删了重写。`id` 一换，批注和改动记录就对不上了。

## 颜色

颜色写主题色的名字，如 `"fill": "#accent1"`。值在 `deck.forge` 的 `theme.colors` 里定一次。改那里一行，整份稿子跟着变。转成 PPTX 以后，这些块用的也是 PowerPoint 的主题色。

12 个名字：

| 名字 | 用在 |
|---|---|
| `tx1` | 正文字 |
| `bg1` | 页面底色 |
| `tx2` | 次要的字：副标题、出处、页脚 |
| `bg2` | 次要的底色：卡片、表格的浅底 |
| `accent1` | 第一强调色。图表的数据没写颜色时，第一组用它 |
| `accent2` | 第二强调色。图表第二组数据默认用它 |
| `accent3` | 第三强调色 |
| `accent4` | 第四强调色 |
| `accent5` | 第五强调色 |
| `accent6` | 第六强调色 |
| `hlink` | 链接 |
| `folHlink` | 点过的链接 |

- 填充、描边、字色、表格、图表的颜色都能写名字。
- 半透明：名字前加两位十六进制的不透明度。`#80accent1` 约一半，`#40tx2` 约四分之一。
- 写色值 `#RRGGBB` 的时候：这个颜色不该跟着主题变，比如别家的品牌色。图片里的颜色（logo、SVG）本来就是固定的。

## 字

字号、粗细、颜色写成样式名。样式在 `deck.forge` 的 `styles` 里定一次：

```json
"styles": {
  "title": "24pt, bold, #tx1",
  "small": "9pt, #tx2"
}
```

块里写 `"st": "@title"`。后面还能接别的写法，写在后面的盖前面的：`"@title, #bg1"` 是白字的标题。

- `st` 能写的：字号 `14pt`；`bold`、`italic`、`underline`、`strike`；颜色；字体 `lt:Arial`（西文）、`ea:Noto Sans SC`（中文）。
- 样式里不能再写 `@样式名`。
- `deck.forge` 的 `st` 是全稿的默认字。
- `theme.fonts` 定主题字体：`major` 用于标题，`minor` 用于正文，每个分 `latin` 和 `ea`。
- 一段字里分几种写法，用 `runs`：`{"runs": [{"text": "四家", "st": "@label"}, {"text": "在上海"}]}`。`runs` 里的 `st` 也能写 `@样式名`。

## 页码

页码写成字段，不写数字：

```json
{"id": "page", "tbox": {"runs": [{"field": "page"}]}, "bbox": [844, 506, 60, 16], "st": "@small"}
```

转成 PPTX 后是 PowerPoint 的页码。调了顺序、加了页，它自己变。页码通常放在母版里。

## 两种语言

- `deck.forge` 的 `langs` 列出语言，第一种是默认语言，如 `["zh", "en"]`。
- 同一个东西在两种语言里用同一个 `id`。只在一种语言里有的块，用另一种语言里没用过的 `id`。
- 两种语言的位置各写各的。

## 讲稿

- 每种语言一个 `notes` 列表，一条一个 `{"text": "…"}`。
- 只给自己人的一条加 `"for": ["internal"]`。
- 对外版不带讲稿。讲者版带上，进 PPT 每页的备注。

## 母版

- 母版写在 `deck.forge` 的 `master` 里，按语言各一个块列表。没有母版的语言写 `"en": []`。
- 母版的块画在每一页最底下，页面上的块盖在它上面。
- 两种语言的母版也用同一个 `id`。母版的 `id` 不要和页面里的重名，两样是拼在一页上画的。
- 用了底版（`deck.json` 的 `pptx.template`）时，母版不画进 PPTX，用底版自己的。

## 稿子目录里不放生成脚本

不写脚本来生成 forge 文件。直接改 forge 文件。脚本一跑会重新生成整页，冲掉 `id`，也冲掉在页面上改过的东西。

## 检查

```sh
bun skeleton/cli.js check
bun skeleton/cli.js pptx
```

- `check` 在浏览器里量每一块：字超出自己的框，报出第几页、块 id、超出多少。框是固定的，字多了不会把下面的东西推开。
- `pptx` 每种语言出一个 PPTX，放在稿子目录里。顺手补上缺的 `id`。
- 打印了「注意」就是有问题，照着改。没有「注意」才算干净。
- `--lang zh` 只出一种语言，`--presenter` 出带讲稿的讲者版，`--version internal` 出别的版本。
- 打开 `index.html` 和 PPTX 看每一页。
