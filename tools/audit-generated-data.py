#!/usr/bin/env python3
"""Fail fast on broken catalog or pinned-audio metadata."""

from __future__ import annotations

import json
from pathlib import Path


FAMILIARITY_THRESHOLDS = {
    "plant": (1000, 250, 50),
    "bird": (250, 50, 10),
    "insect": (1000, 250, 75),
}


def generated_json(path: Path, prefix: str, line: int) -> dict | list:
    source = path.read_text(encoding="utf-8").splitlines()[line]
    if not source.startswith(prefix) or not source.endswith(");"):
        raise AssertionError(f"unexpected generated format: {path}")
    return json.loads(source[len(prefix):-2])


def audit_catalog(root: Path) -> dict:
    items = generated_json(root / "catalog.js", "const GENERATED_SPECIES=Object.freeze(", 2)
    ids = [item["id"] for item in items]
    assert len(items) >= 7_500, f"catalog too small: {len(items)}"
    assert len(ids) == len(set(ids)), "duplicate catalog ids"
    assert all(item.get("description") and item.get("descriptionSource") for item in items), "missing descriptions"
    assert all(item.get("metadataStatus") in {"article", "basis"} for item in items), "invalid metadata status"
    assert all(item["group"] == "animal" for item in items if item.get("bird")), "plant marked as bird"
    assert not any(item.get("bird") and item["latin"] == "Prunella vulgaris" for item in items), "Braunelle plant in bird pool"
    assert all(bool(item.get("nameSource")) != bool(item.get("scientificOnly")) for item in items), "name source mismatch"
    assert all(item["german"] == item["latin"] for item in items if item["scientificOnly"]), "false German name"
    sample = next(item for item in items if item["latin"] == "Acantholyda posticalis")
    assert sample["german"] == "Große Kiefern-Gespinstblattwespe", sample["german"]
    assert sample["metadataStatus"] == "article", sample["metadataStatus"]
    tier_counts = {tier: 0 for tier in range(2, 6)}
    for item in items:
        group = "plant" if item["group"] == "plant" else "bird" if item.get("bird") else "insect"
        familiar, observed, extended = FAMILIARITY_THRESHOLDS[group]
        count = item["observationsDE"]
        tier = 2 if count >= familiar else 3 if count >= observed else 4 if count >= extended else 5
        for maximum in range(tier, 6):
            tier_counts[maximum] += 1
    assert 600 <= tier_counts[2] <= 800, tier_counts
    assert tier_counts[2] < tier_counts[3] < tier_counts[4] < tier_counts[5] == len(items), tier_counts
    return {
        "species": len(items),
        "germanNames": sum(not item["scientificOnly"] for item in items),
        "scientificOnly": sum(item["scientificOnly"] for item in items),
        "articleDescriptions": sum(item["metadataStatus"] == "article" for item in items),
        "basisDescriptions": sum(item["metadataStatus"] == "basis" for item in items),
        "plants": sum(item["group"] == "plant" for item in items),
        "birds": sum(item.get("bird", False) for item in items),
        "insects": sum(item.get("insect", False) for item in items),
        "familiarityTiersGenerated": tier_counts,
    }


def audit_audio(root: Path) -> dict:
    sounds = generated_json(root / "bird-audio.js", "const PRECOMPUTED_BIRD_SOUNDS=Object.freeze(", 1)
    recordings = [recording for rows in sounds.values() for recording in rows]
    assert sounds, "empty bird audio catalog"
    assert all((root / recording["spectrogramUrl"]).exists() for recording in recordings), "missing spectrum file"
    assert all("ND" not in recording["license"] for recording in recordings), "no-derivatives license included"
    assert len({recording["url"] for recording in recordings}) == len(recordings), "duplicate recordings"
    return {"speciesWithSpectrum": len(sounds), "spectrograms": len(recordings)}


if __name__ == "__main__":
    project_root = Path(__file__).resolve().parent.parent
    print(json.dumps({"catalog": audit_catalog(project_root), "audio": audit_audio(project_root)},
                     ensure_ascii=False, indent=2))
