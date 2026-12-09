// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #398 (v27.0, §4.24) — the edit dialog's {Enter} is ACCEPT-BUT-STAY-
// OPEN: a field's Enter commits exactly like the Accept button but
// keeps the dialog mounted and re-bases the prefills on the committed
// state (the power-user loop — commit the current card/scope, keep
// editing without reopening). The Accept button still closes; Enter
// with a highlighted suggestion still PICKS it (the typeahead owns the
// key while the list is navigated).
// Run: npm test (vitest run; jsdom pragma — a mounted component)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import EditDialog, { type EditResult } from "./EditDialog";
import type { Prefill } from "../stage";
import type { Person } from "../api";

afterEach(cleanup);

const ALICE: Person = {
  id: 7,
  name: "Alice",
  state: "ok",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "2026-01-01T00:00:00",
  groups: ["family"],
  counts: { total: 1, provisional: 1, confirmed: 0, rejected: 0 },
};

const prefill = (over: Partial<Prefill> = {}): Prefill =>
  ({ name: "", group: "", desc: "", note: "", ...over }) as Prefill;

const renderDialog = (
  onDone: (r: EditResult) => void,
  prefills: Record<string, Prefill>,
  persons: Person[] = [ALICE]
) =>
  render(
    <EditDialog
      defaultScope="selection"
      counts={{ card: 0, group: 0, selection: 2 }}
      rejected={{ card: false, group: false, selection: false }}
      prefills={prefills as never}
      persons={persons}
      pathOptions={[]}
      descOptions={[]}
      onDone={onDone}
      onReject={() => {}}
      onDelete={() => {}}
      onCancel={() => {}}
    />
  );

/** the Name field — the first labelled input of the dialog */
const nameInput = (): HTMLInputElement =>
  document.querySelectorAll(".edit-dialog label input")[0] as HTMLInputElement;

// §4.61 (#412): the Accept button is icon-only (✓), tooltip-named
const acceptBtn = (): HTMLElement =>
  [...document.querySelectorAll(".edit-dialog .dialog-actions button")].find(
    (x) =>
      x.textContent === "✓" ||
      (x.getAttribute("title") ?? "").startsWith("Accept —")
  ) as HTMLElement;

describe("Edit dialog: {Enter} = Accept but stay open (#398, §4.24)", () => {
  it("a field's Enter commits with stay=true — the dialog stays mounted", () => {
    const onDone = vi.fn();
    renderDialog(onDone, { selection: prefill() });
    fireEvent.change(nameInput(), { target: { value: "Bob" } });
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    expect(onDone).toHaveBeenCalledTimes(1);
    const r = onDone.mock.calls[0][0] as EditResult;
    expect(r.stay).toBe(true);
    expect(r.values.name).toBe("Bob");
    expect(r.touched.name).toBe(true);
    // the dialog is STILL there — Enter never closes it
    expect(document.querySelector(".edit-dialog")).toBeTruthy();
  });

  it("the Accept button commits with stay=false (it still closes)", () => {
    const onDone = vi.fn();
    renderDialog(onDone, { selection: prefill() });
    fireEvent.change(nameInput(), { target: { value: "Bob" } });
    fireEvent.click(acceptBtn());
    expect(onDone).toHaveBeenCalledTimes(1);
    expect((onDone.mock.calls[0][0] as EditResult).stay).toBe(false);
  });

  it("the desc field's Enter commits with stay=true too", () => {
    const onDone = vi.fn();
    renderDialog(onDone, { selection: prefill() });
    const desc = document.querySelector(".input-desc") as HTMLInputElement;
    fireEvent.change(desc, { target: { value: "beard" } });
    fireEvent.keyDown(desc, { key: "Enter" });
    expect(onDone).toHaveBeenCalledTimes(1);
    const r = onDone.mock.calls[0][0] as EditResult;
    expect(r.stay).toBe(true);
    expect(r.values.desc).toBe("beard");
  });

  it("a stay commit re-bases the fields on the refreshed prefills", () => {
    // the app re-bases edit.prefills after the commit lands (#398's
    // rebase tick) — with the touched flags reset by the stay commit,
    // the dialog's #197 re-base flows the committed values into every
    // field: the next Enter edits from the fresh state
    const onDone = vi.fn();
    const view = renderDialog(onDone, { selection: prefill({ name: "Alice" }) });
    expect(nameInput().value).toBe("Alice"); // the prefill
    fireEvent.change(nameInput(), { target: { value: "Bob" } });
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    expect(onDone).toHaveBeenCalledTimes(1);
    // the commit assigned "Bob" — App refreshes the prefills on it
    view.rerender(
      <EditDialog
        defaultScope="selection"
        counts={{ card: 0, group: 0, selection: 2 }}
        rejected={{ card: false, group: false, selection: false }}
        prefills={{ selection: prefill({ name: "Bob", group: "family" }) } as never}
        persons={[ALICE]}
        pathOptions={[]}
        descOptions={[]}
        onDone={onDone}
        onReject={() => {}}
        onDelete={() => {}}
        onCancel={() => {}}
      />
    );
    // the field re-based on the committed prefill (touched was reset)
    expect(nameInput().value).toBe("Bob");
  });

  it("Enter with a highlighted suggestion still PICKS it — no commit", () => {
    const onDone = vi.fn();
    renderDialog(onDone, { selection: prefill() });
    fireEvent.change(nameInput(), { target: { value: "Ali" } });
    fireEvent.keyDown(nameInput(), { key: "ArrowDown" }); // open the list
    fireEvent.keyDown(nameInput(), { key: "Enter" }); // pick Alice
    expect(onDone).not.toHaveBeenCalled();
    expect(nameInput().value).toBe("Alice");
  });
});