#!/usr/bin/env bash
# qa_smoke.sh — QuantMind 2.8.0 冒烟脚本
#
# 流程：docker compose 起服务 → 等后端健康 → 登录拿 token → 关键接口逐个断言 HTTP 200 且 code=0
#       → 前端首页可打开 → 三个新页面的懒加载 chunk 能被下载（等价于"页面能打开"）。
#
# 用法：
#   scripts/qa_smoke.sh                 # 在仓库根目录：compose up -d --build 后跑冒烟，结束不拆服务
#   scripts/qa_smoke.sh --no-compose    # 服务已在跑（本地 go run / 已有 compose），只跑断言
#   scripts/qa_smoke.sh --down          # 跑完后 docker compose down（不删数据卷）
#
# 环境变量：
#   API_BASE   后端地址，默认 http://127.0.0.1:8080
#   WEB_BASE   前端地址，默认 http://127.0.0.1:80；设为空字符串则跳过前端检查
#   QA_USER / QA_PASS   登录账号，默认取 compose 里的 ADMIN_USER / ADMIN_PASSWORD
#   QA_ENDPOINTS        接口清单文件，默认 scripts/qa_smoke_endpoints.txt
#   QA_PAGES            新页面文件名前缀（空格分隔），默认 "signal_perf_ watch_alert_ ds_health_"，按 chunk 文件名前缀匹配
#   WAIT_SECS           等待后端健康的秒数，默认 240
#
# 退出码：0 全部通过；1 有断言失败；2 环境问题（服务没起来 / 登录失败）。
# 注意：只对本机或测试环境使用，不要把 API_BASE 指到生产机。

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
API_BASE="${API_BASE:-http://127.0.0.1:8080}"
WEB_BASE="${WEB_BASE-http://127.0.0.1:80}"
QA_USER="${QA_USER:-admin}"
QA_PASS="${QA_PASS:-Admin@2026!}"
QA_ENDPOINTS="${QA_ENDPOINTS:-$ROOT/scripts/qa_smoke_endpoints.txt}"
QA_PAGES="${QA_PAGES:-signal_perf_ watch_alert_ ds_health_}"
WAIT_SECS="${WAIT_SECS:-240}"

USE_COMPOSE=1
DOWN_AFTER=0
for a in "$@"; do
  case "$a" in
    --no-compose) USE_COMPOSE=0 ;;
    --down) DOWN_AFTER=1 ;;
    -h|--help) sed -n 2,24p "$0"; exit 0 ;;
    *) echo "未知参数: $a" >&2; exit 2 ;;
  esac
done

case "$API_BASE$WEB_BASE" in
  *156.238.232.148*) echo "拒绝运行：目标是生产机" >&2; exit 2 ;;
esac

for bin in curl python3; do
  command -v "$bin" >/dev/null || { echo "缺少依赖: $bin" >&2; exit 2; }
done

PASS=0; FAIL=0; FAILED=()
ok()   { PASS=$((PASS+1)); printf '  \033[32mPASS\033[0m %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); FAILED+=("$1"); printf '  \033[31mFAIL\033[0m %s\n' "$1"; }

# 从 JSON 里取字段：json_get '<json>' 'data.token'
json_get() {
  printf '%s' "$1" | python3 -c '
import json,sys
try:
    v=json.load(sys.stdin)
    for k in sys.argv[1].split("."):
        v = v[int(k)] if isinstance(v, list) else v.get(k)
    print("" if v is None else v)
except Exception:
    print("")
' "$2" 2>/dev/null
}

if [ "$USE_COMPOSE" = 1 ]; then
  command -v docker >/dev/null || { echo "缺少 docker" >&2; exit 2; }
  echo "==> docker compose up -d --build"
  (cd "$ROOT" && docker compose up -d --build) || { echo "compose 启动失败" >&2; exit 2; }
fi

echo "==> 等待后端健康 $API_BASE/api/health（最多 ${WAIT_SECS}s）"
deadline=$(( $(date +%s) + WAIT_SECS ))
until curl -fsS -m 5 "$API_BASE/api/health" 2>/dev/null | grep -q '"quantmind"'; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "后端未就绪" >&2
    [ "$USE_COMPOSE" = 1 ] && (cd "$ROOT" && docker compose logs --tail=80 backend)
    exit 2
  fi
  sleep 3
done
ok "GET /api/health"

echo "==> 登录 $QA_USER"
login_body=$(python3 -c 'import json,sys;print(json.dumps({"username":sys.argv[1],"password":sys.argv[2]}))' "$QA_USER" "$QA_PASS")
login=$(curl -sS -m 15 -X POST "$API_BASE/api/login" -H 'Content-Type: application/json' -d "$login_body")
TOKEN=$(json_get "$login" data.token)
if [ -z "$TOKEN" ]; then
  echo "登录失败: $(json_get "$login" message)" >&2
  exit 2
fi
ok "POST /api/login"

# 未带 token 必须 401（新接口都挂在 auth 组下）
code=$(curl -s -o /dev/null -w '%{http_code}' -m 10 "$API_BASE/api/profile")
[ "$code" = 401 ] && ok "未登录访问 /api/profile → 401" || bad "未登录访问 /api/profile 期望 401 实得 $code"

echo "==> 接口清单 $QA_ENDPOINTS"
if [ ! -f "$QA_ENDPOINTS" ]; then
  bad "接口清单文件不存在"
else
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%%#*}"; line="$(echo "$line" | sed -E "s/^[[:space:]]+|[[:space:]]+$//g; s/[[:space:]]+/ /g")"
    [ -z "$line" ] && continue
    method=$(echo "$line" | awk '{print $1}')
    path=$(echo "$line" | awk '{print $2}')
    want=$(echo "$line" | awk '{print $3}'); want="${want:-200}"
    body=$(echo "$line" | cut -d' ' -f4-)
    [ "$body" = "$line" ] && body=""
    args=(-sS -m 30 -o /tmp/qa_smoke_body.$$ -w '%{http_code}' -X "$method" -H "Authorization: Bearer $TOKEN")
    if [ -n "$body" ]; then args+=(-H 'Content-Type: application/json' -d "$body"); fi
    code=$(curl "${args[@]}" "$API_BASE$path" 2>/dev/null || echo 000)
    resp=$(cat /tmp/qa_smoke_body.$$ 2>/dev/null || true)
    if [ "$code" != "$want" ]; then
      bad "$method $path 期望 $want 实得 $code $(echo "$resp" | head -c 160)"
      continue
    fi
    # 200 且是 JSON 时还要求 code==0（导出 CSV 等非 JSON 响应只看状态码）
    if [ "$want" = 200 ] && echo "$resp" | head -c 1 | grep -q '{'; then
      c=$(json_get "$resp" code)
      if [ -n "$c" ] && [ "$c" != 0 ]; then bad "$method $path 业务码 $c: $(json_get "$resp" message)"; continue; fi
    fi
    ok "$method $path → $code"
  done < "$QA_ENDPOINTS"
fi
rm -f /tmp/qa_smoke_body.$$

if [ -n "$WEB_BASE" ]; then
  echo "==> 前端 $WEB_BASE"
  html=$(curl -fsS -m 15 "$WEB_BASE/" 2>/dev/null || true)
  if echo "$html" | grep -q '<div id="root"'; then
    ok "GET / 返回 SPA 首页"
    entry=$(echo "$html" | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' | head -1)
    if [ -z "$entry" ]; then
      bad "首页未找到入口脚本"
    else
      js=$(curl -fsS -m 15 "$WEB_BASE$entry" 2>/dev/null || true)
      for p in $QA_PAGES; do
        chunk=$(echo "$js" | grep -oE "assets/${p}[A-Za-z0-9_]*Page-[A-Za-z0-9_-]+\.js" | head -1)
        [ -z "$chunk" ] && chunk=$(echo "$js" | grep -oE "assets/${p}[A-Za-z0-9_]*-[A-Za-z0-9_-]+\.js" | head -1)
        if [ -z "$chunk" ]; then
          bad "新页面 $p：入口里没有对应的懒加载 chunk（页面未注册到 MainLayout？）"
          continue
        fi
        code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 "$WEB_BASE/$chunk")
        [ "$code" = 200 ] && ok "新页面 $p chunk $chunk → 200" || bad "新页面 $p chunk $chunk → $code"
      done
    fi
  else
    bad "GET / 未返回 SPA 首页"
  fi
fi

if [ "$DOWN_AFTER" = 1 ] && [ "$USE_COMPOSE" = 1 ]; then
  (cd "$ROOT" && docker compose down)
fi

echo
echo "冒烟结果：通过 $PASS，失败 $FAIL"
if [ "$FAIL" -gt 0 ]; then
  printf '  - %s\n' "${FAILED[@]}"
  exit 1
fi
exit 0
