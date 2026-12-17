// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #466 — the text-block formatting rule (gui-design rules 26/55/56):
// the bundled statements (NOTICE.txt, ABOUT.txt) and the fatal-screen
// messages render as FLOWING paragraphs — the source's hard wraps
// collapse and the text wraps to fit the surface, while blank lines
// keep the paragraph separation. Pure — the components own the markup,
// this owns the rule.

/** the text split into flowing paragraphs: blank-line-separated blocks,
    every block's whitespace (including hard wraps) collapsed to single
    spaces; empty blocks drop. Deterministic, no state. */
export function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);
}