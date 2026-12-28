// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the three dialogs that own the keyboard (useOwnsKeyboard) must
// each install their own window-level Escape listener: App's Esc stack
// bails out while ANY overlay owns the keyboard, so a dialog without its
// own listener makes Esc dead the moment focus leaves the inputs.
// ConfirmDialog / FaceMergeDialog / MergeIntoDialog already follow the
// idiom; this pins the three that were missing it, plus the SuggestInput
// combobox ARIA wiring that came with the same sweep. adds the
// HelpDialog (the ? shortcuts screen) to the same idiom and pins the
// settings popover's viewer fields.
// Run: npm test (vitest run; jsdom pragma — a mounted component with
// window listeners needs a DOM).
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import GroupDialog from "./GroupDialog";
import SettingsPopover from "./SettingsPopover";
import HelpDialog from "./HelpDialog";
import { openManual } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, openManual: vi.fn() };
});

const mockOpenManual = openManual as ReturnType<typeof vi.fn>;
import EditDialog from "./EditDialog";
import SuggestInput from "./SuggestInput";
import type { Prefill } from "../stage";

const esc = () => fireEvent.keyDown(window, { key: "Escape" });

describe("overlay Esc (#248) — the topmost overlay owns the keyboard", () => {
  it("GroupDialog: Esc cancels from the dialog body", () => {
    const onCancel = vi.fn();
    render(
      <GroupDialog
        title="Group"
        body="body"
        defaultPath="family"
        submitLabel="update"
        onSubmit={() => {}}
        onCancel={onCancel}
        options={[]}
      />
    );
    esc();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("SettingsPopover: Esc closes the popover", () => {
    const onClose = vi.fn();
    render(
      <SettingsPopover
        settings={{
          cluster_threshold: 0.4,
          det_threshold: 0.51,
          refcrop_n: 5,
          face_filter: "all",
          cluster_group: "description",
          merge_name_distance: 2,
          merge_suffix_aliases: [],
          image_viewer: "",
          directory_viewer: "",
        }}
        onSave={() => {}}
        onClose={onClose}
      />
    );
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // the ? help screen owns Esc the same way, offers a visible
  // close button (a list-only dialog has no fields to blur) and carries
  // the shortcuts the popover dropped
  it("HelpDialog: User manual… invokes openManual and keeps the dialog open (#528)", async () => {
    mockOpenManual.mockResolvedValue(undefined);
    const onClose = vi.fn();
    const { container } = render(<HelpDialog onClose={onClose} onError={vi.fn()} />);
    fireEvent.click(
      Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "User manual…",
      )!,
    );
    expect(mockOpenManual).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("HelpDialog: a manual-open failure surfaces via onError (#528)", async () => {
    mockOpenManual.mockRejectedValue(new Error("user manual not found: /x/README.md"));
    const onError = vi.fn();
    const { container } = render(<HelpDialog onClose={vi.fn()} onError={onError} />);
    fireEvent.click(
      Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "User manual…",
      )!,
    );
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith("user manual not found: /x/README.md"),
    );
  });

  it("HelpDialog: Esc closes, Close button closes, the shortcut list is present", () => {
    const onClose = vi.fn();
    const { container } = render(<HelpDialog onClose={onClose} onError={vi.fn()} />);
    expect(container.textContent).toContain("Shortcuts");
    esc(); // window-level listener — a list-only dialog's only Esc
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(
      Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "close",
      )!,
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("HelpDialog: the shortcut map carries the Del twin and the refreshed Enter/arrow entries (#538)", () => {
    const { container } = render(<HelpDialog onClose={vi.fn()} onError={vi.fn()} />);
    const text = container.textContent ?? "";
    // the Del twin of D / Shift-D
    expect(text).toContain("D / Del");
    expect(text).toContain("Shift-D / Shift-Del");
    // Enter also accepts & next in Review (no field focused)
    expect(text).toContain("accept & next");
    // arrows step the person's clusters in the person view
    expect(text).toContain("the person's clusters");
  });

  it("HelpDialog: the map documents person-tree keyboard navigation (#545)", () => {
    const { container } = render(<HelpDialog onClose={vi.fn()} onError={vi.fn()} />);
    const text = container.textContent ?? "";
    // tree roving + activation + branch arrows
    expect(text).toContain("move focus through the visible rows of the person tree");
    expect(text).toContain("select the focused person or toggle a group branch");
    expect(text).toContain("collapses an expanded branch");
    // focused controls own the global keys instead of double-firing
    expect(text).toContain("belong to that control instead");
    expect(text).toContain("Space activates the row instead");
    // divider resize + Rolls header behaviour
    expect(text).toContain("resize by 20px");
    expect(text).toContain("toggle and select");
  });

  // #458 — the detection gate sits next to the match threshold and is
  // saved independently (clamped, like all popover value fields)
  it("SettingsPopover: detection threshold renders and saves", () => {
    const onSave = vi.fn();
    const { container } = render(
      <SettingsPopover
        settings={{
          cluster_threshold: 0.4,
          det_threshold: 0.51,
          refcrop_n: 5,
          face_filter: "all",
          cluster_group: "description",
          merge_name_distance: 2,
          merge_suffix_aliases: [],
          image_viewer: "",
          directory_viewer: "",
        }}
        onSave={onSave}
        onClose={() => {}}
      />
    );
    const inputs = Array.from(container.querySelectorAll("input"));
    const det = inputs.find((i) => i.getAttribute("title")?.includes("detector's own confidence"))!;
    expect(det).toBeTruthy();
    expect(det.value).toBe("0.51");
    fireEvent.change(det, { target: { value: "0.62" } });
    fireEvent.click(Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "save",
    )!);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ det_threshold: 0.62, cluster_threshold: 0.4 }),
    );
    // out-of-range values clamp on save just like the similarity threshold
    fireEvent.change(det, { target: { value: "2" } });
    fireEvent.click(Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "save",
    )!);
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ det_threshold: 1 }));
  });

  // the system viewers are shown/edited like the other
  // settings, empty = system default; values survive the save round-trip
  it("SettingsPopover: viewer fields render, edit and save (empty stays empty)", () => {
    const onLoad = () => {};
    const onSave = vi.fn();
    const { container } = render(
      <SettingsPopover
        settings={{
          cluster_threshold: 0.4,
          det_threshold: 0.51,
          refcrop_n: 5,
          face_filter: "all",
          cluster_group: "description",
          merge_name_distance: 2,
          merge_suffix_aliases: [],
          image_viewer: "feh -F",
          directory_viewer: "",
        }}
        onSave={onSave}
        onClose={onLoad}
      />
    );
    const inputs = Array.from(container.querySelectorAll("input"));
    const byTitle = (t: string) =>
      inputs.find((i) => i.getAttribute("title")?.includes(t))!;
    const imageViewer = byTitle("system viewer entry");
    expect(imageViewer.value).toBe("feh -F");
    const directoryViewer = byTitle("Open roll path entry");
    expect(directoryViewer.value).toBe("");
    expect(imageViewer.placeholder).toContain("system default");
    // an edit lands in the saved settings; an empty field stays empty
    fireEvent.change(imageViewer, { target: { value: "imv" } });
    fireEvent.click(Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "save",
    )!);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ image_viewer: "imv", directory_viewer: "" }),
    );
  });

  it("EditDialog: Esc cancels the staged edit", () => {
    const onCancel = vi.fn();
    const empty: Prefill = {};
    render(
      <EditDialog
        defaultScope="card"
        counts={{ card: 1, group: 1, selection: 0 }}
        rejected={{ card: false, group: false, selection: false }}
        prefills={{ card: empty, group: empty, selection: empty }}
        persons={[]}
        pathOptions={[]}
        descOptions={[]}
        onDone={() => {}}
        onReject={() => {}}
        onDelete={() => {}}
        onCancel={onCancel}
      />
    );
    esc();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("SuggestInput combobox ARIA (#248)", () => {
  const options = [
    { value: "family", hint: "New" },
    { value: "family|smiths", hint: "Accepted" },
  ];

  // a stateful wrapper — the input is controlled, so the test must
  // re-render with the new value for the matches to track
  const ControlledSuggest = () => {
    const [v, setV] = useState("");
    return <SuggestInput value={v} onChange={setV} options={options} />;
  };

  it("declares the combobox while closed, the expanded list while open", () => {
    const { container } = render(<ControlledSuggest />);
    const input = container.querySelector("input")!;
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[role="listbox"]')).toBeNull();

    fireEvent.change(input, { target: { value: "f" } }); // opens the list
    expect(input.getAttribute("aria-expanded")).toBe("true");
    const list = container.querySelector('[role="listbox"]')!;
    expect(input.getAttribute("aria-controls")).toBe(list.id);
    expect(
      Array.from(list.querySelectorAll('[role="option"]')).map((o) => o.id)
    ).toHaveLength(2);
  });

  it("tracks the highlighted option via aria-activedescendant", () => {
    const { container } = render(<ControlledSuggest />);
    const input = container.querySelector("input")!;
    fireEvent.change(input, { target: { value: "f" } });
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const firstOption = container.querySelector('[role="option"]')!;
    expect(input.getAttribute("aria-activedescendant")).toBe(firstOption.id);
    // closing the list (Esc with the dropdown open) clears it
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
  });
});
