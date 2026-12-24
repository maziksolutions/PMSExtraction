"""Cross-vessel duplicate manual detection helpers."""

from __future__ import annotations

import hashlib
import re
import uuid
from dataclasses import dataclass
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ingestion import Manual
from app.models.vessel import VesselProject

_COPY_SUFFIX_RE = re.compile(r"(?:\s*(?:\(\d+\)|[-_\s]+copy(?:\s*\d+)?))+$", re.IGNORECASE)
_PAGE_MARKER_RE = re.compile(r"\[PAGE\s+(\d+)\]", re.IGNORECASE)


def normalize_manual_filename(filename: str | None) -> str:
    """Normalize a manual filename for cross-vessel comparison.

    Strips path segments, extension, trailing copy markers like ``(2)`` or
    ``- copy``, and collapses punctuation/whitespace.
    """
    raw = str(filename or "").strip()
    if not raw:
        return ""
    base = raw.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    stem = base.rsplit(".", 1)[0] if "." in base else base
    cleaned = _COPY_SUFFIX_RE.sub("", stem.strip())
    cleaned = re.sub(r"[_\-]+", " ", cleaned)
    cleaned = re.sub(r"[^a-z0-9\s]+", " ", cleaned.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def compute_manual_page_fingerprint(extracted_text: str | None, max_pages: int = 3) -> Optional[str]:
    """Compute a normalized text fingerprint from the first ``max_pages`` non-empty pages."""
    if not extracted_text:
        return None
    parts = _PAGE_MARKER_RE.split(extracted_text)
    chunks: list[str] = []
    if len(parts) > 1:
        for i in range(1, len(parts), 2):
            body = parts[i + 1] if i + 1 < len(parts) else ""
            norm = re.sub(r"\s+", " ", body).strip().lower()
            if norm:
                chunks.append(norm)
            if len(chunks) >= max_pages:
                break
    else:
        norm = re.sub(r"\s+", " ", extracted_text[:8000]).strip().lower()
        if norm:
            chunks.append(norm)

    combined = "\n".join(chunks)
    if len(combined) < 80:
        return None
    return hashlib.sha256(combined.encode("utf-8")).hexdigest()[:32]


@dataclass
class DuplicateMatch:
    manual_id: uuid.UUID
    vessel_id: uuid.UUID
    vessel_name: str
    original_filename: str
    page_count: Optional[int]
    match_type: str  # "exact_file" | "same_filename" | "similar_content"
    match_label: str
    is_same_vessel: bool


async def find_duplicate_manuals(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    current_vessel_id: uuid.UUID,
    candidates: list[dict[str, Any]],
    exclude_manual_id: Optional[uuid.UUID] = None,
    include_content_fingerprint: bool = False,
) -> list[list[DuplicateMatch]]:
    """Find cross-vessel duplicate matches for each candidate manual."""
    if not candidates:
        return []

    stmt = (
        select(
            Manual.id,
            Manual.vessel_id,
            Manual.original_filename,
            Manual.sha256_hash,
            Manual.page_count,
            VesselProject.name.label("vessel_name"),
            *([Manual.extracted_text] if include_content_fingerprint else []),
        )
        .join(VesselProject, VesselProject.id == Manual.vessel_id)
        .where(
            Manual.tenant_id == tenant_id,
            Manual.is_deleted == False,
            VesselProject.is_deleted == False,
        )
        .order_by(Manual.created_at.asc())
    )
    if exclude_manual_id is not None:
        stmt = stmt.where(Manual.id != exclude_manual_id)

    rows = (await db.execute(stmt)).all()

    by_hash: dict[str, list[Any]] = {}
    by_norm_name: dict[str, list[Any]] = {}
    by_fingerprint: dict[tuple[Optional[int], str], list[Any]] = {}

    for row in rows:
        if row.sha256_hash:
            by_hash.setdefault(row.sha256_hash.lower(), []).append(row)
        norm_name = normalize_manual_filename(row.original_filename)
        if norm_name:
            by_norm_name.setdefault(norm_name, []).append(row)
        if include_content_fingerprint and getattr(row, "extracted_text", None):
            fp = compute_manual_page_fingerprint(row.extracted_text)
            if fp:
                by_fingerprint.setdefault((row.page_count, fp), []).append(row)

    results: list[list[DuplicateMatch]] = []
    for cand in candidates:
        matches_by_id: dict[uuid.UUID, DuplicateMatch] = {}
        cand_hash = (cand.get("sha256_hash") or "").strip().lower()
        cand_name = cand.get("filename") or cand.get("original_filename") or ""
        cand_norm = normalize_manual_filename(cand_name)
        cand_page_count = cand.get("page_count")
        cand_fp = cand.get("page_fingerprint")

        def _add_match(row: Any, match_type: str, match_label: str) -> None:
            if row.id in matches_by_id:
                return
            matches_by_id[row.id] = DuplicateMatch(
                manual_id=row.id,
                vessel_id=row.vessel_id,
                vessel_name=row.vessel_name or "Unknown Vessel",
                original_filename=row.original_filename,
                page_count=row.page_count,
                match_type=match_type,
                match_label=match_label,
                is_same_vessel=(row.vessel_id == current_vessel_id),
            )

        if cand_hash and cand_hash in by_hash:
            for r in by_hash[cand_hash]:
                _add_match(r, "exact_file", "Exact File (SHA-256)")

        if cand_norm and cand_norm in by_norm_name:
            for r in by_norm_name[cand_norm]:
                _add_match(r, "same_filename", "Same Filename")

        if include_content_fingerprint and cand_fp and (cand_page_count, cand_fp) in by_fingerprint:
            for r in by_fingerprint[(cand_page_count, cand_fp)]:
                _add_match(r, "similar_content", "Matching Page Content")

        # Sort same-vessel matches first, then other vessels
        ordered = sorted(
            matches_by_id.values(),
            key=lambda m: (0 if m.is_same_vessel else 1, m.vessel_name.lower(), m.original_filename.lower()),
        )
        results.append(ordered)

    return results
