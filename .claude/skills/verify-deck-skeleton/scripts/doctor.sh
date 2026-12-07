#!/bin/sh
set -u
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
BASE=${VERIFY_HOME:-${TMPDIR:-/tmp}/verify-deck-skeleton}
RUN=${1:?用法：doctor.sh <名字>}
HOME_DIR=$BASE/$RUN
DECK=$HOME_DIR/deck
bad=0
say() { echo "$1"; }
fail() { echo "不行：$1"; bad=1; }

[ -d "$DECK" ] && say "稿子在：$DECK" || fail "没有这次验证的稿子，先跑 launch.sh"
PID=$(cat "$HOME_DIR/serve.pid" 2>/dev/null || true)
PORT=$(cat "$HOME_DIR/port" 2>/dev/null || true)
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then say "本地服务在跑，进程 $PID"; else fail "本地服务没在跑"; fi
if [ -n "$PORT" ] && [ "$(lsof -ti ":$PORT" -sTCP:LISTEN 2>/dev/null | head -1)" = "$PID" ]; then say "端口 $PORT 是这个进程的"; else fail "端口 ${PORT:-?} 不是这次验证起的进程在用"; fi
if [ -n "$PORT" ] && curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/mtime"; then say "http://127.0.0.1:$PORT/ 有回应"; else fail "地址没回应"; fi
if diff -rq -x __pycache__ -x VERSION -x cli.js -x '*.wasm' "$REPO/skill/skeleton" "$DECK/skeleton" >/dev/null 2>&1; then say "稿子里的骨架和仓库现在的一样"; else fail "稿子里的骨架比仓库旧，重跑 launch.sh（同一个名字和端口）"; fi
if [ "$(cat "$HOME_DIR/impl" 2>/dev/null)" = bun ]; then
  if [ -f "$DECK/skeleton/cli.js" ] && [ -z "$(find "$REPO/src" -type f -newer "$DECK/skeleton/cli.js" | head -1)" ]; then say "稿子里的 cli.js 比仓库的 src/ 新"; else fail "稿子里的 cli.js 比仓库的 src/ 旧，重跑 launch.sh（同一个名字和端口）"; fi
fi
if [ -n "$(git -C "$DECK" status --porcelain -- pages assets 2>/dev/null)" ]; then say "注意：pages/ 或 assets/ 里有上一轮留下的改动，证据里的 git diff 会带上它们"; fi
exit $bad
