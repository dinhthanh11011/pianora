/** Hands out notes in onset order as a playhead moves forward; seeking repositions it without sounding skipped notes. */
export class NoteFeed<T extends { start: number }> {
  private next = 0;

  /** `notes` must be sorted by `start`. */
  constructor(private readonly notes: readonly T[]) {}

  /** The next note due becomes the first with `start >= beat` (a note exactly at `beat` still sounds). */
  seek(beat: number): void {
    let lo = 0;
    let hi = this.notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.notes[mid].start < beat) lo = mid + 1;
      else hi = mid;
    }
    this.next = lo;
  }

  /** Notes with `start <= beat` not handed out yet. */
  take(beat: number): T[] {
    const out: T[] = [];
    while (this.next < this.notes.length && this.notes[this.next].start <= beat) out.push(this.notes[this.next++]);
    return out;
  }
}

/** 0-based bar containing `beat` (a hair of tolerance so bar starts don't round down). */
export const barIndexAt = (beat: number, barBeats: number) => Math.floor(beat / barBeats + 1e-6);

/** m:ss */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
