#!/bin/bash
set -euo pipefail

PATH=/root/.local/bin:/root/.codex/packages/standalone/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH

HC_ENV=/srv/ops/secrets/healthchecks.env
PORTAL_ENV=/srv/ops/secrets/portal-prod-health.env
DEEP_URL='https://gameofcreation.tech/api/health/deep'

log_line() {
  local result=$1 reason=$2 ts
  ts=$(TZ=Asia/Jerusalem date +'%Y-%m-%dT%H:%M:%S%:z' 2>/dev/null) || ts='unknown-time'
  printf '%s %s result=%s reason=%s\n' "$ts" "${0##*/}" "$result" "$reason" >&2
}

load_env() {
  local file=$1
  if [[ ! -r "$file" ]]; then
    log_line "fail" "config_missing"
    exit 1
  fi
  set +u
  set -a
  # shellcheck disable=SC1090
  . "$file" >/dev/null 2>&1 || true
  set +a
  set +x 2>/dev/null || true
  set -u
}

ping_healthchecks() {
  local mode=$1 reason=$2 rc=0
  if [[ "$mode" == "ok" ]]; then
    curl -fsS --connect-timeout 10 --max-time 20 -o /dev/null "$PING_URL" 2>/dev/null || rc=$?
  else
    curl -fsS --connect-timeout 10 --max-time 20 -o /dev/null --data-raw "$reason" "${PING_URL}/fail" 2>/dev/null || rc=$?
  fi
  if (( rc == 0 )); then
    if [[ "$mode" == "ok" ]]; then
      log_line "ok" "$reason"
    else
      log_line "fail" "$reason"
    fi
    exit 0
  fi
  log_line "fail" "ping_failed"
  exit 1
}

require_reporting_url() {
  PING_URL=${HC_PING_URL_REPORTING_CHANNEL:-}
  if [[ -z "$PING_URL" || "$PING_URL" != https://* ]]; then
    log_line "fail" "config_missing"
    exit 1
  fi
}

if (( $# == 1 )) && [[ "$1" == '--backup-ping' ]]; then
  backup_ping=1
elif (( $# == 0 )); then
  backup_ping=0
else
  log_line "fail" "bad_arguments"
  exit 1
fi

load_env "$HC_ENV"
if (( backup_ping )); then
  require_reporting_url
  ping_healthchecks "ok" "backup_quiescence"
fi
load_env "$PORTAL_ENV"
require_reporting_url

TOKEN=${HEALTH_TOKEN:-}
if (( ${#TOKEN} < 32 )) || [[ "$TOKEN" == *[[:space:]]* ]]; then
  log_line "fail" "config_missing"
  exit 1
fi

reasons=()

codex_ok=0
if command -v codex >/dev/null 2>&1 && codex --version >/dev/null 2>&1; then
  codex_ok=1
else
  for candidate in /root/.local/bin/codex /root/.codex/packages/standalone/current/bin/codex; do
    if [[ -x "$candidate" ]] && "$candidate" --version >/dev/null 2>&1; then
      codex_ok=1
      break
    fi
  done
fi
if (( codex_ok == 0 )); then
  reasons+=("codex_unavailable")
fi

resp=''
curl_rc=0
resp=$(curl -s --connect-timeout 10 --max-time 20 -w $'\n%{http_code}' -H "Authorization: Bearer ${TOKEN}" "$DEEP_URL" 2>/dev/null) || curl_rc=$?

http_code=''
body=''
if [[ -n "$resp" ]]; then
  http_code=${resp##*$'\n'}
  body=${resp%$'\n'*}
fi

PARSER='
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    print("deep_bad_json")
    sys.exit(0)
if not isinstance(data, dict):
    print("deep_bad_json")
    sys.exit(0)
reasons = []
last = data.get("lastRun")
if not isinstance(last, dict):
    reasons.append("heartbeat_missing")
else:
    if last.get("status") != "ok":
        reasons.append("heartbeat_failed")
    if last.get("stale") is not False:
        reasons.append("heartbeat_stale")
if data.get("status") != "ok":
    reasons.append("deep_degraded")
print(",".join(reasons) if reasons else "ok")
'

if (( curl_rc != 0 )); then
  reasons+=("deep_unreachable")
else
  if [[ "$http_code" != "200" ]]; then
    reasons+=("deep_http_${http_code}")
  fi
  parsed=''
  parsed=$(printf '%s' "$body" | python3 -c "$PARSER" 2>/dev/null) || parsed=''
  if [[ -z "$parsed" ]]; then
    reasons+=("deep_bad_json")
  elif [[ "$parsed" != "ok" ]]; then
    IFS=',' read -r -a parsed_codes <<< "$parsed"
    reasons+=("${parsed_codes[@]}")
  elif [[ "$http_code" == "503" ]]; then
    reasons+=("deep_degraded")
  fi
fi

if (( ${#reasons[@]} == 0 )); then
  ping_healthchecks "ok" "ok"
fi

reason=$(IFS=,; printf '%s' "${reasons[*]}")
reason=${reason:0:200}
ping_healthchecks "fail" "$reason"
