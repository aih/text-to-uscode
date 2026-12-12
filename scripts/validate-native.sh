#!/usr/bin/env bash
# Validates the editor's rebuild of every printable usc01.xml section, and the
# sample, with the system xmllint against the full USLM 2.1.0 schema set,
# MathML 3 included (the browser and test validators use a MathML stub).
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
npx vite-node scripts/write-documents.ts -- "$out"
for f in "$out"/*.xml; do
  (cd schema/uslm-2.1.0 && xmllint --noout --schema uslm-2.1.0.xsd "$f")
done
