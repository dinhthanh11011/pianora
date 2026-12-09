/** Imported sheets (MusicXML/MIDI), stored in IndexedDB next to progress. Browser-only. */
import type { ImportedPieceRecord, PianoraDb } from "./dexie";

export type { ImportedPieceRecord } from "./dexie";

let db: Promise<PianoraDb> | null = null;
const open = () => (db ??= import("./dexie").then((m) => new m.PianoraDb()));

export async function listImportedPieces(): Promise<ImportedPieceRecord[]> {
  return (await open()).importedPieces.orderBy("addedAt").toArray();
}

export async function saveImportedPiece(p: ImportedPieceRecord): Promise<void> {
  await (await open()).importedPieces.put(p);
}

export async function deleteImportedPiece(id: string): Promise<void> {
  await (await open()).importedPieces.delete(id);
}
