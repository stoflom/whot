# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

import re
import sqlite3
from collections import defaultdict
from pathlib import Path

import pyexiv2
from PIL import Image as PILImage, ImageOps

XMP_SKELETON = """<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://w3.org">
    <rdf:Description rdf:about=""
      xmlns:dc="http://purl.org"
      xmlns:lr="http://adobe.com"
      xmlns:mwg-rs="http://metadataworkinggroup.com"
      xmlns:stArea="http://adobe.com"
      xmlns:stDim="http://adobe.com">
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>"""


def get_oriented_dimensions(image_path: Path) -> tuple[int, int]:
    """Read image width and height after applying EXIF orientation."""
    with PILImage.open(image_path) as im:
        im_oriented = ImageOps.exif_transpose(im)
        return im_oriented.width, im_oriented.height


def insightface_bbox_to_mwg_rs(
    x1: float, y1: float, x2: float, y2: float, img_w: int, img_h: int
) -> dict[str, float]:
    """Convert InsightFace [x1, y1, x2, y2] pixel box to normalized center mwg-rs coordinates."""
    x1, y1 = max(0.0, float(x1)), max(0.0, float(y1))
    x2, y2 = min(float(img_w), float(x2)), min(float(img_h), float(y2))

    return {
        "x": ((x1 + x2) / 2.0) / img_w,
        "y": ((y1 + y2) / 2.0) / img_h,
        "w": (x2 - x1) / img_w,
        "h": (y2 - y1) / img_h,
    }


def get_existing_list(xmp_data: dict, key: str) -> list[str]:
    """Safely extract an XMP bag/seq value as a Python list of strings."""
    val = xmp_data.get(key)
    if val is None:
        return []
    if isinstance(val, list):
        return [str(v) for v in val]
    return [str(val)]


def ensure_xmp_exists(xmp_path: Path) -> None:
    """Create a valid minimal XMP file if one does not already exist."""
    if not xmp_path.exists():
        xmp_path.write_text(XMP_SKELETON, encoding="utf-8")


def resolve_sidecar_path(image_path: Path, keep_image_ext: bool = False) -> Path:
    """
    Returns IMG_0001.xmp (Lightroom / commercial standard) by default,
    or IMG_0001.JPG.xmp if keep_image_ext=True (digiKam / darktable default).
    """
    if keep_image_ext:
        return image_path.with_name(f"{image_path.name}.xmp")
    return image_path.with_suffix(".xmp")


def write_faces_to_xmp(
    xmp_path: Path,
    img_w: int,
    img_h: int,
    faces: list[dict],
    tag_prefix: str = "People",
) -> bool:
    """Appends missing face rectangles and keyword tags to an XMP sidecar. Returns True if modified."""
    ensure_xmp_exists(xmp_path)

    with pyexiv2.Image(str(xmp_path)) as img:
        existing_xmp = img.read_xmp()
        updates = {}

        # 1. Inspect existing RegionList entries
        existing_region_names = set()
        max_region_idx = 0

        for key, value in existing_xmp.items():
            name_match = re.match(
                r"^Xmp\.mwg-rs\.Regions/mwg-rs:RegionList\[(\d+)\]/mwg-rs:Name$", key
            )
            if name_match:
                idx = int(name_match.group(1))
                max_region_idx = max(max_region_idx, idx)
                existing_region_names.add(str(value).strip())
            else:
                idx_match = re.match(r"^Xmp\.mwg-rs\.Regions/mwg-rs:RegionList\[(\d+)\]", key)
                if idx_match:
                    max_region_idx = max(max_region_idx, int(idx_match.group(1)))

        # 2. Initialize mwg-rs structs & AppliedToDimensions if missing
        has_regions_struct = any(k.startswith("Xmp.mwg-rs.Regions") for k in existing_xmp)
        has_dimensions = "Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions/stDim:w" in existing_xmp

        if faces and not has_regions_struct:
            updates["Xmp.mwg-rs.Regions"] = "type=Struct"
            updates["Xmp.mwg-rs.Regions/mwg-rs:RegionList"] = "type=Bag"

        if faces and not has_dimensions:
            updates["Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions"] = "type=Struct"
            updates["Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions/stDim:w"] = str(img_w)
            updates["Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions/stDim:h"] = str(img_h)
            updates["Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions/stDim:unit"] = "pixel"

        # 3. Append missing face regions
        next_idx = max_region_idx + 1
        for face in faces:
            name = face["name"].strip()
            if name in existing_region_names:
                continue

            prefix = f"Xmp.mwg-rs.Regions/mwg-rs:RegionList[{next_idx}]"
            updates[prefix] = "type=Struct"
            updates[f"{prefix}/mwg-rs:Name"] = name
            updates[f"{prefix}/mwg-rs:Type"] = "Face"
            updates[f"{prefix}/mwg-rs:Area"] = "type=Struct"
            updates[f"{prefix}/mwg-rs:Area/stArea:x"] = f"{face['x']:.6f}"
            updates[f"{prefix}/mwg-rs:Area/stArea:y"] = f"{face['y']:.6f}"
            updates[f"{prefix}/mwg-rs:Area/stArea:w"] = f"{face['w']:.6f}"
            updates[f"{prefix}/mwg-rs:Area/stArea:h"] = f"{face['h']:.6f}"
            updates[f"{prefix}/mwg-rs:Area/stArea:unit"] = "normalized"

            existing_region_names.add(name)
            next_idx += 1

        # 4. Merge dc:subject and lr:hierarchicalSubject tags
        dc_subjects = get_existing_list(existing_xmp, "Xmp.dc.subject")
        lr_subjects = get_existing_list(existing_xmp, "Xmp.lr.hierarchicalSubject")

        dc_updated = False
        lr_updated = False

        if faces and tag_prefix and tag_prefix not in dc_subjects:
            dc_subjects.append(tag_prefix)
            dc_updated = True

        for face in faces:
            name = face["name"].strip()
            hierarchical_tag = f"{tag_prefix}|{name}" if tag_prefix else name

            if name not in dc_subjects:
                dc_subjects.append(name)
                dc_updated = True

            if hierarchical_tag not in lr_subjects:
                lr_subjects.append(hierarchical_tag)
                lr_updated = True

        if dc_updated:
            updates["Xmp.dc.subject"] = dc_subjects
        if lr_updated:
            updates["Xmp.lr.hierarchicalSubject"] = lr_subjects

        if updates:
            img.modify_xmp(updates)
            return True
        return False


def export_db_to_xmp(
    db_path: str | Path,
    tag_prefix: str = "People",
    keep_image_ext: bool = False,
) -> None:
    """
    Reads identified faces from SQLite and exports them to XMP sidecars.
    Adjust the SQL query below to match your table and column names.
    """
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    # Adapt this query to match your SQLite schema:
    query = """
        SELECT
            i.file_path,
            i.width,
            i.height,
            f.person_name,
            f.x1,
            f.y1,
            f.x2,
            f.y2
        FROM faces f
        JOIN images i ON f.image_id = i.id
        WHERE f.person_name IS NOT NULL
          AND TRIM(f.person_name) != ''
          AND LOWER(TRIM(f.person_name)) != 'unknown'
        ORDER BY i.file_path
    """

    rows = conn.execute(query).fetchall()
    conn.close()

    # Group faces by image path
    grouped: dict[str, dict] = defaultdict(lambda: {"width": None, "height": None, "faces": []})
    for row in rows:
        fp = row["file_path"]
        grouped[fp]["width"] = row["width"]
        grouped[fp]["height"] = row["height"]
        grouped[fp]["faces"].append(
            {
                "name": row["person_name"],
                "x1": row["x1"],
                "y1": row["y1"],
                "x2": row["x2"],
                "y2": row["y2"],
            }
        )

    updated_count = 0
    skipped_count = 0

    for file_path_str, data in grouped.items():
        image_path = Path(file_path_str)
        if not image_path.exists():
            print(f"[SKIP] Source image missing: {image_path}")
            skipped_count += 1
            continue

        # Use stored inference dimensions if present, otherwise read EXIF-oriented dimensions
        img_w, img_h = data["width"], data["height"]
        if not img_w or not img_h:
            try:
                img_w, img_h = get_oriented_dimensions(image_path)
            except Exception as e:
                print(f"[ERROR] Could not read dimensions for {image_path}: {e}")
                skipped_count += 1
                continue

        normalized_faces = [
            {
                "name": f["name"],
                **insightface_bbox_to_mwg_rs(f["x1"], f["y1"], f["x2"], f["y2"], img_w, img_h),
            }
            for f in data["faces"]
        ]

        xmp_path = resolve_sidecar_path(image_path, keep_image_ext=keep_image_ext)
        changed = write_faces_to_xmp(
            xmp_path=xmp_path,
            img_w=img_w,
            img_h=img_h,
            faces=normalized_faces,
            tag_prefix=tag_prefix,
        )

        if changed:
            updated_count += 1
            print(f"[OK] Exported {len(normalized_faces)} face(s) -> {xmp_path.name}")

    print(f"\nDone. Updated {updated_count} XMP files ({skipped_count} skipped).")


if __name__ == "__main__":
    export_db_to_xmp(
        db_path="faces.db",
        tag_prefix="People",
        keep_image_ext=False,  # False = IMG_0001.xmp | True = IMG_0001.JPG.xmp
    )
