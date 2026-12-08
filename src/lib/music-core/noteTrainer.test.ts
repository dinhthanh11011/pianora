import { describe, expect, it } from "vitest";
import { NOTE_LEVELS, customRange, keyboardSpan, naturalsIn, nextLevel, noteWeight, pickNote, roundStars, staffHand, weakestNotes } from "./noteTrainer";

const seeded = (s = 1) => () => ((s = (s * 16807) % 2147483647) / 2147483647);

describe("noteTrainer", () => {
  it("lists natural notes only", () => {
    expect(naturalsIn(60, 72)).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
    expect(naturalsIn(21, 108)).toHaveLength(52);
  });

  it("puts middle C and up on the treble staff", () => {
    expect(staffHand(59)).toBe("L");
    expect(staffHand(60)).toBe("R");
  });

  it("orders and clamps a custom range", () => {
    expect(customRange(72, 48)).toEqual([48, 72]);
    expect(customRange(0, 200)).toEqual([21, 108]);
    expect(customRange(60, 60)).toEqual([58, 60]);
    expect(customRange(21, 21)).toEqual([21, 23]);
  });

  it("levels: unique ids, natural notes, tiers in order, last covers all keys", () => {
    expect(new Set(NOTE_LEVELS.map((l) => l.id)).size).toBe(NOTE_LEVELS.length);
    const tiers = NOTE_LEVELS.map((l) => ["basic", "mid", "adv"].indexOf(l.tier));
    expect(tiers).toEqual([...tiers].sort());
    for (const l of NOTE_LEVELS) expect(l.pool.length).toBeGreaterThanOrEqual(3);
    expect(NOTE_LEVELS.at(-1)!.pool).toHaveLength(52);
    expect(NOTE_LEVELS[0].pool).toEqual([60, 62, 64, 65, 67]);
  });

  it("only full rounds earn stars; next level is the first not passed", () => {
    expect(roundStars(10, 10)).toBe(0);
    expect(roundStars(19, 20)).toBe(3);
    expect(roundStars(16, 20)).toBe(2);
    expect(nextLevel({}).id).toBe("c-rh");
    expect(nextLevel({ "c-rh": 3, "c-lh": 1 }).id).toBe("c-lh");
    expect(nextLevel(Object.fromEntries(NOTE_LEVELS.map((l) => [l.id, 2]))).id).toBe("all");
  });

  it("keyboard spans whole octaves", () => {
    expect(keyboardSpan([60, 67])).toEqual([60, 72]);
    expect(keyboardSpan([60, 72])).toEqual([60, 72]);
    expect(keyboardSpan([21, 108])).toEqual([21, 108]);
  });

  it("weights missed notes up and known notes down", () => {
    expect(noteWeight(undefined)).toBe(1);
    expect(noteWeight({ hits: 0, misses: 2 })).toBe(5);
    expect(noteWeight({ hits: 100, misses: 0 })).toBe(0.2);
  });

  it("never repeats back to back and favours misses", () => {
    const rng = seeded();
    const stats = { 60: { hits: 0, misses: 5 } };
    const picks: number[] = [];
    for (let i = 0; i < 400; i++) picks.push(pickNote([60, 62, 64], stats, picks[i - 1], rng));
    picks.slice(1).forEach((m, i) => expect(m).not.toBe(picks[i]));
    const c = picks.filter((m) => m === 60).length;
    expect(c).toBeGreaterThan(picks.length * 0.4);
    expect(pickNote([60], {}, 60)).toBe(60);
  });

  it("ranks weakest notes by misses", () => {
    expect(weakestNotes({ 60: { hits: 3, misses: 1 }, 62: { hits: 0, misses: 3 }, 64: { hits: 5, misses: 0 } })).toEqual([62, 60]);
    expect(weakestNotes({ 60: { hits: 9, misses: 1 }, 62: { hits: 0, misses: 1 } })).toEqual([62, 60]);
  });
});
