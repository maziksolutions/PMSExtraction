import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services.manual_deduplication import (
    compute_manual_page_fingerprint,
    find_duplicate_manuals,
    normalize_manual_filename,
)


def test_normalize_manual_filename_handles_copy_suffixes_and_separators():
    assert normalize_manual_filename("02_WATER_PUMP (2).pdf") == "02 water pump"
    assert normalize_manual_filename("02-WATER-PUMP.pdf") == "02 water pump"
    assert normalize_manual_filename("02 WATER PUMP - Copy.pdf") == "02 water pump"


def test_compute_manual_page_fingerprint_normalizes_first_pages():
    t1 = "[PAGE 1]\nMain Engine Maintenance Manual\nSection 1 Safety and Inspection\nCheck oil pressure daily.\n[PAGE 2]\nTorque specs 120 Nm."
    t2 = "[PAGE 1]\nMain Engine   Maintenance Manual\n\nSection 1   Safety and Inspection\nCheck oil pressure daily.\n[PAGE 2]\nTorque specs 120 Nm."
    fp1 = compute_manual_page_fingerprint(t1)
    fp2 = compute_manual_page_fingerprint(t2)
    assert fp1 is not None
    assert fp1 == fp2


@pytest.mark.asyncio
async def test_find_duplicate_manuals_across_vessels():
    tenant_id = uuid.uuid4()
    vessel_a = uuid.uuid4()
    vessel_b = uuid.uuid4()
    m1_id = uuid.uuid4()
    m2_id = uuid.uuid4()

    page_text = (
        "[PAGE 1]\n"
        "Instruction Manual for Auxiliary Water Pump Model WP-200.\n"
        "Inspect mechanical seal and impeller clearance every 4000 running hours."
    )
    fp = compute_manual_page_fingerprint(page_text)

    existing_rows = [
        SimpleNamespace(
            id=m1_id,
            vessel_id=vessel_a,
            original_filename="04_INSTRUCTION MANUAL_WATER PUMP_12146.pdf",
            sha256_hash="abc123",
            page_count=42,
            vessel_name="UVO Spirit",
            extracted_text=page_text,
        ),
        SimpleNamespace(
            id=m2_id,
            vessel_id=vessel_a,
            original_filename="Different_Name_Manual.pdf",
            sha256_hash="def456",
            page_count=42,
            vessel_name="UVO Spirit",
            extracted_text=page_text,
        ),
    ]

    db = AsyncMock()

    class MockResult:
        def __init__(self, rows):
            self._rows = rows
        def all(self):
            return self._rows

    db.execute.return_value = MockResult(existing_rows)

    results = await find_duplicate_manuals(
        db=db,
        tenant_id=tenant_id,
        current_vessel_id=vessel_b,
        candidates=[
            {"filename": "04_INSTRUCTION MANUAL_WATER PUMP_12146 (2).pdf"},
            {"filename": "Completely_Renamed.pdf", "sha256_hash": "def456"},
            {"filename": "Another_Name.pdf", "page_count": 42, "page_fingerprint": fp},
            {"filename": "Brand_New_Manual.pdf", "sha256_hash": "zzz999", "page_count": 10},
        ],
        include_content_fingerprint=True,
    )

    assert len(results) == 4
    # 1. Normalized filename match across vessels
    assert len(results[0]) == 1
    assert results[0][0].match_type == "same_filename"
    assert results[0][0].vessel_name == "UVO Spirit"
    assert results[0][0].is_same_vessel is False

    # 2. SHA-256 match even with different filename
    assert any(m.match_type == "exact_file" and m.manual_id == m2_id for m in results[1])

    # 3. Page count + page content fingerprint match
    assert any(m.match_type == "similar_content" for m in results[2])

    # 4. Unique manual has 0 matches
    assert results[3] == []
