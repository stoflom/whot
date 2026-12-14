// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #449 (gui-design §4.63) — the Remove confirmation: the exact counts
// the hard delete will take, with the ACCEPTED faces called out
// explicitly (they are removed too — "as if never imported"). The
// image FILES on disk are never touched. Copy is product language
// (rule 43); the action stays in DialogHost/App.

import type { Snapshot } from "../api";
import ConfirmDialog from "./ConfirmDialog";

export default function ConfirmRemoveImagesDialog({
  imageIds,
  snap,
  onConfirm,
  onCancel,
}: {
  imageIds: number[];
  snap: Snapshot | null;
  onConfirm: (ids: number[]) => void;
  onCancel: () => void;
}) {
  const gone = new Set(imageIds);
  // the faces that leave the VISIBLE snapshot with the images —
  // discarded faces are already invisible and count nothing
  const faces = (snap?.faces ?? []).filter(
    (f) => gone.has(f.image_id) && f.state !== "discarded",
  );
  const accepted = faces.filter((f) => f.link_status === "confirmed").length;
  const many = imageIds.length > 1;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    <ConfirmDialog
      title={many ? `Remove ${plural(imageIds.length, "image")}` : "Remove image"}
      body={
        `${plural(faces.length, "face")} leave${faces.length === 1 ? "s" : ""} the ` +
        `database with ${many ? "these images" : "this image"} — as if ` +
        `${many ? "they were" : "it was"} never imported` +
        (accepted > 0
          ? `, including ${plural(accepted, "accepted face")}`
          : "") +
        `. The image files on disk are not touched. This cannot be undone.`
      }
      confirmLabel="remove"
      danger
      onConfirm={() => onConfirm(imageIds)}
      onCancel={onCancel}
    />
  );
}