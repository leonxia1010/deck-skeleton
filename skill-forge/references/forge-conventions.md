# forge 稿子写法约定

这份约定只讲格式：文件怎么放，块怎么写，颜色、字、页码怎么引用。版面和内容怎么做，这里不管。

示范稿在 `skill-forge/template/`。照着它写。

形状和线、表格、图表的写法，分别在同一目录的 `forge-shapes.md`、`forge-tables.md`、`forge-charts.md`。

## 文件

```
稿子目录/
  deck.json          标题、版本、导出名、客户模板
  deck.forge         全稿共用：尺寸、语言、主题色和字体、样式名、参考线、母版、版式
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
- `"layout": "内页"`：这一页用哪个版式。不写就只有母版。
- `"master": false`：这一页不画母版和版式的块，底色照旧。
- `"for": ["internal"]`：整页只给这些人看。
- `"bg_color"`：这一页的底色，也写主题色名字，如 `"#bg2"`。

## 块

块就是 forge 的块。块里写哪个键，就是哪种块：

| 键 | 是什么 | 写法 |
|---|---|---|
| `tbox` | 字 | 下面「字」 |
| `rect`、`circle`、`ellipse`、`trapezoid`、`chevron`、`home_plate`、`arrow`、`arc`、`barc`、`pie`、`preset` | 形状。键的值是框里的字 | `forge-shapes.md` |
| `line`、`lines`、`path` | 线 | `forge-shapes.md` |
| `table` | 表格 | `forge-tables.md` |
| `chart` | 图表 | `forge-charts.md` |
| `image` | 图片，值是图片文件的路径，如 `"assets/logo.svg"` | |
| `group` | 一组块，值是块的列表 | |

`bbox` 是 `[左, 上, 宽, 高]`，单位 pt，从页面左上角算。页面大小在 `deck.forge` 的 `width`、`height`。

forge 版的块多三样：

- **`id`**：块的名字。批注、改动记录、两种语言配对都按它认。一种语言里不能重复。新块可以不写，`pptx` 和 `fmt` 会补上 `b1`、`b2` 这样的 id。
- **`for`**：只给哪些人看，如 `["internal"]`。不写就是人人都看。每个版本给谁看，在 `deck.json` 的 `versions` 里定，见下面「deck.json」。默认三版：对外 `external`、对内 `internal`、讲者 `presenter`。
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
- 写了 `ea`，网页和 PPTX 的中文都用它。选客户电脑上也有的字体：没有的话，PowerPoint 会自己换一个。

### 一块里的字

`tbox` 的值、形状键的值、表格的一格，都能写成下面三种：

| 写法 | 例子 | 效果 |
|---|---|---|
| 一串字 | `"第一段\n第二段"` | `\n` 分段 |
| 带 `runs` 的一段 | `{"runs": [{"text": "四家", "st": "@label"}, {"text": "在上海"}]}` | 一段字里分几种写法。`runs` 里的 `\n` 是段里换行，不分段 |
| 段的列表 | `[{"text": "第一条", "list": "ol"}, {"text": "第二条", "list": "ol"}]` | 一项一段，每段能有自己的写法。一项的 `text` 里写 `\n`，分成写法一样的几段。一项也能写成带 `runs` 的 `{…}` |

`runs` 里每一项能写：

| 键 | 写法 | 效果 |
|---|---|---|
| `text` | 字 | 这一小段的字 |
| `st` | 字的写法，能用 `@样式名` | 只管这一小段 |
| `href` | 网址，如 `"https://example.com"`、`"mailto:a@example.com"` | 点了打开链接。字色照 `st` 来，要链接色就写 `#hlink` |
| `field` | `"page"` | 页码，见下面「页码」 |
| `baseline` | 数，字号的百分之几；上标写 `30`，下标写 `-25` | 字往上（负数往下）挪这么多，字缩到三分之二大。和 PowerPoint 的上标、下标一样，如 `{"text": "2", "baseline": 30}` |

### 段落

下面这些写在块上，管这块的每一段。写在段的列表里的一项上，只管这一段，盖过块上的。

| 键 | 写法 | 效果 |
|---|---|---|
| `alignment` | `"left"`、`"center"`、`"right"`、`"justify"`、`"distributed"` | 左右怎么对齐：靠左、居中、靠右、两端对齐、分散对齐。不写是 `left` |
| `line_spacing` | 数，如 `1.3`；或 `"20pt"` | 行距。数是单倍行距的几倍。`"20pt"` 是固定 20pt |
| `space_before` | 数，pt | 段前空多少。不写是 0 |
| `space_after` | 数，pt | 段后空多少。不写是 0 |
| `st` | 字的写法 | 写在段的列表里的一项上，只管这一段的字 |
| `list` | 见下表 | 段前加项目符号或编号。写在段的列表里的一项上，写在块上不管用 |

`list` 的值：

| 值 | 效果 |
|---|---|
| `"ul"` | 圆点 `•` |
| `"ul, –"` | 用逗号后面的字当符号，这里是 `–` |
| `"ol"` | 编号 1. 2. 3. |
| `"ol, a"`、`"ol, A"`、`"ol, i"`、`"ol, I"` | 编号 a. b. c.、A. B. C.、i. ii. iii.、I. II. III. |
| `"ol, 1@{})"`、`"ol, 1@({})"` | 编号 1) 2) 3)、(1) (2) (3)。`{}` 是编号的位置。`a`、`A`、`i`、`I` 也能这样写 |
| `"ul1"`、`"ol1"` | 第二层，多缩进一级。`"ul2"` 是第三层，依此类推 |

- 一块里连着几段都写 `"ol"`，编号接着往下数。
- 符号或编号占 18pt 宽，字从它后面开始。要别的宽，在同一项里写 `"list_indent": 24`。

### 框

下面这些写在块上。表格的写法见 `forge-tables.md`。

| 键 | 写法 | 效果 |
|---|---|---|
| `v_alignment` | `"top"`、`"center"`、`"bottom"` | 字在框里上下怎么对齐。不写是 `top` |
| `margin` | `[左, 右, 上, 下]`，pt | 字离框边多远。不写和 PowerPoint 一样：左右 7.2pt，上下 3.6pt。要字贴着框边写 `[0, 0, 0, 0]` |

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
- 讲稿进 PPT 每页的备注。

默认三版里，页面上的块和讲稿这样带：

| 版本 | 页面上的块 | 讲稿 |
|---|---|---|
| 对外 `external` | 不写 `for` 的块，和 `for` 里有 `external` 的块 | 不带 |
| 对内 `internal` | 不写 `for` 的块，和 `for` 里有 `internal` 的块 | 不写 `for` 的讲稿，和 `for` 里有 `internal` 的讲稿 |
| 讲者 `presenter` | 和对外版一样 | 和对内版一样 |

讲者版的页面和对外版一样，只多了讲稿。规则见下面「deck.json」的 `versions`。

## 母版和版式

和 PowerPoint 一样分三层：母版在最下，版式在中间，页面在最上。

```json
"master": {"bg_color": "#FFFFFF", "zh": […], "en": […]},
"layouts": {
  "内页": {"bg_color": "#F7F7F7", "zh": […], "en": […]},
  "图底": {"bg_image": "assets/master/底图.png", "zh": […], "en": […]},
  "封面": {"master": false, "zh": […], "en": […]}
}
```

- 母版写在 `deck.forge` 的 `master` 里，按语言各一个块列表。每页都有。没有母版的语言写 `"en": []`。
- 版式写在 `layouts` 里，名字随便起，按语言各一个块列表。页面写 `"layout": "内页"` 选它。网页上「开始」里的「版式」也能换，存进页面的 `layout`。
- 版式写 `"master": false`：用这个版式的页不画母版的块。
- 底图：母版和版式可以写 `"bg_image"`，值是图片文件的路径，铺满整页。它和 `bg_color` 一样是「底」，不是块：画在所有块下面，点不中，PPTX 里是真的背景。
- 底色和底图一起看：页面写了 `bg_color` 用页面的，再看版式，再看母版，取最先写了 `bg_color` 或 `bg_image` 的那一层；都没写用主题的 `bg1`。一层里两个都写，图在色上面。页面写 `"master": false`，底还在。
- 两种语言用同一个 `id`。母版、版式的 `id` 不要和页面里的重名。同一种语言里，母版和各版式之间也不能重名，重名了拼装时报错。
- 页码、页脚放在母版或版式里。封面不要页码，就把页码放在「内页」版式里。
- 在页面上点不中母版和版式的块。要改，在网页上按 M 进母版视图改，或者直接改 `deck.forge`。
- 网页上能给版式改名：母版视图里双击左栏版式下面的名字，或者右键、点「开始」里的「重命名」。`layouts` 里换成新名字，顺序不变，用它的页面的 `layout` 一起换。母版就叫「母版」，不能改名。
- 网页上能新建、复制、删除版式：母版视图里右键左栏的版式，或者点「开始」里的「新建」「复制」「删除」。
  - 新建的是空版式：显示母版，没有块，排在选中的版式后面；选中的是母版就排在最后。
  - 复制的排在原版式后面，叫「原名 副本」。底色、底图、要不要显示母版、块都一样，块的 `id` 换成新的（`hero` 变成 `hero_2`），两种语言里还是同一个。
  - 有页面在用的版式删不掉，网页上说第几页在用，先给这些页换版式。
- `layouts` 里写的顺序就是网页左栏和 PPTX 里的顺序。
- 转成 PPTX 后是真的 PowerPoint 母版和版式。客户在母版视图里改一次，用到它的页都变。

## 客户的 PPT 模板

```sh
bun skeleton/cli.js import-template assets/tpl/模板.pptx
```

- 跑一次，模板母版上看得见的东西搬进 `master`，每个有东西的版式搬进 `layouts`，名字不变。模板的占位符不搬。
- 模板里几个版式同名（两个母版各带一套默认版式时常见）：照样都导入，第一个用原名，后面的加序号，如「Title Slide 2」。清单里说它原来叫什么、现在叫什么。
- 导入时每个版式写 `"from"`，记着它是模板里的哪个版式：写字符串就是模板里的版式名（同名里的第一个）；同名里的第 n 个（n 从 2 起）写 `{"name": "Title Slide", "nth": 2}`。转 PPTX 时按 `from` 找模板里的版式，所以版式在 `deck.forge` 里改了名也还画在原来那个版式上，PPTX 里用 `deck.forge` 的名字。没写 `from` 的版式（以前导入的、没用模板的）按版式自己的名字找。`from` 是导入时记下的，别手改。在网页上给没写 `from` 的版式改名、复制时，导入过模板的稿子会写上 `"from": "原来的名字"`；几个版式写同一个 `from`，PPTX 里各是一个版式，原件和占位符都在；`from` 对不上模板里任何版式（自己加的版式）的，转 PPTX 时照没有模板版式新建一个。
- 图片存进 `assets/master/`。模板用图片做底的，写成那一层的 `bg_image`。画布大小、主题色、主题字体一起抄进 `deck.forge`。
- 搬来的块带 `"from"`，值是模板里那个形状的编号。自己加的块不带。
- 搬不了的形状（表格、图表、SmartArt、浏览器画不了的图片）成为原件：`{"keep": 7, "name": "图表 3", "bbox": […]}`。PPTX 里原样保留，网页上画一个带名字的虚线框。原件只能删，不能挪、不能改。只能放在母版和版式里。
- 导入后打印清单：搬了什么，哪些成了原件，模板的页码占位符在哪。页码要自己加一块。
- 模板母版和版式上的动画，转 PPTX 时跟着原来那个形状走。跟不上的去掉：形状在组里、搬过来成了好几块、藏起来的，导入清单里点名；之后在 `deck.forge` 里删了那块，它的动画也跟着没了。
- `deck.json` 的 `pptx.layout`、`pptx.layouts` 搬到各页的 `layout`，再从 `deck.json` 拿掉。
- 稿子里已经有页面、画布又和模板不一样时，导入停下，不自动缩放。
- 之后网页不看模板文件。转 PPTX 时拿它当外壳：占位符留着，母版和版式照 `deck.forge` 重画。PPTX 里只有 `deck.forge` 的 `layouts` 里写着的版式，删掉的不出现。有页面没选版式，或者一个版式都没写时，多一个空白版式，排在最后。
- 只有占位符、也没有页面用的版式不搬，清单里点名。要在 PPTX 里留着哪个，在 `layouts` 里加一行，如 `"Title Slide": {"from": "Title Slide", "zh": [], "en": []}`。
- 客户发了新模板：再跑一次。先列出会换掉什么，加 `--replace` 才换。带 `from` 的块换新，自己加的块留下。版式按 `from` 对上次导入的那个（没写 `from` 的按名字对），改过名的版式留着你起的名字，不当成新版式；复制出来的一起换新。在网页上删掉的版式，新模板里还有的话会再搬进来。
- 模板文件改了没重新导入，稿子不变，`build` 和 `check` 提醒。
- `deck.json` 写了模板但没导入过，`build`、`serve`、`pptx`、`pdf`、`check` 停下，提示跑 `import-template`。

## 转场和逐项出现

网页放映时和 PPTX 在 PowerPoint 里放映时一样动。

转场写在 `deck.forge` 顶层，全稿都用；一页里另写一个，只换这一页：

```json
{"schema": "deck.v1", "transition": "fade", "…": "…"}
```

```json
{"transition": "push", "zh": {"blocks": []}, "en": {"blocks": []}}
```

- 可以写 `"fade"`（淡入）、`"push"`（新的一页从右边推进来）。一页写 `"none"` 是这一页不转场。都不写就没有转场。
- 转场在往后翻到这一页时放。往回翻不放。

逐项出现写在块上：

```json
{"id": "c1", "rect": "", "bbox": [56, 140, 272, 300], "fill": "#bg2", "step": 1}
{"id": "c2", "tbox": "…", "bbox": [344, 140, 272, 300], "step": 2, "enter": "fly-left"}
{"id": "list", "tbox": [{"text": "第一条"}, {"text": "第二条"}], "bbox": [56, 460, 800, 60], "step": 3, "build": "paragraph"}
```

- `step`：放映时第几下出来，写正整数。同一页里数字一样的一起出来。不写 `step` 的块一开始就在。
- `enter`：怎么出来。不写是 `"fade"`。

  | 写法 | 效果 |
  |---|---|
  | `"appear"` | 直接出现 |
  | `"fade"` | 淡入 |
  | `"fly"` | 从下面飞进来 |
  | `"fly-left"`、`"fly-right"`、`"fly-top"`、`"fly-bottom"` | 从左边、右边、上面、下面飞进来 |
  | `"wipe"` | 从下往上擦出来 |
  | `"wipe-left"`、`"wipe-right"`、`"wipe-top"`、`"wipe-bottom"` | 从左边、右边、上面、下面擦出来 |
  | `"zoom"` | 从中心放大出来 |

- `"build": "paragraph"`：只写在有字的块上。这块从它的 `step` 开始一段占一下：第一段在第 `step` 下，第二段在第 `step + 1` 下，空段不占。和后面几下数字一样的块跟着那一段一起出来。形状有底色时，底色和第一段一起出来。
- 这三个键不分语言：写在一种语言的块上就行，另一种语言里同一个 `id` 的块一起动。两种语言都写时要写成一样。
- 写在块的最外层。`group` 里的块不能单独出来，写在 `group` 上，整组一起出来。母版和版式里的块不做逐项出现。
- 一页里所有步出完，再按一下才翻页。往回翻到的页是出完的样子。总览、讲者视图的下一页、PDF、打印都是出完的样子。编辑视图里不动，所有块都在。

## deck.json

```json
{
  "title": {"zh": "云杉咖啡 2027 年开店计划", "en": "Spruce Coffee 2027 Store Plan"},
  "output": "store-plan",
  "versions": {
    "external": {"name": {"zh": "对外", "en": "External"}, "audience": "external", "notes": false},
    "internal": {"name": {"zh": "对内", "en": "Internal"}, "audience": "internal", "notes": "internal"},
    "presenter": {"name": {"zh": "讲者", "en": "Presenter"}, "audience": "external", "notes": "internal"}
  },
  "pptx": {"template": "assets/tpl/模板.pptx"}
}
```

每个键都能不写。

| 键 | 写法 | 效果 |
|---|---|---|
| `title` | 一串字，或按语言写 `{"zh": "…", "en": "…"}` | 稿子的标题，写进 PPTX 的文件属性。不写用稿子目录的名字 |
| `output` | 文件名的开头，如 `"store-plan"`。后面带不带 `.html` 都行 | 转出来的文件叫什么。不写用稿子目录的名字 |
| `versions` | 见下面 | 有哪几个版本，每版给谁看 |
| `pptx.template` | 客户模板的路径，从稿子目录算。`import-template` 会写上 | 转 PPTX 时拿它当外壳。见上面「客户的 PPT 模板」 |

转出来的 PPTX 叫 `开头-语言-版本.pptx`。默认语言不加 `-语言`，对外版不加 `-版本`。上面的例子转出：

- `store-plan.pptx`：中文对外版
- `store-plan-en.pptx`：英文对外版
- `store-plan-presenter.pptx`：中文讲者版
- `store-plan-en-presenter.pptx`：英文讲者版

`versions` 每一项的键是版本名，值是：

| 键 | 写法 | 效果 |
|---|---|---|
| `name` | 一串字，或 `{"zh": "…", "en": "…"}` | 版本叫什么，转完时打印出来。不写用版本名 |
| `audience` | 一个人群名，如 `"external"` | 一定要写。块和整页写了 `for` 的，`for` 里有这个名字才出现。不写 `for` 的都出现 |
| `notes` | `false`，或一个人群名，如 `"internal"` | `false` 不带讲稿。写人群名时，带不写 `for` 的讲稿，和 `for` 里有这个名字的讲稿。不写是 `false` |

- 版本名和人群名只用字母、数字、`_`、`-`。版本名会进文件名。
- 不写 `versions`，就是例子里的三版。写了 `versions`，只有写出来的这几版，不和默认的三版合并。
- `pptx` 命令不加 `--version` 时转 `external`，加 `--presenter` 时转 `presenter`。自己写 `versions` 时留着这两个名字，不然要用 `--version` 指定版本。

## 稿子目录里不放生成脚本

不写脚本来生成 forge 文件。直接改 forge 文件。脚本一跑会重新生成整页，冲掉 `id`，也冲掉在页面上改过的东西。

## 检查

```sh
bun skeleton/cli.js check
bun skeleton/cli.js pptx
```

- `check` 在浏览器里量每一块：字超出自己的框，报出第几页、块 id、超出多少。框是固定的，字多了不会把下面的东西推开。
- `check` 也报写错的 `transition`、`step`、`enter`、`build`，说出哪一页哪一块、可以写什么。
- `pptx` 每种语言出一个 PPTX，放在稿子目录里。顺手补上缺的 `id`。
- 打印了「注意」就是有问题，照着改。没有「注意」才算干净。
- `--lang zh` 只出一种语言，`--presenter` 出带讲稿的讲者版，`--version internal` 出别的版本。
- 打开 `index.html` 和 PPTX 看每一页。
