/**
 * Standard MIDI File (format 0/1) → Score.
 * Hands: when exactly two note tracks (or, in format 0, two channels) exist, the higher one is the
 * right hand; otherwise notes split at middle C. Drums (channel 10) are skipped.
 * First tempo / time / key signature win; positions come from ticks, so tempo changes don't shift notes.
 */
import type { ScoreNote } from "@/lib/music-core/score";
import { finalizeScore, ScoreImportError, type ImportedScore } from "./finalize";

interface RawNote {
  midi: number;
  startTick: number;
  endTick: number;
  /** Track index (format 1) or channel (format 0), used to pick hands. */
  group: number;
}

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  get done() {
    return this.pos >= this.b.length;
  }
  u8() {
    if (this.pos >= this.b.length) throw new ScoreImportError("invalid", "Unexpected end of MIDI data");
    return this.b[this.pos++];
  }
  u16() {
    return (this.u8() << 8) | this.u8();
  }
  u32() {
    return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0;
  }
  str(n: number) {
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  vlq() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const c = this.u8();
      v = (v << 7) | (c & 0x7f);
      if (!(c & 0x80)) return v;
    }
    throw new ScoreImportError("invalid", "Bad variable-length value");
  }
}

export function parseMidi(bytes: Uint8Array, id: string): ImportedScore {
  const r = new Reader(bytes);
  if (r.str(4) !== "MThd") throw new ScoreImportError("invalid", "Not a MIDI file");
  const headerLen = r.u32();
  const format = r.u16();
  const trackCount = r.u16();
  const division = r.u16();
  r.pos = 8 + headerLen;
  if (format > 1) throw new ScoreImportError("unsupported", "MIDI format 2 is not supported");
  if (division & 0x8000) throw new ScoreImportError("unsupported", "SMPTE-timed MIDI is not supported");
  if (!division) throw new ScoreImportError("invalid", "MIDI division is 0");

  const notes: RawNote[] = [];
  let bpm: number | undefined;
  let timeSignature: [number, number] | undefined;
  let title: string | undefined;
  let keySignature: number | undefined;

  for (let t = 0; t < trackCount && !r.done; t++) {
    const tag = r.str(4);
    const len = r.u32();
    const end = Math.min(r.pos + len, bytes.length);
    if (tag !== "MTrk") {
      r.pos = end;
      continue;
    }
    let tick = 0;
    let status = 0;
    const open = new Map<number, { tick: number; group: number }[]>(); // channel*128+key → on-stack
    while (r.pos < end) {
      tick += r.vlq();
      let s = r.b[r.pos];
      if (s & 0x80) r.pos++;
      else if (status) s = status; // running status
      else throw new ScoreImportError("invalid", "MIDI data without status byte");

      if (s === 0xff) {
        const type = r.u8();
        const n = r.vlq();
        const at = r.pos;
        if (type === 0x51 && n === 3 && bpm === undefined) bpm = 60_000_000 / ((r.u8() << 16) | (r.u8() << 8) | r.u8());
        else if (type === 0x58 && n >= 2 && !timeSignature) timeSignature = [r.u8(), 2 ** r.u8()];
        else if (type === 0x59 && n >= 1 && keySignature === undefined) keySignature = (r.u8() << 24) >> 24; // signed sf
        else if (type === 0x03 && t === 0 && !title) title = new TextDecoder().decode(r.b.subarray(at, at + n));
        r.pos = at + n;
        status = 0;
        continue;
      }
      if (s === 0xf0 || s === 0xf7) {
        r.pos += r.vlq();
        status = 0;
        continue;
      }
      status = s;
      const kind = s & 0xf0;
      const ch = s & 0x0f;
      const d1 = r.u8();
      const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : r.u8();
      if (ch === 9 || (kind !== 0x90 && kind !== 0x80)) continue;
      const key = ch * 128 + d1;
      const group = format === 0 ? ch : t;
      if (kind === 0x90 && d2 > 0) {
        const stack = open.get(key) ?? [];
        stack.push({ tick, group });
        open.set(key, stack);
      } else {
        const on = open.get(key)?.shift();
        if (on) notes.push({ midi: d1, startTick: on.tick, endTick: tick, group: on.group });
      }
    }
    // Notes never switched off end with their track.
    for (const [key, stack] of open)
      for (const on of stack) notes.push({ midi: key % 128, startTick: on.tick, endTick: tick, group: on.group });
    r.pos = end;
  }

  const hands = assignHands(notes);
  const scoreNotes: ScoreNote[] = notes.map((n, i) => ({
    midi: n.midi,
    start: n.startTick / division,
    duration: (n.endTick - n.startTick) / division,
    hand: hands[i],
  }));
  return finalizeScore(id, scoreNotes, { bpm, timeSignature, keySignature, title });
}

function assignHands(notes: RawNote[]): ("L" | "R")[] {
  const groups = [...new Set(notes.map((n) => n.group))];
  if (groups.length === 2) {
    const avg = (g: number) => {
      const ms = notes.filter((n) => n.group === g).map((n) => n.midi);
      return ms.reduce((a, b) => a + b, 0) / ms.length;
    };
    const right = avg(groups[0]) >= avg(groups[1]) ? groups[0] : groups[1];
    return notes.map((n) => (n.group === right ? "R" : "L"));
  }
  return notes.map((n) => (n.midi >= 60 ? "R" : "L"));
}
