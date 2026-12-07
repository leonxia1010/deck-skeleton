import base64
import hashlib
import io
import json
import sys

from fontTools.pens.recordingPen import RecordingPen
from fontTools.ttLib import TTFont


def glyphs(data):
    font = TTFont(io.BytesIO(base64.b64decode(data)))
    shapes, widths = font.getGlyphSet(), font["hmtx"]
    out = {}
    for cp, name in sorted(font.getBestCmap().items()):
        pen = RecordingPen()
        shapes[name].draw(pen)
        out[cp] = [hashlib.sha1(repr(pen.value).encode()).hexdigest()[:16], widths[name][0]]
    return out


json.dump([glyphs(d) for d in json.load(sys.stdin)], sys.stdout)
