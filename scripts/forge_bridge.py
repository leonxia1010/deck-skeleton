import dataclasses
import json
import math
import sys
from dataclasses import replace
from pathlib import Path

sys.dont_write_bytecode = True
from pptx_forge.color import Color, Gradient, parse_paint  # noqa: E402
from pptx_forge.context import Context, RenderEnv  # noqa: E402
from pptx_forge.macros import expand_blocks  # noqa: E402
from pptx_forge.parser import load_document  # noqa: E402
from pptx_forge.schema import SOURCE_KEY, block_type  # noqa: E402

CAUGHT = (ValueError, TypeError, KeyError, OSError)


def canon(v):
    if isinstance(v, float) and not math.isfinite(v):
        return {"$float": "nan" if math.isnan(v) else "inf" if v > 0 else "-inf"}
    if isinstance(v, Color):
        return {"type": "Color", "rgb": v.rgb, "alpha": canon(v.alpha)}
    if isinstance(v, Gradient):
        return {"type": "Gradient", "stops": canon(v.stops), "kind": v.kind, "angle": canon(v.angle), "center": canon(v.center)}
    if dataclasses.is_dataclass(v):
        return {f.name: canon(getattr(v, f.name)) for f in dataclasses.fields(v)}
    if isinstance(v, dict):
        return {k: canon(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [canon(x) for x in v]
    return v


def failed(e):
    return {"error": f"{type(e).__name__}: {e}"}


def attempt(fn):
    try:
        return canon(fn())
    except CAUGHT as e:
        return failed(e)


def context(ctx):
    return {"style": canon(ctx.style), "props": canon(dict(ctx.props)), "offset": canon(ctx.offset), "path": ctx.path}


def walk(blocks, ctx):
    out = []
    for index, block in enumerate(blocks):
        path = str(block.get(SOURCE_KEY) or f"{ctx.path}/{index}")
        kind = block_type(block)
        entry = {"path": path, "kind": kind, "block": canon({k: v for k, v in block.items() if not (k == "group" and isinstance(v, list))})}
        out.append(entry)
        try:
            here = ctx.child(block, path)
        except CAUGHT as e:
            entry.update(failed(e))
            continue
        entry.update(
            ctx=context(here),
            fill=attempt(lambda: here.paint("fill")),
            stroke=attempt(lambda: here.paint("stroke")),
            margin=attempt(here.margin),
            bbox=canon(here.resolve_bbox(block)),
        )
        if kind == "group" and isinstance(block["group"], list):
            inner = replace(here, path=f"{here.path}/group")
            box = here.resolve_bbox(block) if block.get("local_coord") else None
            if box is not None:
                inner = replace(inner, offset=(here.offset[0] + box[0], here.offset[1] + box[1]))
            entry["children"] = walk(block["group"], inner)
    return out


def snapshot(paths):
    try:
        document, raw = load_document([Path(p) for p in paths])
        env = RenderEnv(base_dir=Path(paths[0]).parent, asset_dirs=(), slide_width=document.width, slide_height=document.height)
        root = Context(env=env, slide_number=0, page_number=0).child(document.model_dump(exclude={"panels", "sections"}))
        panels = []
        page = document.page_start
        for index, panel in enumerate(document.panels):
            if panel.page_start is not None:
                page = panel.page_start
            ctx = replace(root, slide_number=index + 1, page_number=page).child(panel.model_dump(exclude={"blocks"}))
            warnings = []
            blocks = expand_blocks(panel.blocks, lambda path, message: warnings.append(f"[slide {ctx.slide_number}] {path}: {message}"))
            panels.append(
                {
                    "panel": canon(panel.model_dump(exclude={"blocks"})),
                    "page": page,
                    "ctx": context(ctx),
                    "bg": attempt(lambda: parse_paint(panel.bg_color)) if panel.bg_color else None,
                    "warnings": warnings,
                    "blocks": walk(blocks, ctx),
                }
            )
            page += 1
        return {
            "ok": True,
            "document": canon(document.model_dump(exclude={"panels"})),
            "given": sorted({"width", "height"} & document.model_fields_set),
            "root": context(root),
            "raw": canon(raw),
            "panels": panels,
        }
    except Exception as e:
        return {"ok": False, **failed(e)}


if __name__ == "__main__":
    cases = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.write(json.dumps([snapshot(paths) for paths in cases], allow_nan=False))
