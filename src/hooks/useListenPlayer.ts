"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadPiano, playNotes, releaseAll } from "@/lib/audio/piano";
import { clickNow } from "@/lib/audio/metronome";
import { NoteFeed, barBeats, beatMs, layoutMeasures, toTimeline, type Hand, type Score, type TimedNote } from "@/lib/music-core";

/** off = no player shown · paused also covers "stopped at the start". */
export type ListenStatus = "off" | "loading" | "playing" | "paused";

export interface ListenOptions {
  /** Tempo multiplier; changes apply live without losing the position. */
  tempo: number;
  hand: Hand | "both";
  /** Beat range [from, to) to play, or null for the whole piece. */
  range: { from: number; to: number } | null;
  loop: boolean;
  metronome: boolean;
}

/** Cursor lead/hold so short notes stay visible on the staff and keys. */
const LEAD_MS = 120;
const MIN_HOLD_MS = 200;

/** Demo player: the app plays the score with pause, seek, live tempo/hand changes and an A–B range. */
export function useListenPlayer(score: Score, { tempo, hand, range, loop, metronome }: ListenOptions) {
  const bar = barBeats(score.timeSignature);
  const barCount = useMemo(() => layoutMeasures(score).length, [score]);
  const total = useMemo(
    () => Math.max(barCount * bar, ...score.notes.map((n) => n.start + n.duration)),
    [score, barCount, bar],
  );
  const timeline = useMemo(
    () => toTimeline(score, { tempo, hand: hand === "both" ? undefined : hand }),
    [score, tempo, hand],
  );
  const beat = beatMs(score.bpm * tempo);
  const from = Math.max(0, Math.min(range?.from ?? 0, total));
  const to = Math.max(from, Math.min(range?.to ?? total, total));

  const [status, setStatusState] = useState<ListenStatus>("off");
  /** Position in beats, quantised to ¼ beat for the UI. */
  const [position, setPosition] = useState(0);
  const [cursor, setCursor] = useState<number[]>([]);

  const r = useRef({
    status: "off" as ListenStatus, anchorBeat: 0, anchorTime: 0, beat, raf: 0, lastClick: -1, cursorKey: "", uiPos: -1,
    feed: new NoteFeed<TimedNote>(timeline), timeline, from, to, loop, metronome, bar,
  });
  Object.assign(r.current, { from, to, loop, metronome, bar });

  const setStatus = (st: ListenStatus) => {
    r.current.status = st;
    setStatusState(st);
  };
  /** Current position in beats. */
  const pos = useCallback(() => {
    const x = r.current;
    return x.status === "playing" ? x.anchorBeat + (performance.now() - x.anchorTime) / x.beat : x.anchorBeat;
  }, []);

  const paint = useCallback((p: number) => {
    const x = r.current;
    const now = p * x.beat;
    const idx = x.timeline
      .filter((n) => n.startMs - LEAD_MS <= now && now < n.startMs + Math.max(n.durationMs, MIN_HOLD_MS))
      .map((n) => n.index);
    const key = idx.join(",");
    if (key !== x.cursorKey) {
      x.cursorKey = key;
      setCursor(idx);
    }
    const q = Math.floor(p * 4) / 4;
    if (q !== x.uiPos) setPosition((x.uiPos = q));
  }, []);

  const place = useCallback((b: number) => {
    const x = r.current;
    x.anchorBeat = b;
    x.anchorTime = performance.now();
    x.feed.seek(b);
    x.lastClick = Math.floor(b - 1e-6);
  }, []);

  const tick = useCallback(() => {
    const x = r.current;
    let p = pos();
    if (p >= x.to) {
      if (!x.loop) {
        place(x.from);
        setStatus("paused");
        paint(x.from);
        return;
      }
      place(x.from);
      p = x.from;
    }
    for (const n of x.feed.take(p)) {
      const sec = Math.min(n.durationMs, (x.to - n.start) * x.beat) / 1000;
      if (sec > 0) void playNotes([n.midi], sec, 75);
    }
    const b = Math.floor(p + 1e-6);
    if (b !== x.lastClick) {
      x.lastClick = b;
      if (x.metronome) void clickNow(b % x.bar === 0);
    }
    paint(p);
    x.raf = requestAnimationFrame(tick);
  }, [pos, place, paint]);

  const halt = () => {
    cancelAnimationFrame(r.current.raf);
    releaseAll();
  };

  const play = useCallback(async () => {
    const x = r.current;
    if (x.status === "playing" || x.status === "loading") return;
    const resume = x.status === "paused" && x.anchorBeat >= x.from && x.anchorBeat < x.to;
    setStatus("loading");
    await loadPiano();
    if (r.current.status !== "loading") return; // closed while loading
    place(resume ? x.anchorBeat : x.from);
    setStatus("playing");
    x.raf = requestAnimationFrame(tick);
  }, [place, tick]);

  const pause = useCallback(() => {
    const x = r.current;
    if (x.status !== "playing") return;
    x.anchorBeat = pos();
    halt();
    setStatus("paused");
    paint(x.anchorBeat);
  }, [pos, paint]);

  const toggle = useCallback(() => (r.current.status === "playing" ? pause() : void play()), [pause, play]);

  const seek = useCallback((b: number) => {
    const x = r.current;
    if (x.status === "off") return;
    const target = Math.max(0, Math.min(b, total));
    releaseAll();
    place(target);
    paint(target);
  }, [total, place, paint]);

  /** Back to the range start, paused. */
  const stop = useCallback(() => {
    const x = r.current;
    if (x.status === "off") return;
    halt();
    place(x.from);
    setStatus("paused");
    paint(x.from);
  }, [place, paint]);

  const close = useCallback(() => {
    halt();
    const x = r.current;
    x.anchorBeat = 0;
    x.cursorKey = "";
    x.uiPos = -1;
    setStatus("off");
    setCursor([]);
    setPosition(0);
  }, []);

  // Tempo / hand change: keep the position, swap the note list under the playhead.
  useLayoutEffect(() => {
    const x = r.current;
    const p = pos();
    x.timeline = timeline;
    x.feed = new NoteFeed(timeline);
    x.beat = beat;
    if (x.status === "off") return;
    place(p);
    paint(p);
  }, [timeline, beat, pos, place, paint]);

  // Range change: jump in when the playhead falls outside it.
  useEffect(() => {
    const x = r.current;
    if (x.status === "off") return;
    const p = pos();
    if (p < from || p >= to) {
      releaseAll();
      place(from);
      paint(from);
    }
  }, [from, to, pos, place, paint]);

  // New piece or unmount: close the player.
  useEffect(() => close, [score, close]);

  /** Score time in ms at the current tempo, for the falling-notes canvas. */
  const clock = useCallback(() => pos() * r.current.beat, [pos]);

  return { status, play, pause, toggle, seek, stop, close, position, cursor, timeline, clock, total, from, to, bar, barCount, beat };
}

export type ListenPlayer = ReturnType<typeof useListenPlayer>;
