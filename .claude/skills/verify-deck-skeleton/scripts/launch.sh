#!/bin/sh
set -eu
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
BASE=${VERIFY_HOME:-${TMPDIR:-/tmp}/verify-deck-skeleton}
RUN=${1:?用法：launch.sh <名字> <端口> [要拷贝的稿子目录]}
PORT=${2:?用法：launch.sh <名字> <端口> [要拷贝的稿子目录]}
FROM=${3:-}
IMPL=${DECK_IMPL:-python}
HOME_DIR=$BASE/$RUN
DECK=$HOME_DIR/deck
case $IMPL in
  python) BUILD="python3 -I skeleton/build.py" SERVE="python3 -I skeleton/serve.py" ;;
  bun) BUILD="bun skeleton/cli.js build" SERVE="bun skeleton/cli.js serve" ;;
  *) echo "DECK_IMPL 只认 python 或 bun，现在是「$IMPL」" >&2; exit 1 ;;
esac
mkdir -p "$HOME_DIR/evidence"

if [ -f "$HOME_DIR/serve.pid" ] && kill -0 "$(cat "$HOME_DIR/serve.pid")" 2>/dev/null; then
  kill "$(cat "$HOME_DIR/serve.pid")"
  sleep 0.5
fi
if lsof -ti ":$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "端口 $PORT 已经被别的程序占着（不是这次验证起的），换一个端口" >&2
  exit 1
fi

if [ ! -d "$DECK" ]; then
  if [ -n "$FROM" ]; then
    rsync -a "$FROM/" "$DECK/"
    python3 -I "$REPO/skill/scripts/new_deck.py" --upgrade "$DECK" >/dev/null
  else
    python3 -I "$REPO/skill/scripts/new_deck.py" "$DECK" --title 示范稿 --langs zh-Hans,en >/dev/null
  fi
fi
rsync -a --delete --exclude __pycache__ --exclude VERSION "$REPO/skill/skeleton/" "$DECK/skeleton/"
if [ "$IMPL" = bun ]; then bun "$REPO/scripts/bundle.ts" "$DECK/skeleton"; fi
(cd "$DECK" && $BUILD >"$HOME_DIR/build.log" 2>&1)
git -C "$DECK" add -A >/dev/null
git -C "$DECK" -c user.name=verify -c user.email=verify@example.invalid commit -qm "验证起点" >/dev/null 2>&1 || true

(cd "$DECK" && exec nohup $SERVE --port "$PORT") >"$HOME_DIR/serve.log" 2>&1 &
echo $! >"$HOME_DIR/serve.pid"
echo "$PORT" >"$HOME_DIR/port"
echo "$IMPL" >"$HOME_DIR/impl"
n=0
until curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/mtime"; do
  n=$((n + 1))
  if [ "$n" -gt 50 ]; then
    echo "本地服务 10 秒内没起来，看 $HOME_DIR/serve.log" >&2
    exit 1
  fi
  sleep 0.2
done
{
  printf 'const BASE = "http://127.0.0.1:%s";\n' "$PORT"
  printf 'const EVIDENCE = "%s";\n' "$HOME_DIR/evidence"
  printf 'const RUN = "%s";\n' "$RUN"
  cat "$(dirname "$0")/prelude.js"
} >"$HOME_DIR/prelude.js"
echo "起好了（${IMPL}）：http://127.0.0.1:$PORT/"
echo "稿子：$DECK"
echo "证据：$HOME_DIR/evidence"
echo "脚本开头：$HOME_DIR/prelude.js"
