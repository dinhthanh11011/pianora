"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import clsx from "clsx";
import { LivePiano } from "@/components/piano/LivePiano";
import { rehydrateProgress, useProgress } from "@/stores/progress";
import { NoteTrainer } from "./NoteTrainer";
import { PracticePlayer } from "./PracticePlayer";

const TABS = ["pieces", "notes", "free"] as const;
type PracticeTab = (typeof TABS)[number];
const TAB_LABEL = { pieces: "tabPieces", notes: "tabNotes", free: "tabFree" } as const;

/** Tabs mount one input consumer at a time (both wire the piano input bus).
 *  The active tab lives in `?tab=` so a refresh or shared link reopens it. */
export function PracticeRoom({ initialTab }: { initialTab?: string }) {
  const t = useTranslations("practice");
  const [tab, setTab] = useState<PracticeTab>(() => TABS.find((k) => k === initialTab) ?? "pieces");
  const select = (k: PracticeTab) => {
    setTab(k);
    const url = new URL(window.location.href);
    if (k === "pieces") url.searchParams.delete("tab");
    else url.searchParams.set("tab", k);
    window.history.replaceState(window.history.state, "", url);
  };
  const record = useProgress((s) => s.record);
  useEffect(rehydrateProgress, []);
  return (
    <>
      <div role="tablist" aria-label={t("title")} className="mb-6 mt-4 inline-flex rounded-xl bg-surface p-1">
        {TABS.map((k) => (
          <button
            key={k}
            id={`tab-${k}`}
            role="tab"
            type="button"
            aria-selected={tab === k}
            aria-controls={`panel-${k}`}
            onClick={() => select(k)}
            className={clsx(
              "min-h-11 rounded-lg px-4 font-medium transition-colors duration-200",
              tab === k ? "bg-primary text-on-primary" : "hover:bg-surface-2",
            )}
          >
            {t(TAB_LABEL[k])}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "pieces" ? (
          <PracticePlayer
            onFinish={(s, run) =>
              record({
                type: "practice", pieceId: run.pieceId, score: s.score, stars: s.stars, accuracy: s.accuracy, timing: s.timing,
                durationMs: run.durationMs, hand: run.config.hand, mode: run.config.mode, tempo: run.config.tempo,
              })
            }
          />
        ) : tab === "notes" ? <NoteTrainer /> : <LivePiano />}
      </div>
    </>
  );
}
