"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, CircleAlert, CircleCheck, Flag, Flame, Star } from "lucide-react";
import clsx from "clsx";
import {
  LETTERS, MIN_ROUND, NOTE_LEVELS, PASS_STARS, SOLFEGE, customRange, keyboardSpan, letterPitchClass, midiToName,
  naturalsIn, nextLevel, parseNote, pickNote, pitchClass, roundStars, staffHand, weakestNotes,
  type Letter, type NoteLevel, type NoteTally, type Score, type Tier,
} from "@/lib/music-core";
import { playNotes } from "@/lib/audio/piano";
import { pointerHandlers, usePianoInput } from "@/hooks/usePianoInput";
import { useInputStore } from "@/stores/input";
import { useProgress } from "@/stores/progress";
import { StaffView } from "@/components/notation/StaffView";
import { NoteMap } from "@/components/notation/NoteMap";
import type { KeyState } from "@/components/piano/Keyboard88";
import { keyLayout } from "@/components/piano/keyLayout";
import { useFlashes, useInputHandler } from "@/components/lesson/useDrill";

const TIERS: Tier[] = ["basic", "mid", "adv"];
const COUNTS = [MIN_ROUND, 50, 0] as const; // 0 = endless
const ALL_NATURALS = naturalsIn(21, 108);
const NEXT_MS = { ok: 450, miss: 1600 };
const STORE_KEY = "pianora-note-trainer";
const CUSTOM = "custom";
const refId = (id: string) => `notes-${id}`;

interface Prefs { level: string; custom: [number, number]; count: number; exact: boolean; map: boolean; hideClefs: boolean }
const DEFAULT_PREFS: Prefs = { level: "", custom: [48, 72], count: MIN_ROUND, exact: false, map: true, hideClefs: false };

/** Settings survive reloads; bad or missing data falls back to defaults ("" = recommended level). */
function loadPrefs(): Prefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const p = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") } as Prefs;
    return {
      level: p.level === CUSTOM || NOTE_LEVELS.some((l) => l.id === p.level) ? p.level : "",
      custom: customRange(Number(p.custom?.[0]), Number(p.custom?.[1])),
      count: (COUNTS as readonly number[]).includes(p.count) ? p.count : MIN_ROUND,
      exact: p.exact === true,
      map: p.map !== false,
      hideClefs: p.hideClefs === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

type Tally = { hits: number; total: number; streak: number; best: number };
const EMPTY: Tally = { hits: 0, total: 0, streak: 0, best: 0 };
type Summary = { tally: Tally; weak: number[]; stars: number; levelId: string };

/** Staff note reading along a basic → advanced level path; missed notes come back more often. */
export function NoteTrainer() {
  usePianoInput();
  const t = useTranslations("practice.notes");
  const tl = useTranslations("lesson");
  const vi = useLocale() === "vi";
  const record = useProgress((s) => s.record);
  const attempts = useProgress((s) => s.snapshot.attempts);

  // Best stars per level, from recorded practice attempts.
  const best = useMemo(() => {
    const out: Record<string, number> = {};
    for (const a of attempts) {
      if (a.kind !== "practice" || !a.refId.startsWith("notes-")) continue;
      const id = a.refId.slice(6);
      out[id] = Math.max(out[id] ?? 0, a.stars);
    }
    return out;
  }, [attempts]);
  const recommended = nextLevel(best);

  const [prefs, setPrefs] = useState(loadPrefs);
  const { count, exact, map, hideClefs } = prefs;
  const update = (p: Partial<Prefs>) => setPrefs((x) => ({ ...x, ...p }));
  useEffect(() => localStorage.setItem(STORE_KEY, JSON.stringify(prefs)), [prefs]);
  const [picking, setPicking] = useState(false);

  const levelId = prefs.level || recommended.id;
  const level: NoteLevel | null = NOTE_LEVELS.find((l) => l.id === levelId) ?? null;
  const pool = useMemo(() => (level ? level.pool : naturalsIn(...prefs.custom)), [level, prefs.custom]);
  const [from, to] = keyboardSpan(pool);

  const [stats, setStats] = useState<Record<number, NoteTally>>({});
  const [tally, setTally] = useState<Tally>(EMPTY);
  const [midi, setMidi] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<"ok" | "miss" | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const startedAt = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const { flashes, flash } = useFlashes();
  const active = useInputStore((s) => s.active);

  const next = (prev?: number, s = stats) => {
    setFeedback(null);
    setMidi(pickNote(pool, s, prev));
  };

  // New level → new round on a fresh note (per-key stats carry over).
  useEffect(() => {
    window.clearTimeout(timer.current);
    setFeedback(null);
    setTally(EMPTY);
    setMidi(pickNote(pool, {}));
  }, [pool]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const score = useMemo<Score | null>(
    () => (midi === null ? null : {
      id: `notes-${midi}`, bpm: 60, timeSignature: [4, 4],
      notes: [{ midi, start: 0, duration: 4, hand: staffHand(midi) }],
    }),
    [midi],
  );

  const finish = (x: Tally, s: Record<number, NoteTally>) => {
    window.clearTimeout(timer.current);
    const stars = roundStars(x.hits, x.total);
    if (x.total) {
      const accuracy = x.hits / x.total;
      record({
        type: "practice", pieceId: refId(level ? level.id : `${CUSTOM}-${prefs.custom.join("-")}`),
        score: Math.round(accuracy * 100), stars, accuracy, timing: 1,
        durationMs: Date.now() - startedAt.current, hand: "both", mode: exact ? "notes-exact" : "notes", tempo: 1,
      });
    }
    setSummary({ tally: x, weak: weakestNotes(s), stars, levelId });
    setTally(EMPTY);
    setFeedback(null);
  };

  const answer = (ok: boolean) => {
    if (midi === null || feedback) return;
    if (!tally.total) startedAt.current = Date.now();
    const s = { ...stats, [midi]: { hits: (stats[midi]?.hits ?? 0) + (ok ? 1 : 0), misses: (stats[midi]?.misses ?? 0) + (ok ? 0 : 1) } };
    setStats(s);
    const streak = ok ? tally.streak + 1 : 0;
    const x = { hits: tally.hits + (ok ? 1 : 0), total: tally.total + 1, streak, best: Math.max(tally.best, streak) };
    setTally(x);
    setFeedback(ok ? "ok" : "miss");
    if (!ok) void playNotes([midi]);
    const shown = midi;
    // Fixed-length rounds end on their own after the last question.
    timer.current = window.setTimeout(() => (count && x.total >= count ? finish(x, s) : next(shown, s)), ok ? NEXT_MS.ok : NEXT_MS.miss);
  };

  const chooseLetter = (l: Letter) => {
    if (midi === null || feedback) return;
    const ok = letterPitchClass(l) === pitchClass(midi);
    if (ok) void playNotes([midi]);
    answer(ok);
  };

  useInputHandler((e) => {
    if (e.type !== "noteon" || midi === null || feedback) return;
    const ok = exact ? e.midi === midi : pitchClass(e.midi) === pitchClass(midi);
    flash(e.midi, ok ? "correct" : "wrong");
    answer(ok);
  }, summary === null);

  const label = (m: number) => {
    const n = parseNote(midiToName(m));
    return vi ? `${SOLFEGE[n.letter as Letter]}${n.octave} (${n.letter}${n.octave})` : `${n.letter}${n.octave}`;
  };
  /** "C4–G4" for a run of notes, "E4 G4 B4" for a hand-picked set. */
  const notesText = (p: readonly number[]) =>
    p.length === naturalsIn(p[0], p[p.length - 1]).length ? `${midiToName(p[0])}–${midiToName(p[p.length - 1])}` : p.map((m) => midiToName(m)).join(" ");
  const levelNo = (id: string) => NOTE_LEVELS.findIndex((l) => l.id === id) + 1;
  const levelTitle = (id: string) => (id === CUSTOM ? t("custom") : t("levelTitle", { n: levelNo(id), name: t(`levelNames.${id}`) }));

  const states = useMemo(() => {
    const s: Partial<Record<number, KeyState>> = {};
    active.forEach((m) => (s[m] = "active"));
    for (const [m, f] of Object.entries(flashes)) s[Number(m)] = f;
    if (feedback && midi !== null) s[midi] = feedback === "ok" ? "correct" : "expected";
    return s;
  }, [active, flashes, feedback, midi]);

  const pct = (x: Tally) => (x.total ? Math.round((x.hits / x.total) * 100) : 0);
  const whites = keyLayout(from, to).whites.length;
  const chip = (on: boolean) => clsx(
    "min-h-11 rounded-lg px-3 text-sm font-medium transition-colors duration-200",
    on ? "bg-primary text-on-primary" : "bg-surface hover:bg-surface-2",
  );
  const stars = (n: number, cls = "size-4") => (
    <span className="inline-flex" role="img" aria-label={t("stars", { n })}>
      {[1, 2, 3].map((i) => <Star key={i} className={clsx(cls, i <= n ? "fill-accent text-accent" : "text-border")} aria-hidden />)}
    </span>
  );
  const pick = (id: string) => {
    update({ level: id });
    setSummary(null);
    setPicking(false);
  };

  if (summary) {
    const passed = summary.stars >= PASS_STARS;
    const after = NOTE_LEVELS[levelNo(summary.levelId)]; // undefined for custom / last level
    return (
      <div className="max-w-xl rounded-2xl border border-border bg-surface p-8 text-center">
        <p className="text-sm font-semibold uppercase tracking-wide text-primary">{levelTitle(summary.levelId)}</p>
        <div className="mt-3 flex justify-center">{stars(summary.stars, "size-8")}</div>
        <p className="mt-4 text-xl font-bold">{t("summary", { hits: summary.tally.hits, total: summary.tally.total, pct: pct(summary.tally) })}</p>
        <p className="mt-2 text-muted">
          {summary.tally.total < MIN_ROUND ? t("tooShort", { n: MIN_ROUND }) : passed ? t("passed") : t("notPassed")}
        </p>
        <p className="mt-2 tabular text-muted">{t("bestStreak", { n: summary.tally.best })}</p>
        {summary.weak.length > 0 && <p className="mt-2 text-muted">{t("weak", { notes: summary.weak.map(label).join(", ") })}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => { setSummary(null); next(midi ?? undefined); }} className={clsx("inline-flex min-h-11 items-center rounded-xl px-6 font-semibold", passed && after ? "bg-surface-2 hover:bg-border" : "bg-primary text-on-primary hover:opacity-90")}>
            {t("again")}
          </button>
          {passed && after && level && (
            <button type="button" onClick={() => pick(after.id)} className="inline-flex min-h-11 items-center rounded-xl bg-primary px-6 font-semibold text-on-primary hover:opacity-90">
              {t("nextLevel")}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <article className="space-y-4">
      <div className="rounded-2xl border border-border bg-surface">
        <button
          type="button" onClick={() => setPicking((v) => !v)} aria-expanded={picking} aria-controls="note-levels"
          className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left"
        >
          <span className="font-semibold">{levelTitle(level ? level.id : CUSTOM)}</span>
          <span className="text-sm tabular text-muted">{notesText(pool)}</span>
          {level && stars(best[level.id] ?? 0)}
          <span className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-primary">
            {t("changeLevel")} <ChevronDown className={clsx("size-5 transition-transform duration-200", picking && "rotate-180")} aria-hidden />
          </span>
        </button>
        {picking && (
          <div id="note-levels" className="space-y-4 border-t border-border p-4">
            <p className="text-sm text-muted">{t("passRule", { n: MIN_ROUND })}</p>
            {TIERS.map((tier) => (
              <section key={tier} aria-labelledby={`tier-${tier}`}>
                <h3 id={`tier-${tier}`} className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{t(`tiers.${tier}`)}</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {NOTE_LEVELS.filter((l) => l.tier === tier).map((l) => (
                    <button
                      key={l.id} type="button" onClick={() => pick(l.id)} aria-current={l.id === levelId}
                      className={clsx(
                        "flex min-h-16 flex-col items-start gap-1 rounded-xl border-2 px-3 py-2 text-left transition-colors duration-200",
                        l.id === levelId ? "border-primary bg-primary/10" : "border-border hover:border-primary",
                      )}
                    >
                      <span className="flex w-full items-center gap-2 font-medium">
                        {levelTitle(l.id)}
                        {l.id === recommended.id && (best[l.id] ?? 0) < PASS_STARS && (
                          <span className="ml-auto shrink-0 whitespace-nowrap rounded-full bg-accent/20 px-2 text-xs font-semibold text-accent">{t("upNext")}</span>
                        )}
                      </span>
                      <span className="flex w-full items-center justify-between text-xs tabular text-muted">
                        {notesText(l.pool)} {stars(best[l.id] ?? 0)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
            <section aria-labelledby="tier-custom">
              <h3 id="tier-custom" className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{t("custom")}</h3>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                {([0, 1] as const).map((i) => (
                  <label key={i} className="inline-flex items-center gap-2">
                    {t(i === 0 ? "from" : "to")}
                    <select
                      value={prefs.custom[i]}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        update({ level: CUSTOM, custom: customRange(i === 0 ? v : prefs.custom[0], i === 1 ? v : prefs.custom[1]) });
                      }}
                      className="min-h-11 rounded-lg border border-border bg-surface px-2 tabular"
                    >
                      {ALL_NATURALS.filter((m) => (i === 0 ? m < prefs.custom[1] : m > prefs.custom[0])).map((m) => (
                        <option key={m} value={m}>{label(m)}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <button type="button" onClick={() => pick(CUSTOM)} className={chip(!level)}>{t("useCustom")}</button>
              </div>
            </section>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label={t("count")} className="inline-flex items-center gap-1 rounded-xl bg-surface-2 p-1 text-sm">
          <span className="px-2 text-muted">{t("count")}</span>
          {COUNTS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={count === c} onClick={() => update({ count: c })} className={chip(count === c)}>
              {c ? c : t("endless")}
            </button>
          ))}
        </div>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={exact} onChange={(e) => update({ exact: e.target.checked })} className="size-5 accent-[var(--primary)]" />
          {t("exact")}
        </label>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={map} onChange={(e) => update({ map: e.target.checked })} className="size-5 accent-[var(--primary)]" />
          {t("showMap")}
        </label>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={hideClefs} onChange={(e) => update({ hideClefs: e.target.checked })} className="size-5 accent-[var(--primary)]" />
          {t("hideClefs")}
        </label>
      </div>
      <p className="text-sm text-muted">{t(exact ? "helpExact" : "help")}</p>

      <div className="flex flex-wrap items-center gap-4 tabular" aria-live="polite">
        {count > 0 && <span className="font-semibold">{t("question", { n: Math.min(tally.total + 1, count), total: count })}</span>}
        <span>{t("score", { hits: tally.hits, total: tally.total, pct: pct(tally) })}</span>
        <span className="inline-flex items-center gap-1 font-semibold text-accent"><Flame className="size-5" aria-hidden /> {tally.streak}</span>
        {feedback === "ok" && <span className="inline-flex items-center gap-1 font-semibold text-success"><CircleCheck className="size-5" aria-hidden /> {t("correct")}</span>}
        {feedback === "miss" && midi !== null && (
          <span className="inline-flex items-center gap-1 font-semibold text-danger"><CircleAlert className="size-5" aria-hidden /> {t("answer", { note: label(midi) })}</span>
        )}
        <button type="button" onClick={() => finish(tally, stats)} className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-xl bg-surface-2 px-4 font-medium hover:bg-border">
          <Flag className="size-5" aria-hidden /> {t("finish")}
        </button>
      </div>

      {score && (
        <div className="max-w-sm rounded-2xl border border-border bg-surface p-2">
          <StaffView score={score} clefs={!hideClefs} ariaLabel={t("staffLabel")} />
        </div>
      )}

      {!exact && (
        <div role="group" aria-label={tl("chooseNote")} className="grid max-w-2xl grid-cols-4 gap-2 sm:grid-cols-7">
          {LETTERS.map((l) => (
            <button
              key={l} type="button" onClick={() => chooseLetter(l)} disabled={!!feedback}
              className="flex min-h-14 flex-col items-center justify-center rounded-xl border-2 border-border bg-surface font-semibold transition-colors duration-200 hover:border-primary disabled:opacity-60"
            >
              {vi ? <>{SOLFEGE[l]}<span className="text-xs text-muted">{l}</span></> : l}
            </button>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <div className="mx-auto" style={{ minWidth: Math.min(900, whites * 26), maxWidth: whites * 48 }}>
          <NoteMap
            from={from} to={to} all={map} states={states} labels={map ? "white" : "c"} titles={false}
            {...pointerHandlers} ariaLabel={tl("keyboardLabel")} staffLabel={t("mapLabel")}
          />
        </div>
      </div>
    </article>
  );
}
