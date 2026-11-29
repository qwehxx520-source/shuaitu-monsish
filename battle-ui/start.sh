#!/usr/bin/env bash
# 战斗模拟 UI · 一键启动
#   ./start.sh           启动（已运行则直接提示）
#   ./start.sh stop      停止
#   ./start.sh restart   重启
#   ./start.sh rebuild   重新构建后再启动
set -u

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR" || exit 1

PORT="${PORT:-4173}"
URL="http://127.0.0.1:${PORT}/"
LOG="/tmp/battle-ui-preview.log"
PIDFILE="$DIR/.preview.pid"

check() {
  node -e "fetch('$URL',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null
}

wait_up() {
  local i
  for i in $(seq 1 40); do
    if check; then return 0; fi
    sleep 0.5
  done
  return 1
}

# 当前端口上实际提供的主包文件名（用来判断是不是本项目的最新构建）
served_main() {
  node -e "fetch('$URL').then(r=>r.text()).then(t=>{const m=t.match(/assets\/main-[^\"']+/);console.log(m?m[0]:'')}).catch(()=>console.log(''))" 2>/dev/null
}

local_main() {
  grep -o 'assets/main-[^"'"'"']*' "$DIR/dist/index.html" 2>/dev/null | head -1
}

# 返回 cwd 指向本项目、正在跑 vite preview 的进程号；没有则返回空
own_pid() {
  local pid dir
  for pid in $(pgrep -f "node_modules/.bin/vite" 2>/dev/null); do
    dir="$(readlink "/proc/$pid/cwd" 2>/dev/null)"
    if [ "$dir" = "$DIR" ]; then echo "$pid"; return 0; fi
  done
  return 1
}

stop_server() {
  local killed=0
  if [ -f "$PIDFILE" ]; then
    local pid
    pid="$(cat "$PIDFILE" 2>/dev/null)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null && killed=1
    fi
    rm -f "$PIDFILE"
  fi
  if command -v pkill >/dev/null 2>&1; then
    pkill -f "node_modules/.bin/vite" 2>/dev/null && killed=1
  fi
  # 兜底：清掉其它目录残留的预览进程（按可执行路径匹配，避免误杀自身）
  if command -v pgrep >/dev/null 2>&1; then
    for pid in $(pgrep -f "node_modules/.bin/vite" 2>/dev/null); do
      [ "$pid" = "$$" ] && continue
      [ "$pid" = "$PPID" ] && continue
      kill "$pid" 2>/dev/null && killed=1
    done
  fi
  sleep 1
  if check; then
    echo "停止失败，端口 $PORT 仍可访问"
    exit 1
  fi
  if [ "$killed" = 1 ]; then echo "已停止"; else echo "本来就没在运行"; fi
}

start_server() {
  if check; then
    # 「有人在 4173 上应答」不等于「本项目的预览在跑」：
    # 旧目录残留的进程、或同目录旧构建，都会让页面看起来「变回去了」。
    if [ -n "$(own_pid)" ] && [ "$(served_main)" = "$(local_main)" ]; then
      echo "已经在运行：$URL"
      exit 0
    fi
    echo "端口 $PORT 上的预览不是本项目的最新构建，清理后重启…"
    stop_server
  fi

  if [ ! -d node_modules ]; then
    echo "首次运行，安装依赖…"
    npm install --no-audit --no-fund || exit 1
  fi

  if [ ! -d dist ] || [ "${1:-}" = "rebuild" ]; then
    echo "构建中…"
    npm run build || exit 1
  fi

  echo "启动预览…"
  # setsid 让进程脱离当前会话，关掉终端也不会停
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup npm run preview -- --port "$PORT" --strictPort >"$LOG" 2>&1 &
  else
    nohup npm run preview -- --port "$PORT" --strictPort >"$LOG" 2>&1 &
  fi
  echo $! >"$PIDFILE"

  if wait_up; then
    echo "已启动：$URL"
  else
    echo "启动失败，日志：$LOG"
    tail -20 "$LOG"
    exit 1
  fi
}

case "${1:-start}" in
  stop)    stop_server ;;
  restart) stop_server; start_server ;;
  rebuild) start_server rebuild ;;
  *)       start_server ;;
esac
