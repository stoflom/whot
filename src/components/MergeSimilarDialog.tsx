// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { Person, Settings } from "../api";
import { aliasesToText, clusterPersons, textToAliases, type MergeCluster } from "../nameCluster";
import { realGroups } from "../groupList";
import PathTypeahead, { useGroupPathOptions } from "./PathTypeahead";
import ContextMenu, { type MenuState } from "./ContextMenu";
import Dialog from "./Dialog";
import type { MergeGroupRow } from "./MergeGroupsDialog";

// gui-design §4.28 — the Merge Similar Persons triage view:
// clusters of near-identical names with per-pair link evidence, the
// per-group merge (#540 — MergeGroupsDialog: one target per
// participating cluster, merges never cross clusters), bulk group and
// rename over a multi-selection. viewport-capped (the list scrolls,
// the action row stays visible), cluster-header select-all, and per-row
// context menus with the finalise actions. Detection itself runs pure
// in App (nameCluster).

interface Props {
  persons: Person[];
  settings: Settings;
  /** anchor the triage to ONE person (the detail-panel
      route) — only that person's cluster is listed; omitted (the
      tree-header route) lists every cluster */
  anchorId?: number;
  /** (#540/v34.1): the targets of the group merges confirmed this
      triage session — every cluster holding one of them is a
      processed group (and its residue) and leaves the list */
  mergedTargetIds?: number[];
  /** persist a partial settings change (whotrc.json) */
  onSaveSettings: (patch: Partial<Settings>) => void;
  /** open the per-group merge confirmation (#540) — one row per
      participating cluster, each with its own cluster-scoped target */
  onMergeGroups: (rows: MergeGroupRow[]) => void;
  /** apply one group path to the selected persons (§4.16, reversible) */
  onApplyGroup: (ids: number[], group: string) => void;
  /** rename-merge the selection via the Edit dialog (§4.1) */
  onRename: (ids: number[]) => void;
  onClose: () => void;
  /** false while another dialog owns Esc (stacked Edit dialog) */
  escActive: boolean;
}

const KIND_LABEL: Record<string, string> = {
  fold: "case",
  seq: "seq-suffix",
  alias: "alias",
  edit: "edit",
};

export default function MergeSimilarDialog({
  persons,
  settings,
  anchorId,
  mergedTargetIds = [],
  onSaveSettings,
  onMergeGroups,
  onApplyGroup,
  onRename,
  onClose,
  escActive,
}: Props) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [dist, setDist] = useState(settings.merge_name_distance);
  const [aliasText, setAliasText] = useState(aliasesToText(settings.merge_suffix_aliases));
  const [group, setGroup] = useState("");
  // per-row / per-cluster context menu with the finalise actions
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = () => setMenu(null);
  const openMenu = (e: ReactMouseEvent, groups: MenuState["groups"]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, groups });
  };
  const pathOptions = useGroupPathOptions(persons);
  const byId = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);
  // detection is pure and cheap, but only runs while this dialog is open;
  // the anchored route keeps only the anchor's own cluster
  // (clusters are disjoint — at most one matches); processed groups
  // (#540/v34.1) — every cluster holding a confirmed merge target —
  // leave the list (the tick-prune effect below then drops their ticks)
  const clusters = useMemo(() => {
    const all = clusterPersons(persons, {
      distance: settings.merge_name_distance,
      suffixAliases: settings.merge_suffix_aliases,
    });
    const merged = new Set(mergedTargetIds);
    return all.filter(
      (c) =>
        (anchorId == null || c.members.some((m) => m.id === anchorId)) &&
        !c.members.some((m) => merged.has(m.id)),
    );
  }, [persons, settings.merge_name_distance, settings.merge_suffix_aliases, anchorId, mergedTargetIds]);
  const anchor = anchorId != null ? byId.get(anchorId) : undefined;

  // close on Esc while no other dialog is stacked above us — and while
  // the context menu is closed (the menu owns Esc first)
  useEffect(() => {
    if (!escActive || menu != null) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [escActive, menu, onClose]);

  // (#540): prune the ticks to the CURRENT clusters — a distance/alias
  // change re-clusters, and a tick that no longer belongs to a listed
  // cluster must never ride along as an unrelated source (#540)
  const clusterIds = useMemo(
    () => new Set(clusters.flatMap((c) => c.members.map((m) => m.id))),
    [clusters],
  );
  useEffect(() => {
    setSel((prev) => {
      const next = new Set([...prev].filter((id) => clusterIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [clusterIds]);

  const toggle = (id: number) =>
    setSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleCluster = (c: MergeCluster) =>
    setSel((prev) => {
      const next = new Set(prev);
      const all = c.members.every((m) => next.has(m.id));
      for (const m of c.members) {
        if (all) next.delete(m.id);
        else next.add(m.id);
      }
      return next;
    });

  const selected = clusters.flatMap((c) => c.members).filter((m) => sel.has(m.id));
  const faceCount = selected.reduce((a, p) => a + p.counts.total, 0);
  // (#540): a cluster takes part in the merge with ≥2 ticked members
  // (a single tick has nothing to move into); ticks may span clusters —
  // each takes part on its OWN, with its own target
  const participating = clusters
    .map((c) => ({ cluster: c, ticked: c.members.filter((m) => sel.has(m.id)) }))
    .filter((t) => t.ticked.length >= 2);

  const saveDistance = (v: number) => {
    setDist(v);
    onSaveSettings({ merge_name_distance: v });
  };
  const saveAliases = () => {
    const parsed = textToAliases(aliasText);
    setAliasText(aliasesToText(parsed)); // normalise the text field
    onSaveSettings({ merge_suffix_aliases: parsed });
  };

  const evidenceFor = (m: Person, c: MergeCluster) =>
    c.edges
      .filter((e) => e.a === m.id || e.b === m.id)
      .map((e) => {
        const other = byId.get(e.a === m.id ? e.b : e.a);
        const kind = e.kind === "edit" ? `edit${e.distance}` : KIND_LABEL[e.kind] ?? e.kind;
        return {
          key: `${e.a}-${e.b}`,
          text: `↔ ${other?.name ?? "?"} · ${kind}`,
          title: `${other?.name ?? "?"} — ${kind === "case" ? "differs only in case/whitespace" : kind === "seq-suffix" ? "differs only by a ' N' seq suffix" : kind === "alias" ? "differs only by a generational suffix" : `Damerau-Levenshtein distance ${e.distance}`}`,
        };
      });

  return (
    <Dialog
      label={anchor ? `Similar to “${anchor.name}”` : "Merge Similar Persons"}
      onBackdrop={onClose}
    >
      <div className="dialog merge-dialog">
        <h3>{anchor ? `Similar to “${anchor.name}”` : "Merge Similar Persons"}</h3>
        {anchor ? (
          <p className="dim">
            Persons whose names sit within <b>Damerau-Levenshtein ≤ {dist}</b> of this one
            (case, seq suffixes and transpositions count as one edit), single-linkage — a
            chain can reach beyond a direct match. Tick who to combine — each ticked group
            merges into <b>its own target person</b> (a member of the group), chosen in the
            next step — a merge never crosses clusters; merging is confirmed and has no undo.
          </p>
        ) : (
          <p className="dim">
            Names within <b>Damerau-Levenshtein ≤ {dist}</b> (case, seq suffixes and transpositions
            count as one edit), single-linkage. Check the evidence, then tick, <b>in each
            cluster</b>, the persons that are the same person — ticks may span clusters, but a
            merge <b>never crosses clusters</b>: every cluster with ≥2 ticked members is merged
            on its own, into its own target you pick in the next step — merging is confirmed and
            has no undo.
          </p>
        )}

        <div className="merge-opts">
          {/* the similarity knobs — distance persists in whotrc;
              the titles stay reference-free (§4.43) */}
          <label title="Max edit distance (1–3); persisted in whotrc.json">
            distance
            <select value={dist} onChange={(e) => saveDistance(Number(e.target.value))}>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </label>
          <label
            className="merge-aliases"
            title="Generational-suffix equivalence groups, off when empty — e.g. J,Jr,Junior means the Jr/Junior suffix is ignored before comparing"
          >
            suffix aliases
            <input
              value={aliasText}
              placeholder="J,Jr,Junior; S,Sr,Senior"
              onChange={(e) => setAliasText(e.target.value)}
              onBlur={saveAliases}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") saveAliases();
              }}
            />
          </label>
        </div>

        {clusters.length === 0 ? (
          <p className="dim">
            {anchor
              ? `No names similar to “${anchor.name}” under the current rule.`
              : "No similar names found under the current rule."}
          </p>
        ) : (
          // the list scrolls; the title/intro above and the action
          // row below stay visible (viewport-capped dialog)
          <div className="merge-list">
          {clusters.map((c) => {
            const allSel = c.members.every((m) => sel.has(m.id));
            const memberIds = c.members.map((m) => m.id);
            return (
              <div className="merge-cluster" key={c.key}>
                {/* a cluster-header click toggles all its members*/}
                <div
                  className="merge-cluster-head"
                  onClick={() => toggleCluster(c)}
                  title={`click: ${allSel ? "deselect" : "select"} all ${c.members.length} member(s)`}
                  onContextMenu={(e) =>
                    openMenu(e, [
                      {
                        title: `Cluster “${c.label}” (${c.members.length} person(s))`,
                        items: [
                          {
                            label: `Merge all ${c.members.length} into…`,
                            onClick: () => {
                              closeMenu();
                              // (#540): the whole cluster as ONE group row —
                              // the target is a member of the cluster
                              onMergeGroups([
                                {
                                  key: c.key,
                                  label: c.label,
                                  sources: c.members,
                                  candidates: c.members,
                                },
                              ]);
                            },
                            disabled: c.members.every((m) => m.counts.total === 0),
                            danger: true,
                          },
                          {
                            label: "Rename all…",
                            onClick: () => {
                              closeMenu();
                              onRename(memberIds);
                            },
                          },
                          {
                            label: "Apply group to all…",
                            hint: group || "(ungrouped)",
                            onClick: () => {
                              closeMenu();
                              onApplyGroup(memberIds, group);
                              setGroup("");
                            },
                          },
                        ],
                      },
                    ])
                  }
                >
                  <input
                    type="checkbox"
                    checked={allSel}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleCluster(c)}
                    title={`select all ${c.members.length} member(s)`}
                  />
                  <b>{c.label}</b>
                  <span className="dim">
                    {c.members.length} person(s) · {c.members.reduce((a, m) => a + m.counts.total, 0)} faces
                  </span>
                </div>
                {c.members.map((m) => (
                  // (#540): a plain row with an explicit checkbox — never
                  // a label-wrapped checkbox (label activation on a
                  // right-button press is engine-dependent, and a
                  // right-click that toggled a tick was reported); the
                  // row click toggles on the PRIMARY button only, a
                  // right-click opens the menu without toggling
                  <div
                    className="merge-member"
                    key={m.id}
                    onClick={(e) => {
                      if (e.button !== 0) return;
                      toggle(m.id);
                    }}
                    // per-member finalise actions without knowing
                    // the selection-first flow
                    onContextMenu={(e) =>
                      openMenu(e, [
                        {
                          title: m.name,
                          items: [
                            {
                              label: "Merge into…",
                              onClick: () => {
                                closeMenu();
                                // (#540): the row's person as ONE group —
                                // the target is another member of the
                                // cluster (never a dissimilar name)
                                onMergeGroups([
                                  {
                                    key: c.key,
                                    label: c.label,
                                    sources: [m],
                                    candidates: c.members.filter((x) => x.id !== m.id),
                                  },
                                ]);
                              },
                              disabled: m.counts.total === 0,
                              danger: true,
                            },
                            {
                              label: "Rename…",
                              onClick: () => {
                                closeMenu();
                                onRename([m.id]);
                              },
                            },
                            {
                              label: "Apply group…",
                              hint: group || "(ungrouped)",
                              onClick: () => {
                                closeMenu();
                                onApplyGroup([m.id], group);
                                setGroup("");
                              },
                            },
                          ],
                        },
                      ])
                    }
                  >
                    <input
                      type="checkbox"
                      checked={sel.has(m.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggle(m.id)}
                    />
                    <span className="merge-name">{m.name}</span>
                    {m.state === "imported" && (
                      <span className="pill merge-prov" title="created by a harvest import run">
                        imported
                      </span>
                    )}
                    <span
                      className="merge-counts dim"
                      title="total · provisional · confirmed · rejected"
                    >
                      {m.counts.total}f {m.counts.provisional}p {m.counts.confirmed}c{" "}
                      {m.counts.rejected}r
                    </span>
                    {/* (§4.35 display rule): the REAL groups only —
                        a status seat is never shown as a real group */}
                    <span className="merge-groups dim" title="group path(s)">
                      {realGroups(m.groups).join(", ") || "(no group)"}
                    </span>
                    <span className="merge-when dim" title="created (UTC)">
                      {m.created_at}
                    </span>
                    <span className="merge-evidence">
                      {evidenceFor(m, c).map((ev) => (
                        <span className="ev-chip" key={ev.key} title={ev.title}>
                          {ev.text}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
          </div>
        )}

        <div className="merge-foot">
          <span className="dim">
            {sel.size === 0
              ? "select persons first (tick rows, a cluster header, or right-click one)"
              : `${sel.size} person(s) · ${faceCount} face(s) · ${participating.length} group(s) ready to merge`}
          </span>
          <span className="merge-spacer" />
          {/* §4.16 (apply/replace group), §4.1 (rename-merge), §4.28
              (merge into one target) — the titles stay reference-free
              (§4.43) */}
          <PathTypeahead
            className="input-group"
            value={group}
            onChange={setGroup}
            options={pathOptions}
            placeholder="group path (empty = ungrouped)"
            title="Apply one group path to every selected person — reversible, faces untouched"
            onSubmit={() => {
              if (sel.size > 0) {
                onApplyGroup([...sel], group);
                setGroup("");
              }
            }}
          />
          <button
            disabled={sel.size === 0}
            onClick={() => {
              onApplyGroup([...sel], group);
              setGroup("");
            }}
            title="Replace the group path of every selected person — reversible"
          >
            apply group
          </button>
          <button
            disabled={sel.size === 0}
            onClick={() => onRename([...sel])}
            title="Rename/merge all selected persons to one name — opens the Edit dialog with their faces"
          >
            rename to…
          </button>
          <button
            className="bad"
            disabled={participating.length === 0}
            onClick={() =>
              onMergeGroups(
                participating.map(({ cluster, ticked }) => ({
                  key: cluster.key,
                  label: cluster.label,
                  sources: ticked,
                  candidates: ticked,
                })),
              )
            }
            title="Merge each ticked group into its OWN target person (picked in the confirmation) — a merge never crosses clusters; no undo"
          >
            Merge into…
          </button>
          {/* the dismiss was Esc/overlay-click only — invisible*/}
          {/* §4.61: the cancel is the ⊘ glyph, tooltip-named*/}
          <button
            className="secondary cancel"
            onClick={() => onClose()}
            title="cancel — close without doing anything (same as Esc)"
            aria-label="cancel"
          >
            ⊘
          </button>
        </div>
      </div>
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
    </Dialog>
  );
}
