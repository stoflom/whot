// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #548 — the cluster-heading score filter predicate + last-used
// validation. Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCORE_FILTER,
  effectiveScoreFilter,
  filterFaceIds,
  hasSimilarityScores,
  parseStoredScoreFilter,
  passesScoreFilter,
  scorePercent,
} from "./scoreFilter";
import type { Face, MatchAcc } from "./api";

const face = (id: number, confidence: number): Face =>
  ({
    id,
    image_id: 1,
    person_id: 1,
    x: 0, y: 0, w: 1, h: 1,
    name: "f",
    seq: id,
    description: null,
    confidence,
    link_status: "confirmed",
    state: "detected",
    rotation: 0,
    inversion: "none",
    import_id: null,
    created_at: "",
  }) as Face;

const acc = (sim: number): MatchAcc => ({ sim, mean: sim / 2 });

describe("scorePercent (#548)", () => {
  it("rounds the same way the cards display it", () => {
    expect(scorePercent(0.5)).toBe(50);
    expect(scorePercent(0.504)).toBe(50);
    expect(scorePercent(0.505)).toBe(51);
    expect(scorePercent(0.995)).toBe(100);
  });
});

describe("passesScoreFilter (#548)", () => {
  it("similarity > compares the rounded percent strictly", () => {
    const f = face(1, 0.9);
    expect(passesScoreFilter(f, acc(0.5), { metric: "similarity", op: ">", value: 50 })).toBe(false);
    expect(passesScoreFilter(f, acc(0.51), { metric: "similarity", op: ">", value: 50 })).toBe(true);
  });

  it("confidence < compares the rounded percent strictly", () => {
    expect(passesScoreFilter(face(1, 0.29), undefined, { metric: "confidence", op: "<", value: 30 })).toBe(true);
    expect(passesScoreFilter(face(1, 0.3), undefined, { metric: "confidence", op: "<", value: 30 })).toBe(false);
  });

  it("a missing similarity score passes (non-excluding)", () => {
    expect(passesScoreFilter(face(1, 0.1), undefined, { metric: "similarity", op: ">", value: 99 })).toBe(true);
  });

  it("the default Similarity > 0 passes every scored face above 0%", () => {
    expect(passesScoreFilter(face(1, 0.1), acc(0.01), DEFAULT_SCORE_FILTER)).toBe(true);
  });
});

describe("filterFaceIds / hasSimilarityScores (#548)", () => {
  const faces = new Map([[1, face(1, 0.9)], [2, face(2, 0.4)], [3, face(3, 0.2)]]);
  const accs = new Map([[1, acc(0.8)], [2, acc(0.6)]]); // face 3 unscored

  it("filters on the rounded percent, keeping unscored faces", () => {
    expect(filterFaceIds([1, 2, 3], faces, accs, { metric: "similarity", op: ">", value: 50 })).toEqual([1, 2, 3]);
    expect(filterFaceIds([1, 2, 3], faces, accs, { metric: "confidence", op: "<", value: 30 })).toEqual([3]);
    expect(filterFaceIds([1, 2, 3], faces, null, { metric: "similarity", op: ">", value: 50 })).toEqual([1, 2, 3]);
  });

  it("detects whether any face carries a similarity score", () => {
    expect(hasSimilarityScores([1, 2, 3], accs)).toBe(true);
    expect(hasSimilarityScores([3], accs)).toBe(false);
    expect(hasSimilarityScores([1, 2, 3], null)).toBe(false);
  });
});

describe("effectiveScoreFilter (#548)", () => {
  it("falls back to Confidence when similarity is unavailable", () => {
    expect(effectiveScoreFilter({ metric: "similarity", op: "<", value: 25 }, false))
      .toEqual({ metric: "confidence", op: "<", value: 25 });
    expect(effectiveScoreFilter({ metric: "similarity", op: "<", value: 25 }, true))
      .toEqual({ metric: "similarity", op: "<", value: 25 });
    expect(effectiveScoreFilter({ metric: "confidence", op: ">", value: 10 }, false))
      .toEqual({ metric: "confidence", op: ">", value: 10 });
  });
});

describe("parseStoredScoreFilter (#548)", () => {
  it("accepts a valid stored setting", () => {
    expect(parseStoredScoreFilter({ metric: "confidence", op: "<", value: 30 }))
      .toEqual({ metric: "confidence", op: "<", value: 30 });
  });

  it("falls back to the default on absent/corrupt/wrong-shaped storage", () => {
    expect(parseStoredScoreFilter(undefined)).toEqual(DEFAULT_SCORE_FILTER);
    expect(parseStoredScoreFilter(null)).toEqual(DEFAULT_SCORE_FILTER);
    expect(parseStoredScoreFilter("similarity")).toEqual(DEFAULT_SCORE_FILTER);
    // per-field fallback: a bad metric/op/value falls back alone
    expect(parseStoredScoreFilter({ metric: "mean", op: ">", value: 50 }))
      .toEqual({ metric: "similarity", op: ">", value: 50 });
    expect(parseStoredScoreFilter({ metric: "similarity", op: ">=", value: 50 }))
      .toEqual({ metric: "similarity", op: ">", value: 50 });
    expect(parseStoredScoreFilter({ metric: "similarity", op: ">", value: "50" }))
      .toEqual({ metric: "similarity", op: ">", value: 0 });
  });

  it("clamps and rounds an out-of-range value", () => {
    expect(parseStoredScoreFilter({ metric: "similarity", op: ">", value: 250 }))
      .toEqual({ metric: "similarity", op: ">", value: 100 });
    expect(parseStoredScoreFilter({ metric: "similarity", op: ">", value: -4 }))
      .toEqual({ metric: "similarity", op: ">", value: 0 });
    expect(parseStoredScoreFilter({ metric: "similarity", op: ">", value: 49.6 }))
      .toEqual({ metric: "similarity", op: ">", value: 50 });
  });
});
