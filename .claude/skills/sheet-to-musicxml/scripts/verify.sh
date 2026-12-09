#!/usr/bin/env bash
# Parse a MusicXML file with Pianora's own importer and print a summary.
# Usage (from the repo root): bash .claude/skills/sheet-to-musicxml/scripts/verify.sh "/abs/path/file.musicxml"
set -euo pipefail
FILE="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
ROOT="$(git rev-parse --show-toplevel)"
TMP="$ROOT/.tmp-sheet-verify"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP"
cat > "$TMP/verify.test.ts" <<'EOF'
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { parseMusicXml } from "@/lib/score-import/musicxml";
test("verify", () => {
  const { title, score } = parseMusicXml(readFileSync(process.env.SHEET_FILE!, "utf8"), "verify");
  const notes = score.notes;
  const hand = (h: string) => notes.filter((n) => n.hand === h).length;
  const end = Math.max(...notes.map((n) => n.start + n.duration));
  process.stderr.write(`RESULT ${JSON.stringify({ title, bpm: score.bpm, time: score.timeSignature, fifths: score.keySignature,
    notes: notes.length, rightHand: hand("R"), leftHand: hand("L"), lengthInQuarters: end,
    first: notes.slice(0, 3).map((n) => [n.midi, n.start, n.duration, n.hand]),
    last: notes.slice(-1).map((n) => [n.midi, n.start, n.duration, n.hand]) })}\n`);
});
EOF
cd "$ROOT"
SHEET_FILE="$FILE" npx vitest run --dir "$TMP" --silent=false 2>&1 | grep -E "RESULT|Error|FAIL|✗|×" || { echo "verify failed"; exit 1; }
