// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #543 — the group-list × must stage a removal even when the row is
// in inline edit: the × is blur-proof (mousedown preventDefault, the
// §4.38 idiom), so the edit input does not blur/commit and unmount
// before mouseup; and staging a removal cancels a pending inline-edit
// draft for that row so flush() cannot re-add a re-homed path.
// Run: npm test (vitest run; jsdom pragma — a mounted component)
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import GroupListEditor from "./GroupListEditor";
import type { GroupOp } from "../groupList";

afterEach(cleanup);

const renderEditor = (onOps: (ops: GroupOp[]) => void, onAddCommit?: () => void) =>
  render(
    <GroupListEditor
      groups={["family|smiths", "kin"]}
      ops={[]}
      onOps={onOps}
      options={[]}
      className="dp-groups"
      onAddCommit={onAddCommit}
    />,
  );

const rows = () => [...document.querySelectorAll(".dp-group-row")];
const xBtn = (i: number) => rows()[i].querySelector(".dp-group-x") as HTMLElement;
const pathBtn = (i: number) => rows()[i].querySelector(".dp-group-path") as HTMLElement;
const editInput = (i: number) => rows()[i].querySelector("input.dp-group-edit") as HTMLInputElement;

describe("GroupListEditor × (#543)", () => {
  it("stages a removal when the row is not being edited", () => {
    let seen: GroupOp[] | null = null;
    renderEditor((ops) => (seen = ops));
    fireEvent.click(xBtn(1));
    expect(seen).toEqual([{ from: "kin", to: "" }]);
  });

  it("stages a removal on an inline-editing row (blur-proof mousedown, draft cancelled)", () => {
    let seen: GroupOp[] | null = null;
    renderEditor((ops) => (seen = ops));
    // enter inline edit on the first row, type a re-home draft
    fireEvent.click(pathBtn(0));
    expect(editInput(0)).toBeTruthy();
    fireEvent.change(editInput(0), { target: { value: "family|jones" } });
    // the mousedown must be prevented (no blur → no commitEdit unmount)
    expect(fireEvent.mouseDown(xBtn(0))).toBe(false);
    fireEvent.click(xBtn(0));
    expect(seen).toEqual([{ from: "family|smiths", to: "" }]);
    // the inline-edit draft died with the removal
    expect(document.querySelector(".dp-group-edit")).toBeNull();
  });

  it("the × tooltip names the parent's commit (Update person in the pane, Accept in the dialog)", () => {
    const { unmount } = renderEditor(() => {}, () => {});
    expect(xBtn(0).getAttribute("title")).toContain("Update person");
    unmount();
    // dialog mode has no onAddCommit
    renderEditor(() => {});
    expect(xBtn(0).getAttribute("title")).toContain("Accept");
  });
});
