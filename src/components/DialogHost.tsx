// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the dialog host subtree: every overlay the app opens — the merge
// cluster (similar /
// into / face-level / add-group), the annotated-export dialog, the
// shared Edit dialog, the chrome dialogs (help / settings / env / about),
// the Person-mode guard dialogs, the remove confirmation, the context
// menu and the two toasts. App stays the state owner — the props ARE the
// values and callbacks. The Edit dialog's onDone is the
// direct commit (§4.24). The contract suite (C1–C74) pins the
// surface.
import type { Dispatch, SetStateAction } from "react";
import * as api from "../api";
import type {
  Face,
  ImageRow,
  Person,
  Settings,
  Snapshot,
} from "../api";
import type { Mode } from "../sections";
import type { FaceFilter } from "../viewFilters";
import type { ImageSel } from "../imageSelect";
import {
  addTokens,
  buildStage,
  expandAddStage,
  type Prefill,
  type Stage,
  type StageScope,
} from "../stage";
import { faceMergePlan } from "../faceDrop";
import type { GroupOp } from "../groupList";
import { isKnownPersonName } from "../personNames";
import type { SuggestOption } from "./SuggestInput";
import type { MenuState } from "./ContextMenu";
import MergeSimilarDialog from "./MergeSimilarDialog";
import MergeIntoDialog from "./MergeIntoDialog";
import MergeGroupsDialog, {
  type MergeGroupPlan,
  type MergeGroupRow,
} from "./MergeGroupsDialog";
import FaceMergeDialog from "./FaceMergeDialog";
import AddGroupDialog from "./AddGroupDialog";
import AnnotatedExportDialog from "./AnnotatedExportDialog";
import EditDialog from "./EditDialog";
import HelpDialog from "./HelpDialog";
import AboutDialog from "./AboutDialog";
import SettingsPopover from "./SettingsPopover";
import EnvDialog from "./EnvDialog";
import ConfirmRemoveDialog from "./ConfirmRemoveDialog";
import ConfirmHardDeleteDialog from "./ConfirmHardDeleteDialog";
import ConfirmRestoreDialog from "./ConfirmRestoreDialog";
import ConfirmDialog from "./ConfirmDialog";
import { withoutAccepted } from "../restore";
import ConfirmRemoveImagesDialog from "./ConfirmRemoveImagesDialog";
import ReviewSwitchDialog from "./ReviewSwitchDialog";
import ContextMenu from "./ContextMenu";
import { ErrorToast, InfoToast } from "./ErrorNotice";

export interface EditState {
  defaultScope: StageScope;
  card: number[];
  group: number[];
  prefills: Record<StageScope, Prefill>;
}

interface Props {
  // the snapshot every dialog reads its persons/faces/settings from
  snap: Snapshot | null;
  // §4.28 merge triage + face-level confirm (useMergeFlow state)
  mergeOpen: boolean;
  mergeAnchor: number | null;
  mergeInto: { sourceIds: number[]; targetId?: number } | null;
  // (#540): the per-group merge confirmation — the triage route's
  // `Merge into…` step (one target per participating cluster)
  mergeGroups: MergeGroupRow[] | null;
  // (#540/v34.1): the targets of the group merges confirmed this
  // triage session — the triage list drops every cluster holding one
  mergedTargetIds: number[];
  faceMerge: { faceIds: number[]; targetId: number } | null;
  faceAddGroup: { ids: number[] } | null;
  exportImage: ImageRow | null;
  edit: EditState | null;
  // chrome + guards
  helpOpen: boolean;
  aboutOpen: boolean;
  settingsOpen: boolean;
  envOpen: boolean;
  noDb: boolean;
  // the toasts
  error: string | null;
  info: string | null;
  confirmRemove: number[] | null;
  /** #494 (§4.60): the deleted-person ids pending the hard-delete
      confirmation, plus the discarded-face count the dialog states
      (#549; null = unavailable) */
  confirmHardDelete: { ids: number[]; faceCount: number | null } | null;
  /** #495 (§4.59): the Restore scope pending the single Accepted-count confirmation */
  confirmRestore: { ids: number[]; accepted: number } | null;
  /** #495: faces the last Restore could not restore (no import-time link) */
  restoreError: number | null;
  /** #449 (§4.63): the image ids pending the Remove confirmation */
  confirmRemoveImages: number[] | null;
  /** #478 (rule 40, §4.30): the status filter the user clicked in
      Review mode that would empty the grid — pending the switch offer */
  reviewSwitchPrompt: FaceFilter | null;
  menu: MenuState | null;
  // selection context (the Edit dialog's scopes)
  sel: Set<number>;
  /** the live selection at event time (F-L4) */
  selRef: { readonly current: Set<number> };
  personId: number | null;
  /** #459: the mode the remove confirm acts in — Review arms the drain
      advance instead of dropping the anchor to the Overview */
  mode: Mode;
  /** #459 (§4.30): arm the drain advance before a removal that deletes
      the anchored person (Review only — App's resolve effect moves the
      anchor to the next pending holder in tree order) */
  armDrainAdvance: () => void;
  // derived lookups + the option lists
  personsById: Map<number, Person>;
  facesById: Map<number, Face>;
  personOptions: Person[];
  pathOptions: SuggestOption[];
  descOptions: SuggestOption[];
  // §4.28/§4.44 callbacks (the useMergeFlow members)
  saveMergeSettings: (patch: Partial<Settings>) => Promise<void>;
  openMergeGroups: (rows: MergeGroupRow[]) => void;
  applyGroupToSelection: (ids: number[], group: string) => void;
  renamePersons: (ids: number[]) => void;
  closeMergeDialog: () => void;
  confirmMerge: (target: Person) => void;
  confirmMergeGroups: (plan: MergeGroupPlan[]) => Promise<void>;
  confirmFaceMerge: () => Promise<unknown>;
  addPersonsToGroup: (ids: number[], path: string) => void;
  // the commit chain + verdicts (§4.44)
  /** the direct commit — the dialog's field stages write
      the DB, the group-list edits ride along, then the scope is
      accepted (the §4.30 advance in Review) */
  commitEdit: (stages: Stage[], acceptIds: number[], groupOps: GroupOp[]) => Promise<void>;
  doReject: (ids: number[]) => void;
  /** §4.58: the permanent discard — the Edit dialog's
      Delete runs the same command as the bar and the menus */
  doDelete: (ids: number[]) => void;
  mutate: (fn: () => Promise<unknown>, clearSel?: boolean) => Promise<boolean>;
  refresh: () => Promise<unknown>;
  closeMenu: () => void;
  // the setters (stable useState functions)
  setMergeInto: Dispatch<SetStateAction<{ sourceIds: number[]; targetId?: number } | null>>;
  setMergeGroups: Dispatch<SetStateAction<MergeGroupRow[] | null>>;
  setFaceMerge: Dispatch<SetStateAction<{ faceIds: number[]; targetId: number } | null>>;
  setFaceAddGroup: Dispatch<SetStateAction<{ ids: number[] } | null>>;
  setExportImage: Dispatch<SetStateAction<ImageRow | null>>;
  setEdit: Dispatch<SetStateAction<EditState | null>>;
  setHelpOpen: Dispatch<SetStateAction<boolean>>;
  setAboutOpen: Dispatch<SetStateAction<boolean>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setEnvOpen: Dispatch<SetStateAction<boolean>>;
  setConfirmRemove: Dispatch<SetStateAction<number[] | null>>;
  setConfirmHardDelete: Dispatch<SetStateAction<{ ids: number[]; faceCount: number | null } | null>>;
  setConfirmRestore: Dispatch<SetStateAction<{ ids: number[]; accepted: number } | null>>;
  setRestoreError: Dispatch<SetStateAction<number | null>>;
  /** #495: run a Restore scope (already confirmation-cleared) */
  runRestore: (ids: number[]) => Promise<boolean>;
  setConfirmRemoveImages: Dispatch<SetStateAction<number[] | null>>;
  setReviewSwitchPrompt: Dispatch<SetStateAction<FaceFilter | null>>;
  /** #449 (§4.63): the image-selection + full-image-view setters —
      the Remove confirm prunes the selection and closes a view that
      shows a removed image */
  setImgSel: Dispatch<SetStateAction<ImageSel>>;
  setImageId: Dispatch<SetStateAction<number | null>>;
  setSplitImageId: Dispatch<SetStateAction<number | null>>;
  setSelPersons: Dispatch<SetStateAction<Set<number>>>;
  setPersonId: Dispatch<SetStateAction<number | null>>;
  // App's switchMode (the one mode-switch route, #559) — always a
  // plain Mode value, never a functional update
  setMode: (m: Mode) => void;
  setInfo: Dispatch<SetStateAction<string | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
}

export default function DialogHost(p: Props) {
  const {
    snap, mergeOpen, mergeAnchor, mergeInto, mergeGroups, mergedTargetIds, faceMerge, faceAddGroup,
    exportImage, edit, helpOpen, aboutOpen, settingsOpen, envOpen, noDb,
    confirmRemove, confirmHardDelete, confirmRestore, restoreError, confirmRemoveImages, reviewSwitchPrompt, menu, sel,
    selRef, personId, mode, armDrainAdvance, personsById, facesById,
    personOptions, pathOptions, descOptions, error, info, saveMergeSettings,
    openMergeGroups, applyGroupToSelection, renamePersons, closeMergeDialog,
    confirmMerge, confirmMergeGroups, confirmFaceMerge, addPersonsToGroup,
    commitEdit, doReject, doDelete, mutate, refresh,
    closeMenu, setMergeInto, setMergeGroups, setFaceMerge, setFaceAddGroup, setExportImage,
    setEdit, setHelpOpen, setAboutOpen, setSettingsOpen, setEnvOpen,
    setConfirmRemove, setConfirmHardDelete, setConfirmRemoveImages, setReviewSwitchPrompt, setImgSel, setImageId,
    setConfirmRestore, setRestoreError, runRestore,
    setSplitImageId, setSelPersons,
    setPersonId, setMode, setInfo, setError,
  } = p;
  // #480 (§4.2): a scope is rejectable when ANY of its faces sits on a
  // known, named person — the backend rejects the known subset per face
  // (defence in depth for mixed scopes); the Edit dialog's ✕ greys out
  // only when NONE of the scope's faces qualifies
  const scopeRejectable = (ids: number[]): boolean =>
    ids.some((id) => {
      const f = facesById.get(id);
      const person = f?.person_id != null ? personsById.get(f.person_id) : undefined;
      return person != null && isKnownPersonName(person.name); // personless faces carry no claim either
    });
  return (
    <>
      {mergeOpen && snap && (
        <MergeSimilarDialog
          persons={personOptions}
          settings={snap.settings}
          // the anchored route — only the pane person's
          // cluster; null (the tree route) lists everything
          anchorId={mergeAnchor ?? undefined}
          mergedTargetIds={mergedTargetIds}
          onSaveSettings={saveMergeSettings}
          onMergeGroups={openMergeGroups}
          onApplyGroup={applyGroupToSelection}
          onRename={renamePersons}
          onClose={closeMergeDialog}
          escActive={mergeInto == null && mergeGroups == null && edit == null}
        />
      )}
      {/* (#540): the per-group merge confirmation — the triage route's
          `Merge into…` step; one row per participating cluster, each
          with its own cluster-scoped target */}
      {mergeGroups && snap && (
        <MergeGroupsDialog
          rows={mergeGroups}
          onConfirm={confirmMergeGroups}
          onCancel={() => setMergeGroups(null)}
        />
      )}
      {mergeInto && snap && (
        <MergeIntoDialog
          sources={mergeInto.sourceIds
            .map((id) => personsById.get(id))
            .filter((p): p is Person => !!p)}
          defaultTarget={
            mergeInto.targetId != null
              ? personsById.get(mergeInto.targetId) ?? null
              : null
          }
          persons={snap.persons}
          onConfirm={confirmMerge}
          onCancel={() => setMergeInto(null)}
        />
      )}
      {faceMerge && snap && personsById.get(faceMerge.targetId) && (
        <FaceMergeDialog
          plan={faceMergePlan(
            faceMerge.faceIds,
            faceMerge.targetId,
            snap.faces,
            snap.persons,
          )}
          sourceNames={new Map(snap.persons.map((p) => [p.id, p.name]))}
          target={personsById.get(faceMerge.targetId)!}
          onConfirm={() => void confirmFaceMerge()}
          onCancel={() => setFaceMerge(null)}
        />
      )}
      {/* §4.35 (status seats) + §4.16 (add vs replace) — the
          body stays reference-free (§4.43); #256 — the shared
          AddGroupDialog (title/body/normalization live in ONE place) */}
      {faceAddGroup && (
        <AddGroupDialog
          ids={faceAddGroup.ids}
          persons={snap?.persons ?? []}
          options={pathOptions}
          onSubmit={(ids, norm) => {
            setFaceAddGroup(null);
            if (norm && ids.length > 0) addPersonsToGroup(ids, norm);
          }}
          onCancel={() => setFaceAddGroup(null)}
        />
      )}
      {/* (rule 51): the annotated-image export — the bar's ⤓ and
          the image-area menu's entry both land here; the faces are
          EVERY face of the invoked image (#389, v26.0 §4.11: no status
          filter hides a face from the export either) */}
      {exportImage && (
        <AnnotatedExportDialog
          image={exportImage}
          faces={
            snap
              ? snap.faces.filter((f) => f.image_id === exportImage.id)
              : []
          }
          personName={(pid) =>
            pid != null ? personsById.get(pid)?.name ?? null : null}
          onClose={() => setExportImage(null)}
          onSaved={setInfo}
          onError={setError}
        />
      )}
      {edit && snap && (
        <EditDialog
          defaultScope={edit.defaultScope}
          counts={{
            card: edit.card.length,
            group: edit.group.length,
            selection: sel.size,
          }}
          prefills={edit.prefills}
          persons={personOptions}
          pathOptions={pathOptions}
          descOptions={descOptions}
          onDone={(r) => {
            const ids =
              r.scope === "card"
                ? edit.card
                : r.scope === "group"
                  ? edit.group
                  : [...selRef.current];
            // (§4.24): a field's {Enter} commits and KEEPS the
            // dialog open (the prefills rebase once the commit's deltas
            // render — commitEdit signals it); the Accept button closes
            if (!r.stay) setEdit(null);
            // (§4.24): a `|` add-mode description expands per
            // face against its COMMITTED value; faces the add leaves
            // unchanged drop out
            const st = buildStage(ids, r.values, r.touched);
            const stages =
              st?.desc != null && addTokens(st.desc).length > 0
                ? expandAddStage(st, (id) => facesById.get(id)?.description ?? "")
                : st
                  ? [st]
                  : null;
            // §4.24: direct commit — the touched fields
            // write the DB, the list edits ride along (name first,
            // memberships against the surviving person), then the
            // chosen scope is accepted (§4.30: Accept with no changes
            // STILL accepts the scope; a commit with no changed
            // field and nothing else says so — reference-free §4.43)
            if (!stages && r.groupOps.length === 0)
              setInfo("nothing to apply — change a field first");
            if (ids.length > 0)
              void commitEdit(stages ?? [], ids, r.groupOps);
          }}
          onReject={(scope) => {
            // a verdict, not a field edit — commits immediately.
            // §4.35: no *Un-reject (accept)* relabel — an
            // assignment claims (the dialog's Accept with a NAME), and
            // the button is disabled on a fully-rejected scope.
            const ids =
              scope === "card"
                ? edit.card
                : scope === "group"
                  ? edit.group
                  : [...selRef.current];
            setEdit(null);
            void doReject(ids);
          }}
          onDelete={(scope) => {
            // §4.58: the dialog's Delete is the same
            // permanent discard as the bar/menu entry points — no
            // confirmation dialog (§4.30); the dialog closes with the
            // discard and the selection clears with it (doDelete)
            const ids =
              scope === "card"
                ? edit.card
                : scope === "group"
                  ? edit.group
                  : [...selRef.current];
            setEdit(null);
            void doDelete(ids);
          }}
          rejected={{
            card:
              edit.card.length > 0 &&
              edit.card.every((id) => facesById.get(id)?.link_status === "rejected"),
            group:
              edit.group.length > 0 &&
              edit.group.every((id) => facesById.get(id)?.link_status === "rejected"),
            selection:
              sel.size > 0 &&
              [...sel].every((id) => facesById.get(id)?.link_status === "rejected"),
          }}
          rejectBlocked={{
            // #480 (§4.2): greyed when no face of the scope sits on a
            // known, named person — no identity claim to reject
            card: edit.card.length > 0 && !scopeRejectable(edit.card),
            group: edit.group.length > 0 && !scopeRejectable(edit.group),
            selection: sel.size > 0 && !scopeRejectable([...sel]),
          }}
          onCancel={() => setEdit(null)}
        />
      )}
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} onError={setError} />}
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} onError={setError} />}
      {settingsOpen && snap && (
        <SettingsPopover
          settings={snap.settings}
          onClose={() => setSettingsOpen(false)}
          onEnv={() => {
            setSettingsOpen(false);
            setEnvOpen(true);
          }}
          onSave={async (s) => {
            // #523: only close on success — a failed save keeps the
            // popover open (like EnvDialog) so the edit is not lost
            try {
              await api.setSettings(s);
            } catch (e) {
              setError(String(e));
              return;
            }
            setSettingsOpen(false);
            await refresh().catch((e) => setError(String(e)));
          }}
        />
      )}
      {envOpen && !noDb && (
        // (rule 52): the main app's entry (the first-run surface
        // renders its own above) — the save refreshes the snapshot
        <EnvDialog
          onClose={() => setEnvOpen(false)}
          onError={setError}
          onSave={async (s) => {
            await api.setSettings(s);
            await refresh();
            setInfo("environment saved — path changes take effect after a restart");
          }}
        />
      )}
      {/* #478 (rule 40, §4.30) + #558: the Review-mode switch offer —
          raised by every filter change away from New in Review mode; OK
          switches to Person mode and applies the chosen filter, cancel
          leaves Review and the filter untouched */}
      {reviewSwitchPrompt && (
        <ReviewSwitchDialog
          onConfirm={() => {
            setMode("person");
            setImageId(null);
            setSplitImageId(null);
            if (snap) void mutate(() => api.setSettings({ ...snap.settings, face_filter: reviewSwitchPrompt }));
            setReviewSwitchPrompt(null);
          }}
          onCancel={() => setReviewSwitchPrompt(null)}
        />
      )}
      {confirmRemove && (
        <ConfirmRemoveDialog
          ids={confirmRemove}
          onConfirm={async (ids) => {
            // (#459, §4.30 drain advance): in Review the removal moves
            // the anchor to the next pending holder in tree order — arm
            // FIRST (the anchor + the pre-act step list are captured),
            // then drop the anchor; App's resolve effect lands it on the
            // next survivor (no survivor: it stays dropped — the status
            // Overview, rule 57). A non-step-holder anchor never arms —
            // the plain drop stands. Outside Review the anchor drops to
            // the status Overview (rule 57).
            const dropAnchor = personId != null && ids.includes(personId);
            if (dropAnchor && mode === "review") armDrainAdvance();
            setConfirmRemove(null);
            setSelPersons((prev) => {
              const n = new Set(prev);
              for (const id of ids) n.delete(id);
              return n;
            });
            if (dropAnchor) setPersonId(null);
            // (#559): switchMode's Review entry persists the New filter
            // through mutate — runMutation is single-flight (#521), so
            // the switch must wait for the removal to land, or the
            // removal would be dropped by the in-flight guard.
            await mutate(() => api.removePersons(ids), true);
            if (dropAnchor) setMode("review");
          }}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
      {confirmHardDelete && (
        // #494 (§4.60): the hard delete runs only on confirm; the
        // purged persons leave the person selection and the anchor
        // drops when it was one of them (they are gone for good)
        <ConfirmHardDeleteDialog
          ids={confirmHardDelete.ids}
          faceCount={confirmHardDelete.faceCount}
          onConfirm={(ids) => {
            setConfirmHardDelete(null);
            setSelPersons((prev) => {
              const n = new Set(prev);
              for (const id of ids) n.delete(id);
              return n;
            });
            if (personId != null && ids.includes(personId)) setPersonId(null);
            mutate(() => api.hardDeletePersons(ids), true);
          }}
          onCancel={() => setConfirmHardDelete(null)}
        />
      )}
      {confirmRestore && (
        // #495 (§4.59): ONE confirmation for the whole scope — the
        // Accepted count asks whether they are restored too; declining
        // restores the non-accepted subset only
        <ConfirmRestoreDialog
          accepted={confirmRestore.accepted}
          total={confirmRestore.ids.length}
          onRestoreAll={() => {
            setConfirmRestore(null);
            void runRestore(confirmRestore.ids);
          }}
          onRestoreRest={() => {
            setConfirmRestore(null);
            void runRestore(withoutAccepted(confirmRestore.ids, facesById));
          }}
          onCancel={() => setConfirmRestore(null)}
        />
      )}
      {restoreError != null && (
        // #495: no silent no-op — faces without an import-time link
        // cannot be restored (the backend counted them)
        <ConfirmDialog
          title="Faces cannot be restored"
          body={`${restoreError} face${restoreError === 1 ? "" : "s"} cannot be restored — ` +
            "their import-time link is not populated in the database — please re-import."}
          confirmLabel="ok"
          onlyConfirm
          danger
          onConfirm={() => setRestoreError(null)}
          onCancel={() => setRestoreError(null)}
        />
      )}
      {confirmRemoveImages && (
        // #449 (§4.63): the Remove confirmation — the hard delete runs
        // only on confirm; the image selection is pruned, a full-image
        // view showing a removed image closes back to its surface, and
        // the toast reports the counts that left the database
        <ConfirmRemoveImagesDialog
          imageIds={confirmRemoveImages}
          snap={snap}
          onConfirm={(ids) => {
            setConfirmRemoveImages(null);
            const gone = new Set(ids);
            setImgSel((s) => ({
              sel: new Set([...s.sel].filter((id) => !gone.has(id))),
              anchor: s.anchor != null && gone.has(s.anchor) ? null : s.anchor,
            }));
            setImageId((cur) => (cur != null && gone.has(cur) ? null : cur));
            setSplitImageId((cur) => (cur != null && gone.has(cur) ? null : cur));
            // the toast counts — the faces that left the VISIBLE
            // snapshot with the images (discarded faces are invisible)
            const faces = (snap?.faces ?? []).filter(
              (f) => gone.has(f.image_id) && f.state !== "discarded",
            );
            const accepted = faces.filter((f) => f.link_status === "confirmed").length;
            mutate(() => api.removeImages(ids), true).then((ok) => {
              if (ok) {
                setInfo(
                  `removed ${ids.length} image${ids.length === 1 ? "" : "s"}, ` +
                  `${faces.length} face${faces.length === 1 ? "" : "s"}` +
                  (accepted > 0 ? ` — ${accepted} accepted` : ""),
                );
              }
            });
          }}
          onCancel={() => setConfirmRemoveImages(null)}
        />
      )}
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {error && <ErrorToast message={error} onDismiss={() => setError(null)} />}
      {info && <InfoToast message={info} />}
    </>
  );
}
