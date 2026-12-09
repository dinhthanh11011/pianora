/**
 * MusicXML (score-partwise) → Score.
 * Piano parts (2+ staves): staff 1 = right hand, staff 2+ = left hand. Single-staff parts use
 * their clef (F clef = left hand). When a file has a piano part, other parts (voice, etc.) are ignored.
 * Repeats, voltas and D.C./D.S./Fine/Coda (from <sound> playback attributes) are unrolled into
 * playing order. First tempo / time / key win; later changes are ignored.
 */
import type { Finger, ScoreNote, Step } from "@/lib/music-core/score";
import { finalizeScore, ScoreImportError, type ImportedScore } from "./finalize";
import { child, childrenOf, parseXml, textAt, type XmlElement } from "./xml";

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const BEAT_UNIT: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 };
const EPS = 1e-6;

/** Navigation marks of one measure (merged across parts). */
export interface MeasureNav {
  forward?: boolean;
  /** Backward repeat: total number of times the section is played (default 2). */
  backward?: number;
  /** Volta numbers this measure belongs to, e.g. [1] or [1, 2]. */
  endings?: number[];
  /** Highest volta number of the ending group (played after a D.C./D.S.). */
  endingMax?: number;
  /** An ending finishes at this measure. */
  endingStop?: boolean;
  segno?: string;
  coda?: string;
  tocoda?: string;
  dacapo?: boolean;
  dalsegno?: string;
  fine?: boolean;
}

interface ReadMeasure {
  /** Notes with `start` relative to the measure start. */
  notes: ScoreNote[];
  length: number;
}

interface PartState {
  measures: ReadMeasure[];
  nav: MeasureNav[];
  staves: number;
}

interface Meta {
  bpm?: number;
  timeSignature?: [number, number];
  keySignature?: number;
}

const num = (s: string | undefined) => (s === undefined || s === "" ? NaN : Number(s));

function readPart(part: XmlElement, meta: Meta): PartState {
  let divisions = 1;
  let staves = 1;
  let nominal = 4; // bar length in beats from the current <time>
  let transpose = 0;
  const fClef = new Set<number>(); // staves whose clef is F (bass)
  const measures: ReadMeasure[] = [];
  const nav: MeasureNav[] = [];
  // Open ties: "midi/staff" → note being extended, with its written-order absolute start.
  const ties = new Map<string, { note: ScoreNote; abs: number }>();
  const where = new Map<ScoreNote, { staff: number; bass: boolean }>();
  let writtenStart = 0;
  let endingOpen: number[] | null = null;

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

  childrenOf(part, "measure").forEach((measure, mi) => {
    const m: MeasureNav = {};
    const notes: ScoreNote[] = [];
    let time = 0;
    let maxTime = 0;
    let lastStart = 0;
    if (endingOpen) m.endings = endingOpen;

    const soundNav = (s: XmlElement | undefined) => {
      if (!s) return;
      const a = s.attrs;
      if (a.segno !== undefined) m.segno = a.segno;
      if (a.coda !== undefined) m.coda = a.coda;
      if (a.tocoda !== undefined) m.tocoda = a.tocoda;
      if (a.dalsegno !== undefined) m.dalsegno = a.dalsegno;
      if (a.dacapo === "yes") m.dacapo = true;
      if (a.fine !== undefined && a.fine !== "no") m.fine = true;
    };

    for (const el of measure.children) {
      switch (el.name) {
        case "attributes": {
          const d = num(textAt(el, "divisions"));
          if (d > 0) divisions = d;
          const s = num(textAt(el, "staves"));
          if (s > 0) staves = s;
          const ts = child(el, "time");
          const beats = parseInt(textAt(ts, "beats") ?? "", 10); // "3+2" → first group only
          const unit = num(textAt(ts, "beat-type"));
          if (beats > 0 && unit > 0) {
            nominal = (beats * 4) / unit;
            meta.timeSignature ??= [beats, unit];
          }
          const fifths = num(textAt(el, "key", "fifths"));
          if (Number.isFinite(fifths) && meta.keySignature === undefined) meta.keySignature = fifths;
          const tr = child(el, "transpose");
          if (tr) transpose = (num(textAt(tr, "chromatic")) || 0) + 12 * (num(textAt(tr, "octave-change")) || 0);
          for (const clef of childrenOf(el, "clef")) {
            const n = num(clef.attrs.number) || 1;
            if (textAt(clef, "sign") === "F") fClef.add(n);
            else fClef.delete(n);
          }
          break;
        }
        case "direction":
          tempoFrom(el);
          soundNav(child(el, "sound"));
          break;
        case "sound":
          tempoFrom(el);
          soundNav(el);
          break;
        case "barline": {
          const rep = child(el, "repeat");
          if (rep?.attrs.direction === "forward") m.forward = true;
          if (rep?.attrs.direction === "backward") m.backward = Math.max(2, num(rep.attrs.times) || 2);
          const ending = child(el, "ending");
          if (ending) {
            const nums = (ending.attrs.number ?? "").split(/[\s,]+/).map(Number).filter((n) => n > 0);
            if (ending.attrs.type === "start" && nums.length) {
              endingOpen = nums;
              m.endings = nums;
            } else if (ending.attrs.type === "stop" || ending.attrs.type === "discontinue") {
              m.endings ??= nums.length ? nums : undefined;
              m.endingStop = true;
              endingOpen = null;
            }
          }
          soundNav(child(el, "sound"));
          break;
        }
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
          const stepName = textAt(pitch, "step")?.toUpperCase() ?? "";
          const step = STEP[stepName];
          const octave = num(textAt(pitch, "octave"));
          if (step === undefined || !Number.isFinite(octave)) break;
          const alter = Math.round(num(textAt(pitch, "alter")) || 0);
          const midi = (octave + 1) * 12 + step + alter + transpose;
          const staff = num(textAt(el, "staff")) || 1;
          const tieTypes = [...childrenOf(el, "tie"), ...childrenOf(child(el, "notations"), "tied")].map((t) => t.attrs.type);
          const key = `${midi}/${staff}`;
          const open = ties.get(key);
          if (tieTypes.includes("stop") && open) {
            open.note.duration = Math.max(open.note.duration, writtenStart + start + dur - open.abs);
            if (!tieTypes.includes("start")) ties.delete(key);
            break;
          }
          const note: ScoreNote = { midi, start, duration: dur, hand: "R" };
          // Written spelling only when it is also the sounding pitch.
          if (!transpose) {
            note.step = stepName as Step;
            if (alter) note.alter = alter;
          }
          const finger = Number(textAt(child(el, "notations"), "technical", "fingering"));
          if (finger >= 1 && finger <= 5) note.finger = finger as Finger;
          notes.push(note);
          where.set(note, { staff, bass: fClef.has(staff) });
          if (tieTypes.includes("start")) ties.set(key, { note, abs: writtenStart + start });
          break;
        }
      }
      maxTime = Math.max(maxTime, time);
    }
    // Pickups / split bars are short by design; otherwise trust the time signature (sloppy voices
    // shouldn't shift the bar grid) unless the bar is overfull.
    const implicit = measure.attrs.implicit === "yes" || (mi === 0 && maxTime > EPS && maxTime < nominal - EPS);
    const length = implicit ? maxTime : Math.max(nominal, maxTime);
    measures.push({ notes, length });
    nav.push(m);
    writtenStart += length;
  });

  for (const { notes } of measures)
    for (const n of notes) {
      const w = where.get(n)!;
      n.hand = (staves >= 2 ? w.staff >= 2 : w.bass) ? "L" : "R";
    }
  return { measures, nav, staves };
}

/** Merge per-part navigation marks and fill in each volta group's highest number. */
function mergeNav(parts: PartState[]): MeasureNav[] {
  const count = Math.max(0, ...parts.map((p) => p.nav.length));
  const nav: MeasureNav[] = Array.from({ length: count }, (_, i) => Object.assign({}, ...parts.map((p) => p.nav[i] ?? {})));
  for (let i = 0; i < count; ) {
    if (!nav[i].endings) {
      i++;
      continue;
    }
    let j = i;
    let max = 0;
    while (j < count && nav[j].endings) max = Math.max(max, ...nav[j++].endings!);
    for (let k = i; k < j; k++) nav[k].endingMax = max;
    i = j;
  }
  return nav;
}

/**
 * Measure indices in playing order: repeats and voltas, then D.C./D.S. jumps (each mark taken once).
 * After a jump, repeats are not retaken and voltas play their last ending (the usual convention).
 */
export function playOrder(nav: MeasureNav[]): number[] {
  const n = nav.length;
  const order: number[] = [];
  const taken = new Map<number, number>();
  const jumpsUsed = new Set<number>();
  let i = 0, pass = 1, repeatStart = 0, jumped = false, arrivedByJump = false;
  const find = (pred: (m: MeasureNav) => boolean, from = 0) => {
    for (let k = from; k < n; k++) if (pred(nav[k])) return k;
    return nav.findIndex(pred);
  };
  const jumpTo = (j: number) => {
    i = j;
    arrivedByJump = true;
  };
  while (i < n && order.length < n * 8 + 64) {
    const m = nav[i];
    if (!arrivedByJump) {
      // A new section starts after a volta group or at a forward repeat reached in sequence.
      if (m.forward || (!m.endings && i > 0 && nav[i - 1].endings)) pass = 1;
      if (!m.endings && i > 0 && nav[i - 1].endings) repeatStart = i;
    }
    arrivedByJump = false;
    if (m.forward) repeatStart = i;
    if (m.endings && !m.endings.includes(jumped ? m.endingMax! : pass)) {
      i++;
      continue;
    }
    order.push(i);
    if (jumped && m.fine) break;
    if (jumped && m.tocoda !== undefined) {
      const j = find((x) => x.coda !== undefined && (!m.tocoda || x.coda === m.tocoda || !x.coda), i + 1);
      if (j > i) {
        jumpTo(j);
        continue;
      }
    }
    if (m.backward && !jumped) {
      const done = (taken.get(i) ?? 0) + 1;
      if (done < m.backward) {
        taken.set(i, done);
        pass++;
        jumpTo(repeatStart);
        continue;
      }
      pass = 1;
      repeatStart = i + 1;
    } else if (m.endingStop && m.endings) {
      pass = 1;
      repeatStart = i + 1;
    }
    if (!jumpsUsed.has(i) && m.dacapo) {
      jumpsUsed.add(i);
      jumped = true;
      pass = 1;
      jumpTo(0);
      continue;
    }
    if (!jumpsUsed.has(i) && m.dalsegno !== undefined) {
      const j = find((x) => x.segno !== undefined && (!m.dalsegno || x.segno === m.dalsegno || !x.segno));
      if (j >= 0) {
        jumpsUsed.add(i);
        jumped = true;
        pass = 1;
        jumpTo(j);
        continue;
      }
    }
    i++;
  }
  return order;
}

function titleOf(doc: XmlElement): string | undefined {
  const direct = textAt(doc, "work", "work-title") || textAt(doc, "movement-title");
  if (direct) return direct;
  const credits = childrenOf(doc, "credit");
  const typed = credits.find((c) => textAt(c, "credit-type") === "title");
  if (typed) return textAt(typed, "credit-words");
  // Untyped credits: the title is usually the largest text on the first page.
  let best: { size: number; text: string } | undefined;
  for (const c of credits) {
    if ((c.attrs.page ?? "1") !== "1") continue;
    for (const w of childrenOf(c, "credit-words")) {
      const size = num(w.attrs["font-size"]) || 0;
      const text = w.text.trim();
      if (text && (!best || size > best.size)) best = { size, text };
    }
  }
  return best?.text;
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
  const meta: Meta = {};
  const parts = childrenOf(doc, "part").map((p) => readPart(p, meta));
  const piano = parts.filter((p) => p.staves >= 2);
  const used = piano.length ? piano : parts;
  const order = playOrder(mergeNav(parts));

  // Lay measures out in playing order; a short first bar is a pickup that ends on the bar line.
  const bar = meta.timeSignature ? (meta.timeSignature[0] * 4) / meta.timeSignature[1] : 4;
  const lengths = order.map((mi) => Math.max(0, ...used.map((p) => p.measures[mi]?.length ?? 0)));
  let offset = lengths[0] > EPS && lengths[0] < bar - EPS ? bar - lengths[0] : 0;
  const notes: ScoreNote[] = [];
  order.forEach((mi, k) => {
    for (const p of used) for (const n of p.measures[mi]?.notes ?? []) notes.push({ ...n, start: offset + n.start });
    offset += lengths[k];
  });
  return finalizeScore(id, notes, { ...meta, title: titleOf(doc) });
}

/** Measure numbers (as written) in playing order — for tests and diagnostics. */
export function musicXmlPlayOrder(xml: string): string[] {
  const doc = parseXml(xml);
  const parts = childrenOf(doc, "part");
  const numbers = childrenOf(parts[0], "measure").map((m) => m.attrs.number ?? "");
  return playOrder(mergeNav(parts.map((p) => readPart(p, {})))).map((i) => numbers[i]);
}
