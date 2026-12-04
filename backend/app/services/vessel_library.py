from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import time
import uuid
from typing import Any, Optional

from sqlalchemy import func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.component import Component, QCStatus
from app.models.job import Job
from app.models.spare import Spare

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


async def _acquire_pg_advisory_lock(db: AsyncSession, lock_key: str) -> None:
    """Serialize vessel library sync across workers when running on PostgreSQL."""
    bind = getattr(db, "bind", None)
    if bind is None and hasattr(db, "sync_session"):
        bind = getattr(db.sync_session, "bind", None)
    dialect = getattr(bind, "dialect", None)
    if getattr(dialect, "name", None) != "postgresql":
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


async def _deduplicate_vessel_library_components_unlocked(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    vessel_id: uuid.UUID,
) -> int:
    """Soft-delete duplicate library-seeded components while preserving linked/reviewed survivors."""
    dup_probe = await db.execute(
        select(func.count())
        .select_from(Component)
        .where(
            Component.tenant_id == tenant_id,
            Component.vessel_id == vessel_id,
            Component.is_deleted == False,
            Component.is_unmapped == False,
            Component.source_manual_id.is_(None),
        )
        .group_by(
            func.lower(func.trim(Component.group1)),
            func.lower(func.trim(Component.group2)),
            func.lower(func.trim(Component.main_machinery)),
            func.lower(func.trim(Component.component_name)),
        )
        .having(func.count() > 1)
        .limit(1)
    )
    if dup_probe.first() is None:
        return 0

    rows_result = await db.execute(
        select(Component).where(
            Component.tenant_id == tenant_id,
            Component.vessel_id == vessel_id,
            Component.is_deleted == False,
            Component.is_unmapped == False,
            Component.source_manual_id.is_(None),
        )
    )
    library_components = rows_result.scalars().all()
    groups: dict[tuple[str, str, str, str], list[Component]] = {}
    for comp in library_components:
        groups.setdefault(_component_hierarchy_key(comp), []).append(comp)

    dup_groups = [group for group in groups.values() if len(group) > 1]
    if not dup_groups:
        return 0

    candidate_ids = [comp.id for group in dup_groups for comp in group]
    job_ref_ids: set[uuid.UUID] = set()
    spare_ref_ids: set[uuid.UUID] = set()
    chunk_size = 500
    for i in range(0, len(candidate_ids), chunk_size):
        chunk = candidate_ids[i : i + chunk_size]
        job_res = await db.execute(
            select(Job.component_id).where(
                Job.tenant_id == tenant_id,
                Job.vessel_id == vessel_id,
                Job.is_deleted == False,
                Job.component_id.in_(chunk),
            )
        )
        job_ref_ids.update(cid for cid in job_res.scalars().all() if cid is not None)

        spare_res = await db.execute(
            select(Spare.component_id).where(
                Spare.tenant_id == tenant_id,
                Spare.vessel_id == vessel_id,
                Spare.is_deleted == False,
                Spare.component_id.in_(chunk),
            )
        )
        spare_ref_ids.update(cid for cid in spare_res.scalars().all() if cid is not None)

    referenced_ids = job_ref_ids | spare_ref_ids
    fallback_dt = datetime.max.replace(tzinfo=timezone.utc)
    redundant_ids: list[uuid.UUID] = []

    for group in dup_groups:
        ranked = sorted(
            group,
            key=lambda c: (
                0 if c.id in referenced_ids else 1,
                0 if c.qc_status != QCStatus.pending else 1,
                0 if _has_component_metadata(c) else 1,
                c.created_at or fallback_dt,
                str(c.id),
            ),
        )
        survivor = ranked[0]
        to_remove = ranked[1:]
        remove_ids = [c.id for c in to_remove]
        redundant_ids.extend(remove_ids)

        repoint_job_ids = [cid for cid in remove_ids if cid in job_ref_ids]
        if repoint_job_ids:
            await db.execute(
                update(Job)
                .where(
                    Job.tenant_id == tenant_id,
                    Job.vessel_id == vessel_id,
                    Job.component_id.in_(repoint_job_ids),
                )
                .values(component_id=survivor.id)
            )

        repoint_spare_ids = [cid for cid in remove_ids if cid in spare_ref_ids]
        if repoint_spare_ids:
            await db.execute(
                update(Spare)
                .where(
                    Spare.tenant_id == tenant_id,
                    Spare.vessel_id == vessel_id,
                    Spare.component_id.in_(repoint_spare_ids),
                )
                .values(component_id=survivor.id)
            )

    if not redundant_ids:
        return 0

    now_utc = datetime.now(timezone.utc)
    for i in range(0, len(redundant_ids), chunk_size):
        chunk = redundant_ids[i : i + chunk_size]
        await db.execute(
            update(Component)
            .where(
                Component.tenant_id == tenant_id,
                Component.vessel_id == vessel_id,
                Component.id.in_(chunk),
            )
            .values(is_deleted=True, updated_at=now_utc)
        )

    return len(redundant_ids)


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
    vessel_type_name = (vessel_type_name or "").strip()
    if not vessel_type_name:
        fallback = await _single_populated_vessel_type(db=db, tenant_id=tenant_id)
        return fallback["id"] if fallback else None

    result = await db.execute(
        text(
            "SELECT vt.id "
            "FROM vessel_types vt "
            "WHERE vt.tenant_id = :tid AND vt.is_deleted = false AND lower(vt.name) = lower(:name) "
            "  AND EXISTS ("
            "    SELECT 1 FROM component_structure_library csl "
            "    WHERE csl.vessel_type_id = vt.id AND csl.is_deleted = false AND csl.status = 'active'"
            "  ) "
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
    resolved_vessel_type_id = vessel_type_id or await resolve_vessel_type_id(
        db=db,
        tenant_id=tenant_id,
        vessel_type_name=vessel_type_name,
    )

    lib_where = "tenant_id = :tid AND status = 'active' AND is_deleted = false"
    lib_params: dict[str, Any] = {"tid": str(tenant_id)}
    if resolved_vessel_type_id:
        lib_where += " AND (vessel_type_id = :vtid OR vessel_type_id IS NULL)"
        lib_params["vtid"] = resolved_vessel_type_id

    lib_result = await db.execute(
        text(
            "SELECT group1_name, group2_name, machinery_name, component_name, criticality "
            "FROM component_structure_library "
            f"WHERE {lib_where} "
            "ORDER BY group1_name, group2_name, machinery_name, component_name"
        ),
        lib_params,
    )
    lib_nodes = lib_result.mappings().all()

    if not lib_nodes:
        return {
            "added": 0,
            "skipped": 0,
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
    existing_components = [c for c in all_vessel_components if not c.is_deleted]
    deleted_library_keys = {
        _component_hierarchy_key(component)
        for component in all_vessel_components
        if component.is_deleted and component.source_manual_id is None
    } if skip_deleted_library_keys else set()
    mapped_keys = {
        _component_hierarchy_key(component)
        for component in existing_components
        if not component.is_unmapped
    }
    unmapped_by_key: dict[tuple[str, str, str, str], Component] = {}
    for component in existing_components:
        if not component.is_unmapped:
            continue
        unmapped_by_key.setdefault(_component_hierarchy_key(component), component)

    added = 0
    skipped = 0
    for node in lib_nodes:
        g1 = (node["group1_name"] or "Uncategorised").strip()
        g2 = (node["group2_name"] or "Uncategorised").strip()
        mm = (node["machinery_name"] or "Unknown").strip()
        cn = (node["component_name"] or "").strip()
        if not cn:
            skipped += 1
            continue

        key = (g1.lower(), g2.lower(), mm.lower(), cn.lower())
        if key in mapped_keys or key in deleted_library_keys:
            skipped += 1
            continue

        existing_unmapped = unmapped_by_key.get(key)
        if existing_unmapped:
            existing_unmapped.is_unmapped = False
            existing_unmapped.qc_status = QCStatus.pending
            if not existing_unmapped.confidence_score:
                existing_unmapped.confidence_score = 100
            db.add(existing_unmapped)
            mapped_keys.add(key)
            added += 1
            continue

        node_criticality = str(node.get("criticality") or "non_critical")
        await db.execute(
            text(
                "INSERT INTO components "
                "(id, tenant_id, vessel_id, group1, group2, main_machinery, component_name, "
                "is_critical, criticality, qc_status, is_unmapped, confidence_score, is_deleted, "
                "created_at, updated_at) "
                "VALUES (:id, :tid, :vid, :g1, :g2, :mm, :cn, "
                "false, :crit, 'pending', false, 100, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
            ),
            {
                "id": str(uuid.uuid4()),
                "tid": str(tenant_id),
                "vid": str(vessel_id),
                "g1": g1,
                "g2": g2,
                "mm": mm,
                "cn": cn,
                "crit": node_criticality,
            },
        )
        mapped_keys.add(key)
        added += 1

    return {
        "added": added,
        "skipped": skipped,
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
        deduplicated = await _deduplicate_vessel_library_components_unlocked(
            db=db,
            tenant_id=tenant_id,
            vessel_id=vessel_id,
        )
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
        return {**result, "deduplicated": deduplicated}


async def ensure_vessel_library_baseline(
    *,
    db: AsyncSession,
    tenant_id: uuid.UUID,
    vessel_id: uuid.UUID,
    vessel_type_name: Optional[str],
) -> dict[str, Any]:
    cache_key = f"{tenant_id}:{vessel_id}:{(vessel_type_name or '').strip().lower()}"
    if time.time() - _baseline_check_last_run.get(cache_key, 0.0) < _BASELINE_CHECK_TTL_SECONDS:
        return {"added": 0, "skipped": 0, "deduplicated": 0, "message": "Baseline check throttled"}

    lock = _get_vessel_sync_lock(tenant_id, vessel_id)
    async with lock:
        now = time.time()
        if now - _baseline_check_last_run.get(cache_key, 0.0) < _BASELINE_CHECK_TTL_SECONDS:
            return {"added": 0, "skipped": 0, "deduplicated": 0, "message": "Baseline check throttled"}

        await _acquire_pg_advisory_lock(db, f"vessel_lib:{tenant_id}:{vessel_id}")

        resolved_vessel_type_id = await resolve_vessel_type_id(
            db=db,
            tenant_id=tenant_id,
            vessel_type_name=vessel_type_name,
        )
        lib_where = "tenant_id = :tid AND status = 'active' AND is_deleted = false"
        lib_params: dict[str, Any] = {"tid": str(tenant_id)}
        if resolved_vessel_type_id:
            lib_where += " AND (vessel_type_id = :vtid OR vessel_type_id IS NULL)"
            lib_params["vtid"] = resolved_vessel_type_id

        active_lib_count = await db.scalar(
            text(f"SELECT COUNT(*) FROM component_structure_library WHERE {lib_where}"),
            lib_params,
        )
        if not active_lib_count:
            _baseline_check_last_run[cache_key] = time.time()
            return {"added": 0, "skipped": 0, "deduplicated": 0, "message": "No active library nodes found"}

        # Check only active library-seeded components (source_manual_id IS NULL)
        existing_library_count = await db.scalar(
            select(func.count())
            .select_from(Component)
            .where(
                Component.vessel_id == vessel_id,
                Component.tenant_id == tenant_id,
                Component.source_manual_id.is_(None),
                Component.is_unmapped == False,
                Component.is_deleted == False,
            )
        )
        existing_count = int(existing_library_count or 0)
        deduplicated = 0
        if existing_count > 1:
            deduplicated = await _deduplicate_vessel_library_components_unlocked(
                db=db,
                tenant_id=tenant_id,
                vessel_id=vessel_id,
            )
            existing_count -= deduplicated

        if existing_count >= int(active_lib_count):
            if deduplicated:
                await db.commit()
            _baseline_check_last_run[cache_key] = time.time()
            return {"added": 0, "skipped": 0, "deduplicated": deduplicated, "message": "Baseline already loaded"}

        result = await load_library_components_for_vessel(
            db=db,
            tenant_id=tenant_id,
            vessel_id=vessel_id,
            vessel_type_name=vessel_type_name,
            vessel_type_id=resolved_vessel_type_id,
            skip_deleted_library_keys=True,
            _locked=True,
        )
        if deduplicated or result.get("added"):
            await db.commit()
        _baseline_check_last_run[cache_key] = time.time()
        return {**result, "deduplicated": deduplicated}
