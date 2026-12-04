import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.component import QCStatus
from app.services import vessel_library


class _FakeResult:
    def __init__(self, first_row=None, mappings_rows=None, scalar_rows=None):
        self._first_row = first_row
        self._mappings_rows = mappings_rows or []
        self._scalar_rows = scalar_rows or []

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
async def test_resolve_vessel_type_id_falls_back_when_type_has_no_library_nodes():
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
        vessel_type_name="Offshore Vessel",
    )

    assert resolved == populated_vt_id


@pytest.mark.asyncio
async def test_ensure_vessel_library_baseline_loads_even_when_manual_components_exist():
    vessel_library.invalidate_vessel_library_cache()
    tid = uuid.uuid4()
    vid = uuid.uuid4()
    populated_vt_id = str(uuid.uuid4())

    db = AsyncMock()
    # resolve_vessel_type_id -> 1st execute; active_lib_count -> 1st scalar; existing_library_count -> 2nd scalar
    db.execute.return_value = _FakeResult(first_row=(populated_vt_id,))
    db.scalar.side_effect = [950, 0]

    with patch(
        "app.services.vessel_library.load_library_components_for_vessel",
        new=AsyncMock(return_value={"added": 950, "skipped": 0, "message": None, "vessel_type_id": populated_vt_id}),
    ) as mock_load:
        res = await vessel_library.ensure_vessel_library_baseline(
            db=db,
            tenant_id=tid,
            vessel_id=vid,
            vessel_type_name="Offshore Vessel",
        )

    assert res["added"] == 950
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
        return {"added": 950, "skipped": 0, "message": None, "vessel_type_id": populated_vt_id}

    def make_db():
        db = AsyncMock()
        db.execute.return_value = _FakeResult(first_row=(populated_vt_id,))
        db.scalar.side_effect = [950, 0]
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
    assert sum(r["added"] for r in results) == 950
    assert sum(1 for r in results if r["message"] == "Baseline check throttled") == 3


@pytest.mark.asyncio
async def test_deduplicate_vessel_library_components_preserves_referenced_and_removes_duplicates():
    tid = uuid.uuid4()
    vid = uuid.uuid4()
    t0 = datetime(2026, 12, 4, 10, 0, 0, tzinfo=timezone.utc)

    id_1, id_2, id_3, id_unique = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()

    def make_comp(cid, created_at, qc=QCStatus.pending, name="10W Speaker (W.T)"):
        return SimpleNamespace(
            id=cid,
            tenant_id=tid,
            vessel_id=vid,
            group1="Navigation Emergency Equipment",
            group2="Communication Systems",
            main_machinery="Public Address System",
            component_name=name,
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
            qc_status=qc,
            created_at=created_at,
        )

    c1 = make_comp(id_1, t0)
    c2 = make_comp(id_2, t0 + timedelta(seconds=1), qc=QCStatus.accepted)
    c3 = make_comp(id_3, t0 + timedelta(seconds=2))
    c_unique = make_comp(id_unique, t0, name="Air Horn")

    db = AsyncMock()
    db.execute.side_effect = [
        _FakeResult(first_row=(2,)),  # dup_probe
        _FakeResult(scalar_rows=[c1, c2, c3, c_unique]),  # all library components
        _FakeResult(scalar_rows=[id_3]),  # Job references on id_3
        _FakeResult(scalar_rows=[id_2]),  # Spare references on id_2
        _FakeResult(),  # update Job.component_id from id_3 -> id_2
        _FakeResult(),  # bulk soft-delete id_1, id_3
    ]

    removed = await vessel_library._deduplicate_vessel_library_components_unlocked(
        db=db,
        tenant_id=tid,
        vessel_id=vid,
    )

    assert removed == 2
    assert db.execute.await_count == 6
