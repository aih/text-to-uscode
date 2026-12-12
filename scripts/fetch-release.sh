#!/usr/bin/env bash
# Finds the current release point on OLRC's download page and downloads its
# all-titles XML zip into DIR (default data/release), unless DIR already holds
# that release. Prints the release label on the last line of output.
#
#   bash scripts/fetch-release.sh [--label-only] [DIR]
set -euo pipefail
label_only=
if [[ "${1:-}" == "--label-only" ]]; then label_only=1; shift; fi
dir=${1:-data/release}
site=https://uscode.house.gov/
# OLRC moved the page to the site root on 2026-10-12; the old address is kept as a fallback.
pages=("${site}download.html" "${site}download/download.html" "${site}download/download.shtml")
ua="text-to-uscode section library builder (+https://github.com/aih/text-to-uscode)"
mkdir -p "$dir"
href=
for p in "${pages[@]}"; do
  page=$(curl -fsSL -A "$ua" "$p" 2>/dev/null) || continue
  href=$(grep -oE 'href="[^"]*xml_uscAll@[^"]+\.zip"' <<<"$page" | head -1 | sed -E 's/^href="|"$//g')
  if [[ -n "$href" ]]; then base=${p%/*}/; break; fi
done
if [[ -z "$href" ]]; then
  echo "no xml_uscAll zip linked from ${pages[*]}" >&2
  exit 1
fi
label=$(sed -E 's/.*xml_uscAll@(.+)\.zip$/\1/' <<<"$href")
if [[ -n "$label_only" ]]; then echo "$label"; exit 0; fi
case "$href" in
  http*) url=$href ;;
  /*) url="${site%/}$href" ;;
  *) url="$base$href" ;;
esac
if [[ "$(cat "$dir/LABEL" 2>/dev/null)" != "$label" ]]; then
  rm -rf "$dir"/*
  curl -fsSL -A "$ua" -o "$dir/release.zip" "$url"
  unzip -q -o "$dir/release.zip" -d "$dir/xml"
  rm "$dir/release.zip"
  echo "$label" >"$dir/LABEL"
fi
echo "$label"
