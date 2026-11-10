"""按数字画图表。拼装时把页面里的空图表容器填上画好的柱子、线、饼。

页面上只写一份数字：
  <div class="chart" data-chart='{"type":"column","categories":["甲","乙"],"series":[{"name":"销量","values":[10,20]}]}'></div>

网页上的图和以后转 PPT 的原生图表都从这一份数字来。容器的位置和大小由页面的样式定，画出来的图撑满容器。
type：column 竖柱、bar 横条、line 折线、pie 饼、doughnut 环。
可选：prefix / suffix（数字前后的单位）、highlight（要强调的类别名，其余变灰）、labels（false 不标数字）。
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

    if spec.get("type") not in TYPES:
        bad(f"type 要是 {'、'.join(TYPES)} 之一")
    cats, series = spec.get("categories"), spec.get("series")
    if not cats or not series:
        bad("要有 categories 和 series")
    for s in series:
        vals = s.get("values", [])
        if len(vals) != len(cats):
            bad(f"「{s.get('name', '')}」有 {len(vals)} 个数，类别有 {len(cats)} 个，要一样多")
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0 for v in vals):
            bad("values 里只能是不小于 0 的数字")
    if spec["type"] in ("pie", "doughnut") and len(series) != 1:
        bad("饼和环只能有一组数")
    if max(v for s in series for v in s["values"]) == 0:
        bad("数字不能全是 0")
    for name in spec.get("highlight", []):
        if name not in cats:
            bad(f"highlight 里的「{name}」不在 categories 里")


def dim(spec, cat):
    return " ch-dim" if spec.get("highlight") and cat not in spec["highlight"] else ""


def legend(spec):
    if len(spec["series"]) < 2:
        return ""
    items = "".join(f'<p><i class="ch-s{k % 6 + 1}"></i>{html.escape(s["name"])}</p>' for k, s in enumerate(spec["series"]))
    return f'<div class="ch-legend">{items}</div>'


def value(v, spec):
    return f'<p class="ch-val">{fmt(v, spec)}</p>' if spec.get("labels", True) else ""


def column(spec, top):
    groups = []
    for i, cat in enumerate(spec["categories"]):
        cols = "".join(f'<div class="ch-col">{value(s["values"][i], spec)}<div class="ch-bar ch-s{k % 6 + 1}" style="--r:{s["values"][i] / top:.4f}"></div></div>'
                       for k, s in enumerate(spec["series"]))
        groups.append(f'<div class="ch-cat{dim(spec, cat)}">{cols}</div>')
    names = "".join(f"<p>{html.escape(c)}</p>" for c in spec["categories"])
    return f'<div class="ch ch-column"><div class="ch-plot">{"".join(groups)}</div><div class="ch-cats">{names}</div>{legend(spec)}</div>'


def bar(spec, top):
    rows = []
    for i, cat in enumerate(spec["categories"]):
        tracks = "".join(f'<div class="ch-track"><div class="ch-bar ch-s{k % 6 + 1}" style="--r:{s["values"][i] / top:.4f}"></div>{value(s["values"][i], spec)}</div>'
                         for k, s in enumerate(spec["series"]))
        rows.append(f'<div class="ch-row{dim(spec, cat)}"><p class="ch-name">{html.escape(cat)}</p><div class="ch-tracks">{tracks}</div></div>')
    return f'<div class="ch ch-hbar"><div class="ch-rows">{"".join(rows)}</div>{legend(spec)}</div>'


def line(spec, top):
    n = len(spec["categories"])
    lines, marks = [], []
    for k, s in enumerate(spec["series"]):
        pts = [((i + 0.5) / n * 100, (1 - v / top * 0.82) * 100) for i, v in enumerate(s["values"])]
        lines.append(f'<polyline class="ch-l{k % 6 + 1}" points="{" ".join(f"{x:.2f},{y:.2f}" for x, y in pts)}"/>')
        for i, ((x, y), v) in enumerate(zip(pts, s["values"])):
            # 多条线时，同一个类别上只有数最大的那条把数字标在点的上方，其余标在下方，免得叠在一起；太靠近横轴的仍标上方
            below = " ch-below" if y < 85 and v < max(t["values"][i] for t in spec["series"]) else ""
            marks.append(f'<div class="ch-pt{below}" style="left:{x:.2f}%;top:{y:.2f}%"><i class="ch-s{k % 6 + 1}"></i>{value(v, spec)}</div>')
    names = "".join(f"<p>{html.escape(c)}</p>" for c in spec["categories"])
    return (f'<div class="ch ch-line"><div class="ch-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none">{"".join(lines)}</svg>{"".join(marks)}</div>'
            f'<div class="ch-cats">{names}</div>{legend(spec)}</div>')


def pie(spec, hole):
    vals = spec["series"][0]["values"]
    total = sum(vals)

    def at(frac, r):
        a = 2 * math.pi * frac - math.pi / 2
        return f"{r * math.cos(a):.4f} {r * math.sin(a):.4f}"

    solo = " ch-solo" if sum(1 for v in vals if v) == 1 else ""  # 只有一块时不画分隔线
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
    top = max(v for s in spec["series"] for v in s["values"])
    kind = spec["type"]
    if kind == "column":
        return column(spec, top)
    if kind == "bar":
        return bar(spec, top)
    if kind == "line":
        return line(spec, top)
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
