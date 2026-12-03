#!/usr/bin/env bash
# Run this script from trusted code, with a revision selected by trusted policy.
set -euo pipefail

if [[ $# != 5 ]]; then
  echo 'Usage: extract-approved-baseline.sh REPO APPROVED_SHA SOURCE_DIR single|project NEW_OUTPUT_DIR' >&2
  exit 2
fi

repo=$1
revision=$2
source_dir=$3
mode=$4
output=$5

if [[ ! "$revision" =~ ^[0-9a-f]{40}$ && ! "$revision" =~ ^[0-9a-f]{64}$ ]]; then
  echo 'Approved revision must be a full immutable Git commit SHA' >&2
  exit 2
fi
if [[ ! "$source_dir" =~ ^[a-zA-Z0-9_-]+(/[a-zA-Z0-9_.-]+)*$ || "/$source_dir/" == *"/../"* || "/$source_dir/" == *"/./"* ]]; then
  echo 'Source directory must be a normalized repository-relative path' >&2
  exit 2
fi
case "$mode" in
  single) filename=chromium.json ;;
  project) filename=chromium.project.json ;;
  *) echo 'Invalid baseline mode' >&2; exit 2 ;;
esac

# Disable local replace refs: the selected object must be the actual approved commit.
export GIT_NO_REPLACE_OBJECTS=1
if [[ "$(git -C "$repo" cat-file -t "$revision")" != commit ]]; then
  echo 'Approved revision is not a commit' >&2
  exit 2
fi
source_path="$source_dir/$filename"
entry=$(git -C "$repo" ls-tree "$revision" -- "$source_path")
if [[ ! "$entry" =~ ^100644[[:space:]]blob[[:space:]]([0-9a-f]{40}|[0-9a-f]{64})[[:space:]] ]]; then
  echo 'Approved baseline is missing or is not an ordinary Git blob' >&2
  exit 2
fi
blob=${BASH_REMATCH[1]}
if [[ -e "$output" || -L "$output" ]]; then
  echo 'Output directory already exists; refusing to overwrite' >&2
  exit 2
fi
mkdir -m 700 -- "$output"
if ! git -C "$repo" cat-file blob "$blob" > "$output/$filename"; then
  rm -f -- "$output/$filename"
  rmdir -- "$output"
  exit 2
fi
printf 'Approved commit: %s\nBaseline blob: %s\n' "$revision" "$blob"
sha256sum "$output/$filename"
