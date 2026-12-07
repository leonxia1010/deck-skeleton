"""审稿用的本地小服务：在浏览器里看工作版 index.html，意见直接存进稿子的 review/ 目录，稿子重拼后页面自动刷新。

用法（在稿子目录里跑）：
  python3 -I skeleton/serve.py              只让这台电脑看，地址 http://127.0.0.1:8765/
  python3 -I skeleton/serve.py --lan        同一个网络里的平板、手机也能看（会打印地址）
  python3 -I skeleton/serve.py --port 9000  换端口

存下来的文件：
  review/comments.json   全部批注的原始数据，由页面写，别手改
  review/comments.v1.json  v0.9 以前的意见文件，页面把它搬成新格式时原样留的一份。要装回旧版骨架时，把它改名回 comments.json
  review/review.md       整理好的文字版，给人和 AI 读。只列还等着回的，每条带编号
  review/changes.json    在页面上直接改过的地方（改字、改讲稿、全部替换、页面操作、标版本），一处一条，能撤掉。别手改
  review/changes.md      上面那份的文字版，给人和 AI 读
在页面上拖出血线、在母版视图里拖元素时，位置写进 deck.json 的 grid 和 master，并自动重拼。
在页面上改字、改讲稿时，直接写进 pages/ 里的源文件（见 edit.py），这一页当场换成新的，整份工作版在后台重拼。
改源文件只许这台电脑：用 --lan 打开时，别的设备能看、能提意见，不能改。
改稿的人（AI 或同事）自己写的两个文件，页面只读不改：
  review/replies.json    对批注的回复，如 {"mabc123": [{"by": "AI", "ts": "2026-01-01T09:00:00Z", "text": "标题缩成一行了"}]}
  review/done.json       处理完的编号，如 ["e19a2b3c"]。e 开头是页面上的改动（另一种语言同步好了）；旧稿子里 m 开头的是处理完的批注
它只发 index.html，不发稿子目录里的别的文件。
"""
import argparse
import contextlib
import hashlib
import io
import json
import re
import socket
import sys
import threading
import time
from urllib.parse import parse_qs, urlsplit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SKEL = Path(__file__).resolve().parent
ROOT = SKEL.parent
sys.path.insert(0, str(SKEL))  # 用 -I 跑时脚本所在目录不在搜索路径里
sys.dont_write_bytecode = True
import archive  # noqa: E402
import build  # noqa: E402
import edit  # noqa: E402
import pageops  # noqa: E402
REVIEW = ROOT / "review"
LOCAL = ("127.0.0.1", "::1", "::ffff:127.0.0.1")
WRITE = threading.Lock()
BUILD = threading.RLock()
WAKE = threading.Event()
START = format(int(time.time() * 1000), "x")
STATE = {"seen": {}, "builds": {}, "pending": [], "fonts": "", "error": "", "n": 0}


def cfg_now():
    return json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))


def index_mtime():
    return str((ROOT / "index.html").stat().st_mtime_ns)


def review_rev():
    f = REVIEW / "comments.json"
    return hashlib.sha1(f.read_bytes()).hexdigest()[:12] if f.exists() else ""


def stat_of(paths):
    out = {}
    for p in paths:
        try:
            st = p.stat()
            out[str(p)] = (st.st_mtime_ns, st.st_size)
        except OSError:
            pass
    return out


def sources():
    files = [ROOT / "deck.json", ROOT / "theme.css", ROOT / "master.html", *(ROOT / "pages").glob("*.html")]
    return stat_of(files + [p for p in (ROOT / "assets").rglob("*") if p.is_file()])


def rebuild(tokens, quiet=False, kept_at=archive.KEPT_AT_PAGE_SAVE):
    with BUILD:
        now = sources()
        ours = tokens is not None and now == STATE["seen"]
        STATE["seen"] = now
        try:
            with contextlib.redirect_stdout(io.StringIO()) if quiet else contextlib.nullcontext():
                info = build.main([], kept_at)
        except SystemExit as e:
            STATE["error"] = str(e)
            raise
        STATE["error"], STATE["fonts"] = "", info["fonts"]
        m = index_mtime()
        STATE["builds"][m] = tokens if ours else None
        for old in list(STATE["builds"])[:-50]:
            del STATE["builds"][old]
        return m


def rebuild_later():
    while True:
        WAKE.wait()
        WAKE.clear()
        with WRITE:
            tokens, STATE["pending"] = STATE["pending"], []
        if tokens:
            try:
                rebuild(tokens, quiet=True)
            except SystemExit:
                pass


def wrote(paths):
    STATE["seen"].update(stat_of(paths))
    STATE["n"] += 1
    token = f"{START}-{STATE['n']}"
    STATE["pending"].append(token)
    WAKE.set()
    return token


def keep_old_comments(new):
    """页面第一次把旧格式的意见文件搬成批注的新格式时，把旧的那份原样留一份。装回旧版骨架时把它改回 comments.json 就行。"""
    now, kept = REVIEW / "comments.json", REVIEW / "comments.v1.json"
    if kept.exists() or not now.exists() or new.get("v") != 2:
        return
    try:
        old = json.loads(now.read_text(encoding="utf-8"))
    except ValueError:
        old = None
    if not isinstance(old, dict) or (old and old.get("v") != 2):
        kept.write_bytes(now.read_bytes())


def archives():
    reason = archive.why_unavailable()
    if reason:
        return {"unavailable": reason, "timeline": [], "comparing": None}
    held = archive.comparing()
    return {"unavailable": "", "timeline": archive.timeline(), "comparing": held and dict(held, differs=archive.differs_from_now(held["id"]))}


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, kind):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def json(self, code, body):
        self.reply(code, json.dumps(body, ensure_ascii=False).encode(), "application/json")

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        if path in ("/", "/index.html"):
            self.reply(200, (ROOT / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/review":
            def read(name, empty):
                f = REVIEW / name
                return json.loads(f.read_text(encoding="utf-8")) if f.exists() else empty

            state = read("comments.json", {})
            self.json(200, {"state": state, "rev": review_rev(), "done": read("done.json", []), "replies": read("replies.json", {}), "where": edit.resolve_marks(cfg_now(), state)})
        elif path == "/api/mtime":
            with BUILD:
                m = index_mtime()
                if m not in STATE["builds"]:
                    STATE["builds"][m] = None
                    STATE["seen"] = sources()
                body = {"mtime": m, "tokens": STATE["builds"][m], "error": STATE["error"],
                        "fonts": hashlib.sha1(STATE["fonts"].encode()).hexdigest()[:12], "review": review_rev()}
            self.json(200, body)
        elif path == "/api/fonts":
            self.reply(200, STATE["fonts"].encode(), "text/css; charset=utf-8")
        elif path == "/api/archives":
            self.json(200, archives())
        elif path == "/api/archive/view":
            self.archive_view((parse_qs(url.query).get("id") or [""])[0])
        elif path == "/api/changes":
            self.json(200, dict(edit.listing(cfg_now()), local=self.client_address[0] in LOCAL))
        elif path == "/api/pages":
            self.json(200, {"taken": sorted(pageops.names_taken(edit.records())), "noArchive": archive.why_unavailable()})
        elif path == "/api/archive/pages":
            try:
                self.json(200, {"pages": pageops.deleted_in((parse_qs(url.query).get("id") or [""])[0], edit.records())})
            except archive.ArchiveError as e:
                self.json(409, {"error": str(e)})
        elif path == "/api/page":
            try:
                page = build.work_page(cfg_now(), (parse_qs(url.query).get("name") or [""])[0])
            except SystemExit as e:
                self.json(500, {"error": str(e)})
                return
            self.json(200 if page else 404, page or {"error": "稿子里没有这一页"})
        else:
            self.reply(404, b"not found", "text/plain")

    def do_POST(self):
        action = {"/api/save": self.post_save, "/api/undo": self.post_undo, "/api/replace": self.post_replace, "/api/archive/compare": self.post_archive_compare, "/api/archive/restore": self.post_archive_restore}.get(self.path)
        if not action:
            self.reply(404, b"not found", "text/plain")
            return
        if self.client_address[0] not in LOCAL:
            self.json(403, {"error": "只能在开着这个服务的那台电脑上改。这里能看、能提意见"})
            return
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":  # 别的网页悄悄发来的请求带不了这个头
            self.json(415, {"error": "请求的格式不对"})
            return
        try:
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            with WRITE:
                body = action(cfg_now(), data)
        except edit.Conflict as e:
            self.json(409, {"error": str(e), "current": e.current})
        except archive.ArchiveError as e:
            self.json(409, {"error": str(e)})
        except SystemExit as e:
            self.json(500, {"error": f"写进去了，但重拼失败：{e}"})
        except (KeyError, TypeError, ValueError) as e:
            self.json(400, {"error": f"请求里的内容不对：{e!r}"})
        else:
            self.json(200, body)

    def one_page(self, cfg, page, changed, change):
        token = wrote([edit.page_file(page)]) if changed else None
        return {"token": token, "change": change, "name": page, "page": build.work_page(cfg, page)}

    def post_save(self, cfg, data):
        edits, by, ops = data["edits"], str(data.get("by") or "")[:40], data.get("pages")
        refused, done = "", {"files": None, "made": set(), "changed": False}
        if ops:
            with BUILD:
                archive.keep_if_available(archive.KEPT_BEFORE_PAGE_OPS)
                try:
                    done = edit.save_pages(cfg, ops["base"], ops["was"], ops["want"], by)
                except edit.Conflict as e:
                    refused = str(e)
                if done["changed"]:
                    STATE["seen"] = sources()
        before = {}
        for e in edits:
            try:
                path = edit.page_file(e["page"])
            except edit.Conflict:
                continue
            before.setdefault(e["page"], (path, path.read_text(encoding="utf-8")))
        out = edit.save_many(cfg, edits, by)
        edit.settle_new_pages(cfg, done["made"])
        warn = [m for path, old in before.values() for m in edit.new_warnings(path.name, old, path.read_text(encoding="utf-8"))]
        warn += [f"新图存成了 {f.relative_to(ROOT).as_posix()}，记得在 assets/来源.md 补上它的来源" for f in out["files"] if f.suffix != ".html"]
        shown = list(dict.fromkeys(list(before) + sorted(done["made"])))
        return {"token": wrote(out["files"]) if out["files"] or done["changed"] else None, "saved": out["saved"], "failed": out["failed"], "warn": warn,
                "pages": {name: build.work_page(cfg, name) for name in shown}, "files": done["files"], "pagesError": refused}

    def post_undo(self, cfg, data):
        if data.get("batch"):
            undone, left = edit.undo_batch(cfg, data["batch"])
            return {"undone": len(undone), "left": [c["id"] for c in left], "mtime": rebuild(None, quiet=True) if undone else None}
        if edit.is_page_record(data["id"]):
            with BUILD:
                archive.keep_if_available(archive.KEPT_BEFORE_PAGE_OPS)
                edit.undo(cfg, data["id"])
                return {"reload": True, "mtime": rebuild(None, quiet=True)}
        page, left = edit.undo(cfg, data["id"], bool(data.get("step")))
        return self.one_page(cfg, page, True, left)

    def post_replace(self, cfg, data):
        dry = not data.get("write")
        out = edit.replace_all(cfg, data["find"], data.get("to") or "", data.get("langs"), str(data.get("by") or "")[:40], dry)
        out["mtime"] = rebuild(None, quiet=True) if out["changes"] else None
        del out["changes"]
        return out

    def post_archive_compare(self, cfg, data):
        if data.get("id"):
            archive.compare_with(data["id"])
        else:
            archive.stop_comparing()
        return {"mtime": rebuild(None, quiet=True, kept_at=archive.KEPT_AT_BUILD)}

    def post_archive_restore(self, cfg, data):
        with BUILD:
            changed = pageops.bring_back(data["id"], data["page"]) if data.get("deleted") else archive.restore(data["id"], data.get("page"))
            archive.stop_comparing()
            return {"changed": changed, "mtime": rebuild(None, quiet=True, kept_at=archive.KEPT_AFTER_RESTORE)}

    def archive_view(self, sha):
        if self.client_address[0] not in LOCAL:
            self.reply(403, "只在这台电脑上能看".encode(), "text/plain; charset=utf-8")
            return
        try:
            self.reply(200, archive.rendered(sha).read_bytes(), "text/html; charset=utf-8")
        except archive.ArchiveError as e:
            self.reply(409, str(e).encode(), "text/plain; charset=utf-8")

    def do_PUT(self):
        if self.path not in ("/api/review", "/api/grid", "/api/master"):
            self.reply(404, b"not found", "text/plain")
            return
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/api/grid":
            self.put_grid(data.get("name"), data.get("value"))
            return
        if self.path == "/api/master":
            self.put_master(data.get("name"), data.get("box"))
            return
        with WRITE:
            if "rev" in data and data["rev"] != review_rev():
                self.json(409, {"error": "批注在别的标签里改过了"})
                return
            REVIEW.mkdir(exist_ok=True)
            keep_old_comments(data["state"])
            (REVIEW / "comments.json").write_text(json.dumps(data["state"], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            (REVIEW / "review.md").write_text(data["md"], encoding="utf-8")
            self.json(200, {"rev": review_rev()})

    def save_and_build(self, cfg):
        """写回 deck.json，重拼，回新成品的修改时间（页面拿它判断这次重拼是不是自己触发的）。"""
        (ROOT / "deck.json").write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        try:
            m = rebuild(None)
        except SystemExit as e:
            self.reply(500, f"位置存了，但重拼失败：{e}".encode(), "text/plain; charset=utf-8")
            return
        self.reply(200, m.encode(), "text/plain")

    def put_setting(self, key, name, value):
        """把 deck.json 里 key 下面的 name 设成 value；value 是 None 就去掉这一条，回到原值。"""
        cfg = json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))
        group = cfg.get(key) or {}
        if value is None:
            group.pop(name, None)
        else:
            group[name] = value
        cfg[key] = group
        if not group:
            del cfg[key]
        self.save_and_build(cfg)

    def put_grid(self, name, value):
        """拖了一条出血线。"""
        if name not in build.GRID_KEYS or not (value is None or is_number(value)):
            self.reply(400, "不认识的出血线".encode(), "text/plain; charset=utf-8")
            return
        self.put_setting("grid", name, None if value is None else round(value))

    def put_master(self, name, box):
        """在母版视图里拖了一个元素：box 是 {x, y, w}，不是图片的还有 h。"""
        ok = isinstance(name, str) and re.fullmatch(r"[\w-]+", name) and (
            box is None or (isinstance(box, dict) and {"x", "y", "w"} <= set(box) <= {"x", "y", "w", "h"} and all(is_number(v) for v in box.values())))
        if not ok:
            self.reply(400, "母版元素的名字或位置不对".encode(), "text/plain; charset=utf-8")
            return
        self.put_setting("master", name, None if box is None else {k: round(v) for k, v in box.items()})

    def log_message(self, *args):
        pass


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    finally:
        s.close()


def main():
    ap = argparse.ArgumentParser(description="审稿用的本地小服务")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--lan", action="store_true", help="让同一个网络里的其他设备也能看")
    a = ap.parse_args()
    if not (ROOT / "index.html").exists():
        raise SystemExit("还没有 index.html，先跑 python3 -I skeleton/build.py")
    index = ROOT / "index.html"
    now = sources()
    STATE["builds"][index_mtime()] = None
    STATE["seen"] = now if all(m <= index.stat().st_mtime_ns for m, _ in now.values()) else {}
    fonts = re.search(r"<style>\n((?:@font-face\{[^}]*\}\n)*)", index.read_text(encoding="utf-8"))
    STATE["fonts"] = fonts.group(1) if fonts else ""
    archive.stop_comparing()
    threading.Thread(target=rebuild_later, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0" if a.lan else "127.0.0.1", a.port), Handler)
    print(f"审稿地址：http://127.0.0.1:{a.port}/", flush=True)
    if a.lan:
        print(f"同一个网络里的其他设备：http://{lan_ip()}:{a.port}/", flush=True)
    print("意见存在 review/ 里；页面上改的字直接写进 pages/。按 Ctrl+C 停。", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
