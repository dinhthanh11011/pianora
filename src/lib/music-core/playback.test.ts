import { describe, expect, it } from "vitest";
import { NoteFeed, barIndexAt, formatClock } from "./playback";

const notes = [0, 1, 1, 2.5, 4].map((start, i) => ({ start, i }));

describe("NoteFeed", () => {
  it("hands out each note once as the playhead passes it", () => {
    const f = new NoteFeed(notes);
    expect(f.take(0).map((n) => n.i)).toEqual([0]);
    expect(f.take(0.9)).toEqual([]);
    expect(f.take(1).map((n) => n.i)).toEqual([1, 2]);
    expect(f.take(10).map((n) => n.i)).toEqual([3, 4]);
    expect(f.take(10)).toEqual([]);
  });

  it("seeks forward without sounding skipped notes, and back to replay", () => {
    const f = new NoteFeed(notes);
    f.seek(1.5);
    expect(f.take(3).map((n) => n.i)).toEqual([3]);
    f.seek(1);
    expect(f.take(1).map((n) => n.i)).toEqual([1, 2]);
    f.seek(0);
    expect(f.take(0).map((n) => n.i)).toEqual([0]);
  });
});

describe("helpers", () => {
  it("barIndexAt tolerates float drift at bar starts", () => {
    expect(barIndexAt(0, 4)).toBe(0);
    expect(barIndexAt(3.999, 4)).toBe(0);
    expect(barIndexAt(8 - 1e-9, 4)).toBe(2);
    expect(barIndexAt(9, 3)).toBe(3);
  });
  it("formatClock", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65_400)).toBe("1:05");
    expect(formatClock(-5)).toBe("0:00");
  });
});
