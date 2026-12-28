// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #544/#554 — the person view's cluster-group seg is exactly two
// buttons (Description / Status); the Similarity mode is gone.
// Run: npm test (vitest run; jsdom pragma — a mounted component)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import CenterToolbar from "./CenterToolbar";
import type { ClusterGroup } from "../viewFilters";

afterEach(cleanup);

const renderToolbar = (clusterGroup: ClusterGroup = "description") => {
  const setClusterGroup = vi.fn();
  const { container } = render(
    <CenterToolbar
      mode="person"
      branchImageCount={0}
      imgStepIdx={-1}
      stepIds={[1]}
      stepIdx={0}
      clusterCount={1}
      clusterIdx={0}
      stepCluster={vi.fn()}
      clusterGroup={clusterGroup}
      stepImage={vi.fn()}
      stepPerson={vi.fn()}
      setClusterGroup={setClusterGroup}
    />,
  );
  return { container, setClusterGroup };
};

const segButtons = (container: HTMLElement) =>
  [...container.querySelectorAll(".seg button")].map((b) =>
    (b.textContent ?? "").trim(),
  );

describe("CenterToolbar cluster-group seg (#544)", () => {
  it("renders exactly Description and Status — no Similarity button", () => {
    const { container } = renderToolbar();
    expect(segButtons(container)).toEqual(["Description", "Status"]);
  });

  it("marks the active group and calls setClusterGroup on click", () => {
    const { container, setClusterGroup } = renderToolbar("status");
    const buttons = [...container.querySelectorAll(".seg button")];
    expect(buttons[1].classList.contains("active")).toBe(true);
    expect(buttons[0].classList.contains("active")).toBe(false);
    fireEvent.click(buttons[0]);
    expect(setClusterGroup).toHaveBeenCalledWith("description");
  });

  it("hides the seg outside the person view", () => {
    const { container } = render(
      <CenterToolbar
        mode="review"
        branchImageCount={0}
        imgStepIdx={-1}
        stepIds={[1]}
        stepIdx={0}
        clusterCount={0}
        clusterIdx={0}
        stepCluster={vi.fn()}
        clusterGroup="description"
        stepImage={vi.fn()}
        stepPerson={vi.fn()}
        setClusterGroup={vi.fn()}
      />,
    );
    expect(container.querySelector(".seg")).toBeNull();
  });
});
