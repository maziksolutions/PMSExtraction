import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.component import QCStatus
from app.services import vessel_library


class _FakeResult:
    def __init__(self, first_row=None, mappings_rows=None, scalar_rows=None, rowcount=None):
        self._first_row = first_row
        self._mappings_rows = mappings_rows or []
        self._scalar_rows = scalar_rows or []
        self.rowcount = rowcount

    def first(self):
        return self._first_row

    def mappings(self):
        m = MagicMock()
        m.all.return_value = self._mappings_rows
        return m

    def scalars(self):
        s = MagicMock()
        s.all.return_value = self._scalar_rows
        return s


@pytest.mark.asyncio
async def test_resolve_vessel_type_id_uses_specified_type_directly():
    tid = uuid.uuid4()
    offshore_vt_id = str(uuid.uuid4())
    db = AsyncMock()
    db.execute.return_value = _FakeResult(first_row=(offshore_vt_id,))

    resolved = await vessel_library.resolve_vessel_type_id(
        db=db,
        tenant_id=tid,
        vessel_type_name="Offshore Vessel",
    )

    assert resolved == offshore_vt_id
    db.execute.assert_awaited_once()


@pytest.mark.asyncio
async def test_resolve_vessel_type_id_falls_back_when_type_not_found():
    tid = uuid.uuid4()
    populated_vt_id = str(uuid.uuid4())
    db = AsyncMock()
    db.execute.side_effect = [
        _FakeResult(first_row=None),
        _FakeResult(mappings_rows=[{"id": populated_vt_id, "name": "Oil/Chemical Tanker", "component_count": 950}]),
    ]

    resolved = await vessel_library.resolve_vessel_type_id(
        db=db,
        tenant_id=tid,
        vessel_type_name="Unknown Ship Type",
    )

    assert resolved == populated_vt_id


@pytest.mark.asyncio
async def test_ensure_vessel_library_baseline_loads_even_when_manual_components_exist():
    vessel_library.invalidate_vessel_library_cache()
    tid = uuid.uuid4()
    vid = uuid.uuid4()
    populated_vt_id = str(uuid.uuid4())

    db = AsyncMock()
    db.execute.return_value = _FakeResult(first_row=(populated_vt_id,))
    db.scalar.side_effect = [3168, 0]

    with patch(
        "app.services.vessel_library.load_library_components_for_vessel",
        new=AsyncMock(return_value={"added": 3168, "skipped": 0, "linked": 0, "deduplicated": 0, "message": None, "vessel_type_id": populated_vt_id}),
    ) as mock_load:
        res = await vessel_library.ensure_vessel_library_baseline(
            db=db,
            tenant_id=tid,
            vessel_id=vid,
            vessel_type_name="Offshore Vessel",
        )

    assert res["added"] == 3168
    mock_load.assert_awaited_once()
    db.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_ensure_vessel_library_baseline_concurrent_calls_do_not_duplicate():
    vessel_library.invalidate_vessel_library_cache()
    tid = uuid.uuid4()
    vid = uuid.uuid4()
    populated_vt_id = str(uuid.uuid4())
    call_count = 0

    async def slow_load(**kwargs):
        nonlocal call_count
        call_count += 1
        await asyncio.sleep(0.02)
        return {"added": 3168, "skipped": 0, "linked": 0, "deduplicated": 0, "message": None, "vessel_type_id": populated_vt_id}

    def make_db():
        db = AsyncMock()
        db.execute.return_value = _FakeResult(first_row=(populated_vt_id,))
        db.scalar.side_effect = [3168, 0]
        return db

    with patch("app.services.vessel_library.load_library_components_for_vessel", side_effect=slow_load):
        results = await asyncio.gather(
            *[
                vessel_library.ensure_vessel_library_baseline(
                    db=make_db(),
                    tenant_id=tid,
                    vessel_id=vid,
                    vessel_type_name="Offshore Vessel",
                )
                for _ in range(4)
            ]
        )

    assert call_count == 1
    assert sum(r["added"] for r in results) == 3168
    assert sum(1 for r in results if r["message"] == "Baseline check throttled") == 3


@pytest.mark.asyncio
async def test_load_library_components_keeps_all_duplicate_names_without_deduplication():
    tid = uuid.uuid4()
    vid = uuid.uuid4()
    vt_id = str(uuid.uuid4())
    node_1, node_2, node_3 = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()

    lib_rows = [
        {
            "id": str(nid),
            "group1_name": "Safety",
            "group2_name": "FFA",
            "machinery_name": "FFA",
            "component_name": "Fire Extinguisher",
            "criticality": "non_critical",
        }
        for nid in (node_1, node_2, node_3)
    ]

    legacy_unlinked = SimpleNamespace(
        id=uuid.uuid4(),
        tenant_id=tid,
        vessel_id=vid,
        library_node_id=None,
        source_manual_id=None,
        group1="Safety",
        group2="FFA",
        main_machinery="FFA",
        component_name="Fire Extinguisher",
        maker=None,
        model=None,
        serial_number=None,
        specification=None,
        location=None,
        machinery_particulars=None,
        remarks=None,
        job_pages=None,
        spare_pages=None,
        pdf_reference=None,
        extraction_notes=None,
        qc_status=QCStatus.pending,
        is_unmapped=False,
        is_deleted=False,
        created_at=datetime(2026, 12, 4, 10, 0, 0, tzinfo=timezone.utc),
    )

    manual_same_name = SimpleNamespace(
        id=uuid.uuid4(),
        tenant_id=tid,
        vessel_id=vid,
        library_node_id=None,
        source_manual_id=uuid.uuid4(),
        group1="Safety",
        group2="FFA",
        main_machinery="FFA",
        component_name="Fire Extinguisher",
        is_unmapped=False,
        is_deleted=False,
    )

    db = AsyncMock()
    db.bind = None
    db.sync_session = None
    db.add = MagicMock()
    db.execute.side_effect = [
        _FakeResult(mappings_rows=lib_rows),
        _FakeResult(scalar_rows=[legacy_unlinked, manual_same_name]),
        _FakeResult(rowcount=2),
    ]

    res = await vessel_library.load_library_components_for_vessel(
        db=db,
        tenant_id=tid,
        vessel_id=vid,
        vessel_type_id=vt_id,
    )

    assert legacy_unlinked.library_node_id == node_1
    assert res["linked"] == 1
    assert res["skipped"] == 1
    assert res["added"] == 2
    assert res["deduplicated"] == 0
