"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FileUp, Trash2 } from "lucide-react";
import clsx from "clsx";
import type { ScoreSummary } from "@/lib/music-core";
import { PRACTICE_PIECES, type PracticePiece } from "@/content/curriculum/songs";
import { importScoreFile, scoreFileAccept, ScoreImportError } from "@/lib/score-import";
import {
  deleteImportedPiece, listImportedPieces, saveImportedPiece, type ImportedPieceRecord,
} from "@/lib/storage/pieceLibrary";
import { PracticePlayer, type PracticeRun } from "./PracticePlayer";
import { PIECE_KEY, pieceIndexById } from "./pieceSelection";

const toPiece = (r: ImportedPieceRecord): PracticePiece => ({ score: r.score, title: { vi: r.title, en: r.title }, level: 1 });

type Status = { kind: "ok" | "error"; text: string } | null;

/** Built-in pieces plus sheets the user imported from MusicXML / MIDI files. */
export function PiecesPanel({ onFinish }: { onFinish?: (summary: ScoreSummary, run: PracticeRun) => void }) {
  const t = useTranslations("practice.import");
  const [imported, setImported] = useState<ImportedPieceRecord[]>([]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [dragging, setDragging] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listImportedPieces()
      .then((list) => {
        setImported(list);
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(PIECE_KEY);
        } catch {}
        setIndex(pieceIndexById([...PRACTICE_PIECES, ...list.map(toPiece)], saved));
      }, () => setStatus({ kind: "error", text: t("errors.storage") }))
      .finally(() => setLoaded(true));
  }, [t]);

  const pieces = useMemo(() => [...PRACTICE_PIECES, ...imported.map(toPiece)], [imported]);

  // Remember the selection so a reload reopens the same (e.g. imported) piece; skip until restored.
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(PIECE_KEY, pieces[index]?.score.id ?? "");
    } catch {}
  }, [loaded, index, pieces]);
  const current = imported[index - PRACTICE_PIECES.length];

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setStatus(null);
    try {
      const id = `import-${crypto.randomUUID()}`;
      const { title, score } = await importScoreFile(new Uint8Array(await file.arrayBuffer()), id);
      const record: ImportedPieceRecord = {
        id, score, fileName: file.name, addedAt: Date.now(),
        title: title ?? (file.name.replace(/\.[^.]+$/, "") || file.name),
      };
      await saveImportedPiece(record);
      setImported((list) => [...list, record]);
      setIndex(PRACTICE_PIECES.length + imported.length);
      setStatus({ kind: "ok", text: t("done", { title: record.title, notes: score.notes.length }) });
    } catch (e) {
      const code = e instanceof ScoreImportError ? e.code : "storage";
      setStatus({ kind: "error", text: t(`errors.${code}`) });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async () => {
    if (!current || !window.confirm(t("confirmDelete", { title: current.title }))) return;
    try {
      await deleteImportedPiece(current.id);
      setImported((list) => list.filter((r) => r.id !== current.id));
      setIndex(0);
      setStatus(null);
    } catch {
      setStatus({ kind: "error", text: t("errors.storage") });
    }
  };

  return (
    <div className="space-y-4">
      <div
        className={clsx(
          "flex flex-wrap items-center gap-3 rounded-2xl border-2 border-dashed p-3 transition-colors duration-200",
          dragging ? "border-primary bg-surface-2" : "border-border",
        )}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!busy) void onFile(e.dataTransfer.files[0]);
        }}
      >
        <input
          ref={input} type="file" className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        <button
          type="button" disabled={busy} onClick={() => {
            if (!input.current) return;
            input.current.accept = scoreFileAccept(navigator);
            input.current.click();
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-surface-2 px-4 font-medium hover:bg-border disabled:opacity-50"
        >
          <FileUp className="size-5" aria-hidden />
          {busy ? t("reading") : t("button")}
        </button>
        {current && (
          <button
            type="button" onClick={() => void remove()}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 font-medium text-danger hover:bg-surface-2"
          >
            <Trash2 className="size-5" aria-hidden />
            {t("delete")}
          </button>
        )}
        <span className="text-sm text-muted">{t("formats")} · {t("dropHint")}</span>
      </div>
      <p role="status" aria-live="polite" className={status?.kind === "error" ? "text-sm text-danger" : "text-sm text-success"}>
        {status?.text}
      </p>
      <details className="rounded-xl border border-border bg-surface px-4 text-sm">
        <summary className="cursor-pointer py-3 font-medium">{t("pdfTitle")}</summary>
        <ol className="list-decimal space-y-1 pb-2 pl-5 text-muted">
          <li>{t("pdfStep1")}</li>
          <li>{t("pdfStep2")}</li>
          <li>{t("pdfStep3")}</li>
        </ol>
        <p className="pb-2 text-muted">{t("pdfNote")}</p>
      </details>
      <PracticePlayer pieces={pieces} pieceIndex={index} onPieceIndexChange={setIndex} onFinish={onFinish} />
    </div>
  );
}
