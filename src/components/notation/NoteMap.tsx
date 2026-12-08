"use client";

import { useEffect, useMemo, useState } from "react";
import { CLEF_LINES, clefFor, diatonicStep, isBlackKey, ledgerLines, pitchClass, type Clef } from "@/lib/music-core";
import { Keyboard88, type KeyState, type Keyboard88Props } from "@/components/piano/Keyboard88";
import { BLACK_W, KEY_W, keyLayout } from "@/components/piano/keyLayout";
import { loadVexFlow } from "./StaffView";

/** How a note is drawn on the map; key states map onto these ("active" = played). */
type Mark = "note" | "landmark" | KeyState;

const COLOR: Record<Mark, string> = {
  note: "var(--foreground)",
  landmark: "var(--primary)",
  active: "var(--accent)",
  correct: "var(--success)",
  wrong: "var(--danger)",
  expected: "var(--hand-right)",
};
/** Marks that get a guide line down to their key. */
const GUIDED = new Set<Mark>(["landmark", "correct", "wrong", "expected"]);

const SP = KEY_W / 2; // staff space = half a white key, as on printed key/staff charts
const ST = SP / 2; // one diatonic step
const CLEF_W = 64; // room left of the first key for the clefs
const GAP = 3 * SP; // treble bottom line → bass top line
const PAD = 16;
const STEM = 3.5 * SP;
const GLYPH = { gClef: "", fClef: "", sharp: "" }; // SMuFL (Bravura)

export interface NoteMapProps extends Keyboard88Props {
  from: number;
  to: number;
  /** Draw every natural note of the range (C's as landmarks), like a reference chart. */
  all?: boolean;
  staffLabel?: string;
}

/**
 * Grand staff drawn straight above the keyboard: every note head sits over its own key, so the
 * learner sees where a key lives on the staff. Key `states` light up the matching notes.
 */
export function NoteMap({ from, to, all = false, states = {}, staffLabel, ...keyboard }: NoteMapProps) {
  const { whites, blacks, width } = useMemo(() => keyLayout(from, to), [from, to]);
  const [font, setFont] = useState(false);
  useEffect(() => {
    let live = true;
    void loadVexFlow().then(() => live && setFont(true));
    return () => {
      live = false;
    };
  }, []);

  // Vertical layout: room for the highest treble / lowest bass note in range.
  const lo = whites[0].midi, hi = whites[whites.length - 1].midi;
  const [tBottom, tTop] = CLEF_LINES.treble;
  const [bBottom, bTop] = CLEF_LINES.bass;
  const trebleTop = PAD + Math.max(0, (hi >= 60 ? diatonicStep(hi) : tTop) - tTop) * ST;
  const bassTop = trebleTop + (tTop - tBottom) * ST + GAP;
  const bassBottom = bassTop + (bTop - bBottom) * ST;
  const height = bassBottom + Math.max(0, bBottom - (lo < 60 ? diatonicStep(lo) : bBottom)) * ST + PAD;
  const yOf = (step: number, clef: Clef) =>
    clef === "treble" ? trebleTop + (tTop - step) * ST : bassTop + (bTop - step) * ST;

  const centers = useMemo(() => {
    const c = new Map<number, number>();
    for (const k of whites) c.set(k.midi, k.x + KEY_W / 2);
    for (const k of blacks) c.set(k.midi, k.x + BLACK_W / 2);
    return c;
  }, [whites, blacks]);

  const notes = useMemo(() => {
    const marks = new Map<number, Mark>();
    if (all) for (const k of whites) marks.set(k.midi, pitchClass(k.midi) === 0 ? "landmark" : "note");
    for (const [m, s] of Object.entries(states)) if (s && centers.has(Number(m))) marks.set(Number(m), s);
    return [...marks].sort(([a], [b]) => a - b);
  }, [all, whites, states, centers]);

  const staffLines = (top: number) =>
    [0, 1, 2, 3, 4].map((i) => (
      <line key={i} x1={-CLEF_W + 4} x2={width} y1={top + i * SP} y2={top + i * SP} stroke="var(--foreground)" strokeOpacity={0.55} strokeWidth={1} />
    ));

  return (
    <div className="rounded-xl border border-border bg-surface-2 p-2">
      <svg
        viewBox={`${-CLEF_W} 0 ${width + CLEF_W} ${height}`}
        role="img"
        aria-label={staffLabel}
        style={{ display: "block", width: "100%" }}
      >
        {staffLines(trebleTop)}
        {staffLines(bassTop)}
        <line x1={-CLEF_W + 4} x2={-CLEF_W + 4} y1={trebleTop} y2={bassBottom} stroke="var(--foreground)" strokeWidth={1.5} />
        {font && (
          <g fill="var(--foreground)" fontFamily="Bravura" fontSize={4 * SP}>
            <text x={-CLEF_W + 10} y={yOf(32, "treble")}>{GLYPH.gClef}</text>
            <text x={-CLEF_W + 10} y={yOf(24, "bass")}>{GLYPH.fClef}</text>
          </g>
        )}
        {notes.map(([midi, mark]) => {
          const clef = clefFor(midi);
          const step = diatonicStep(midi);
          const x = centers.get(midi)!;
          const y = yOf(step, clef);
          const color = COLOR[mark];
          const [bottom, top] = CLEF_LINES[clef];
          const up = step < (bottom + top) / 2; // below the middle line → stem up
          const strong = mark !== "note";
          return (
            <g key={midi} stroke={color} fill={color}>
              {GUIDED.has(mark) && <line x1={x} x2={x} y1={y + 6} y2={height} strokeWidth={1.5} strokeOpacity={0.6} />}
              {ledgerLines(step, clef).map((s) => (
                <line key={s} x1={x - 11} x2={x + 11} y1={yOf(s, clef)} y2={yOf(s, clef)} stroke="var(--foreground)" strokeOpacity={0.55} strokeWidth={1} />
              ))}
              <line x1={up ? x + 6.8 : x - 6.8} x2={up ? x + 6.8 : x - 6.8} y1={y} y2={up ? y - STEM : y + STEM} strokeWidth={1.4} />
              <ellipse cx={x} cy={y} rx={7.6} ry={5.4} transform={`rotate(-20 ${x} ${y})`} stroke="none" opacity={strong ? 1 : 0.9} />
              {isBlackKey(midi) && font && (
                <text x={x - 20} y={y} fontFamily="Bravura" fontSize={4 * SP} stroke="none">{GLYPH.sharp}</text>
              )}
            </g>
          );
        })}
      </svg>
      <div style={{ marginLeft: `${(CLEF_W / (width + CLEF_W)) * 100}%` }}>
        <Keyboard88 from={from} to={to} states={states} {...keyboard} />
      </div>
    </div>
  );
}
