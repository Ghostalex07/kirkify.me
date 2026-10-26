#!/usr/bin/env bash
# End-to-end smoke test against a running kirkify.me instance.
# Usage: ./scripts/smoke.sh [base-url]
set -euo pipefail

BASE_URL="${1:-http://localhost:3000}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

pass() {
  printf 'ok: %s\n' "$1"
}

health_status="$(curl -sS -o "$TMP_DIR/health.json" -w '%{http_code}' "$BASE_URL/healthz")"
[[ "$health_status" == "200" ]] || fail "healthz returned $health_status"
node -e '
  const health = require(process.argv[1]);
  if (health.status !== "ok") throw new Error(`status=${health.status}`);
' "$TMP_DIR/health.json"
pass "healthz is ready"

curl -fsS "$BASE_URL/" -o "$TMP_DIR/index.html"
grep -qi '<title>' "$TMP_DIR/index.html" || fail "home page has no <title>"
pass "home page served"

upload_status="$(curl -sS -o "$TMP_DIR/upload.json" -w '%{http_code}' \
  -F "image=@${ROOT_DIR}/kirks/kirk_1.jpg;type=image/jpeg" \
  "$BASE_URL/api/upload")"
[[ "$upload_status" == "200" ]] || fail "upload returned $upload_status"
output_path="$(node -e '
  const result = require(process.argv[1]);
  if (!result.success || !result.outputPath) throw new Error("invalid upload response");
  process.stdout.write(result.outputPath);
' "$TMP_DIR/upload.json")"
pass "upload accepted: $output_path"

result_status="$(curl -sS -o "$TMP_DIR/result.jpg" -w '%{http_code}' "$BASE_URL$output_path")"
[[ "$result_status" == "200" ]] || fail "result returned $result_status"
[[ -s "$TMP_DIR/result.jpg" ]] || fail "result image is empty"
pass "result image served"

printf 'not an image' > "$TMP_DIR/fake.png"
invalid_status="$(curl -sS -o "$TMP_DIR/invalid.json" -w '%{http_code}' \
  -F "image=@${TMP_DIR}/fake.png;type=image/png" \
  "$BASE_URL/api/upload")"
[[ "$invalid_status" == "415" ]] || fail "invalid image returned $invalid_status (expected 415)"
pass "invalid image rejected with 415"

temp_status="$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/uploads/temp/anything.jpg")"
[[ "$temp_status" == "404" ]] || fail "uploads/temp returned $temp_status (expected 404)"
pass "uploads/temp is not public"

printf '\nAll smoke checks passed.\n'
