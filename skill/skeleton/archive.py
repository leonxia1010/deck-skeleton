import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE_LINE = "refs/deck-archive/main"
COMPARING = "refs/deck-archive/comparing"
SOURCES = ("pages", "assets", "master.html", "theme.css", "deck.json")
COMMITTER = {"GIT_AUTHOR_NAME": "deck-skeleton", "GIT_AUTHOR_EMAIL": "deck-skeleton@localhost",
             "GIT_COMMITTER_NAME": "deck-skeleton", "GIT_COMMITTER_EMAIL": "deck-skeleton@localhost"}
SOURCE_LABEL = {"master.html": "母版", "theme.css": "配色和字号", "deck.json": "设置"}
KEPT_AT_BUILD, KEPT_AT_PAGE_SAVE, KEPT_BEFORE_RESTORE, KEPT_AFTER_RESTORE = "build", "page-save", "before-restore", "after-restore"
KEPT_BEFORE_PAGE_OPS = "before-page-ops"
RENDERED = Path(tempfile.gettempdir()) / "deck-skeleton-archive"


class ArchiveError(Exception):
    pass


def git_bytes(*args, index=None, tolerate=()):
    env = dict(os.environ, **COMMITTER)
    if index:
        env["GIT_INDEX_FILE"] = str(index)
    r = subprocess.run(["git", "-C", str(ROOT), "-c", "core.quotepath=false", *args], capture_output=True, env=env)
    if r.returncode == 0:
        return r.stdout
    if r.returncode in tolerate:
        return None
    raise ArchiveError(f"git {' '.join(args)} 失败：{r.stderr.decode(errors='replace').strip()}")


def git(*args, **how):
    out = git_bytes(*args, **how)
    return None if out is None else out.decode(errors="replace").strip()


def paths_from(*args, **how):
    return [p for p in git(*args, "-z", **how).split("\0") if p]


def own_git_dir():
    try:
        found = git("rev-parse", "--show-toplevel", "--absolute-git-dir", tolerate=(128,))
    except OSError:
        raise ArchiveError("这台电脑上没有 git，留不了存档")
    if found is None:
        raise ArchiveError("稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了")
    top, git_dir = found.splitlines()
    if Path(top).resolve() != ROOT.resolve():
        raise ArchiveError("稿子目录嵌在别的 git 仓库里，没有自己的仓库，留不了存档")
    return Path(git_dir)


def why_unavailable():
    try:
        own_git_dir()
    except ArchiveError as e:
        return str(e)
    return ""


def staged_sources(git_dir):
    index = git_dir / "deck-archive.index"
    here = [p for p in SOURCES if (ROOT / p).exists()]
    gone = [p for p in SOURCES if p not in here]
    if here:
        git("add", "-A", "--", *here, index=index)
    if gone:
        git("rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", *gone, index=index)
    return index


def newest():
    return git("rev-parse", "-q", "--verify", ARCHIVE_LINE, tolerate=(1,))


def keep(kept_at, git_dir=None):
    index = staged_sources(git_dir or own_git_dir())
    tree, parent = git("write-tree", index=index), newest()
    if parent and git("rev-parse", parent + "^{tree}") == tree and (kept_at != KEPT_BEFORE_PAGE_OPS or git("log", "-1", "--format=%s", parent) == kept_at):
        return None
    commit = git("commit-tree", tree, *(["-p", parent] if parent else []), "-m", kept_at)
    git("update-ref", ARCHIVE_LINE, commit, *([parent] if parent else []))
    return commit


def keep_if_available(kept_at):
    try:
        git_dir = own_git_dir()
    except ArchiveError:
        return None
    return keep(kept_at, git_dir)


def page_name(path):
    return re.sub(r"^\d+[-_]", "", Path(path).stem)


def touched(statuses):
    pages, other, moves = [], [], []
    for status, *paths in statuses:
        if status.startswith("R") and len(paths) == 2 and paths[0].startswith("pages/") and page_name(paths[0]) == page_name(paths[1]):
            moves.append(paths)
            continue
        for path in paths:
            into, what = (pages, page_name(path)) if path.startswith("pages/") else (other, "图" if path.startswith("assets/") else SOURCE_LABEL.get(path, path))
            if what not in into:
                into.append(what)
    return {"pages": pages, "other": other, "reordered": sorted(moves) != sorted(moves, key=lambda m: m[1])}


def statuses(text):
    fields = [f for f in text.split("\0") if f]
    out, k = [], 0
    while k < len(fields):
        width = 3 if fields[k][0] in "RC" else 2
        out.append(fields[k:k + width])
        k += width
    return out


def timeline():
    if not newest():
        return []
    out = []
    for entry in git("log", "--root", "-z", "--name-status", "--find-renames=100%", "--format=%x01%H%x09%ct%x09%P%x09%s", ARCHIVE_LINE).split("\x01")[1:]:
        head, _, rest = entry.partition("\0")
        sha, ts, parent, kept_at = head.split("\t")
        out.append({"id": sha, "ts": int(ts), "kept_at": kept_at, "first": not parent, **touched(statuses(rest.lstrip("\n")))})
    return out


def page_files_in(sha):
    return sorted(p for p in git("ls-tree", "-r", "-z", "--name-only", on_the_line(sha), "pages/").split("\0") if p.endswith(".html"))


def names_ever():
    if why_unavailable() or not newest():
        return set()
    return {page_name(p) for p in git("log", "--format=", "--name-only", ARCHIVE_LINE, "--", "pages/").splitlines() if p.endswith(".html")}


def on_the_line(sha):
    if not re.fullmatch(r"[0-9a-f]{40}", sha or "") or not newest() or git("merge-base", "--is-ancestor", sha, ARCHIVE_LINE, tolerate=(1, 128)) is None:
        raise ArchiveError("没有这一份存档")
    return sha


def differs_from_now(sha):
    return touched(statuses(git("diff", "--cached", "-z", "--name-status", "--find-renames=100%", on_the_line(sha), index=staged_sources(own_git_dir()))))


def compare_with(sha):
    git("update-ref", COMPARING, on_the_line(sha))


def stop_comparing():
    if not why_unavailable():
        git("update-ref", "-d", COMPARING)


def comparing():
    try:
        found = git("log", "-1", "--format=%H %ct", COMPARING, "--", tolerate=(128,))
    except OSError:
        return None
    if not found:
        return None
    sha, ts = found.split()
    return {"id": sha, "ts": int(ts)}


def restore(sha, page=None):
    git_dir = own_git_dir()
    on_the_line(sha)
    keep(KEPT_BEFORE_RESTORE, git_dir)
    return restore_page(sha, page) if page is not None else restore_all(sha, git_dir)


def restore_all(sha, git_dir):
    index = staged_sources(git_dir)
    now, then = set(paths_from("ls-files", index=index)), set(paths_from("ls-tree", "-r", "--name-only", sha))
    changed = paths_from("diff", "--cached", "--name-only", sha, index=index)
    git("read-tree", sha, index=index)
    git("checkout-index", "-a", "-f", index=index)
    for dropped in sorted(now - then):
        (ROOT / dropped).unlink(missing_ok=True)
    return changed


def restore_page(sha, page):
    then = [p for p in paths_from("ls-tree", "-r", "--name-only", sha) if p.startswith("pages/") and p.endswith(".html") and page_name(p) == page]
    if not then:
        raise ArchiveError("那一份存档里没有这一页")
    old = git_bytes("show", f"{sha}:{then[0]}")
    now = [p for p in sorted((ROOT / "pages").glob("*.html")) if page_name(p.name) == page]
    target = now[0] if now else ROOT / then[0]
    if now and target.read_bytes() == old:
        raise ArchiveError("这一页现在和那一份存档里的一样")
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(old)
    return [str(target.relative_to(ROOT))]


def rendered(sha):
    out = RENDERED / f"{on_the_line(sha)}.html"
    if out.is_file():
        return out
    with tempfile.TemporaryDirectory() as tmp:
        deck = Path(tmp) / "deck"
        deck.mkdir()
        index = Path(tmp) / "index"
        git("read-tree", sha, index=index)
        git("checkout-index", "-a", f"--prefix={deck}/", index=index)
        shutil.copytree(ROOT / "skeleton", deck / "skeleton", ignore=shutil.ignore_patterns("__pycache__"))
        cfg = json.loads((deck / "deck.json").read_text(encoding="utf-8"))
        for font in cfg.get("fonts") or []:
            there, here = deck / font["file"], ROOT / font["file"]
            if not there.exists() and here.is_file():
                there.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(here, there)
        versions = cfg.get("versions") or {"internal": 1}
        version = "internal" if "internal" in versions else next(iter(versions))
        before = set(deck.glob("*.html"))
        built = subprocess.run([sys.executable, "-I", "skeleton/build.py", "--version", version], cwd=deck, capture_output=True, text=True)
        made = sorted(set(deck.glob("*.html")) - before)
        if built.returncode or not made:
            raise ArchiveError("那一份用现在的骨架拼不出来：" + ((built.stderr or built.stdout).strip().splitlines() or ["没有输出"])[-1])
        RENDERED.mkdir(exist_ok=True)
        shutil.move(made[0], out)
    return out
