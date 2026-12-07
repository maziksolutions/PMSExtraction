from __future__ import annotations

import asyncio
from collections import deque
from datetime import datetime, timezone
import time
import uuid
from typing import Any, Optional

from sqlalchemy import func, insert, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.component import Component, QCStatus

_BASELINE_CHECK_TTL_SECONDS = settings.HOT_PATH_MAINTENANCE_TTL_SECONDS
_baseline_check_last_run: dict[str, float] = {}
_vessel_sync_locks: dict[str, asyncio.Lock] = {}


def _get_vessel_sync_lock(tenant_id: uuid.UUID, vessel_id: uuid.UUID) -> asyncio.Lock:
    lock_key = f"{tenant_id}:{vessel_id}"
    lock = _vessel_sync_locks.get(lock_key)
    if lock is None:
        lock = asyncio.Lock()
        _vessel_sync_locks[lock_key] = lock
    return lock


def _get_dialect_name(db: AsyncSession) -> Optional[str]:
    bind = getattr(db, "bind", None)
    if bind is None and hasattr(db, "sync_session"):
        bind = getattr(db.sync_session, "bind", None)
    dialect = getattr(bind, "dialect", None)
    name = getattr(dialect, "name", None)
    return name if isinstance(name, str) else None


async def _acquire_pg_advisory_lock(db: AsyncSession, lock_key: str) -> None:
    """Serialize vessel library sync across workers when running on PostgreSQL."""
    if _get_dialect_name(db) != "postgresql":
        return
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(CAST(:k AS text)))"), {"k": lock_key})


def _component_hierarchy_key(component: Component) -> tuple[str, str, str, str]:
    return (
        (component.group1 or "").lower().strip(),
        (component.group2 or "").lower().strip(),
        (component.main_machinery or "").lower().strip(),
        (component.component_name or "").lower().strip(),
    )


def _has_component_metadata(component: Component) -> bool:
    return any(
        bool((val or "").strip())
        for val in (
            component.maker,
            component.model,
            component.serial_number,
            component.specification,
            component.location,
            component.machinery_particulars,
            component.remarks,
            component.job_pages,
            component.spare_pages,
            component.pdf_reference,
            component.extraction_notes,
        )
    )


def _build_library_where(tenant_id: uuid.UUID, resolved_vessel_type_id: Optional[str]) -> tuple[str, dict[str, Any]]:
    lib_where = "tenant_id = :tid AND status = 'active' AND is_deleted = false"
    lib_params: dict[str, Any] = {"tid": str(tenant_id)}
    if resolved_vessel_type_id:
        lib_where += " AND vessel_type_id = :vtid"
        lib_params["vtid"] = resolved_vessel_type_id
    return lib_where, lib_params


def invalidate_vessel_library_cache(tenant_id: Optional[uuid.UUID] = None) -> None:
    if tenant_id is None:
        _baseline_check_last_run.clear()
        return
    prefix = f"{tenant_id}:"
    for key in [k for k in _baseline_check_last_run if k.startswith(prefix)]:
        _baseline_check_last_run.pop(key, None)


async def _single_populated_vessel_type(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
) -> Optional[dict[str, str]]:
    result = await db.execute(
        text(
            "SELECT vt.id, vt.name, COUNT(csl.id) AS component_count "
            "FROM vessel_types vt "
            "LEFT JOIN component_structure_library csl "
            "  ON csl.vessel_type_id = vt.id "
            " AND csl.is_deleted = false "
            " AND csl.status = 'active' "
            "WHERE vt.tenant_id = :tid AND vt.is_deleted = false "
            "GROUP BY vt.id, vt.name "
            "HAVING COUNT(csl.id) > 0 "
            "ORDER BY COUNT(csl.id) DESC, vt.name ASC"
        ),
        {"tid": str(tenant_id)},
    )
    rows = result.mappings().all()
    if len(rows) == 1:
        row = rows[0]
        return {"id": str(row["id"]), "name": str(row["name"])}
    return None


async def resolve_vessel_type_id(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    vessel_type_name: Optional[str],
) -> Optional[str]:
    """Resolve the vessel_types.id matching the specified vessel type name."""
    vessel_type_name = (vessel_type_name or "").strip()
    if not vessel_type_name:
        fallback = await _single_populated_vessel_type(db=db, tenant_id=tenant_id)
        return fallback["id"] if fallback else None

    result = await db.execute(
        text(
            "SELECT vt.id "
            "FROM vessel_types vt "
            "WHERE vt.tenant_id = :tid AND vt.is_deleted = false AND lower(vt.name) = lower(:name) "
            "ORDER BY vt.is_system DESC, vt.sort_order ASC, vt.created_at ASC "
            "LIMIT 1"
        ),
        {"tid": str(tenant_id), "name": vessel_type_name},
    )
    row = result.first()
    if row:
        return str(row[0])

    fallback = await _single_populated_vessel_type(db=db, tenant_id=tenant_id)
    return fallback["id"] if fallback else None


async def _load_library_components_unlocked(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    vessel_id: uuid.UUID,
    vessel_type_name: Optional[str] = None,
    vessel_type_id: Optional[str] = None,
    skip_deleted_library_keys: bool = False,
) -> dict[str, Any]:
    """Copy every active Library node for the specified vessel type without deduplicating across nodes."""
    resolved_vessel_type_id = vessel_type_id or await resolve_vessel_type_id(
        db=db,
        tenant_id=tenant_id,
        vessel_type_name=vessel_type_name,
    )

    lib_where, lib_params = _build_library_where(tenant_id, resolved_vessel_type_id)
    lib_result = await db.execute(
        text(
            "SELECT id, group1_name, group2_name, machinery_name, component_name, criticality "
            "FROM component_structure_library "
            f"WHERE {lib_where} "
            "ORDER BY group1_name, group2_name, machinery_name, component_name, id"
        ),
        lib_params,
    )
    lib_nodes = lib_result.mappings().all()

    if not lib_nodes:
        return {
            "added": 0,
            "skipped": 0,
            "linked": 0,
            "deduplicated": 0,
            "message": "No active library nodes found",
            "vessel_type_id": resolved_vessel_type_id,
        }

    existing_result = await db.execute(
        select(Component).where(
            Component.vessel_id == vessel_id,
            Component.tenant_id == tenant_id,
        )
    )
    all_vessel_components = existing_result.scalars().all()
    active_components = [c for c in all_vessel_components if not c.is_deleted]

    active_linked_node_ids = {
        c.library_node_id for c in active_components if c.library_node_id is not None
    }
    deleted_linked_node_ids = (
        {c.library_node_id for c in all_vessel_components if c.is_deleted and c.library_node_id is not None}
        if skip_deleted_library_keys
        else set()
    )

    # Legacy library rows seeded before library_node_id existed get paired 1:1 without dropping duplicates
    fallback_dt = datetime.max.replace(tzinfo=timezone.utc)
    legacy_candidates = sorted(
        [
            c
            for c in active_components
            if c.library_node_id is None and c.source_manual_id is None and not c.is_unmapped
        ],
        key=lambda c: (
            0 if c.qc_status != QCStatus.pending else 1,
            0 if _has_component_metadata(c) else 1,
            c.created_at or fallback_dt,
            str(c.id),
        ),
    )
    unlinked_legacy_by_key: dict[tuple[str, str, str, str], deque[Component]] = {}
    for comp in legacy_candidates:
        unlinked_legacy_by_key.setdefault(_component_hierarchy_key(comp), deque()).append(comp)

    skipped = 0
    linked = 0
    to_insert: list[dict[str, Any]] = []
    now_utc = datetime.now(timezone.utc)

    for node in lib_nodes:
        node_id = uuid.UUID(str(node["id"]))
        g1 = (node["group1_name"] or "Uncategorised").strip()
        g2 = (node["group2_name"] or "Uncategorised").strip()
        mm = (node["machinery_name"] or "Unknown").strip()
        cn = (node["component_name"] or "").strip()
        if not cn:
            skipped += 1
            continue

        if node_id in active_linked_node_ids:
            skipped += 1
            continue
        if skip_deleted_library_keys and node_id in deleted_linked_node_ids:
            skipped += 1
            continue

        key = (g1.lower(), g2.lower(), mm.lower(), cn.lower())
        legacy_queue = unlinked_legacy_by_key.get(key)
        if legacy_queue:
            legacy_comp = legacy_queue.popleft()
            legacy_comp.library_node_id = node_id
            db.add(legacy_comp)
            active_linked_node_ids.add(node_id)
            linked += 1
            skipped += 1
            continue

        node_criticality = str(node.get("criticality") or "non_critical")
        to_insert.append(
            {
                "id": uuid.uuid4(),
                "tenant_id": tenant_id,
                "vessel_id": vessel_id,
                "library_node_id": node_id,
                "group1": g1,
                "group2": g2,
                "main_machinery": mm,
                "component_name": cn,
                "is_critical": node_criticality == "critical",
                "criticality": node_criticality,
                "qc_status": QCStatus.pending,
                "is_unmapped": False,
                "confidence_score": 100,
                "is_deleted": False,
                "created_at": now_utc,
                "updated_at": now_utc,
            }
        )
        active_linked_node_ids.add(node_id)

    added = 0
    is_postgres = _get_dialect_name(db) == "postgresql"
    chunk_size = 500
    for i in range(0, len(to_insert), chunk_size):
        chunk = to_insert[i : i + chunk_size]
        if is_postgres:
            stmt = (
                pg_insert(Component)
                .values(chunk)
                .on_conflict_do_nothing(
                    index_elements=[Component.vessel_id, Component.library_node_id],
                    index_where=text("library_node_id IS NOT NULL AND is_deleted = false"),
                )
            )
            res = await db.execute(stmt)
        else:
            res = await db.execute(insert(Component), chunk)
        rc = getattr(res, "rowcount", None)
        added += int(rc) if (isinstance(rc, int) and rc >= 0) else len(chunk)

    return {
        "added": added,
        "skipped": skipped,
        "linked": linked,
        "deduplicated": 0,
        "message": None,
        "vessel_type_id": resolved_vessel_type_id,
    }


async def load_library_components_for_vessel(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    vessel_id: uuid.UUID,
    vessel_type_name: Optional[str] = None,
    vessel_type_id: Optional[str] = None,
    skip_deleted_library_keys: bool = False,
    _locked: bool = False,
) -> dict[str, Any]:
    if _locked:
        return await _load_library_components_unlocked(
            db=db,
            tenant_id=tenant_id,
            vessel_id=vessel_id,
            vessel_type_name=vessel_type_name,
            vessel_type_id=vessel_type_id,
            skip_deleted_library_keys=skip_deleted_library_keys,
        )

    lock = _get_vessel_sync_lock(tenant_id, vessel_id)
    async with lock:
        await _acquire_pg_advisory_lock(db, f"vessel_lib:{tenant_id}:{vessel_id}")
        result = await _load_library_components_unlocked(
            db=db,
            tenant_id=tenant_id,
            vessel_id=vessel_id,
            vessel_type_name=vessel_type_name,
            vessel_type_id=vessel_type_id,
            skip_deleted_library_keys=skip_deleted_library_keys,
        )
        cache_key = f"{tenant_id}:{vessel_id}:{(vessel_type_name or '').strip().lower()}"
        _baseline_check_last_run[cache_key] = time.time()
        return result


async def ensure_vessel_library_baseline(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    vessel_id: uuid.UUID,
    vessel_type_name: Optional[str],
) -> dict[str, Any]:
    cache_key = f"{tenant_id}:{vessel_id}:{(vessel_type_name or '').strip().lower()}"
    if time.time() - _baseline_check_last_run.get(cache_key, 0.0) < _BASELINE_CHECK_TTL_SECONDS:
        return {"added": 0, "skipped": 0, "linked": 0, "deduplicated": 0, "message": "Baseline check throttled"}

    lock = _get_vessel_sync_lock(tenant_id, vessel_id)
    async with lock:
        now = time.time()
        if now - _baseline_check_last_run.get(cache_key, 0.0) < _BASELINE_CHECK_TTL_SECONDS:
            return {"added": 0, "skipped": 0, "linked": 0, "deduplicated": 0, "message": "Baseline check throttled"}

        await _acquire_pg_advisory_lock(db, f"vessel_lib:{tenant_id}:{vessel_id}")

        resolved_vessel_type_id = await resolve_vessel_type_id(
            db=db,
            tenant_id=tenant_id,
            vessel_type_name=vessel_type_name,
        )
        lib_where, lib_params = _build_library_where(tenant_id, resolved_vessel_type_id)
        active_lib_count = await db.scalar(
            text(f"SELECT COUNT(*) FROM component_structure_library WHERE {lib_where}"),
            lib_params,
        )
        if not active_lib_count:
            _baseline_check_last_run[cache_key] = time.time()
            return {"added": 0, "skipped": 0, "linked": 0, "deduplicated": 0, "message": "No active library nodes found"}

        # Track only rows 1:1 linked via library_node_id so every library node gets seeded once
        accounted_library_count = await db.scalar(
            select(func.count(func.distinct(Component.library_node_id)))
            .select_from(Component)
            .where(
                Component.vessel_id == vessel_id,
                Component.tenant_id == tenant_id,
                Component.library_node_id.is_not(None),
            )
        )
        if int(accounted_library_count or 0) >= int(active_lib_count):
            _baseline_check_last_run[cache_key] = time.time()
            return {"added": 0, "skipped": 0, "linked": 0, "deduplicated": 0, "message": "Baseline already loaded"}

        result = await load_library_components_for_vessel(
            db=db,
            tenant_id=tenant_id,
            vessel_id=vessel_id,
            vessel_type_name=vessel_type_name,
            vessel_type_id=resolved_vessel_type_id,
            skip_deleted_library_keys=True,
            _locked=True,
        )
        if result.get("added") or result.get("linked"):
            await db.commit()
        _baseline_check_last_run[cache_key] = time.time()
        return result
