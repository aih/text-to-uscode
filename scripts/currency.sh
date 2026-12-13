#!/usr/bin/env bash
# Whether the editor's targets are current. Exits 1 when:
#   - usgpo/uslm has an approved USLM schema newer than the one in schema/, or
#     has changed the one in schema/ in place (the local import of the Senate's
#     metadata schema aside);
#   - a title of the OLRC release in DIR (default data/release/xml) is in USLM 2,
#     the namespace the editor writes, so the profile should be measured on it.
#
#   bash scripts/currency.sh [DIR]
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${1:-data/release/xml}
ours=$(ls schema | sed -nE 's/^uslm-([0-9]+\.[0-9]+\.[0-9]+)$/\1/p' | sort -V | tail -1)
work=$(mktemp -d)
git clone -q --depth 1 https://github.com/usgpo/uslm "$work/uslm"
newest=$(ls "$work/uslm" | sed -nE 's/^uslm-([0-9]+\.[0-9]+\.[0-9]+)\.xsd$/\1/p' | sort -V | tail -1)
status=0
echo "schema: ours $ours, usgpo/uslm newest $newest"
if [[ "$(printf '%s\n%s\n' "$ours" "$newest" | sort -V | tail -1)" != "$ours" ]]; then
  echo "::error::usgpo/uslm has uslm-$newest.xsd; the editor validates against uslm-$ours.xsd"
  status=1
# schema/ imports the Senate's metadata schema from a local copy.
elif ! sed 's#schemaLocation="https://www.senate.gov/schemas/#schemaLocation="#' "$work/uslm/uslm-$ours.xsd" \
  | cmp -s "schema/uslm-$ours/uslm-$ours.xsd" -; then
  echo "::error::usgpo/uslm's uslm-$ours.xsd differs from schema/uslm-$ours/uslm-$ours.xsd"
  status=1
fi
if [[ -d "$dir" ]]; then
  v2=$(find "$dir" -iname 'usc*.xml' -exec sh -c 'head -c 4000 "$1" | grep -q "schemas.gpo.gov/xml/uslm" && basename "$1"' _ {} \; | sort | tr '\n' ' ')
  if [[ -n "$v2" ]]; then
    echo "::error::OLRC's release has titles in USLM 2: $v2— measure the profile on them (npm run profile)"
    status=1
  else
    echo "release: every title in USLM 1"
  fi
fi
rm -rf "$work"
exit $status
