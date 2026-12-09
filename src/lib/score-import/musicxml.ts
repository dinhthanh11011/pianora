/**
 * MusicXML (score-partwise) → Score.
 * Piano parts (2+ staves): staff 1 = right hand, staff 2+ = left hand. Single-staff parts use
 * their clef (F clef = left hand). When a file has a piano part, other parts (voice, etc.) are ignored.
 * Not handled: repeats/voltas, tempo changes (first tempo wins), tuplets (snapped to 16ths).
 */
import type { Finger, ScoreNote } from "@/lib/music-core/score";
import { finalizeScore, ScoreImportError, type ImportedScore } from "./finalize";
import { child, childrenOf, parseXml, textAt, type XmlElement } from "./xml";

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const BEAT_UNIT: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 };

interface PartState {
  notes: ScoreNote[];
  staves: number;
}

const num = (s: string | undefined) => (s === undefined || s === "" ? NaN : Number(s));

function readPart(part: XmlElement, meta: { bpm?: number; timeSignature?: [number, number] }): PartState {
  let divisions = 1;
  let staves = 1;
  const fClef = new Set<number>(); // staves whose clef is F (bass)
  let time = 0; // in quarter-note beats
  const notes: ScoreNote[] = [];
  /** Staff and clef per note; hands are decided after the part is read (staves can be declared late). */
  const where = new Map<ScoreNote, { staff: number; bass: boolean }>();
  // Open ties: "midi/staff" → note being extended.
  const ties = new Map<string, ScoreNote>();
  let lastStart = 0;

  const tempoFrom = (el: XmlElement) => {
    if (meta.bpm !== undefined) return;
    const sound = el.name === "sound" ? el : child(el, "sound");
    const t = num(sound?.attrs.tempo);
    if (t > 0) return void (meta.bpm = t);
    const metro = child(child(el, "direction-type"), "metronome");
    const per = num(textAt(metro, "per-minute"));
    const unit = BEAT_UNIT[textAt(metro, "beat-unit") ?? ""];
    if (per > 0 && unit) meta.bpm = per * unit * (child(metro, "beat-unit-dot") ? 1.5 : 1);
  };

  for (const measure of childrenOf(part, "measure")) {
    const measureStart = time;
    let measureEnd = time;
    for (const el of measure.children) {
      switch (el.name) {
        case "attributes": {
          const d = num(textAt(el, "divisions"));
          if (d > 0) divisions = d;
          const s = num(textAt(el, "staves"));
          if (s > 0) staves = s;
          const ts = child(el, "time");
          if (ts && !meta.timeSignature) {
            const beats = parseInt(textAt(ts, "beats") ?? "", 10); // "3+2" → first group only
            const unit = num(textAt(ts, "beat-type"));
            if (beats > 0 && unit > 0) meta.timeSignature = [beats, unit];
          }
          for (const clef of childrenOf(el, "clef")) {
            const n = num(clef.attrs.number) || 1;
            if (textAt(clef, "sign") === "F") fClef.add(n);
            else fClef.delete(n);
          }
          break;
        }
        case "direction":
        case "sound":
          tempoFrom(el);
          break;
        case "backup":
          time -= (num(textAt(el, "duration")) || 0) / divisions;
          break;
        case "forward":
          time += (num(textAt(el, "duration")) || 0) / divisions;
          break;
        case "note": {
          if (child(el, "grace")) break;
          const dur = (num(textAt(el, "duration")) || 0) / divisions;
          const isChord = !!child(el, "chord");
          const start = isChord ? lastStart : time;
          if (!isChord) {
            lastStart = time;
            time += dur;
          }
          const pitch = child(el, "pitch");
          if (!pitch || child(el, "cue")) break;
          const step = STEP[textAt(pitch, "step")?.toUpperCase() ?? ""];
          const octave = num(textAt(pitch, "octave"));
          if (step === undefined || !Number.isFinite(octave)) break;
          const midi = (octave + 1) * 12 + step + Math.round(num(textAt(pitch, "alter")) || 0);
          const staff = num(textAt(el, "staff")) || 1;
          const tieTypes = childrenOf(el, "tie").map((t) => t.attrs.type);
          const key = `${midi}/${staff}`;
          const open = ties.get(key);
          if (tieTypes.includes("stop") && open) {
            open.duration = start + dur - open.start;
            if (!tieTypes.includes("start")) ties.delete(key);
            break;
          }
          const finger = Number(textAt(child(el, "notations"), "technical", "fingering"));
          const note: ScoreNote = { midi, start, duration: dur, hand: "R" };
          if (finger >= 1 && finger <= 5) note.finger = finger as Finger;
          notes.push(note);
          where.set(note, { staff, bass: fClef.has(staff) });
          if (tieTypes.includes("start")) ties.set(key, note);
          break;
        }
      }
      measureEnd = Math.max(measureEnd, time);
    }
    // Voices may leave `time` mid-bar after a <backup>; the bar ends where the longest voice ended.
    time = Math.max(measureEnd, measureStart);
  }

  for (const n of notes) {
    const w = where.get(n)!;
    n.hand = (staves >= 2 ? w.staff >= 2 : w.bass) ? "L" : "R";
  }
  return { notes, staves };
}

export function parseMusicXml(xml: string, id: string): ImportedScore {
  let doc: XmlElement;
  try {
    doc = parseXml(xml);
  } catch (e) {
    throw new ScoreImportError("invalid", (e as Error).message);
  }
  if (doc.name === "score-timewise") throw new ScoreImportError("unsupported", "score-timewise MusicXML is not supported");
  if (doc.name !== "score-partwise") throw new ScoreImportError("invalid", `Not a MusicXML score (<${doc.name}>)`);
  const meta: { bpm?: number; timeSignature?: [number, number] } = {};
  const parts = childrenOf(doc, "part").map((p) => readPart(p, meta));
  const piano = parts.filter((p) => p.staves >= 2);
  const used = piano.length ? piano : parts;
  const title = textAt(doc, "work", "work-title") || textAt(doc, "movement-title");
  return finalizeScore(id, used.flatMap((p) => p.notes), { ...meta, title });
}
