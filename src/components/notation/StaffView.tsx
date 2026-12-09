"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { diatonicStep, keySignatureName, layoutMeasures, type Score } from "@/lib/music-core";

/** Per-note feedback, keyed by score note index. */
export type NoteStatus = "perfect" | "good" | "early" | "late" | "miss";

export interface StaffViewProps {
  score: Score;
  statuses?: Partial<Record<number, NoteStatus>>;
  /** Score note indices under the cursor (highlighted + cursor bar). */
  cursor?: number[];
  ariaLabel?: string;
  className?: string;
  /** false = no clefs, time signature or brace, as in the middle of a system. */
  clefs?: boolean;
  /** Click on the staff picks the nearest note (score note index) — e.g. to seek a player there. */
  onNoteClick?: (index: number) => void;
  /** 1-based inclusive bar range (A–B) to mark on the staff. */
  range?: { from: number; to: number } | null;
}

const STATUS_COLOR: Record<NoteStatus, string> = {
  perfect: "var(--success)",
  good: "var(--success)",
  early: "var(--accent)",
  late: "var(--accent)",
  miss: "var(--danger)",
};
const CURSOR_COLOR = "var(--primary)";
const RANGE_COLOR = "var(--accent)";
const MEASURE_W = 230;
const HEAD_W = 80; // clef + time signature on the first bar of a row
const ROW_H = 230;
const BASS_DY = 100;
const LEFT = 22; // room for the brace
const STEP_PX = 5; // one diatonic step on the staff


/** Extra px above the treble / below the bass staff for far ledger-line notes (above G6, below E2). */
function ledgerPad(score: Score): [number, number] {
  let top = 0, bottom = 0;
  for (const n of score.notes) {
    if (n.hand === "R") top = Math.max(top, (diatonicStep(n.midi) - diatonicStep(91)) * STEP_PX + 10);
    else bottom = Math.max(bottom, (diatonicStep(40) - diatonicStep(n.midi)) * STEP_PX + 10);
  }
  return [top, bottom];
}

type VF = typeof import("vexflow/bravura");
let vexflow: Promise<VF> | null = null;
/** Lazy VexFlow + Bravura font (also used by NoteMap for clef glyphs). */
export const loadVexFlow = () =>
  (vexflow ??= import("vexflow/bravura").then(async (m) => {
    await document.fonts.load("30px Bravura").catch(() => undefined);
    return m;
  }));

/** Grand staff (treble = right hand, bass = left hand) rendered with VexFlow into SVG. */
export function StaffView({ score, statuses = {}, cursor = [], ariaLabel, className, clefs = true, onNoteClick, range }: StaffViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const measures = useMemo(() => layoutMeasures(score), [score]);
  const [padTop, padBottom] = useMemo(() => ledgerPad(score), [score]);
  const rowH = ROW_H + padTop + padBottom;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cursorKey = cursor.join(",");
  const statusKey = JSON.stringify(statuses);
  /** Filled by the engraving pass: notehead groups and x per score note index. */
  const engraved = useRef<{
    heads: Map<number, Element>;
    xs: Map<number, { x: number; y: number }>;
    /** Per measure: music area [left, right] and row top, in svg units. */
    bars: { left: number; right: number; y: number }[];
    scale: number;
  } | null>(null);
  const styled = useRef<Element[]>([]);
  const [version, setVersion] = useState(0);

  // Engrave only when the music or layout changes; cursor/status updates restyle the SVG in place,
  // so long pieces don't re-engrave on every note.
  useEffect(() => {
    const el = host.current;
    if (!el || width < 200) return;
    let cancelled = false;

    void loadVexFlow().then((VF) => {
      if (cancelled) return;
      const { Renderer, Stave, StaveNote, StaveConnector, Voice, Formatter, Accidental, Dot, Beam, StaveTie, Tuplet, BarlineType } = VF;
      type Note = InstanceType<typeof StaveNote>;
      el.innerHTML = "";
      styled.current = [];
      // Narrow screens: engrave on a wider logical canvas and scale down (≥2 bars per row).
      const scale = width < 640 ? Math.max(0.55, width / (HEAD_W + LEFT + 6 + 2 * MEASURE_W)) : 1;
      const lw = width / scale;
      const perRow = Math.max(1, Math.floor((lw - HEAD_W - LEFT - 6) / MEASURE_W));
      const rows = Math.ceil(measures.length / perRow);
      const renderer = new Renderer(el, Renderer.Backends.SVG);
      renderer.resize(width, (rows * rowH - 30) * scale);
      const ctx = renderer.getContext();
      ctx.scale(scale, scale);
      ctx.setFillStyle("var(--foreground)");
      ctx.setStrokeStyle("var(--foreground)");

      const [num, den] = score.timeSignature;
      const keyName = keySignatureName(score.keySignature);
      const drawn: { note: Note; indices: number[]; y: number }[] = [];
      const bars: { left: number; right: number; y: number }[] = [];

      measures.forEach((m, i) => {
        const col = i % perRow;
        const row = Math.floor(i / perRow);
        const rowCount = Math.min(perRow, measures.length - row * perRow);
        const mw = (lw - HEAD_W - LEFT - 6) / rowCount;
        const x = col === 0 ? LEFT : LEFT + HEAD_W + col * mw;
        const w = col === 0 ? HEAD_W + mw : mw;
        const y = row * rowH + padTop;
        const treble = new Stave(x, y, w);
        const bass = new Stave(x, y + BASS_DY, w);
        // VexFlow's default ledger lines are hardcoded #444 — invisible on the dark theme.
        const ledger = { strokeStyle: "var(--foreground)", lineWidth: 2 };
        treble.setDefaultLedgerLineStyle(ledger);
        bass.setDefaultLedgerLineStyle(ledger);
        if (col === 0 && clefs) {
          treble.addClef("treble");
          bass.addClef("bass");
          if (keyName !== "C") {
            treble.addKeySignature(keyName);
            bass.addKeySignature(keyName);
          }
          if (i === 0) {
            treble.addTimeSignature(`${num}/${den}`);
            bass.addTimeSignature(`${num}/${den}`);
          }
        }
        if (i === measures.length - 1) {
          treble.setEndBarType(BarlineType.END);
          bass.setEndBarType(BarlineType.END);
        }
        // Align note start on both staves (time signature only on the very first bar).
        const startX = Math.max(treble.getNoteStartX(), bass.getNoteStartX()) + (col === 0 && !clefs ? 30 : 0);
        treble.setNoteStartX(startX);
        bass.setNoteStartX(startX);
        bars.push({ left: col === 0 ? startX - 12 : x, right: x + w, y });
        treble.setContext(ctx).draw();
        bass.setContext(ctx).draw();
        if (col === 0) {
          if (clefs) new StaveConnector(treble, bass).setType("brace").setContext(ctx).draw();
          new StaveConnector(treble, bass).setType("singleLeft").setContext(ctx).draw();
        }
        new StaveConnector(treble, bass)
          .setType(i === measures.length - 1 ? "boldDoubleRight" : "singleRight")
          .setContext(ctx)
          .draw();

        const build = (tokens: typeof m.treble, clef: "treble" | "bass") => {
          const ties: [Note | null, Note | null, number[]][] = [];
          let prevTied: Note | null = null;
          const notes = tokens.map((t) => {
            const keys = t.rest ? [clef === "treble" ? "b/4" : "d/3"] : t.keys;
            const wholeBarRest = t.rest && tokens.length === 1;
            const n = new StaveNote({ keys, duration: t.duration + (t.rest ? "r" : ""), dots: t.dots, clef, autoStem: true, alignCenter: wholeBarRest });
            if (t.dots) Dot.buildAndAttach([n], { all: true });
            const idx = t.midis.map((_, k) => k);
            if (t.tiedIn && !prevTied) ties.push([null, n, idx]);
            if (prevTied) ties.push([prevTied, n, idx]);
            prevTied = t.tie ? n : null;
            drawn.push({ note: n, indices: t.indices, y });
            return n;
          });
          if (prevTied) ties.push([prevTied, null, tokens[tokens.length - 1].midis.map((_, k) => k)]);
          // Triplet runs, closed every half beat they fill (8th triplets → per beat, quarter triplets → per 2 beats).
          const tuplets: Note[][] = [];
          let run: Note[] = [];
          let sum = 0;
          tokens.forEach((t, k) => {
            if (!t.tuplet) {
              if (run.length) tuplets.push(run);
              run = [];
              sum = 0;
              return;
            }
            run.push(notes[k]);
            sum += { h: 4 / 3, q: 2 / 3, "8": 1 / 3, "16": 1 / 6 }[t.duration] ?? 0;
            if (Math.abs(sum * 2 - Math.round(sum * 2)) < 1e-4) {
              tuplets.push(run);
              run = [];
              sum = 0;
            }
          });
          if (run.length) tuplets.push(run);
          const tupletObjs = tuplets.map((ns) => new Tuplet(ns, { numNotes: 3, notesOccupied: 2, bracketed: true }));
          const voice = new Voice({ numBeats: num, beatValue: den }).setMode(Voice.Mode.SOFT).addTickables(notes);
          Accidental.applyAccidentals([voice], keyName);
          return { voice, notes, ties, tupletObjs };
        };

        const tv = build(m.treble, "treble");
        const bv = build(m.bass, "bass");
        new Formatter().joinVoices([tv.voice]).joinVoices([bv.voice]).format([tv.voice, bv.voice], treble.getNoteEndX() - startX - 12);
        const beams = [...Beam.generateBeams(tv.notes), ...Beam.generateBeams(bv.notes)];
        tv.voice.draw(ctx, treble);
        bv.voice.draw(ctx, bass);
        beams.forEach((b) => b.setContext(ctx).draw());
        [...tv.tupletObjs, ...bv.tupletObjs].forEach((t) => t.setContext(ctx).draw());
        [...tv.ties, ...bv.ties].forEach(([a, b, idx]) =>
          new StaveTie({ firstNote: a, lastNote: b, firstIndexes: idx, lastIndexes: idx }).setContext(ctx).draw(),
        );
      });

      const svg = el.querySelector("svg");
      if (!svg) return;
      svg.setAttribute("role", "img");
      if (ariaLabel) svg.setAttribute("aria-label", ariaLabel);
      // VexFlow hardcodes black in places; map it to the theme foreground.
      svg.querySelectorAll('[fill="black"],[fill="#000"]').forEach((n) => n.setAttribute("fill", "var(--foreground)"));
      svg.querySelectorAll('[stroke="black"],[stroke="#000"]').forEach((n) => n.setAttribute("stroke", "var(--foreground)"));

      const heads = new Map<number, Element>();
      const xs = new Map<number, { x: number; y: number }>();
      for (const { note, indices, y } of drawn) {
        if (!indices.length) continue;
        // Noteheads are drawn bottom-up in key order, which matches the token's ascending pitches.
        const groups = note.getSVGElement()?.querySelectorAll(".vf-notehead") ?? [];
        indices.forEach((idx, k) => {
          if (groups[k]) heads.set(idx, groups[k]);
          xs.set(idx, { x: note.getAbsoluteX(), y });
        });
      }
      engraved.current = { heads, xs, bars, scale };
      setVersion((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [measures, width, score.timeSignature, score.keySignature, ariaLabel, padTop, rowH, clefs]);

  // Colour noteheads by status / cursor and place the cursor band, without re-engraving.
  useEffect(() => {
    const el = host.current;
    const eng = engraved.current;
    const svg = el?.querySelector("svg");
    if (!el || !eng || !svg) return;
    const paint = (g: Element, color: string | null) => {
      for (const n of [g, ...g.querySelectorAll("*")]) {
        const st = (n as SVGElement).style;
        st.fill = color ?? "";
        st.stroke = color ?? "";
      }
    };
    styled.current.forEach((g) => paint(g, null));
    styled.current = [];
    svg.querySelectorAll("[data-cursor],[data-range]").forEach((n) => n.remove());
    // A–B range: light shading behind the music; accent lines + A/B badges on top of it.
    if (range) {
      const svgNS = "http://www.w3.org/2000/svg";
      const group = () => {
        const g = document.createElementNS(svgNS, "g");
        g.setAttribute("data-range", "");
        g.setAttribute("aria-hidden", "true");
        return g;
      };
      const back = group();
      const front = group();
      // The svg inherits VexFlow's music font; labels use the UI font.
      front.style.fontFamily = getComputedStyle(document.body).fontFamily;
      let g = back;
      const add = (tag: string, attrs: Record<string, string | number>, text?: string) => {
        const n = document.createElementNS(svgNS, tag);
        Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, String(v)));
        if (text) n.textContent = text;
        g.appendChild(n);
      };
      const top = (b: { y: number }) => b.y + 20;
      const height = BASS_DY + 80;
      eng.bars.slice(range.from - 1, range.to).forEach((b) =>
        add("rect", { x: b.left, y: top(b), width: b.right - b.left, height, fill: RANGE_COLOR, opacity: 0.1 }),
      );
      g = front;
      const mark = (b: { y: number } | undefined, x: number, label: string, side: 1 | -1) => {
        if (!b) return;
        add("rect", { x: x - 1.5, y: top(b), width: 3, height, rx: 1.5, fill: RANGE_COLOR });
        const bx = side > 0 ? x : x - 18;
        add("rect", { x: bx, y: top(b), width: 18, height: 18, rx: 4, fill: RANGE_COLOR });
        add("text", {
          x: bx + 9, y: top(b) + 13.5, "text-anchor": "middle", "font-size": 13, "font-weight": 700, fill: "var(--background)",
        }, label);
      };
      const a = eng.bars[range.from - 1];
      const b = eng.bars[range.to - 1];
      mark(a, a?.left ?? 0, "A", 1);
      mark(b, b?.right ?? 0, "B", -1);
      svg.insertBefore(back, svg.firstChild);
      svg.appendChild(front);
    }
    const inCursor = new Set(cursor);
    for (const [idx, g] of eng.heads) {
      const st = statuses[idx];
      const color = inCursor.has(idx) ? CURSOR_COLOR : st ? STATUS_COLOR[st] : null;
      if (!color) continue;
      paint(g, color);
      styled.current.push(g);
    }
    // Band on the newest onset: held notes (e.g. a whole note in the bass) shouldn't pin it to the bar start.
    const c = cursor.map((idx) => eng.xs.get(idx)).filter(Boolean).sort((a, b) => b!.y - a!.y || b!.x - a!.x)[0];
    if (!c) return;
    const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    Object.entries({ x: c.x - 8, y: c.y + 20, width: 28, height: BASS_DY + 80, rx: 6, fill: CURSOR_COLOR, opacity: 0.18 }).forEach(
      ([k, v]) => r.setAttribute(k, String(v)),
    );
    r.setAttribute("data-cursor", "");
    svg.insertBefore(r, svg.firstChild);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const box = el.getBoundingClientRect();
    // Floating overlays (e.g. the listen bar) reserve space via scroll-padding-bottom.
    const coveredBottom = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    if (c.y * eng.scale + box.top < 0 || (c.y + rowH) * eng.scale + box.top > window.innerHeight - coveredBottom)
      r.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    // statusKey/cursorKey stand in for the object/array identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, statusKey, cursorKey, rowH, range?.from, range?.to]);

  const pick = (e: React.MouseEvent) => {
    const eng = engraved.current;
    const el = host.current;
    if (!onNoteClick || !eng || !el) return;
    const box = el.getBoundingClientRect();
    const x = (e.clientX - box.left) / eng.scale;
    const y = (e.clientY - box.top) / eng.scale;
    let best = -1;
    let bestD = 40; // svg units: ignore clicks far from any note (margins, clefs)
    for (const [idx, p] of eng.xs) {
      if (y < p.y || y > p.y + rowH) continue;
      const d = Math.abs(p.x + 6 - x);
      if (d < bestD) [best, bestD] = [idx, d];
    }
    if (best >= 0) onNoteClick(best);
  };

  return (
    <div ref={host} className={clsx(className, onNoteClick && "cursor-pointer")} style={{ minHeight: ROW_H - 30 }} onClick={onNoteClick && pick} />
  );
}
