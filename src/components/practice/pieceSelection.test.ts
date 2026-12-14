import { describe, expect, it } from "vitest";
import { pieceIndexById } from "./pieceSelection";

describe("pieceIndexById", () => {
  const pieces = [{ score: { id: "a" } }, { score: { id: "import-x" } }];
  it("finds the saved piece, falls back to 0 when missing or deleted", () => {
    expect(pieceIndexById(pieces, "import-x")).toBe(1);
    expect(pieceIndexById(pieces, "gone")).toBe(0);
    expect(pieceIndexById(pieces, null)).toBe(0);
  });
});
