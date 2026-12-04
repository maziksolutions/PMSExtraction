import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services import vessel_library


class _FakeResult:
    def __init__(self, first_row=None, mappings_rows=None):
        self._first_row = first_row
        self._mappings_rows = mappings_rows or []

    def first(self):
        return self._first_row

    def mappings(self):
        m = MagicMock()
        m.all.return_value = self._mappings_rows
        return m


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
