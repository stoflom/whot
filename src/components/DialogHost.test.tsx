// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #561 — removing the anchored person must never force Review mode:
// outside Review the anchor drops to the status Overview (rule 57)
// and the mode stays put; in Review the drain advance (#459) owns
// the anchor move. The unconditional setMode("review") on anchor
// removal made the face grid jump to the top of the tree from
// Person mode.
// Run: npm test (vitest run; jsdom pragma — a mounted component).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import DialogHost from "./DialogHost";
import type { Mode } from "../sections";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// every dialog but the remove confirm stays closed; the harness
// records the anchor/mode setters the confirm handler drives
function mountRemove(mode: Mode, personId: number, ids: number[]) {
  const setPersonId = vi.fn();
  const setMode = vi.fn();
  const armDrainAdvance = vi.fn();
  const mutate = vi.fn().mockResolvedValue(true);
  const props = {
    snap: null,
    mergeOpen: false,
    mergeAnchor: null,
    mergeInto: null,
    mergeGroups: null,
    mergedTargetIds: [],
    faceMerge: null,
    faceAddGroup: null,
    exportImage: null,
    edit: null,
    helpOpen: false,
    aboutOpen: false,
    settingsOpen: false,
    envOpen: false,
    noDb: false,
    confirmRemove: ids,
    confirmHardDelete: null,
    confirmRestore: null,
    restoreError: null,
    confirmRemoveImages: null,
    reviewSwitchPrompt: null,
    menu: null,
    sel: new Set<number>(),
    selRef: { current: new Set<number>() },
    personId,
    mode,
    armDrainAdvance,
    personsById: new Map(),
    facesById: new Map(),
    personOptions: [],
    pathOptions: [],
    descOptions: [],
    error: null,
    info: null,
    saveMergeSettings: vi.fn(),
    openMergeGroups: vi.fn(),
    applyGroupToSelection: vi.fn(),
    renamePersons: vi.fn(),
    closeMergeDialog: vi.fn(),
    confirmMerge: vi.fn(),
    confirmMergeGroups: vi.fn(),
    confirmFaceMerge: vi.fn(),
    addPersonsToGroup: vi.fn(),
    commitEdit: vi.fn(),
    doReject: vi.fn(),
    doDelete: vi.fn(),
    mutate,
    refresh: vi.fn(),
    closeMenu: vi.fn(),
    setMergeInto: vi.fn(),
    setMergeGroups: vi.fn(),
    setFaceMerge: vi.fn(),
    setFaceAddGroup: vi.fn(),
    setExportImage: vi.fn(),
    setEdit: vi.fn(),
    setHelpOpen: vi.fn(),
    setAboutOpen: vi.fn(),
    setSettingsOpen: vi.fn(),
    setEnvOpen: vi.fn(),
    setConfirmRemove: vi.fn(),
    setConfirmHardDelete: vi.fn(),
    setConfirmRestore: vi.fn(),
    setRestoreError: vi.fn(),
    runRestore: vi.fn(),
    setConfirmRemoveImages: vi.fn(),
    setReviewSwitchPrompt: vi.fn(),
    setImgSel: vi.fn(),
    setImageId: vi.fn(),
    setSplitImageId: vi.fn(),
    setSelPersons: vi.fn(),
    setPersonId,
    setMode,
    setInfo: vi.fn(),
    setError: vi.fn(),
  } as unknown as Parameters<typeof DialogHost>[0];
  render(<DialogHost {...props} />);
  return { setPersonId, setMode, armDrainAdvance, mutate };
}

async function confirmRemove(mutate: ReturnType<typeof vi.fn>) {
  fireEvent.click(screen.getByRole("button", { name: "remove" }));
  // the handler awaits the removal; the harness setters are no-ops,
  // so the dialog stays mounted — completion is the mutation landing
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
}

describe("DialogHost remove confirm — no forced Review mode (#561)", () => {
  it("removing the anchor from Person mode drops the anchor and keeps the mode", async () => {
    const { setPersonId, setMode, armDrainAdvance, mutate } = mountRemove("person", 7, [7]);
    await confirmRemove(mutate);
    expect(setPersonId).toHaveBeenCalledWith(null);
    expect(setMode).not.toHaveBeenCalled();
    expect(armDrainAdvance).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it("removing the anchor from Rolls mode keeps the mode too", async () => {
    const { setPersonId, setMode, armDrainAdvance, mutate } = mountRemove("rolls", 7, [7]);
    await confirmRemove(mutate);
    expect(setPersonId).toHaveBeenCalledWith(null);
    expect(setMode).not.toHaveBeenCalled();
    expect(armDrainAdvance).not.toHaveBeenCalled();
  });

  it("removing the anchor in Review arms the drain advance and does not re-switch", async () => {
    const { setPersonId, setMode, armDrainAdvance, mutate } = mountRemove("review", 7, [7]);
    await confirmRemove(mutate);
    expect(armDrainAdvance).toHaveBeenCalledTimes(1);
    expect(setPersonId).toHaveBeenCalledWith(null);
    expect(setMode).not.toHaveBeenCalled();
  });

  it("removing a non-anchor person touches neither anchor nor mode", async () => {
    const { setPersonId, setMode, armDrainAdvance, mutate } = mountRemove("person", 7, [9]);
    await confirmRemove(mutate);
    expect(setPersonId).not.toHaveBeenCalled();
    expect(setMode).not.toHaveBeenCalled();
    expect(armDrainAdvance).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
