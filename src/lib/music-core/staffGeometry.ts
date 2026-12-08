/** Where notes sit on a grand staff, in diatonic steps (C0 = 0; one step = line ↔ space). */
import { midiToName, parseNote } from "./notes";

export type Clef = "treble" | "bass";

/** Bottom and top staff-line steps: treble E4–F5, bass G2–A3. */
export const CLEF_LINES: Record<Clef, [number, number]> = { treble: [30, 38], bass: [18, 26] };

/** Diatonic step of a key; black keys share the step of their sharp's letter. */
export function diatonicStep(midi: number): number {
  const n = parseNote(midiToName(midi));
  return n.octave * 7 + "CDEFGAB".indexOf(n.letter);
}

/** Middle C and up on the treble staff, below it on the bass staff. */
export const clefFor = (midi: number): Clef => (midi >= 60 ? "treble" : "bass");

/** Steps of the ledger lines a note at `step` needs outside the clef's five lines. */
export function ledgerLines(step: number, clef: Clef): number[] {
  const [bottom, top] = CLEF_LINES[clef];
  const out: number[] = [];
  for (let s = top + 2; s <= step; s += 2) out.push(s);
  for (let s = bottom - 2; s >= step; s -= 2) out.push(s);
  return out;
}
