// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #466 — the text-block formatting rule (gui-design rules 26/55/56):
// bundled statements and fatal messages render as flowing paragraphs —
// hard wraps collapse, blank lines keep paragraphs. Pure rule pins.
// Run: npm test (vitest run).
import { describe, expect, it } from "vitest";
import { paragraphsOf } from "./textBlocks";

describe("paragraphsOf (#466)", () => {
  it("splits blank-line-separated paragraphs", () => {
    expect(paragraphsOf("one\n\ntwo\n\n\nthree")).toEqual(["one", "two", "three"]);
  });

  it("collapses hard wraps and whitespace runs inside a paragraph", () => {
    expect(paragraphsOf("without any guarantee\nof usefulness,  reliability\n\nnext")).toEqual([
      "without any guarantee of usefulness, reliability",
      "next",
    ]);
  });

  it("drops empty blocks and trims", () => {
    expect(paragraphsOf("\n  \nhello\n\n  ")).toEqual(["hello"]);
    expect(paragraphsOf("")).toEqual([]);
  });

  it("keeps single newlines inside a block collapsed (no hard breaks left)", () => {
    const out = paragraphsOf("line one\nline two\nline three");
    expect(out).toHaveLength(1);
    expect(out[0]).not.toContain("\n");
  });
});