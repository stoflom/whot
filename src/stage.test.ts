// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #101 (gui-design §4.24) — the direct-commit field model behind grid
// editing (v27.0/#396: the staged preview is gone — a commit writes the
// DB and the snapshot re-renders). Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import {
  addTokens,
  applyAdd,
  buildStage,
  expandAddStage,
  objectInsideSelection,
  prefillForFaces,
  type Stage,
} from "./stage";

describe("buildStage (#77 routing kept)", () => {
  it("nothing touched → nothing to commit", () => {
    expect(buildStage([1], { name: "Alice", group: "", desc: "", note: "" }, { name: false, group: false, desc: false, note: false })).toBeNull();
  });

  it("an empty/untouched name means unchanged; group and desc may be cleared", () => {
    const st = buildStage([1], { name: "  ", group: "", desc: "", note: "" }, { name: true, group: true, desc: false, note: false });
    expect(st).toEqual({ faceIds: [1], group: "" });
    const st2 = buildStage([1], { name: "Alice", group: "family", desc: "", note: "" }, { name: true, group: false, desc: true, note: false });
    expect(st2).toEqual({ faceIds: [1], name: "Alice", desc: "" });
  });

  it("the stage binds the scope's faceIds (§4.24)", () => {
    expect(buildStage([7, 8], { name: "Bob", group: "", desc: "", note: "" }, { name: true, group: false, desc: false, note: false }))
      .toEqual({ faceIds: [7, 8], name: "Bob" });
  });

  it("#307 (v19.0): a touched note stages raw — plain text, `|` add-mode marker included; empty clears; a lone `|` is a no-op", () => {
    expect(buildStage([1], { name: "", group: "", desc: "", note: "intro" }, { name: false, group: false, desc: false, note: true }))
      .toEqual({ faceIds: [1], note: "intro" });
    // the add marker rides the stage raw — the expansion happens at commit
    expect(buildStage([1], { name: "", group: "", desc: "", note: "|extra" }, { name: false, group: false, desc: false, note: true }))
      .toEqual({ faceIds: [1], note: "|extra" });
    // touched + empty = a deliberate clear
    expect(buildStage([1], { name: "", group: "", desc: "", note: "" }, { name: false, group: false, desc: false, note: true }))
      .toEqual({ faceIds: [1], note: "" });
    // a lone `|` (nothing to add) never stages
    expect(buildStage([1], { name: "", group: "", desc: "", note: "| " }, { name: false, group: false, desc: false, note: true }))
      .toBeNull();
  });
});

describe("prefillForFaces (#199 — the prefill is what the cards show)", () => {
  const committed = (id: number) => {
    const map: Record<number, { name: string; group: string; desc: string; note: string }> = {
      1: { name: "Alice", group: "Family", desc: "beard", note: "" },
      2: { name: "Alice", group: "Family", desc: "glasses", note: "" },
      3: { name: "Bob", group: "Friends", desc: "", note: "" },
    };
    return map[id];
  };

  it("uniform committed values prefill as-is (v27.0/#396: the cards show the committed values — no overlay)", () => {
    expect(prefillForFaces([1], committed)).toEqual({
      name: "Alice",
      group: "Family",
      desc: "beard",
      note: "",
    });
    expect(prefillForFaces([], committed)).toEqual({});
  });

  it("#307 (v19.0): the note prefill is the owners' note — uniform, or mixed when the scope spans persons with different notes", () => {
    const noted = (id: number) => ({
      ...committed(id),
      note: id === 1 ? "one" : "two",
    });
    // faces of ONE person (1 and 2 belong to Alice here) share the note
    expect(prefillForFaces([1], noted)).toEqual({ name: "Alice", group: "Family", desc: "beard", note: "one" });
    // person 3 carries a different note → the note field opens mixed
    const p = prefillForFaces([1, 3], noted);
    expect(p.note).toBeUndefined();
    expect(p.mixed).toEqual(["name", "group", "desc", "note"]);
  });

  it("mixed faces ⇒ NO value for that field, just the mixed flag (never a literal)", () => {
    const p = prefillForFaces([1, 2], committed);
    expect(p.desc).toBeUndefined();
    expect(p.mixed).toEqual(["desc"]);
    expect(p.name).toBe("Alice");
  });

  it("disagreeing persons ⇒ mixed name + group together", () => {
    const p = prefillForFaces([1, 3], committed);
    expect(p.name).toBeUndefined();
    expect(p.group).toBeUndefined();
    expect(p.desc).toBeUndefined();
    expect(p.mixed).toEqual(["name", "group", "desc"]);
  });
});

describe("selection rules (Q1/G3)", () => {
  it("inside = any member; outside = not inside", () => {
    const sel = new Set([2, 3]);
    expect(objectInsideSelection([2], sel)).toBe(true);
    expect(objectInsideSelection([1, 2], sel)).toBe(true); // partially selected cluster
    expect(objectInsideSelection([5], sel)).toBe(false);
    expect(objectInsideSelection([], sel)).toBe(false);
  });
});

describe("add mode `|` (#231/#263, §4.24)", () => {
  it("addTokens: only `|`-prefixed values yield tokens — split on |, trimmed, empties dropped", () => {
    expect(addTokens("|beard")).toEqual(["beard"]);
    expect(addTokens("|beard|glasses ")).toEqual(["beard", "glasses"]);
    expect(addTokens("| beard | |scarf")).toEqual(["beard", "scarf"]);
    expect(addTokens("beard||glasses")).toEqual([]); // prefix only at the start
    expect(addTokens("beard")).toEqual([]);
    expect(addTokens("|")).toEqual([]);
    expect(addTokens("")).toEqual([]);
    // #263: the old `+` prefix is plain text again — no special meaning
    expect(addTokens("+beard")).toEqual([]);
  });

  it("applyAdd: existing order kept, new tokens in typed order, NO duplicates", () => {
    expect(applyAdd("", ["beard"])).toBe("beard");
    expect(applyAdd("red_hair|blue_eyes", ["beard"])).toBe("red_hair|blue_eyes|beard");
    expect(applyAdd("beard", ["beard"])).toBe("beard"); // already there — no-op
    expect(applyAdd("beard|glasses", ["glasses", "beard", "scarf"])).toBe("beard|glasses|scarf");
    expect(applyAdd("  ", ["beard"])).toBe("beard"); // whitespace is not a token
  });

  it("buildStage: a lone `|` (no tokens) never stages — the 'nothing to apply' path", () => {
    expect(
      buildStage([1], { name: " ", group: "", desc: "|", note: "" }, { name: true, group: false, desc: true, note: false })
    ).toBeNull();
    expect(
      buildStage([1], { name: " ", group: "", desc: "| |", note: "" }, { name: true, group: false, desc: true, note: false })
    ).toBeNull();
    // a `|` value WITH tokens still stages (the expansion happens at commit)
    expect(
      buildStage([1], { name: " ", group: "", desc: "|beard", note: "" }, { name: false, group: false, desc: true, note: false })
    ).toEqual({ faceIds: [1], desc: "|beard" });
  });

  const shown = (map: Record<number, string>) => (id: number) => map[id] ?? "";

  it("expandAddStage: each face resolves against its committed value; no-op faces drop out", () => {
    const st: Stage = { faceIds: [1, 2, 3, 4], desc: "|beard" };
    const d = shown({ 1: "beard", 2: "glasses", 3: "beard|glasses", 4: "" });
    expect(expandAddStage(st, d)).toEqual([
      { faceIds: [2], desc: "glasses|beard" },
      { faceIds: [4], desc: "beard" },
    ]);
    // face 1 already has it, face 3 already has it — untouched (no re-seq churn)
  });

  it("expandAddStage: a uniform result collapses to the original single stage", () => {
    const st: Stage = { faceIds: [1, 2], desc: "|beard" };
    expect(expandAddStage(st, shown({ 1: "", 2: "" }))).toEqual([
      { faceIds: [1, 2], desc: "beard" },
    ]);
  });

  it("expandAddStage: every face a no-op and no field part → null (nothing to apply)", () => {
    const st: Stage = { faceIds: [1, 2], desc: "|beard" };
    expect(expandAddStage(st, shown({ 1: "beard", 2: "beard|hat" }))).toBeNull();
  });

  it("expandAddStage: a name/group part rides its own stage over the full id set", () => {
    const st: Stage = { faceIds: [1, 2], name: "Alice", desc: "|beard" };
    expect(expandAddStage(st, shown({ 1: "beard", 2: "glasses" }))).toEqual([
      { faceIds: [1, 2], name: "Alice" },
      { faceIds: [2], desc: "glasses|beard" },
    ]);
  });

  it("expandAddStage: a uniform add WITH a field part keeps the single-stage shape", () => {
    const st: Stage = { faceIds: [1, 2], group: "Family", desc: "|beard" };
    expect(expandAddStage(st, shown({ 1: "", 2: "" }))).toEqual([
      { faceIds: [1, 2], group: "Family", desc: "beard" },
    ]);
  });

  it("expandAddStage: a non-add stage passes through untouched", () => {
    const st: Stage = { faceIds: [1], desc: "beard|glasses" };
    expect(expandAddStage(st, shown({ 1: "beard" }))).toEqual([st]);
  });

  it("expandAddStage: multi-token adds keep typed order after each face's own list", () => {
    const st: Stage = { faceIds: [1, 2], desc: "|scarf|beard" };
    expect(expandAddStage(st, shown({ 1: "beard", 2: "" }))).toEqual([
      { faceIds: [1], desc: "beard|scarf" },
      { faceIds: [2], desc: "scarf|beard" },
    ]);
  });
});