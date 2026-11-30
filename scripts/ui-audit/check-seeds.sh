#!/usr/bin/env bash
# Exercise each actual assertion on the production preview with one controlled regression.
set -euo pipefail
output=test-results/ui-audit-seeds
mkdir -p "$output"
export LEMMA_UI_AUDIT_BASE_URL=http://127.0.0.1:4178/lemma/
preview="${LEMMA_UI_AUDIT_PREVIEW_DIR:-$output/preview}"
if [ "${LEMMA_UI_AUDIT_USE_BUILD:-1}" = 1 ]; then
  npm run prebuild
  VITE_ALLOW_FLAG_OVERRIDES=0 VITE_FLAGS= node node_modules/vite/bin/vite.js build --outDir "$preview"
fi
node node_modules/vite/bin/vite.js preview --outDir "$preview" --host 127.0.0.1 --port 4178 --strictPort > "$output/server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for attempt in $(seq 1 40); do
  if curl -fsS "$LEMMA_UI_AUDIT_BASE_URL" >/dev/null 2>&1; then break; fi
  sleep .25
done
curl -fsS "$LEMMA_UI_AUDIT_BASE_URL" >/dev/null
verify() {
  local seed=$1 file=$2 title=$3 diagnostic=$4
  npm run audit:ui:gates -- "$file" --project=chromium --grep "$title" --workers=1 > "$output/$seed-clean.log" 2>&1
  if LEMMA_UI_AUDIT_SEED="$seed" npm run audit:ui:gates -- "$file" --project=chromium --grep "$title" --workers=1 > "$output/$seed.log" 2>&1; then
    echo "The $seed gate accepted its seeded regression" >&2
    exit 1
  fi
  if ! grep -Fq "$diagnostic" "$output/$seed.log"; then
    cat "$output/$seed.log" >&2
    echo "The $seed gate failed without the expected diagnostic" >&2
    exit 1
  fi
  echo "The $seed gate rejected its seeded regression."
}
verify visual ui-baselines 'phone-p light today$' 'pixels (ratio'
verify lint ui-design-lint 'static style rules$' 'design lint regressions for static'
verify accessibility ui-accessibility 'phone-p light today$' 'image-alt'
