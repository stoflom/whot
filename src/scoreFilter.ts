// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #548 — the cluster-heading score filter: a pure predicate over the
// two scores already on the cards (Similarity = the ⬆ match accuracy,
// `MatchAcc.sim`; Confidence = `face.confidence` ◉), plus the
// last-used setting's validation. PURE (the §4.44 convention) so the
// FaceGrid header and the session store share one rule.

import type { Face, MatchAcc } from "./api";

export type ScoreMetric = "similarity" | "confidence";
export type ScoreOp = ">" | "<";

export interface ScoreFilter {
  metric: ScoreMetric;
  op: ScoreOp;
  /** percent, integer 0–100 */
  value: number;
}

/** First-run / absent / invalid last-used setting: Similarity > 0%.
    A face with no score for the metric passes, so enabling out of the
    box never blanks a cluster for lack of scores (gui-design §4.9). */
export const DEFAULT_SCORE_FILTER: ScoreFilter = {
  metric: "similarity",
  op: ">",
  value: 0,
};

const METRICS: readonly ScoreMetric[] = ["similarity", "confidence"];
const OPS: readonly ScoreOp[] = [">", "<"];

/** the safe read of a stored last-used setting: anything absent,
    wrongly shaped or out of range falls back to the default (the
    session store's per-field rule — no schema bump for an additive
    optional field). `value` is clamped into 0–100 and rounded to a
    whole percent, matching the integer percents the cards display. */
export function parseStoredScoreFilter(raw: unknown): ScoreFilter {
  if (typeof raw !== "object" || raw == null || Array.isArray(raw)) {
    return { ...DEFAULT_SCORE_FILTER };
  }
  const o = raw as Record<string, unknown>;
  const metric = METRICS.includes(o.metric as ScoreMetric)
    ? (o.metric as ScoreMetric)
    : DEFAULT_SCORE_FILTER.metric;
  const op = OPS.includes(o.op as ScoreOp) ? (o.op as ScoreOp) : DEFAULT_SCORE_FILTER.op;
  const value =
    typeof o.value === "number" && Number.isFinite(o.value)
      ? Math.min(100, Math.max(0, Math.round(o.value)))
      : DEFAULT_SCORE_FILTER.value;
  return { metric, op, value };
}

/** the percent a card displays for a score — the SAME rounding the
    filter compares on, so a card showing `50%` never satisfies
    `> 50%` (gui-design §4.9). */
export const scorePercent = (score: number): number => Math.round(score * 100);

/** a face's score for a metric, in percent — `null` when the face
    has no score for it (similarity before `personFaceClusters` lands,
    or a rejected face, which the IPC excludes): a missing score is
    non-excluding, never a hide. */
export function faceScorePercent(
  face: Face,
  matchAcc: MatchAcc | undefined,
  metric: ScoreMetric,
): number | null {
  if (metric === "confidence") return scorePercent(face.confidence);
  return matchAcc != null ? scorePercent(matchAcc.sim) : null;
}

export function passesScoreFilter(
  face: Face,
  matchAcc: MatchAcc | undefined,
  filter: ScoreFilter,
): boolean {
  const pct = faceScorePercent(face, matchAcc, filter.metric);
  if (pct == null) return true;
  return filter.op === ">" ? pct > filter.value : pct < filter.value;
}

export function filterFaceIds(
  faceIds: readonly number[],
  faces: Map<number, Face>,
  matchAcc: Map<number, MatchAcc> | null | undefined,
  filter: ScoreFilter,
): number[] {
  return faceIds.filter((id) => {
    const f = faces.get(id);
    return f != null && passesScoreFilter(f, matchAcc?.get(id), filter);
  });
}

/** whether any face in the section carries a similarity score — the
    Similarity toggle is available only then (gui-design §4.9). */
export function hasSimilarityScores(
  faceIds: readonly number[],
  matchAcc: Map<number, MatchAcc> | null | undefined,
): boolean {
  return matchAcc != null && faceIds.some((id) => matchAcc.has(id));
}

/** the filter a cluster actually applies: Similarity falls back to
    Confidence (same operator/value) where similarity scores are not
    available for the section — enabling must never blank a cluster
    for lack of scores. */
export function effectiveScoreFilter(
  filter: ScoreFilter,
  similarityAvailable: boolean,
): ScoreFilter {
  return filter.metric === "similarity" && !similarityAvailable
    ? { ...filter, metric: "confidence" }
    : filter;
}
