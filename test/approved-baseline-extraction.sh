#!/usr/bin/env bash
set -euo pipefail

extractor="$(cd "$(dirname "$0")/../scripts" && pwd)/extract-approved-baseline.sh"
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
repo="$temp/repo"
git init -q "$repo"
git -C "$repo" config user.name Fixture
git -C "$repo" config user.email fixture@example.invalid
mkdir -p "$repo/viewportable/baselines"
printf 'approved single\n' > "$repo/viewportable/baselines/chromium.json"
printf 'approved project\n' > "$repo/viewportable/baselines/chromium.project.json"
git -C "$repo" add .
git -C "$repo" commit -qm approved
approved=$(git -C "$repo" rev-parse HEAD)

# A candidate replaces both files. Neither candidate bytes nor HEAD may be used.
printf 'candidate single\n' > "$repo/viewportable/baselines/chromium.json"
printf 'candidate project\n' > "$repo/viewportable/baselines/chromium.project.json"
git -C "$repo" commit -qam candidate
candidate=$(git -C "$repo" rev-parse HEAD)
for mode in single project; do
  bash "$extractor" "$repo" "$approved" viewportable/baselines "$mode" "$temp/$mode"
done
test "$(cat "$temp/single/chromium.json")" = 'approved single'
test "$(cat "$temp/project/chromium.project.json")" = 'approved project'

reject() {
  if bash "$extractor" "$@"; then
    echo 'Unexpected approved baseline extraction success' >&2
    exit 1
  fi
}
reject "$repo" HEAD viewportable/baselines single "$temp/symbolic"
reject "$repo" "${approved:0:8}" viewportable/baselines single "$temp/short"
reject "$repo" "$approved" viewportable/missing single "$temp/missing"
reject "$repo" "$approved" viewportable/../viewportable/baselines single "$temp/traversal"
reject "$repo" "$approved" viewportable/baselines single "$temp/single"
test "$(cat "$temp/single/chromium.json")" = 'approved single'

# A local Git replace ref must not redirect the immutable approved SHA.
git -C "$repo" replace "$approved" "$candidate"
bash "$extractor" "$repo" "$approved" viewportable/baselines single "$temp/replaced"
test "$(cat "$temp/replaced/chromium.json")" = 'approved single'
git -C "$repo" replace -d "$approved" >/dev/null

# A symlink committed in place of a baseline is not an approved ordinary blob.
rm "$repo/viewportable/baselines/chromium.json"
ln -s chromium.project.json "$repo/viewportable/baselines/chromium.json"
git -C "$repo" add .
git -C "$repo" commit -qm symlink
reject "$repo" "$(git -C "$repo" rev-parse HEAD)" viewportable/baselines single "$temp/symlink"
echo 'Approved baseline extraction acceptance passed'
