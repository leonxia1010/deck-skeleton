"""按数字画图表。拼装时把页面里的空图表容器填上画好的柱子、线、饼。

页面上只写一份数字：
  <div class="chart" data-chart='{"type":"column","categories":["甲","乙"],"series":[{"name":"销量","values":[10,20]}]}'></div>

网页上的图和以后转 PPT 的原生图表都从这一份数字来。容器的位置和大小由页面的样式定，画出来的图撑满容器。
type：column 竖柱、bar 横条、line 折线、pie 饼、doughnut 环。
可选：
  stacked    true 时多组数叠成一根（只用于竖柱和横条，不能有负数）
  prefix / suffix   数字前后的单位
  highlight  要强调的类别名，其余变灰
  labels     false 不标数字
竖柱、横条、折线可以有负数，零线自动移到相应位置。饼和环不行。
颜色和字号用 theme.css 里的 --chart-* 变量改，见 deck.css。
"""
import html
import json
import math
import re

TYPES = ("column", "bar", "line", "pie", "doughnut")
CHART_TAG = re.compile(r"(<(\w+)\b[^>]*?\bdata-chart='([^']*)'[^>]*>)\s*(</\2>)")


def fmt(v, spec):
    text = f"{v:,}" if isinstance(v, int) else f"{v:,.10g}"
    return html.escape(f"{spec.get('prefix', '')}{text}{spec.get('suffix', '')}")


def check(spec, where):
    def bad(msg):
        raise SystemExit(f"{where} 的图表：{msg}")

    kind = spec.get("type")
    if kind not in TYPES:
        bad(f"type 要是 {'、'.join(TYPES)} 之一")
    cats, series = spec.get("categories"), spec.get("series")
    if not cats or not series:
        bad("要有 categories 和 series")
    for s in series:
        vals = s.get("values", [])
        if len(vals) != len(cats):
            bad(f"「{s.get('name', '')}」有 {len(vals)} 个数，类别有 {len(cats)} 个，要一样多")
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in vals):
            bad("values 里只能是数字")
    many = len(cats) if kind in ("pie", "doughnut") else len(series)
    if many > 6:
        unit = "块" if kind in ("pie", "doughnut") else "组数"
        bad(f"有 {many} {unit}，系列色只有 6 种，颜色会重复。合并成「其他」，或者拆成两张图")
    values = [v for s in series for v in s["values"]]
    if kind in ("pie", "doughnut"):
        if len(series) != 1:
            bad("饼和环只能有一组数")
        if min(values) < 0:
            bad("饼和环不能有负数")
    if spec.get("stacked"):
        if kind not in ("column", "bar"):
            bad("stacked 只用于竖柱和横条")
        if min(values) < 0:
            bad("堆叠的图不能有负数")
    if not any(values):
        bad("数字不能全是 0")
    for name in spec.get("highlight", []):
        if name not in cats:
            bad(f"highlight 里的「{name}」不在 categories 里")


def scale(spec):
    """返回 (把数值换成 0 到 100 的位置的函数, 有没有负数)。0 一定在刻度里。"""
    series = spec["series"]
    if spec.get("stacked"):
        tops = [sum(s["values"][i] for s in series) for i in range(len(spec["categories"]))]
        lo, hi = 0, max(tops)
    else:
        values = [v for s in series for v in s["values"]]
        lo, hi = min(0, min(values)), max(0, max(values))
    return (lambda v: (v - lo) / (hi - lo) * 100), lo < 0


def dim(spec, cat):
    return " ch-dim" if spec.get("highlight") and cat not in spec["highlight"] else ""


def legend(spec):
    if len(spec["series"]) < 2:
        return ""
    items = "".join(f'<p><i class="ch-s{k % 6 + 1}"></i>{html.escape(s["name"])}</p>' for k, s in enumerate(spec["series"]))
    return f'<div class="ch-legend">{items}</div>'


def cat_names(spec):
    return '<div class="ch-cats">' + "".join(f"<p>{html.escape(c)}</p>" for c in spec["categories"]) + "</div>"


def segments(spec, i, pos):
    """一个类别里要画的每一段：(系列序号, 这段从哪到哪的位置, 数值)。堆叠时一段接一段，否则都从 0 起。"""
    out, base = [], 0
    for k, s in enumerate(spec["series"]):
        v = s["values"][i]
        if spec.get("stacked"):
            out.append((k, pos(base), pos(base + v), v))
            base += v
        else:
            out.append((k, pos(0), pos(v), v))
    return out


def bars(spec, vertical):
    """竖柱和横条是同一种画法，只是换了方向：a 是起点那一侧（竖柱的 bottom、横条的 left），b 是另一侧。"""
    pos, neg = scale(spec)
    start, size, far = ("bottom", "height", "top") if vertical else ("left", "width", "right")
    labels, stacked = spec.get("labels", True), spec.get("stacked")
    groups = []
    for i, cat in enumerate(spec["categories"]):
        parts = []
        for k, p0, p1, v in segments(spec, i, pos):
            a, b = min(p0, p1), max(p0, p1)
            bar = f'<div class="ch-bar ch-s{k % 6 + 1}" style="{start}:{a:.2f}%;{size}:{b - a:.2f}%"></div>'
            text = ""
            if labels and stacked:
                # 堆叠：数字写在这一段中间；这一段太短就不写
                if b - a >= 7:
                    text = f'<p class="ch-val ch-in" style="{start}:{(a + b) / 2:.2f}%">{fmt(v, spec)}</p>'
            elif labels and v < 0:
                text = f'<p class="ch-val ch-under" style="{far}:calc({100 - a:.2f}% + var(--chart-val-gap))">{fmt(v, spec)}</p>'
            elif labels:
                text = f'<p class="ch-val" style="{start}:calc({b:.2f}% + var(--chart-val-gap))">{fmt(v, spec)}</p>'
            if stacked:
                parts.append(bar + text)
            else:
                parts.append(f'<div class="ch-col">{bar}{text}</div>')
        inner = f'<div class="ch-col">{"".join(parts)}</div>' if stacked else "".join(parts)
        name = "" if vertical else f'<p class="ch-name">{html.escape(cat)}</p>'
        groups.append(f'<div class="ch-cat{dim(spec, cat)}">{name}<div class="ch-cols">{inner}</div></div>')
    zero = f'<i class="ch-zero" style="{start}:{pos(0):.2f}%"></i>'
    cls = ("ch-column" if vertical else "ch-hbar") + (" ch-neg" if neg else "")
    if vertical:
        return f'<div class="ch {cls}"><div class="ch-plot"><div class="ch-area">{zero}{"".join(groups)}</div></div>{cat_names(spec)}{legend(spec)}</div>'
    return f'<div class="ch {cls}"><div class="ch-plot">{"".join(groups)}<div class="ch-area">{zero}</div></div>{legend(spec)}</div>'


def line(spec):
    pos, neg = scale(spec)
    n = len(spec["categories"])
    lines, marks = [], []
    for k, s in enumerate(spec["series"]):
        pts = [((i + 0.5) / n * 100, pos(v)) for i, v in enumerate(s["values"])]
        lines.append(f'<polyline class="ch-l{k % 6 + 1}" points="{" ".join(f"{x:.2f},{100 - y:.2f}" for x, y in pts)}"/>')
        for i, ((x, y), v) in enumerate(zip(pts, s["values"])):
            # 数字默认标在点的上方。负数标在下方，免得压住零线；多条线时同一个类别上只有数最大的那条标上方，其余标下方，
            # 免得叠在一起（太靠近底边的仍标上方）
            below = " ch-below" if v < 0 or (y > 15 and v < max(t["values"][i] for t in spec["series"])) else ""
            text = f'<p class="ch-val">{fmt(v, spec)}</p>' if spec.get("labels", True) else ""
            marks.append(f'<div class="ch-pt{below}" style="left:{x:.2f}%;bottom:{y:.2f}%"><i class="ch-s{k % 6 + 1}"></i>{text}</div>')
    zero = f'<i class="ch-zero" style="bottom:{pos(0):.2f}%"></i>'
    return (f'<div class="ch ch-line{" ch-neg" if neg else ""}"><div class="ch-plot"><div class="ch-area">{zero}'
            f'<svg viewBox="0 0 100 100" preserveAspectRatio="none">{"".join(lines)}</svg>{"".join(marks)}</div></div>{cat_names(spec)}{legend(spec)}</div>')


def pie(spec, hole):
    vals = spec["series"][0]["values"]
    total = sum(vals)
    solo = " ch-solo" if sum(1 for v in vals if v) == 1 else ""  # 只有一块时不画分隔线

    def at(frac, r):
        a = 2 * math.pi * frac - math.pi / 2
        return f"{r * math.cos(a):.4f} {r * math.sin(a):.4f}"

    paths, rows, start = [], [], 0.0
    for k, (cat, v) in enumerate(zip(spec["categories"], vals)):
        cls = f'ch-f{k % 6 + 1}{dim(spec, cat)}'
        end = start + v / total
        if v:
            # 一整圈的扇形起点终点重合，画不出来，收一点点
            e = min(end, start + 0.9999)
            big = 1 if e - start > 0.5 else 0
            d = (f"M {at(start, 1)} A 1 1 0 {big} 1 {at(e, 1)} L {at(e, hole)} A {hole} {hole} 0 {big} 0 {at(start, hole)} Z" if hole
                 else f"M 0 0 L {at(start, 1)} A 1 1 0 {big} 1 {at(e, 1)} Z")
            paths.append(f'<path class="{cls}{solo}" d="{d}"/>')
        num = f"<b>{fmt(v, spec)}</b>" if spec.get("labels", True) else ""
        rows.append(f'<p class="{dim(spec, cat).strip()}"><i class="ch-s{k % 6 + 1}"></i><span>{html.escape(cat)}</span>{num}</p>')
        start = end
    return f'<div class="ch ch-pie"><svg viewBox="-1 -1 2 2">{"".join(paths)}</svg><div class="ch-key">{"".join(rows)}</div></div>'


def draw(spec, where):
    check(spec, where)
    kind = spec["type"]
    if kind in ("column", "bar"):
        return bars(spec, kind == "column")
    if kind == "line":
        return line(spec)
    return pie(spec, 0.58 if kind == "doughnut" else 0)


def render(section, where):
    """把一页里所有空的图表容器填上画好的图。容器里已经有内容，或属性没用单引号包住，就报错。"""
    def repl(m):
        try:
            spec = json.loads(html.unescape(m.group(3)))
        except json.JSONDecodeError as e:
            raise SystemExit(f"{where} 的图表：data-chart 里不是合法的 JSON（{e}）")
        return m.group(1) + draw(spec, where) + m.group(4)

    out, n = CHART_TAG.subn(repl, section)
    if n != section.count("data-chart="):
        raise SystemExit(f"{where}：有图表容器没画出来。data-chart 要用单引号包住 JSON，容器里不要写内容（图由骨架画）")
    return out
