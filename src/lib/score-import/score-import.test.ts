import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { importScoreFile, SCORE_FILE_ACCEPT, scoreFileAccept, ScoreImportError } from "./index";
import { parseMidi } from "./midi";
import { parseMusicXml } from "./musicxml";
import { parseXml, textAt } from "./xml";

const enc = (s: string) => new TextEncoder().encode(s);

describe("parseXml", () => {
  it("reads elements, attributes, entities and skips prolog/comments", () => {
    const doc = parseXml(`<?xml version="1.0"?>
      <!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD" "x.dtd">
      <!-- c --><a x="1" y='a&amp;b'><b>T&lt;1&#65;</b><c/><![CDATA[<raw>]]></a>`);
    expect(doc.name).toBe("a");
    expect(doc.attrs).toEqual({ x: "1", y: "a&b" });
    expect(textAt(doc, "b")).toBe("T<1A");
    expect(doc.children.map((c) => c.name)).toEqual(["b", "c"]);
    expect(doc.text).toContain("<raw>");
  });

  it("rejects mismatched tags", () => {
    expect(() => parseXml("<a><b></a>")).toThrow();
  });
});

const note = (step: string, octave: number, dur: number, extra = "") =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${dur}</duration>${extra}</note>`;

const PIANO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Test Piece</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time><staves>2</staves>
        <clef number="1"><sign>G</sign></clef><clef number="2"><sign>F</sign></clef></attributes>
      <direction><sound tempo="72"/></direction>
      ${note("C", 4, 2, "<staff>1</staff><notations><technical><fingering>1</fingering></technical></notations>")}
      ${note("E", 4, 2, "<chord/><staff>1</staff>")}
      ${note("D", 4, 1, "<staff>1</staff>")}
      <note><grace/><pitch><step>B</step><octave>3</octave></pitch><staff>1</staff></note>
      ${note("E", 4, 1, "<staff>1</staff>")}
      <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>2</duration><staff>1</staff><tie type="start"/></note>
      <backup><duration>6</duration></backup>
      ${note("C", 3, 6, "<staff>2</staff>")}
    </measure>
    <measure number="2">
      <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>2</duration><staff>1</staff><tie type="stop"/></note>
      <note><rest/><duration>4</duration><staff>1</staff></note>
    </measure>
  </part>
</score-partwise>`;

describe("parseMusicXml", () => {
  it("converts a two-staff piano part to a score", () => {
    const { title, score } = parseMusicXml(PIANO_XML, "x");
    expect(title).toBe("Test Piece");
    expect(score.bpm).toBe(72);
    expect(score.timeSignature).toEqual([3, 4]);
    expect(score.notes).toEqual([
      { midi: 48, start: 0, duration: 3, hand: "L", step: "C" },
      { midi: 60, start: 0, duration: 1, hand: "R", finger: 1, step: "C" },
      { midi: 64, start: 0, duration: 1, hand: "R", step: "E" },
      { midi: 62, start: 1, duration: 0.5, hand: "R", step: "D" },
      { midi: 64, start: 1.5, duration: 0.5, hand: "R", step: "E" },
      // F#4 tied across the bar line → one note.
      { midi: 66, start: 2, duration: 2, hand: "R", step: "F", alter: 1 },
    ]);
  });

  it("uses the clef for single-staff parts and skips non-piano parts when a piano part exists", () => {
    const xml = `<score-partwise>
      <part id="V"><measure><attributes><divisions>1</divisions></attributes>${note("A", 5, 1)}</measure></part>
      <part id="B"><measure><attributes><divisions>1</divisions><clef><sign>F</sign></clef></attributes>${note("C", 2, 1)}</measure></part>
    </score-partwise>`;
    expect(parseMusicXml(xml, "x").score.notes.map((n) => [n.midi, n.hand])).toEqual([[36, "L"], [81, "R"]]);
    const withPiano = xml.replace("</score-partwise>",
      `<part id="P"><measure><attributes><divisions>1</divisions><staves>2</staves></attributes>${note("G", 4, 1, "<staff>1</staff>")}</measure></part></score-partwise>`);
    expect(parseMusicXml(withPiano, "x").score.notes.map((n) => n.midi)).toEqual([67]);
  });

  /** One-staff 4/4 part; each bar is [extra measure XML, pitch step]. */
  const bars = (list: [string, string][], attrs = "<divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>") =>
    `<score-partwise><part id="P">${list
      .map(([extra, step], i) => `<measure number="${i + 1}">${i === 0 ? `<attributes>${attrs}</attributes>` : ""}${extra}${note(step, 4, 4)}</measure>`)
      .join("")}</part></score-partwise>`;
  const steps = (xml: string) => parseMusicXml(xml, "x").score.notes.map((n) => n.step).join("");
  const fwd = `<barline location="left"><repeat direction="forward"/></barline>`;
  const back = `<barline location="right"><repeat direction="backward"/></barline>`;
  const end = (n: string, type: string) => `<barline><ending number="${n}" type="${type}"/></barline>`;

  it("unrolls repeats, voltas and D.C. al Fine", () => {
    expect(steps(bars([["", "C"], [fwd, "D"], [back, "E"], ["", "F"]]))).toBe("CDEDEF");
    expect(steps(bars([[fwd, "C"], [end("1", "start") + back + end("1", "stop"), "D"], [end("2", "start") + end("2", "discontinue"), "E"], ["", "F"]])))
      .toBe("CDCEF");
    // Second ending left unmarked (as in some exports): the next repeated section must still repeat.
    const e1 = end("1", "start") + back + end("1", "stop");
    expect(steps(bars([[fwd, "C"], [e1, "D"], ["", "E"], [fwd, "F"], [e1, "G"], [end("2", "start") + end("2", "stop"), "A"]])))
      .toBe("CDCEFGFA");
    expect(steps(bars([["", "C"], [`<direction><sound fine="yes"/></direction>`, "D"], [`<sound dacapo="yes"/>`, "E"]])))
      .toBe("CDECD");
    expect(steps(bars([["", "C"], [`<sound segno="s"/>`, "D"], [`<sound tocoda="c"/>`, "E"], [`<sound dalsegno="s"/>`, "F"], [`<sound coda="c"/>`, "G"]])))
      .toBe("CDEFDEG");
  });

  it("places a pickup bar before the first bar line, keeps triplets, key and title credits", () => {
    const xml = `<score-partwise>
      <credit page="1"><credit-words font-size="12">Composer</credit-words></credit>
      <credit page="1"><credit-words font-size="24">Big Title</credit-words></credit>
      <part id="P"><measure implicit="yes"><attributes><divisions>3</divisions><key><fifths>-3</fifths></key>
        <time><beats>3</beats><beat-type>4</beat-type></time></attributes>${note("G", 4, 3)}</measure>
      <measure>${[0, 1, 2].map(() => note("C", 5, 1, "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>")).join("")}${note("D", 5, 6)}</measure></part>
    </score-partwise>`;
    const { title, score } = parseMusicXml(xml, "x");
    expect(title).toBe("Big Title");
    expect(score.keySignature).toBe(-3);
    expect(score.notes.map((n) => [n.start, n.duration])).toEqual([[2, 1], [3, 1 / 3], [3 + 1 / 3, 1 / 3], [3 + 2 / 3, 1 / 3], [4, 2]]);
  });

  it("errors on non-MusicXML and empty scores", () => {
    expect(() => parseMusicXml("<html></html>", "x")).toThrow(ScoreImportError);
    expect(() => parseMusicXml(`<score-partwise><part id="P"><measure></measure></part></score-partwise>`, "x"))
      .toThrow(expect.objectContaining({ code: "empty" }));
  });
});

/** Build a minimal SMF from tracks of [delta, ...bytes] events. */
function smf(format: number, division: number, tracks: number[][][]): Uint8Array {
  const vlq = (n: number) => {
    const out = [n & 0x7f];
    while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
    return out;
  };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const bytes = [...enc("MThd"), ...u32(6), 0, format, 0, tracks.length, division >> 8, division & 255];
  for (const t of tracks) {
    const body = t.flatMap(([d, ...ev]) => [...vlq(d), ...ev]).concat([0, 0xff, 0x2f, 0]);
    bytes.push(...enc("MTrk"), ...u32(body.length), ...body);
  }
  return new Uint8Array(bytes);
}

describe("parseMidi", () => {
  it("reads tempo, time signature, notes and assigns hands by track pitch", () => {
    const meta = [[0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0], [0, 0xff, 0x58, 4, 3, 2, 24, 8], [0, 0xff, 0x03, 2, 0x48, 0x69], [0, 0xff, 0x59, 2, 0xfd, 0]];
    // Running status on the second note-on; note-off as velocity 0.
    const low = [[0, 0x90, 48, 80], [480, 48, 0], [0, 52, 80], [960, 0x80, 52, 0]];
    const high = [[0, 0x91, 72, 90], [240, 0x81, 72, 0], [0, 0x99, 36, 100], [10, 0x89, 36, 0]];
    const { title, score } = parseMidi(smf(1, 480, [meta, low, high]), "m");
    expect(title).toBe("Hi");
    expect(score.bpm).toBe(100); // 600000 µs/quarter
    expect(score.timeSignature).toEqual([3, 4]);
    expect(score.keySignature).toBe(-3);
    expect(score.notes).toEqual([
      { midi: 48, start: 0, duration: 1, hand: "L" },
      { midi: 72, start: 0, duration: 0.5, hand: "R" },
      { midi: 52, start: 1, duration: 2, hand: "L" },
    ]);
  });

  it("splits a single track at middle C and snaps to 16ths", () => {
    const track = [[0, 0x90, 60, 80], [0, 0x90, 55, 80], [470, 0x80, 60, 0], [10, 0x80, 55, 0]];
    expect(parseMidi(smf(0, 480, [track]), "m").score.notes).toEqual([
      { midi: 55, start: 0, duration: 1, hand: "L" },
      { midi: 60, start: 0, duration: 1, hand: "R" },
    ]);
  });

  it("rejects SMPTE timing", () => {
    expect(() => parseMidi(smf(0, 0xe728, [[]]), "m")).toThrow(/SMPTE/);
  });
});

/** Store-or-deflate ZIP with the given files. */
function zip(files: Record<string, string>): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  let count = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc(text);
    const data = [...deflateRawSync(raw)];
    const nameB = [...enc(name)];
    const offset = parts.length;
    // CRC is not checked by the reader, so 0 is fine here.
    parts.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0), ...u32(0),
      ...u32(data.length), ...u32(raw.length), ...u16(nameB.length), ...u16(0), ...nameB, ...data);
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0), ...u32(0),
      ...u32(data.length), ...u32(raw.length), ...u16(nameB.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(0), ...u32(offset), ...nameB);
    count++;
  }
  const cdOffset = parts.length;
  return new Uint8Array([...parts, ...central, ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(count), ...u16(count),
    ...u32(central.length), ...u32(cdOffset), ...u16(0)]);
}

describe("importScoreFile", () => {
  it("detects compressed MusicXML via container.xml", async () => {
    const file = zip({
      "META-INF/container.xml": `<container><rootfiles><rootfile full-path="score/piece.musicxml"/></rootfiles></container>`,
      "score/piece.musicxml": PIANO_XML,
    });
    const { title, score } = await importScoreFile(file, "z");
    expect(title).toBe("Test Piece");
    expect(score.notes).toHaveLength(6);
  });

  it("detects MIDI and plain XML, and flags PDFs", async () => {
    const midi = smf(0, 96, [[[0, 0x90, 64, 80], [96, 0x80, 64, 0]]]);
    expect((await importScoreFile(midi, "a")).score.notes).toHaveLength(1);
    expect((await importScoreFile(enc(PIANO_XML), "b")).score.id).toBe("b");
    await expect(importScoreFile(enc("%PDF-1.7"), "c")).rejects.toMatchObject({ code: "pdf" });
  });
});

describe("scoreFileAccept", () => {
  it("drops the filter on iPhone and iPadOS (desktop UA + touch), keeps it elsewhere", () => {
    expect(scoreFileAccept({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/131.0" })).toBe("");
    expect(scoreFileAccept({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 })).toBe("");
    expect(scoreFileAccept({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 })).toBe(SCORE_FILE_ACCEPT);
    expect(scoreFileAccept({ userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/131.0" })).toBe(SCORE_FILE_ACCEPT);
  });
});
