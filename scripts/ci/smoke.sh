#!/usr/bin/env bash
# Live smoke: each public page answers 200 and contains its key text.
# Usage: scripts/ci/smoke.sh [base-url]   (default https://composite.edycu.dev)
set -euo pipefail
BASE="${1:-https://composite.edycu.dev}"
fail=0
check() { # path, needle
  local path="$1" needle="$2" body code
  for attempt in 1 2 3 4 5; do
    body="$(mktemp)"
    code="$(curl -sS -L -o "$body" -w '%{http_code}' --max-time 30 "$BASE$path" || echo 000)"
    if [ "$code" = "200" ] && grep -qiF -- "$needle" "$body"; then
      echo "ok   $path -> 200, contains \"$needle\""; rm -f "$body"; return 0
    fi
    echo "retry $path attempt $attempt: HTTP $code" >&2; rm -f "$body"; sleep 6
  done
  echo "FAIL $path (want 200 + \"$needle\")" >&2; fail=1
}
check "/"       "a fair price for tokenized stocks"
check "/verify" "Verify"
check "/tape"   "The tape"
exit "$fail"
