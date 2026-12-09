from __future__ import annotations

import re
import uuid
from typing import Any, Sequence

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.component import Component


def _normalize(value: str | None) -> str:
    return re.sub(r"\s+", " ", (value or "").strip().lower())


async def load_component_code_rows(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    vessel_type: str | None,
) -> list[dict[str, Any]]:
    """Load active component_structure_library rows for a tenant/vessel_type."""
    params = {"tid": str(tenant_id), "vessel_type": vessel_type}
    query = text(
        "SELECT csl.id, csl.group1_name, csl.group2_name, "
        "csl.machinery_name, csl.component_code, csl.component_name "
        "FROM component_structure_library csl "
        "LEFT JOIN vessel_types vt ON vt.id = csl.vessel_type_id "
        "WHERE csl.tenant_id = :tid AND csl.is_deleted = false "
        "AND (csl.status = 'active' OR csl.status IS NULL) "
        "AND (vt.name = :vessel_type OR csl.vessel_type_id IS NULL) "
        "ORDER BY csl.group1_name, csl.group2_name, csl.machinery_name, csl.component_name"
    )
    result = await db.execute(query, params)
    rows = [dict(row) for row in result.mappings().all()]
    if rows:
        return rows

    fallback = await db.execute(
        text(
            "SELECT id, group1_name, group2_name, machinery_name, "
            "component_code, component_name "
            "FROM component_structure_library "
            "WHERE tenant_id = :tid AND is_deleted = false "
            "AND (status = 'active' OR status IS NULL)"
        ),
        {"tid": str(tenant_id)},
    )
    return [dict(row) for row in fallback.mappings().all()]


def resolve_component_code_map(
    components: Sequence[Component],
    rows: Sequence[dict[str, Any]],
) -> dict[uuid.UUID, str | None]:
    """Map each Component.id to its Ship Component Code from library rows."""
    if not components or not rows:
        return {}

    by_id: dict[str, str | None] = {}
    by_full_key: dict[tuple[str, str, str, str], str | None] = {}
    by_name: dict[str, str | None] = {}

    for row in rows:
        code = (row.get("component_code") or "").strip() or None
        if not code:
            continue
        row_id = row.get("id")
        if row_id is not None:
            by_id[str(row_id)] = code
        full_key = (
            _normalize(row.get("group1_name")),
            _normalize(row.get("group2_name")),
            _normalize(row.get("machinery_name")),
            _normalize(row.get("component_name")),
        )
        by_full_key.setdefault(full_key, code)
        name_key = _normalize(row.get("component_name"))
        if name_key:
            by_name.setdefault(name_key, code)

    resolved: dict[uuid.UUID, str | None] = {}
    for comp in components:
        lib_id = getattr(comp, "library_node_id", None)
        if lib_id is not None and str(lib_id) in by_id:
            resolved[comp.id] = by_id[str(lib_id)]
            continue
        comp_full_key = (
            _normalize(comp.group1),
            _normalize(comp.group2),
            _normalize(comp.main_machinery),
            _normalize(comp.component_name),
        )
        if comp_full_key in by_full_key:
            resolved[comp.id] = by_full_key[comp_full_key]
            continue
        comp_name_key = _normalize(comp.component_name)
        resolved[comp.id] = by_name.get(comp_name_key)

    return resolved


async def get_component_code_map(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    vessel_type: str | None,
    components: Sequence[Component],
) -> dict[uuid.UUID, str | None]:
    """Convenience helper to load library rows and resolve codes for components."""
    if not components:
        return {}
    try:
        rows = await load_component_code_rows(
            db,
            tenant_id=tenant_id,
            vessel_type=vessel_type,
        )
    except Exception:
        return {}
    return resolve_component_code_map(components, rows)
