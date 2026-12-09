"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Minus, Pause, Play, Plus, Repeat, SkipBack, SkipForward, Square, Timer, X } from "lucide-react";
import clsx from "clsx";
import { barIndexAt, formatClock, type Hand } from "@/lib/music-core";
import type { ListenPlayer } from "@/hooks/useListenPlayer";

const HANDS = ["both", "R", "L"] as const;
export const TEMPO_MIN = 0.4;
export const TEMPO_MAX = 1.2;

export interface ListenBarProps {
  player: ListenPlayer;
  title: string;
  tempo: number;
  onTempo: (tempo: number) => void;
  loop: boolean;
  onLoop: (loop: boolean) => void;
  metronome: boolean;
  onMetronome: (on: boolean) => void;
  hand: Hand | "both";
  onHand: (hand: Hand | "both") => void;
  /** 1-based inclusive bar range, shared with practice; null = whole piece. */
  bars: { from: number; to: number } | null;
  onBars: (bars: { from: number; to: number } | null) => void;
}

const iconBtn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-foreground transition-colors duration-200 hover:bg-surface-2 disabled:opacity-40";
const chip =
  "inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition-colors duration-200";

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(el.tagName));

/** Floating transport for the listen demo: play/pause, seek, A–B range, loop, hand, tempo, metronome. */
export function ListenBar({
  player, title, tempo, onTempo, loop, onLoop, metronome, onMetronome, hand, onHand, bars, onBars,
}: ListenBarProps) {
  const t = useTranslations("practice.listenBar");
  const th = useTranslations("practice");
  const { status, position, total, bar, barCount, beat, from, to } = player;
  const playing = status === "playing";
  const curBar = Math.min(barIndexAt(position, bar), barCount - 1); // 0-based
  const pct = (b: number) => `${(b / total) * 100}%`;
  const ranged = bars !== null;

  const goBar = (i: number) => player.seek(Math.max(0, Math.min(i, barCount - 1)) * bar);
  const setA = () => onBars({ from: curBar + 1, to: Math.max(curBar + 1, bars?.to ?? barCount) });
  const setB = () => onBars({ from: Math.min(curBar + 1, bars?.from ?? 1), to: curBar + 1 });
  const stepTempo = (d: number) => onTempo(Math.round(Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, tempo + d)) * 100) / 100);

  // Space play/pause · ←/→ bar · Home range start · Esc close (ignored while typing or on a focused control).
  const { toggle, close, stop } = player;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const k = e.key;
      if (k === " ") toggle();
      else if (k === "ArrowLeft") goBar(curBar - 1);
      else if (k === "ArrowRight") goBar(curBar + 1);
      else if (k === "Home") stop();
      else if (k === "Escape") close();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Keep the staff's auto-scroll (and any scrollIntoView) clear of this bar.
  const self = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = self.current;
    if (!el) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => {
      root.style.scrollPaddingBottom = `${window.innerHeight - el.getBoundingClientRect().top + 8}px`;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.scrollPaddingBottom = "";
    };
  }, []);

  return (
    <div
      ref={self}
      role="region"
      aria-label={t("label", { title })}
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom)+0.5rem)] z-30 px-3 lg:bottom-4 lg:left-60"
    >
      <div className="mx-auto max-w-5xl rounded-2xl border border-border bg-surface/95 p-3 shadow-lg backdrop-blur">
        {/* Seek bar with A–B range shading */}
        <div className="flex items-center gap-3">
          <span className="tabular w-10 text-right text-xs text-muted">{formatClock(position * beat)}</span>
          <div className="relative h-11 flex-1 rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary">
            <div className="pointer-events-none absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-surface-2">
              {ranged && (
                <div className="absolute inset-y-0 rounded-full bg-accent/35" style={{ left: pct(from), width: pct(to - from) }} />
              )}
              <div className="absolute inset-y-0 left-0 rounded-full bg-primary/70" style={{ width: pct(position) }} />
            </div>
            {ranged && (
              <>
                <span aria-hidden className="pointer-events-none absolute top-0 -translate-x-1/2 text-[10px] font-bold text-accent" style={{ left: pct(from) }}>A</span>
                <span aria-hidden className="pointer-events-none absolute top-0 -translate-x-1/2 text-[10px] font-bold text-accent" style={{ left: pct(to) }}>B</span>
              </>
            )}
            <input
              type="range"
              min={0}
              max={total}
              step={1}
              value={Math.min(position, total)}
              onChange={(e) => player.seek(Number(e.target.value))}
              aria-label={t("seek")}
              aria-valuetext={t("barOf", { bar: curBar + 1, total: barCount })}
              className="absolute inset-0 h-11 w-full cursor-pointer appearance-none bg-transparent focus-visible:outline-none [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary"
            />
          </div>
          <span className="tabular w-10 text-xs text-muted">{formatClock(total * beat)}</span>
          <button type="button" className={clsx(iconBtn, "-mr-1")} onClick={close} aria-label={t("close")} title={`${t("close")} (Esc)`}>
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* Transport */}
          <div className="flex items-center gap-1">
            <button type="button" className={iconBtn} onClick={() => goBar(curBar - 1)} aria-label={t("prevBar")} title={`${t("prevBar")} (←)`}>
              <SkipBack className="size-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={toggle}
              aria-label={playing ? t("pause") : t("play")}
              title={`${playing ? t("pause") : t("play")} (Space)`}
              className="inline-flex size-12 items-center justify-center rounded-full bg-primary text-on-primary"
            >
              {status === "loading" ? <Loader2 className="size-6 animate-spin motion-reduce:animate-none" aria-hidden />
                : playing ? <Pause className="size-6" aria-hidden /> : <Play className="size-6" aria-hidden />}
            </button>
            <button type="button" className={iconBtn} onClick={() => goBar(curBar + 1)} aria-label={t("nextBar")} title={`${t("nextBar")} (→)`}>
              <SkipForward className="size-5" aria-hidden />
            </button>
            <button type="button" className={iconBtn} onClick={stop} aria-label={t("stop")} title={`${t("stop")} (Home)`}>
              <Square className="size-5" aria-hidden />
            </button>
            <span className="tabular ml-1 text-sm text-muted" aria-live="off">
              {t("barOf", { bar: curBar + 1, total: barCount })}
            </span>
          </div>

          {/* A–B range */}
          <div role="group" aria-label={t("range")} className="flex items-center gap-1">
            <button type="button" onClick={setA} className={clsx(chip, "bg-surface-2 hover:bg-border")} title={t("setAHelp")}>
              {t("setA")}
            </button>
            <button type="button" onClick={setB} className={clsx(chip, "bg-surface-2 hover:bg-border")} title={t("setBHelp")}>
              {t("setB")}
            </button>
            {ranged && (
              <span className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-accent/15 pl-3 text-sm font-medium text-foreground">
                <span className="tabular">{t("rangeValue", { from: bars.from, to: bars.to })}</span>
                <button type="button" onClick={() => onBars(null)} className="inline-flex size-11 items-center justify-center rounded-xl hover:bg-accent/20" aria-label={t("clearRange")}>
                  <X className="size-4" aria-hidden />
                </button>
              </span>
            )}
            <button
              type="button"
              aria-pressed={loop}
              onClick={() => onLoop(!loop)}
              className={clsx(chip, loop ? "bg-primary text-on-primary" : "bg-surface-2 hover:bg-border")}
            >
              <Repeat className="size-4" aria-hidden />
              {t("loop")}
            </button>
          </div>

          {/* Hand · tempo · metronome */}
          <div className="flex flex-wrap items-center gap-1.5 lg:ml-auto">
            <div role="group" aria-label={th("hand")} className="inline-flex rounded-xl bg-surface-2 p-1">
              {HANDS.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={hand === h}
                  onClick={() => onHand(h)}
                  className={clsx(
                    "min-h-9 rounded-lg px-2 text-sm font-medium transition-colors duration-200",
                    hand === h ? "bg-primary text-on-primary" : "hover:bg-border",
                  )}
                >
                  {t(`hands.${h}`)}
                </button>
              ))}
            </div>
            <div role="group" aria-label={th("tempo")} className="inline-flex items-center rounded-xl bg-surface-2">
              <button type="button" className={iconBtn} onClick={() => stepTempo(-0.05)} disabled={tempo <= TEMPO_MIN} aria-label={t("slower")}>
                <Minus className="size-4" aria-hidden />
              </button>
              <span className="tabular w-10 text-center text-sm font-semibold" aria-live="polite">{Math.round(tempo * 100)}%</span>
              <button type="button" className={iconBtn} onClick={() => stepTempo(0.05)} disabled={tempo >= TEMPO_MAX} aria-label={t("faster")}>
                <Plus className="size-4" aria-hidden />
              </button>
            </div>
            <button
              type="button"
              aria-pressed={metronome}
              onClick={() => onMetronome(!metronome)}
              aria-label={th("metronome")}
              title={th("metronome")}
              className={clsx(iconBtn, metronome && "bg-primary text-on-primary hover:bg-primary")}
            >
              <Timer className="size-5" aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
