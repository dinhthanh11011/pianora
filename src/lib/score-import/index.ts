import { ScoreImportError, type ImportedScore } from "./finalize";
import { parseMidi } from "./midi";
import { parseMusicXml } from "./musicxml";
import { decodeText, unzipMusicXml } from "./mxl";

export { ScoreImportError, type ImportErrorCode, type ImportedScore } from "./finalize";

/** File picker filter for supported sheet formats. */
export const SCORE_FILE_ACCEPT = ".musicxml,.xml,.mxl,.mid,.midi";

/**
 * `accept` value for the picker. iOS maps extensions to UTIs and greys out .musicxml/.mxl when no
 * installed app declares them, so iOS gets no filter; importScoreFile sniffs the bytes anyway.
 */
export function scoreFileAccept(nav: { userAgent: string; maxTouchPoints?: number }): string {
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1);
  return ios ? "" : SCORE_FILE_ACCEPT;
}
export const MAX_SCORE_FILE_BYTES = 10 * 1024 * 1024;

const startsWith = (b: Uint8Array, s: string) => [...s].every((c, i) => b[i] === c.charCodeAt(0));

/** Detects the format from the file's bytes (MIDI, zipped .mxl or plain MusicXML) and parses it. */
export async function importScoreFile(bytes: Uint8Array, id: string): Promise<ImportedScore> {
  if (bytes.length > MAX_SCORE_FILE_BYTES) throw new ScoreImportError("invalid", "File too large");
  if (startsWith(bytes, "MThd")) return parseMidi(bytes, id);
  if (startsWith(bytes, "PK")) return parseMusicXml(await unzipMusicXml(bytes), id);
  if (startsWith(bytes, "%PDF")) throw new ScoreImportError("pdf", "PDF must be converted to MusicXML first");
  return parseMusicXml(decodeText(bytes), id);
}
