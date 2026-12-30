# 形状块和线

`forge-conventions.md` 的补充。形状和线转成 PPTX 后是 PowerPoint 自己的形状，能在 PowerPoint 里改。

## 形状的名字

块里写哪个键，就画哪种形状。形状都画在 `bbox` 里，撑满这个框。

| 键 | 画出来 | 自己的键 |
|---|---|---|
| `rect` | 矩形 | `corner_radius`、`rcorners` |
| `circle` | 椭圆，撑满 `bbox`。框是正方形时是圆 | |
| `ellipse` | 和 `circle` 一样 | |
| `trapezoid` | 梯形，上窄下宽 | `top_ratio` |
| `chevron` | 燕尾箭头，左边凹进去，右边尖 | `tip_depth` |
| `home_plate` | 五边形箭头，左边平，右边尖 | `tip_depth` |
| `arrow` | 粗箭头 | `direction`、`shaft_width`、`head_length` |
| `arc` | 一段弧线 | `start_angle`、`sweep_angle` |
| `barc` | 一段圆环 | `start_angle`、`sweep_angle`、`thickness` |
| `pie` | 扇形 | `start_angle`、`sweep_angle` |
| `preset` | PowerPoint 的预设形状，见下面「预设形状」 | `text` |

## 形状里的字

- 形状键的值就是框里的字：`{"rect": "数字待财务确认", …}`。写 `""` 就是没有字。
- `preset` 的值是形状名，字写在 `text` 里：`{"preset": "star5", "text": "新", …}`。
- 字的写法和 `tbox` 一样，见 `forge-conventions.md` 的「字」：`\n` 分段，也能写 `runs` 和段落的列表。
- 字的写法、对齐、内边距用 `st`、`alignment`、`v_alignment`、`margin`，和 `tbox` 一样。

## 填色和描边

每种形状都能写：

| 键 | 写法 | 效果 |
|---|---|---|
| `fill` | 颜色 | 填色。不写或写 `"none"`，不填色 |
| `stroke` | 颜色 | 边线的颜色。不写，不画边线 |
| `line_width` | 数，pt | 边线多粗。不写用 PowerPoint 默认的粗细 |
| `dash` | `"solid"`、`"dashed"` 或 `"dotted"` | 边线画成实线、虚线或点线。不写是实线 |
| `opacity` | 0 到 1 的数 | 填色和边线一起变透明。1 是不透明 |
| `rot` | 数，度 | 顺时针转多少度 |
| `flip` | `"h"` 或 `"v"` | `"h"` 左右翻，`"v"` 上下翻 |
| `shadow` | `{"blur": 4, "dist": 3, "angle": 90, "color": "#40000000"}` | 加阴影。`blur` 是模糊多少 pt，`dist` 是离形状多远 pt，`angle` 是往哪个方向偏（度，0 朝右，90 朝下），`color` 是阴影色。四样都能不写，不写就是例子里的值。形状转了，影子还是朝 `angle` 那边偏 |

只描边、不填色：不写 `fill`，写 `stroke` 和 `line_width`。

```json
{"id": "frame", "rect": "", "bbox": [632, 132, 272, 120], "stroke": "#accent1", "line_width": 1.5}
```

## 每种形状自己的键

| 键 | 用在 | 写法 | 效果 |
|---|---|---|---|
| `corner_radius` | `rect` | 数，pt | 圆角的半径。不写是直角 |
| `rcorners` | `rect` | `["lt", "rt", "rb", "lb"]` 里挑几个 | 只把这几个角做成圆角：`lt` 左上，`rt` 右上，`rb` 右下，`lb` 左下。要和 `corner_radius` 一起写 |
| `top_ratio` | `trapezoid` | 0 到 1 的数 | 上边的宽是下边的几分之几 |
| `tip_depth` | `chevron`、`home_plate` | 0 到 1 的数 | 尖角的深度是框宽的几分之几 |
| `direction` | `arrow` | `"right"`、`"left"`、`"up"`、`"down"` | 箭头朝哪边。不写朝右。写别的值也朝右，并打印「注意」 |
| `shaft_width` | `arrow` | 0 到 1 的数 | 箭杆的粗细是框的几分之几。朝左右时按框高算，朝上下时按框宽算 |
| `head_length` | `arrow` | 0 到 1 的数 | 箭头尖那段的长是箭头全长的几分之几 |
| `start_angle` | `arc`、`barc`、`pie` | 数，度 | 从哪个角度开始。0 是正右（三点钟），90 是正下，270 是正上。只写 `sweep_angle` 时，从 270 开始 |
| `sweep_angle` | `arc`、`barc`、`pie` | 数，度 | 顺时针画多少度。只写 `start_angle` 时，画 90 度 |
| `thickness` | `barc` | 0 到 1 的数 | 圆环的厚度是半径的几分之几 |

- `top_ratio`、`tip_depth`、`shaft_width`、`head_length` 不写时，用 PowerPoint 的默认样子。
- `start_angle` 和 `sweep_angle` 都不写时，用 PowerPoint 的默认样子。
- `arc` 是一条弧线，用 `stroke` 和 `line_width` 定它的颜色和粗细，不写 `fill`。

## 预设形状

`{"preset": "名字", …}` 画 PowerPoint 的预设形状。名字前面可以加 `ppt.`，如 `"ppt.star5"`，效果一样。名字不在下面的表里，画成矩形，并打印「注意」。预设形状的比例由 PowerPoint 定，没有调比例的键。

能用的名字：

`accentBorderCallout1`、`accentBorderCallout2`、`accentBorderCallout3`、`accentCallout1`、`accentCallout2`、`accentCallout3`、`actionButtonBackPrevious`、`actionButtonBeginning`、`actionButtonBlank`、`actionButtonDocument`、`actionButtonEnd`、`actionButtonForwardNext`、`actionButtonHelp`、`actionButtonHome`、`actionButtonInformation`、`actionButtonMovie`、`actionButtonReturn`、`actionButtonSound`、`arc`、`bentArrow`、`bentUpArrow`、`bevel`、`blockArc`、`borderCallout1`、`borderCallout2`、`borderCallout3`、`bracePair`、`bracketPair`、`callout1`、`callout2`、`callout3`、`can`、`chartPlus`、`chartStar`、`chartX`、`chevron`、`chord`、`circularArrow`、`cloud`、`cloudCallout`、`corner`、`cornerTabs`、`cube`、`curvedDownArrow`、`curvedLeftArrow`、`curvedRightArrow`、`curvedUpArrow`、`decagon`、`diagStripe`、`diamond`、`dodecagon`、`donut`、`doubleWave`、`downArrow`、`downArrowCallout`、`ellipse`、`ellipseRibbon`、`ellipseRibbon2`、`flowChartAlternateProcess`、`flowChartCollate`、`flowChartConnector`、`flowChartDecision`、`flowChartDelay`、`flowChartDisplay`、`flowChartDocument`、`flowChartExtract`、`flowChartInputOutput`、`flowChartInternalStorage`、`flowChartMagneticDisk`、`flowChartMagneticDrum`、`flowChartMagneticTape`、`flowChartManualInput`、`flowChartManualOperation`、`flowChartMerge`、`flowChartMultidocument`、`flowChartOfflineStorage`、`flowChartOffpageConnector`、`flowChartOnlineStorage`、`flowChartOr`、`flowChartPredefinedProcess`、`flowChartPreparation`、`flowChartProcess`、`flowChartPunchedCard`、`flowChartPunchedTape`、`flowChartSort`、`flowChartSummingJunction`、`flowChartTerminator`、`foldedCorner`、`frame`、`funnel`、`gear6`、`gear9`、`halfFrame`、`heart`、`heptagon`、`hexagon`、`homePlate`、`horizontalScroll`、`irregularSeal1`、`irregularSeal2`、`leftArrow`、`leftArrowCallout`、`leftBrace`、`leftBracket`、`leftCircularArrow`、`leftRightArrow`、`leftRightArrowCallout`、`leftRightCircularArrow`、`leftRightRibbon`、`leftRightUpArrow`、`leftUpArrow`、`lightningBolt`、`lineInv`、`mathDivide`、`mathEqual`、`mathMinus`、`mathMultiply`、`mathNotEqual`、`mathPlus`、`moon`、`noSmoking`、`nonIsoscelesTrapezoid`、`notchedRightArrow`、`octagon`、`parallelogram`、`pentagon`、`pie`、`pieWedge`、`plaque`、`plaqueTabs`、`plus`、`quadArrow`、`quadArrowCallout`、`rect`、`ribbon`、`ribbon2`、`rightArrow`、`rightArrowCallout`、`rightBrace`、`rightBracket`、`round1Rect`、`round2DiagRect`、`round2SameRect`、`roundRect`、`rtTriangle`、`smileyFace`、`snip1Rect`、`snip2DiagRect`、`snip2SameRect`、`snipRoundRect`、`squareTabs`、`star10`、`star12`、`star16`、`star24`、`star32`、`star4`、`star5`、`star6`、`star7`、`star8`、`stripedRightArrow`、`sun`、`swooshArrow`、`teardrop`、`trapezoid`、`triangle`、`upArrow`、`upArrowCallout`、`upDownArrow`、`upDownArrowCallout`、`uturnArrow`、`verticalScroll`、`wave`、`wedgeEllipseCallout`、`wedgeRectCallout`、`wedgeRoundRectCallout`

## 线

线有三种：`line` 一条直线，`lines` 一条折线，`path` 任意路径。

```json
{"id": "rule", "line": "0,0->848,0", "bbox": [56, 120, 848, 0], "stroke": "#40tx2", "line_width": 0.75},
{"id": "trend", "lines": "0,80 120,60 240,20", "bbox": [56, 300, 240, 80], "stroke": "#accent1", "line_width": 2},
{"id": "tri", "path": "M0,40 L40,0 L80,40 Z", "bbox": [700, 300, 80, 40], "fill": "#accent2"}
```

| 键 | 写法 | 效果 |
|---|---|---|
| `line` | `"x1,y1->x2,y2"`，pt | 从第一个点画到第二个点 |
| `lines` | `"x1,y1 x2,y2 x3,y3"`，点和点之间用空格隔开 | 依次连起这些点。至少两个点 |
| `path` | SVG 路径的写法，认 `M`、`L`、`H`、`V`、`Q`、`C`、`A`、`Z`，小写是相对坐标 | 照路径画 |
| `bbox` | `[左, 上, 宽, 高]` | 写了 `bbox`，点的坐标从 `bbox` 的左上角算。不写，从页面左上角算 |

- 线的颜色、粗细、虚线、透明用 `stroke`、`line_width`、`dash`、`opacity`，阴影用 `shadow`，写法和形状一样。
- 三种线都能用 `rot` 转，绕着自己的中心转，写法和形状一样。`flip` 只管 `lines` 和 `path`；`line` 要反过来，对调两个点。
- `line` 和 `lines` 不写 `stroke` 时画黑线。`path` 不写 `stroke` 时不画边线。
- `lines` 写了 `fill`，把这些点首尾连起来围成的形状填色。`path` 写了 `fill`，填路径围出来的地方。
- `lines` 和 `path` 能用 `text` 放字。`line` 不能放字。

线头：

| 键 | 写法 | 效果 |
|---|---|---|
| `line_ends` | `[起点, 终点]` | 两头各加什么。能写 `"triangle"`、`"stealth"`、`"diamond"`、`"oval"`、`"arrow"`。写 `"none"` 这一头什么也不加 |

- 只要终点带箭头，写 `"line_ends": ["none", "triangle"]`。
- 三种线都能加。`lines` 和 `path` 的箭头顺着最后一段的方向。`path` 用 `Z` 封了口就没有头尾，不画箭头。
- 列表里有 `"round"`，线的两头画成圆头。
