"""存档：每次拼工作版时，稿子的源文件和上一份存档不一样，就留一份。能看那时的样子，整份或单页退回。

存在稿子自己的 git 里，一条不在任何分支上的记录线（refs/deck-archive/main）。
留存档不动正常的提交、暂存区和工作区，git status 和 git log 看不出来。
管的是源文件：pages/、assets/、master.html、theme.css、deck.json。.gitignore 里排除的文件不存。批注和改动记录不跟着退。
稿子目录不是自己的 git 仓库（嵌在别的仓库里，或没建仓库）时不存。
"""
import os
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REF = "refs/deck-archive/main"
PATHS = ("pages", "assets", "master.html", "theme.css", "deck.json")
WHO = {"GIT_AUTHOR_NAME": "deck-skeleton", "GIT_AUTHOR_EMAIL": "deck-skeleton@localhost",
       "GIT_COMMITTER_NAME": "deck-skeleton", "GIT_COMMITTER_EMAIL": "deck-skeleton@localhost"}
LABEL = {"master.html": "母版", "theme.css": "配色和字号", "deck.json": "设置"}


class Off(Exception):
    """存不了或退不了，原因写给用户看。"""


def git(*args, index=None, ok=(0,)):
    env = dict(os.environ, **WHO)
    if index:
        env["GIT_INDEX_FILE"] = index
    r = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, env=env)
    if r.returncode not in ok:
        raise Off(f"git {' '.join(args)} 失败：{r.stderr.decode(errors='replace').strip()}")
    return r.stdout.decode(errors="replace").strip() if r.returncode == 0 else None


def why_off():
    """能存就回空字符串，不能存就回原因。"""
    try:
        top = git("rev-parse", "--show-toplevel", ok=(0, 128))
    except (Off, OSError):
        return "这台电脑上没有 git，留不了存档"
    if top is None:
        return "稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了"
    if Path(top).resolve() != ROOT.resolve():
        return "稿子目录嵌在别的 git 仓库里，没有自己的仓库，留不了存档"
    return ""


def with_index(fn):
    fd, path = tempfile.mkstemp(prefix="deck-archive-")
    os.close(fd)
    os.unlink(path)
    try:
        return fn(path)
    finally:
        if os.path.exists(path):
            os.unlink(path)


def stage_now(index):
    here = [p for p in PATHS if (ROOT / p).exists()]
    if here:
        git("add", "-A", "--", *here, index=index)


def head():
    return git("rev-parse", "-q", "--verify", REF, ok=(0, 1))


def snapshot(note=""):
    """留一份。和上一份一样就不留，回 None；留了回这一份的编号。"""
    reason = why_off()
    if reason:
        return None

    def run(index):
        stage_now(index)
        tree, last = git("write-tree", index=index), head()
        if last and git("rev-parse", last + "^{tree}") == tree:
            return None
        commit = git("commit-tree", tree, *(["-p", last] if last else []), "-m", note or "拼装时留的")
        git("update-ref", REF, commit, *([last] if last else []))
        return commit

    return with_index(run)


def page_name(path):
    return re.sub(r"^\d+[-_]", "", Path(path).stem)


def listing(limit=300):
    """新的在前。每一份：编号、时间、是不是第一份、和它前一份比变了哪些页和别的什么。"""
    reason = why_off()
    if reason or not head():
        return {"off": reason, "list": []}
    out, cur = [], None
    for line in git("log", f"-n{limit}", "--root", "--name-only", "--format=@%H%x09%ct%x09%P%x09%s", REF).splitlines():
        if line.startswith("@"):
            sha, ts, parent, note = line[1:].split("\t", 3)
            cur = {"id": sha, "ts": int(ts), "note": note, "first": not parent, "pages": [], "other": []}
            out.append(cur)
        elif line.strip() and cur is not None:
            path = line.strip().strip('"')
            if path.startswith("pages/"):
                name = page_name(path)
                if name not in cur["pages"]:
                    cur["pages"].append(name)
            else:
                what = "图" if path.startswith("assets/") else LABEL.get(path, path)
                if what not in cur["other"]:
                    cur["other"].append(what)
    return {"off": "", "list": out}


def known(sha):
    if not re.fullmatch(r"[0-9a-f]{40}", sha or "") or not head():
        raise Off("没有这一份存档")
    if git("merge-base", "--is-ancestor", sha, REF, ok=(0, 1, 128)) is None:
        raise Off("没有这一份存档")
    return sha


def files_in(sha):
    return [n for n in git("ls-tree", "-r", "-z", "--name-only", sha).split("\0") if n]


def restore(sha, page=None):
    """退回某一份。page 给了就只退这一页，别的不动。退之前先把现在的留一份，退错了还能退回来。回动过的文件。"""
    reason = why_off()
    if reason:
        raise Off(reason)
    known(sha)
    snapshot("退回之前留的")
    if page is not None:
        return restore_page(sha, page)

    def run(index):
        stage_now(index)
        now = set(n for n in git("ls-files", "-z", index=index).split("\0") if n)
        then = set(files_in(sha))
        changed = [n for n in git("diff", "--name-only", "-z", "--cached", sha, index=index).split("\0") if n]
        git("read-tree", sha, index=index)
        git("checkout-index", "-a", "-f", index=index)
        for gone in sorted(now - then):
            (ROOT / gone).unlink(missing_ok=True)
        return changed

    return with_index(run)


def restore_page(sha, page):
    then = [n for n in files_in(sha) if n.startswith("pages/") and n.endswith(".html") and page_name(n) == page]
    if not then:
        raise Off("那一份存档里没有这一页")
    old = subprocess.run(["git", "-C", str(ROOT), "show", f"{sha}:{then[0]}"], capture_output=True, check=True).stdout
    now = [p for p in sorted((ROOT / "pages").glob("*.html")) if page_name(p.name) == page]
    target = now[0] if now else ROOT / then[0]
    if now and target.read_bytes() == old:
        raise Off("这一页现在和那一份存档里的一样")
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(old)
    return [str(target.relative_to(ROOT))]
