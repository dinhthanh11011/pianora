import { PIANO_MAX, PIANO_MIN } from "@/lib/music-core/notes";
import type { Score, ScoreNote } from "@/lib/music-core/score";

/** Why an import failed; UI maps each code to a translated message. */
export type ImportErrorCode = "unsupported" | "invalid" | "empty" | "pdf";

export class ScoreImportError extends Error {
  constructor(readonly code: ImportErrorCode, message: string) {
    super(message);
    this.name = "ScoreImportError";
  }
}

export interface ImportedScore {
  /** Title from the file's metadata, if it had one. */
  title?: string;
  score: Score;
}

/** The staff renderer and timing grid work in 16ths. */
const GRID = 0.25;
const snap = (beats: number) => Math.round(beats / GRID) * GRID;

/**
 * Snap raw notes to the 16th grid, drop notes outside the 88 keys and exact duplicates,
 * sort by onset/pitch and build the Score. Throws "empty" when nothing playable is left.
 */
export function finalizeScore(
  id: string,
  raw: ScoreNote[],
  meta: { bpm?: number; timeSignature?: [number, number]; title?: string },
): ImportedScore {
  const seen = new Set<string>();
  const notes: ScoreNote[] = [];
  for (const n of raw) {
    if (n.midi < PIANO_MIN || n.midi > PIANO_MAX || !(n.duration > 0)) continue;
    const start = Math.max(0, snap(n.start));
    const key = `${n.midi}/${start}/${n.hand}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push({ ...n, start, duration: Math.max(GRID, snap(n.duration)) });
  }
  if (!notes.length) throw new ScoreImportError("empty", "No playable notes found");
  // Start the piece on its first note's bar so leading rests don't add empty bars.
  const ts = validTimeSignature(meta.timeSignature) ?? [4, 4];
  const bar = (ts[0] * 4) / ts[1];
  const first = Math.min(...notes.map((n) => n.start));
  const shift = Math.floor(first / bar) * bar;
  if (shift > 0) for (const n of notes) n.start -= shift;
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const bpm = meta.bpm && Number.isFinite(meta.bpm) ? Math.round(Math.min(240, Math.max(30, meta.bpm))) : 100;
  const title = meta.title?.trim() || undefined;
  return { title, score: { id, bpm, timeSignature: ts, notes } };
}

function validTimeSignature(ts?: [number, number]): [number, number] | undefined {
  if (!ts) return undefined;
  const [n, d] = ts;
  return Number.isInteger(n) && n > 0 && n <= 32 && [1, 2, 4, 8, 16, 32].includes(d) ? [n, d] : undefined;
}
