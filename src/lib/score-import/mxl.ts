/**
 * Compressed MusicXML (.mxl) is a ZIP archive. Reads the central directory, finds the root score
 * (META-INF/container.xml, else the first .xml/.musicxml) and inflates it with DecompressionStream.
 */
import { ScoreImportError } from "./finalize";
import { childrenOf, parseXml } from "./xml";

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

const MAX_UNCOMPRESSED = 50 * 1024 * 1024;

function readEntries(b: Uint8Array): ZipEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ScoreImportError("invalid", "Not a ZIP archive");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw new ScoreImportError("invalid", "Corrupt ZIP directory");
    const nameLen = v.getUint16(p + 28, true);
    entries.push({
      method: v.getUint16(p + 10, true),
      compressedSize: v.getUint32(p + 20, true),
      localOffset: v.getUint32(p + 42, true),
      name: new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen)),
    });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return entries;
}

async function extract(b: Uint8Array, e: ZipEntry): Promise<Uint8Array> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const p = e.localOffset;
  if (p + 30 > b.length || v.getUint32(p, true) !== 0x04034b50) throw new ScoreImportError("invalid", "Corrupt ZIP entry");
  const start = p + 30 + v.getUint16(p + 26, true) + v.getUint16(p + 28, true);
  const data = b.subarray(start, start + e.compressedSize);
  if (e.method === 0) return data;
  if (e.method !== 8) throw new ScoreImportError("unsupported", `ZIP compression method ${e.method}`);
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_UNCOMPRESSED) {
      await reader.cancel();
      throw new ScoreImportError("invalid", "Archive entry too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** UTF-8 by default; honours a UTF-16 byte-order mark (some exporters write UTF-16 MusicXML). */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  return new TextDecoder().decode(b);
}

export async function unzipMusicXml(b: Uint8Array): Promise<string> {
  const entries = readEntries(b);
  const container = entries.find((e) => e.name === "META-INF/container.xml");
  let path: string | undefined;
  if (container) {
    const doc = parseXml(decodeText(await extract(b, container)));
    path = childrenOf(childrenOf(doc, "rootfiles")[0], "rootfile")[0]?.attrs["full-path"];
  }
  const entry =
    entries.find((e) => e.name === path) ??
    entries.find((e) => !e.name.startsWith("META-INF/") && /\.(musicxml|xml)$/i.test(e.name));
  if (!entry) throw new ScoreImportError("invalid", "No MusicXML score inside the archive");
  return decodeText(await extract(b, entry));
}
