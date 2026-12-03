"""读 pptx 里每页的形状（只用标准库），和逐个形状比两份 pptx。开发用，不进技能。

  python3 tests/pptx_shapes.py dump  a.pptx
  python3 tests/pptx_shapes.py compare 对照.pptx 转出来.pptx
"""
import hashlib
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "p15": "http://schemas.microsoft.com/office/powerpoint/2012/main",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}
EMU = 12700  # 1 磅


def q(tag):
    pre, name = tag.split(":")
    return "{%s}%s" % (NS[pre], name)


def rels(z, part):
    d, f = part.rsplit("/", 1)
    path = f"{d}/_rels/{f}.rels"
    if path not in z.namelist():
        return {}
    out = {}
    for r in ET.fromstring(z.read(path)):
        t = r.get("Target")
        if r.get("TargetMode") == "External":
            out[r.get("Id")] = t
            continue
        parts = (d + "/" + t).split("/")
        stack = []
        for p in parts:
            if p == "..":
                stack.pop()
            elif p and p != ".":
                stack.append(p)
        out[r.get("Id")] = "/".join(stack)
    return out


def color(el):
    """solidFill 里的颜色 → (RRGGBB, 不透明度)"""
    if el is None:
        return None
    s = el.find(q("a:srgbClr"))
    if s is None:
        s = el.find(q("a:schemeClr"))
        return (("scheme:" + s.get("val")) if s is not None else "?", 1.0)
    a = s.find(q("a:alpha"))
    return (s.get("val").upper(), int(a.get("val")) / 100000 if a is not None else 1.0)


def run_props(rpr):
    if rpr is None:
        return {}
    out = {k: rpr.get(k) for k in ("lang", "altLang", "sz", "b", "i", "baseline") if rpr.get(k) is not None}
    for tag in ("latin", "ea", "cs"):
        e = rpr.find(q("a:" + tag))
        if e is not None:
            out[tag] = e.get("typeface")
    c = color(rpr.find(q("a:solidFill")))
    if c:
        out["color"] = c
    return out


def paragraphs(tx):
    out = []
    if tx is None:
        return out
    for p in tx.findall(q("a:p")):
        ppr = p.find(q("a:pPr"))
        para = {"runs": [], "text": ""}
        if ppr is not None:
            para.update({k: ppr.get(k) for k in ("algn", "marL", "indent", "lvl") if ppr.get(k) is not None})
            ls = ppr.find(q("a:lnSpc"))
            if ls is not None and len(ls):
                para["lnSpc"] = ls[0].get("val") + ("%" if ls[0].tag == q("a:spcPct") else "pt")
            for k in ("spcBef", "spcAft"):
                e = ppr.find(q("a:" + k))
                if e is not None and len(e):
                    para[k] = e[0].get("val")
            bu = ppr.find(q("a:buChar"))
            if bu is not None:
                para["buChar"] = bu.get("char")
                bc = ppr.find(q("a:buClr"))
                if bc is not None:
                    para["buClr"] = color(bc)
                bf = ppr.find(q("a:buFont"))
                if bf is not None:
                    para["buFont"] = bf.get("typeface")
            if ppr.find(q("a:buAutoNum")) is not None:
                para["buAutoNum"] = ppr.find(q("a:buAutoNum")).get("type")
        for el in p:
            if el.tag in (q("a:r"), q("a:fld")):
                t = el.find(q("a:t")).text or ""
                para["runs"].append(dict(run_props(el.find(q("a:rPr"))), text=t))
                para["text"] += t
            elif el.tag == q("a:br"):
                para["runs"].append(dict(run_props(el.find(q("a:rPr"))), text="\n"))
                para["text"] += "\n"
        end = p.find(q("a:endParaRPr"))
        if end is not None:
            para["end"] = run_props(end)
        out.append(para)
    return out


def body_props(tx):
    if tx is None:
        return {}
    bp = tx.find(q("a:bodyPr"))
    out = {k: bp.get(k) for k in ("wrap", "anchor", "lIns", "rIns", "tIns", "bIns") if bp.get(k) is not None}
    for k in ("spAutoFit", "normAutofit", "noAutofit"):
        if bp.find(q("a:" + k)) is not None:
            out["autofit"] = k
    return out


def shapes(z, part, tree, tf=(0, 0, 0, 0, 1, 1), out=None, depth=0):
    """把形状树摊平，位置换成页面上的磅。tf 是组合的变换：(off.x, off.y, chOff.x, chOff.y, 缩放x, 缩放y)"""
    out = [] if out is None else out
    rid = rels(z, part)
    for el in tree:
        tag = el.tag.split("}")[1]
        if tag not in ("sp", "pic", "cxnSp", "grpSp", "graphicFrame"):
            continue
        sppr = el.find(q("p:grpSpPr") if tag == "grpSp" else q("p:spPr"))
        xfrm = (sppr.find(q("a:xfrm")) if sppr is not None else None)
        if xfrm is None and tag == "graphicFrame":
            xfrm = el.find(q("p:xfrm"))
        nv = el.find(".//" + q("p:cNvPr"))
        item = {"kind": tag, "name": nv.get("name"), "descr": nv.get("descr"), "depth": depth}
        if xfrm is not None:
            off, ext = xfrm.find(q("a:off")), xfrm.find(q("a:ext"))
            x0, y0, cx, cy, kx, ky = tf
            item["x"] = (x0 + (int(off.get("x")) - cx) * kx) / EMU
            item["y"] = (y0 + (int(off.get("y")) - cy) * ky) / EMU
            item["w"] = int(ext.get("cx")) * kx / EMU
            item["h"] = int(ext.get("cy")) * ky / EMU
        if tag == "grpSp":
            choff, chext = xfrm.find(q("a:chOff")), xfrm.find(q("a:chExt"))
            sx = int(ext.get("cx")) / max(1, int(chext.get("cx")))
            sy = int(ext.get("cy")) / max(1, int(chext.get("cy")))
            ntf = (item["x"] * EMU, item["y"] * EMU, int(choff.get("x")), int(choff.get("y")), sx * tf[4], sy * tf[5])
            item["children"] = len([c for c in el if c.tag.split("}")[1] in ("sp", "pic", "cxnSp", "grpSp", "graphicFrame")])
            out.append(item)
            shapes(z, part, el, ntf, out, depth + 1)
            continue
        if sppr is not None:
            geom = sppr.find(q("a:prstGeom"))
            item["geom"] = geom.get("prst") if geom is not None else ("cust" if sppr.find(q("a:custGeom")) is not None else None)
            if geom is not None:
                item["adj"] = {g.get("name"): int(g.get("fmla").split()[1]) for g in geom.iter(q("a:gd"))}
            if xfrm is not None:
                item["rot"] = int(xfrm.get("rot", 0)) / 60000
                item["flip"] = ("h" if xfrm.get("flipH") == "1" else "") + ("v" if xfrm.get("flipV") == "1" else "")
            item["fill"] = color(sppr.find(q("a:solidFill")))
            ln = sppr.find(q("a:ln"))
            if ln is not None:
                item["line"] = (int(ln.get("w")) / EMU if ln.get("w") else None, color(ln.find(q("a:solidFill"))))
                # 箭头头：(起点, 终点)，没写大小就是中号
                item["ends"] = tuple((e.get("type"), e.get("w", "med"), e.get("len", "med")) if e is not None and e.get("type", "none") != "none" else None
                                     for e in (ln.find(q("a:headEnd")), ln.find(q("a:tailEnd"))))
        if tag == "sp":
            nvsp = el.find(q("p:nvSpPr"))
            item["textbox"] = nvsp.find(q("p:cNvSpPr")).get("txBox") == "1"
            ph = nvsp.find(".//" + q("p:ph"))
            if ph is not None:
                item["placeholder"] = ph.get("type") or "body"
            tx = el.find(q("p:txBody"))
            item["paras"] = paragraphs(tx)
            item["body"] = body_props(tx)
            item["text"] = "\n".join(p["text"] for p in item["paras"]).strip()
        if tag == "pic":
            blip = el.find(".//" + q("a:blip"))
            target = rid.get(blip.get(q("r:embed")))
            item["image"] = hashlib.md5(z.read(target)).hexdigest()[:10] if target else None
            item["media"] = target
            src = el.find(".//" + q("a:srcRect"))
            item["crop"] = {k: int(v) / 1000 for k, v in src.attrib.items()} if src is not None else {}
        out.append(item)
    return out


def read(path):
    z = zipfile.ZipFile(path)
    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    prel = rels(z, "ppt/presentation.xml")
    sz = pres.find(q("p:sldSz"))
    deck = {"size": (int(sz.get("cx")) / EMU, int(sz.get("cy")) / EMU), "slides": []}
    gl = pres.find(".//" + q("p15:sldGuideLst"))
    deck["guides"] = [(g.get("orient") or "vert", int(g.get("pos")) / 8) for g in (gl if gl is not None else [])]
    if "ppt/viewProps.xml" in z.namelist():
        vp = ET.fromstring(z.read("ppt/viewProps.xml"))
        cs = vp.find(".//" + q("p:cSldViewPr"))
        deck["showGuides"] = cs.get("showGuides") if cs is not None else None
    for sid in pres.find(q("p:sldIdLst")):
        part = prel[sid.get(q("r:id"))]
        root = ET.fromstring(z.read(part))
        layout_part = next(v for k, v in rels(z, part).items() if "slideLayout" in v)
        layout = ET.fromstring(z.read(layout_part)).find(q("p:cSld")).get("name")
        tree = root.find(q("p:cSld")).find(q("p:spTree"))
        notes = next((v for k, v in rels(z, part).items() if "notesSlide" in v), None)
        memo = ""
        if notes:
            for sp in ET.fromstring(z.read(notes)).iter(q("p:sp")):
                ph = sp.find(".//" + q("p:ph"))
                if ph is not None and ph.get("type") == "body":
                    memo = "\n".join(p["text"] for p in paragraphs(sp.find(q("p:txBody"))))
        deck["slides"].append({"part": part, "layout": layout, "hidden": root.get("show") == "0", "notes": memo.strip(),
                               "shapes": shapes(z, part, tree)})
    return deck


# ---------- 比 ----------

def kind(s):
    if s["kind"] == "sp":
        return "text" if s.get("textbox") else "shape"
    return {"pic": "picture", "cxnSp": "line", "grpSp": "group", "graphicFrame": "frame"}[s["kind"]]


def norm(text):
    """去掉对照 pptx 里用字符写的圆点（「•  」）再比字"""
    return re.sub(r"(^|\n)•\s+", r"\1", text or "").strip()


def match(ref, out):
    """给对照 pptx 的每个形状找转出来的同一个：同一类、字一样（去掉字符圆点）、位置最近。返回 [(对照, 转出来或 None)] 和多出来的"""
    pool = [s for s in out if kind(s) != "group"]
    pairs = []
    for r in [s for s in ref if kind(s) != "group"]:
        cands = [s for s in pool if kind(s) == kind(r) and norm(s.get("text")) == norm(r.get("text"))]
        if not cands and kind(r) == "text":
            # 对照里一个文本框装了几段，转出来分成了几个：按第一段的字找
            first = norm(r.get("text")).split("\n")[0]
            cands = [s for s in pool if kind(s) == "text" and norm(s.get("text")).split("\n")[0] == first]
        best = min(cands, key=lambda s: abs(s["x"] - r["x"]) + abs(s["y"] - r["y"]), default=None)
        if best is not None:
            pool.remove(best)
        pairs.append((r, best))
    return pairs, pool


def text_style(paras):
    """一个文本框里每段每个字块的样式，去掉字符圆点那一块"""
    out = []
    for p in paras:
        runs = [r for r in p["runs"] if r["text"].strip() not in ("•",)]
        out.append({"text": norm(p["text"]), "runs": [{k: r.get(k) for k in ("sz", "b", "color", "latin", "ea", "cs", "lang", "altLang")} for r in runs],
                    "lnSpc": p.get("lnSpc"), "spcAft": p.get("spcAft"), "algn": p.get("algn")})
    return out


def compare(ref_path, out_path, tol=0.5):
    ref, out = read(ref_path), read(out_path)
    lines = []
    hidden = [i for i, s in enumerate(ref["slides"], 1) if s["hidden"]]
    if hidden:
        # 网页稿只还原不隐藏的页：对照里的隐藏页不比
        lines.append(f"对照的第 {'、'.join(map(str, hidden))} 页是隐藏页，不比")
        ref = dict(ref, slides=[s for s in ref["slides"] if not s["hidden"]])
    lines.append(f"页面尺寸：对照 {ref['size']}，转出来 {out['size']}")
    lines.append(f"参考线：对照 {ref['guides']}（显示={ref.get('showGuides')}），转出来 {out['guides']}（显示={out.get('showGuides')}）")
    bad = 0
    for i, (rs, os_) in enumerate(zip(ref["slides"], out["slides"]), 1):
        groups = [s for s in os_["shapes"] if kind(s) == "group"]
        lines.append(f"\n第 {i} 页  版式：对照「{rs['layout']}」 转出来「{os_['layout']}」  形状数：对照 {len(rs['shapes'])}，"
                     f"转出来 {len([s for s in os_['shapes'] if kind(s) != 'group'])}（另有组合 {len(groups)} 个）")
        pairs, extra = match(rs["shapes"], os_["shapes"])
        for r, o in pairs:
            label = f"{kind(r)} {r['name']!r} {norm(r.get('text'))[:20]!r}"
            if o is None:
                lines.append(f"  缺：{label}")
                bad += 1
                continue
            keys = "xy" if kind(r) == "text" else "xywh"
            d = {k: round(o[k] - r[k], 3) for k in keys}
            worst = max(abs(v) for v in d.values())
            flag = "超" if worst > tol else "  "
            if worst > tol:
                bad += 1
            lines.append(f"  {flag} {label}  差 " + " ".join(f"{k}{v:+.2f}" for k, v in d.items()) +
                         (f"  （对照宽高 {r['w']:.2f}×{r['h']:.2f}，转出来 {o['w']:.2f}×{o['h']:.2f}）" if kind(r) == "text" else ""))
            if kind(r) in ("text", "shape") and r.get("text"):
                a, b = text_style(r["paras"]), text_style(o["paras"])
                if [p["text"] for p in a] != [p["text"] for p in b]:
                    lines.append(f"      字不一样：对照 {[p['text'] for p in a]}  转出来 {[p['text'] for p in b]}")
                for pa, pb in zip(a, b):
                    for k in ("lnSpc", "spcAft", "algn"):
                        if pa[k] != pb[k]:
                            lines.append(f"      段「{pa['text'][:10]}」{k}：对照 {pa[k]}  转出来 {pb[k]}")
                    for ra, rb in zip(pa["runs"], pb["runs"]):
                        diff = {k: (ra[k], rb[k]) for k in ra if ra[k] != rb[k]}
                        if diff:
                            lines.append(f"      段「{pa['text'][:10]}」字样式：" + "，".join(f"{k} 对照 {x} 转出来 {y}" for k, (x, y) in diff.items()))
            if kind(r) == "shape" and (r.get("fill") != o.get("fill")):
                lines.append(f"      填充：对照 {r.get('fill')}  转出来 {o.get('fill')}")
            if kind(r) == "line" and r.get("line") != o.get("line"):
                lines.append(f"      线：对照 {r.get('line')}  转出来 {o.get('line')}")
            for msg in shape_diff(r, o):
                lines.append("    ! " + msg)
                bad += 1
            if kind(r) == "shape" and r.get("text"):
                br, bo = body(r), body(o)
                if br != bo:
                    lines.append(f"      字的位置（对齐、左右上下内边距，磅）：对照 {br}  转出来 {bo}")
            if kind(r) == "picture":
                if r.get("image") != o.get("image"):
                    lines.append(f"      图片文件不一样：对照 {r.get('image')}  转出来 {o.get('image')}")
                cr = {k: round(v, 2) for k, v in r.get("crop", {}).items() if abs(v) > 0.01}
                co = {k: round(v, 2) for k, v in o.get("crop", {}).items() if abs(v) > 0.01}
                if cr != co:
                    lines.append(f"      裁切（%）：对照 {cr}  转出来 {co}")
        for s in extra:
            lines.append(f"  多：{kind(s)} {s['name']!r} {norm(s.get('text'))[:30]!r} 在 ({s['x']:.2f}, {s['y']:.2f})")
        if any(s["notes"] for s in out["slides"]) and squash(rs["notes"]) != squash(os_["notes"]):
            lines.append(f"  ! 讲稿不一样：对照 {rs['notes'][:40]!r}…  转出来 {os_['notes'][:40]!r}…")
            bad += 1
    if not any(s["notes"] for s in out["slides"]):
        lines.append("\n转出来的没有讲稿，讲稿不比" + ("（对照里有）" if any(s["notes"] for s in ref["slides"]) else ""))
    return "\n".join(lines), bad


# 预设形状没写调整值时的默认值（ECMA-376 presetShapeDefinitions）
ADJ = {"triangle": {"adj": 50000}, "chevron": {"adj": 50000}, "homePlate": {"adj": 50000}, "roundRect": {"adj": 16667}}


def shape_diff(r, o):
    """形状、旋转、调整值、边线、箭头头不一样的地方"""
    out = []
    if kind(r) == "shape" and r.get("geom") != o.get("geom"):
        out.append(f"形状：对照 {r.get('geom')}  转出来 {o.get('geom')}")
    elif kind(r) == "shape":
        a, b = dict(ADJ.get(r.get("geom"), {}), **r.get("adj", {})), dict(ADJ.get(o.get("geom"), {}), **o.get("adj", {}))
        if any(abs(a.get(k, 0) - b.get(k, 0)) > 100 for k in set(a) | set(b)):
            out.append(f"调整值：对照 {a}  转出来 {b}")
        if (r.get("rot", 0) % 360, r.get("flip", "")) != (o.get("rot", 0) % 360, o.get("flip", "")):
            out.append(f"旋转翻转：对照 {r.get('rot')} {r.get('flip')!r}  转出来 {o.get('rot')} {o.get('flip')!r}")
    if kind(r) in ("shape", "line"):
        lr, lo = r.get("line") or (None, None), o.get("line") or (None, None)
        if (lr[1] is None) != (lo[1] is None) or (lr[1] and abs((lr[0] or 0.75) - (lo[0] or 0.75)) > 0.01):
            out.append(f"边线（宽、颜色）：对照 {lr}  转出来 {lo}")
    if kind(r) == "line" and (r.get("ends") or (None, None)) != (o.get("ends") or (None, None)):
        out.append(f"箭头头（起点、终点）：对照 {r.get('ends')}  转出来 {o.get('ends')}")
    return out


def body(s):
    """形状里字的对齐和内边距（磅），没写的照 PowerPoint 的默认值"""
    b = s.get("body", {})
    ins = [round(int(b.get(k, d)) / EMU, 2) for k, d in (("lIns", 91440), ("rIns", 91440), ("tIns", 45720), ("bIns", 45720))]
    return b.get("anchor", "t"), ins


def squash(text):
    return re.sub(r"\s+", "", text or "")


if __name__ == "__main__":
    if sys.argv[1] == "dump":
        d = read(sys.argv[2])
        print(d["size"], d["guides"], d.get("showGuides"))
        for i, s in enumerate(d["slides"], 1):
            print(f"=== {i} {s['layout']}")
            for sh in s["shapes"]:
                print("  " * sh["depth"], kind(sh), repr(sh["name"]), *(f"{sh[k]:.2f}" for k in "xywh" if k in sh), repr(sh.get("text", ""))[:40])
    else:
        text, bad = compare(sys.argv[2], sys.argv[3])
        print(text)
        print(f"\n超过 0.5 磅、缺的，或形状、边线、箭头头、讲稿不一样的（行首 !）：{bad} 处")
