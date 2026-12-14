/** localStorage key holding the score id of the last selected practice piece. */
export const PIECE_KEY = "pianora-practice-piece";

/** Index of the piece whose score id matches, else 0 (first built-in piece). */
export function pieceIndexById(pieces: { score: { id: string } }[], id: string | null): number {
  const i = id ? pieces.findIndex((p) => p.score.id === id) : -1;
  return i < 0 ? 0 : i;
}
