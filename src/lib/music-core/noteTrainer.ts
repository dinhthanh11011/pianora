/** Pure helpers for the endless staff note-reading trainer. */
import { isBlackKey, nameToMidi } from "./notes";
import { starsFor } from "./scoring";

export type Tier = "basic" | "mid" | "adv";

export interface NoteLevel {
  id: string;
  tier: Tier;
  /** Natural notes asked in this level (MIDI, ascending). */
  pool: number[];
}

const span = (a: string, b: string) => naturalsIn(nameToMidi(a), nameToMidi(b));
const set = (names: string) => names.split(" ").map(nameToMidi);

/**
 * Landmark path, a few new notes per level: middle C → staff lines → spaces → whole clef →
 * both clefs → ledger lines → the outer octaves. Ids are stable (progress is stored by id).
 */
export const NOTE_LEVELS: NoteLevel[] = [
  { id: "c-rh", tier: "basic", pool: span("C4", "G4") },
  { id: "c-lh", tier: "basic", pool: span("C3", "G3") },
  { id: "treble-lines", tier: "basic", pool: set("E4 G4 B4 D5 F5") },
  { id: "treble-spaces", tier: "basic", pool: set("F4 A4 C5 E5") },
  { id: "treble", tier: "basic", pool: span("C4", "G5") },
  { id: "bass-lines", tier: "basic", pool: set("G2 B2 D3 F3 A3") },
  { id: "bass-spaces", tier: "basic", pool: set("A2 C3 E3 G3") },
  { id: "bass", tier: "basic", pool: span("F2", "C4") },
  { id: "c3-c5", tier: "basic", pool: span("C3", "C5") },
  { id: "ledger-high", tier: "mid", pool: span("G5", "C6") },
  { id: "ledger-low", tier: "mid", pool: span("C2", "F2") },
  { id: "c2-c6", tier: "mid", pool: span("C2", "C6") },
  { id: "octave-high", tier: "adv", pool: span("C6", "C7") },
  { id: "octave-low", tier: "adv", pool: span("C1", "C2") },
  { id: "all", tier: "adv", pool: span("A0", "C8") },
];

/** Shortest round that can earn stars / pass a level. */
export const MIN_ROUND = 20;
/** Stars needed to call a level passed (≥80% accuracy). */
export const PASS_STARS = 2;

/** Stars for a finished round: none for rounds shorter than `MIN_ROUND`. */
export const roundStars = (hits: number, total: number): 0 | 1 | 2 | 3 =>
  total < MIN_ROUND ? 0 : starsFor(Math.round((hits / total) * 100));

/** First level not yet passed (the last one when all are). */
export function nextLevel(best: Readonly<Record<string, number>>): NoteLevel {
  return NOTE_LEVELS.find((l) => (best[l.id] ?? 0) < PASS_STARS) ?? NOTE_LEVELS[NOTE_LEVELS.length - 1];
}

/** Keyboard span for a pool: whole octaves from the C at/below the lowest note to the C at/above the highest. */
export function keyboardSpan(pool: readonly number[]): [number, number] {
  const lo = Math.min(...pool), hi = Math.max(...pool);
  return [Math.max(21, lo - (lo % 12)), Math.min(108, hi % 12 ? hi + 12 - (hi % 12) : hi)];
}

/** Treble staff from middle C up, bass below. */
export const staffHand = (midi: number): "R" | "L" => (midi >= 60 ? "R" : "L");

/** A user-picked range: ordered, inside the piano, at least two different notes. */
export function customRange(a: number, b: number): [number, number] {
  const lo = Math.max(21, Math.min(a, b)), hi = Math.min(108, Math.max(a, b));
  return lo < hi ? [lo, hi] : lo > 21 ? [lo - 2, lo] : [21, 23];
}

/** White-key (natural) notes in [from, to]. */
export function naturalsIn(from: number, to: number): number[] {
  const out: number[] = [];
  for (let m = from; m <= to; m++) if (!isBlackKey(m)) out.push(m);
  return out;
}

export interface NoteTally {
  hits: number;
  misses: number;
}

/** Missed notes come back more often, well-known ones less (never below 0.2). */
export const noteWeight = (s: NoteTally | undefined): number =>
  Math.max(0.2, ((s?.misses ?? 0) * 2 + 1) / ((s?.hits ?? 0) * 0.5 + 1));

/** Weighted random pick from `pool`, avoiding `prev` when the pool allows. */
export function pickNote(
  pool: readonly number[], stats: Readonly<Record<number, NoteTally>>, prev?: number, rng: () => number = Math.random,
): number {
  const choices = pool.length > 1 ? pool.filter((m) => m !== prev) : pool;
  const weights = choices.map((m) => noteWeight(stats[m]));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < choices.length; i++) if ((r -= weights[i]) < 0) return choices[i];
  return choices[choices.length - 1];
}

/** Notes with the most misses first (ties: worse miss rate), at most `n`. */
export function weakestNotes(stats: Readonly<Record<number, NoteTally>>, n = 3): number[] {
  return Object.entries(stats)
    .filter(([, s]) => s.misses > 0)
    .sort(([, a], [, b]) => b.misses - a.misses || b.misses / (b.hits + b.misses) - a.misses / (a.hits + a.misses))
    .slice(0, n)
    .map(([m]) => Number(m));
}
