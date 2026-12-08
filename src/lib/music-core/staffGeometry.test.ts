import { describe, expect, it } from "vitest";
import { clefFor, diatonicStep, ledgerLines } from "./staffGeometry";

describe("staffGeometry", () => {
  it("counts diatonic steps", () => {
    expect(diatonicStep(60)).toBe(28); // C4
    expect(diatonicStep(61)).toBe(28); // C#4 sits on C
    expect(diatonicStep(21)).toBe(5); // A0
    expect(diatonicStep(108)).toBe(56); // C8
  });

  it("splits clefs at middle C", () => {
    expect(clefFor(59)).toBe("bass");
    expect(clefFor(60)).toBe("treble");
  });

  it("adds ledger lines only outside the staff", () => {
    expect(ledgerLines(30, "treble")).toEqual([]); // E4
    expect(ledgerLines(28, "treble")).toEqual([28]); // C4
    expect(ledgerLines(41, "treble")).toEqual([40]); // B5
    expect(ledgerLines(42, "treble")).toEqual([40, 42]); // C6
    expect(ledgerLines(5, "bass")).toEqual([16, 14, 12, 10, 8, 6]); // A0
    expect(ledgerLines(27, "bass")).toEqual([]); // B3
  });
});
