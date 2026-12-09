/**
 * Score → engraving tokens (measures × staves) for the staff renderer.
 * Right hand goes on the treble staff, left hand on the bass staff.
 */
import type { Score, ScoreNote, Step } from "./score";

export interface NotationToken {
  rest: boolean;
  midis: number[];
  /** VexFlow keys with the written spelling, e.g. "eb/4" (same order as `midis`). */
  keys: string[];
  /** Score note indices (empty for rests and tied continuations). */
  indices: number[];
  /** VexFlow duration code: "w" | "h" | "q" | "8" | "16" | "32". */
  duration: string;
  dots: 0 | 1;
  /** Part of a 3-in-the-time-of-2 group (triplet). */
  tuplet: boolean;
  /** Tie this token to the next token on the same staff (possibly across the bar line). */
  tie: boolean;
  /** Continues a note tied over from the previous bar. */
  tiedIn: boolean;
  start: number;
}

export interface NotationMeasure {
  index: number;
  start: number;
  treble: NotationToken[];
  bass: NotationToken[];
}

type Part = { duration: string; dots: 0 | 1; beats: number; tuplet: boolean };

const STRAIGHT: [number, string, 0 | 1][] = [
  [4, "w", 0], [3, "h", 1], [2, "h", 0], [1.5, "q", 1], [1, "q", 0], [0.75, "8", 1], [0.5, "8", 0],
  [0.375, "16", 1], [0.25, "16", 0], [0.125, "32", 0],
];
/** Triplet values: written value × 2/3. */
const TRIPLET: [number, string][] = [[4 / 3, "h"], [2 / 3, "q"], [1 / 3, "8"], [1 / 6, "16"]];
const EPS = 1e-6;
const isMultiple = (x: number, unit: number) => Math.abs(x / unit - Math.round(x / unit)) < 1e-4;

function greedyStraight(beats: number, out: Part[]) {
  let left = beats;
  for (const [b, duration, dots] of STRAIGHT) {
    while (left >= b - EPS) {
      out.push({ duration, dots, beats: b, tuplet: false });
      left -= b;
    }
  }
}

function greedyTriplet(beats: number, out: Part[]) {
  let left = beats;
  for (const [b, duration] of TRIPLET) {
    while (left >= b - EPS) {
      out.push({ duration, dots: 0, beats: b, tuplet: true });
      left -= b;
    }
  }
}

/**
 * Split a beat length into notatable values (straight down to 32nds, plus triplets).
 * Mixed lengths take as few triplet sixths as needed to leave a straight remainder; anything
 * finer than that is dropped.
 */
export function splitDuration(beats: number): Part[] {
  const out: Part[] = [];
  if (beats < 0.125 - EPS && !isMultiple(beats, 1 / 6)) return out;
  if (isMultiple(beats, 0.125)) greedyStraight(beats, out);
  else {
    for (let k = 1; k / 6 <= beats + EPS; k++) {
      const rest = beats - k / 6;
      if (isMultiple(rest, 0.125)) {
        greedyTriplet(k / 6, out);
        greedyStraight(rest, out);
        return out;
      }
    }
    greedyStraight(Math.floor(beats / 0.125 + EPS) * 0.125, out);
  }
  return out;
}

/** Quarter-note beats per bar, e.g. 3/4 → 3, 6/8 → 3. */
export const barBeats = (ts: [number, number]) => (ts[0] * 4) / ts[1];

const SHARP_SPELL: [Step, number][] = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
const FLAT_SPELL: [Step, number][] = [["C", 0], ["D", -1], ["D", 0], ["E", -1], ["E", 0], ["F", 0], ["G", -1], ["G", 0], ["A", -1], ["A", 0], ["B", -1], ["B", 0]];
const STEP_SEMITONE: Record<Step, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACC: Record<number, string> = { [-2]: "bb", [-1]: "b", 0: "", 1: "#", 2: "##" };

/** VexFlow key for a MIDI note, e.g. 61 → "c#/4"; flat spelling when `flats`. */
export function vexKey(midi: number, flats = false): string {
  const [step, alter] = (flats ? FLAT_SPELL : SHARP_SPELL)[midi % 12];
  return `${step.toLowerCase()}${ACC[alter]}/${Math.floor(midi / 12) - 1}`;
}

/** Written spelling of a score note: the source's step/alter when present, else from the key. */
export function spelledKey(n: Pick<ScoreNote, "midi" | "step" | "alter">, keySignature = 0): string {
  if (!n.step) return vexKey(n.midi, keySignature < 0);
  const alter = n.alter ?? 0;
  const octave = Math.floor((n.midi - alter - STEP_SEMITONE[n.step]) / 12) - 1;
  return `${n.step.toLowerCase()}${ACC[alter] ?? ""}/${octave}`;
}

const MAJOR_KEYS = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
/** VexFlow key-signature name for a fifths value (−7…7). */
export const keySignatureName = (fifths = 0) => MAJOR_KEYS[Math.max(-7, Math.min(7, Math.round(fifths))) + 7];

type Indexed = ScoreNote & { index: number };

function staffTokens(notes: Indexed[], from: number, to: number, fifths: number): NotationToken[] {
  const groups = new Map<number, Indexed[]>();
  // Only the last chord before the bar can be tied over it (earlier ones were cut at the next onset).
  const lastBefore = notes.reduce((m, n) => (n.start < from - EPS ? Math.max(m, n.start) : m), -1);
  const carried = notes.filter((n) => Math.abs(n.start - lastBefore) < EPS && n.start + n.duration > from + EPS);
  for (const n of notes) {
    if (n.start < from - EPS || n.start >= to - EPS) continue;
    const g = groups.get(n.start) ?? [];
    g.push(n);
    groups.set(n.start, g);
  }
  const starts = [...groups.keys()].sort((a, b) => a - b);
  const hasOnsetAt = (t: number) => notes.some((n) => Math.abs(n.start - t) < EPS);
  const tokens: NotationToken[] = [];
  const rest = (start: number, len: number) => {
    let t = start;
    for (const p of splitDuration(len)) {
      tokens.push({ rest: true, midis: [], keys: [], indices: [], duration: p.duration, dots: p.dots, tuplet: p.tuplet, tie: false, tiedIn: false, start: t });
      t += p.beats;
    }
  };
  /** Lay out a chord from `s` for `len` beats as tied parts; `tieOut` ties the last part over the bar line. */
  const chord = (g: Indexed[], s: number, len: number, indices: boolean, tiedIn: boolean, tieOut: boolean) => {
    const sorted = [...g].sort((a, b) => a.midi - b.midi);
    const parts = splitDuration(len);
    let t = s;
    parts.forEach((p, k) => {
      tokens.push({
        rest: false,
        midis: sorted.map((n) => n.midi),
        keys: sorted.map((n) => spelledKey(n, fifths)),
        indices: indices && k === 0 ? sorted.map((n) => n.index) : [],
        duration: p.duration,
        dots: p.dots,
        tuplet: p.tuplet,
        tie: k < parts.length - 1 || tieOut,
        tiedIn: tiedIn && k === 0,
        start: t,
      });
      t += p.beats;
    });
  };

  let cursor = from;
  // Notes held over the bar line continue here as tied, unscored tokens (unless a new onset lands on the bar).
  if (carried.length && !hasOnsetAt(from)) {
    const end = Math.max(...carried.map((n) => n.start + n.duration));
    const len = Math.min(end, starts[0] ?? to, to) - from;
    if (len > EPS) {
      chord(carried, from, len, false, true, end > to + EPS && !hasOnsetAt(to) && Math.abs(len - (to - from)) < EPS);
      cursor = from + len;
    }
  }
  if (!starts.length && !tokens.length) {
    tokens.push({ rest: true, midis: [], keys: [], indices: [], duration: "w", dots: 0, tuplet: false, tie: false, tiedIn: false, start: from });
    return tokens;
  }
  starts.forEach((s, i) => {
    if (s > cursor + EPS) rest(cursor, s - cursor);
    const g = groups.get(s)!;
    const next = starts[i + 1] ?? to;
    const full = Math.max(...g.map((n) => n.duration));
    const len = Math.min(full, next - s, to - s);
    const crossesBar = s + full > to + EPS && next >= to - EPS && !hasOnsetAt(to);
    chord(g, s, len, true, false, crossesBar);
    cursor = s + len;
  });
  if (to - cursor > EPS) rest(cursor, to - cursor);
  return tokens;
}

export function layoutMeasures(score: Score): NotationMeasure[] {
  const bar = barBeats(score.timeSignature);
  const fifths = score.keySignature ?? 0;
  const indexed = score.notes.map((n, index) => ({ ...n, index }));
  const end = indexed.reduce((m, n) => Math.max(m, n.start + n.duration), 0);
  const count = Math.max(1, Math.ceil(end / bar - EPS));
  const right = indexed.filter((n) => n.hand === "R");
  const left = indexed.filter((n) => n.hand === "L");
  return Array.from({ length: count }, (_, i) => {
    const from = i * bar;
    return {
      index: i,
      start: from,
      treble: staffTokens(right, from, from + bar, fifths),
      bass: staffTokens(left, from, from + bar, fifths),
    };
  });
}
