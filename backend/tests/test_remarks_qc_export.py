import io
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace

import openpyxl

from app.api.v1.spares import _qc_review_workbook
from app.models.component import QCStatus


def test_qc_review_workbook_includes_remarks_on_all_sheets():
    now = datetime(2026, 12, 4, 12, 0, 0, tzinfo=timezone.utc)
    manual_id = uuid.uuid4()
    comp_id = uuid.uuid4()
    manual = SimpleNamespace(
        id=manual_id,
        original_filename="test_manual.pdf",
        created_at=now,
        updated_at=now,
    )
    comp = SimpleNamespace(
        id=comp_id,
        source_manual_id=manual_id,
        page_reference=5,
        component_name="Main Air Compressor",
        main_machinery="Air Compressor",
        group1="Engine Room",
        group2="Auxiliaries",
        maker="Sperre",
        model="HV2/200",
        location="Engine Room",
        remarks="Need manual extraction for page 12",
        qc_status=QCStatus.pending,
    )
    job = SimpleNamespace(
        id=uuid.uuid4(),
        source_manual_id=manual_id,
        component_id=comp_id,
        page_reference=10,
        pdf_reference="test_manual.pdf",
        job_name="Air Compressor - Overhaul",
        job_code="401",
        frequency=4000,
        frequency_type=SimpleNamespace(value="hourly"),
        performing_rank="2nd Engineer",
        job_description="Inspect valves and rings.",
        remarks="Missing sub-steps on page 11",
        qc_status=QCStatus.pending,
        created_at=now,
    )
    spare = SimpleNamespace(
        id=uuid.uuid4(),
        source_manual_id=manual_id,
        component_id=comp_id,
        page_reference=20,
        spare_assembly="Valve Assembly",
        assembly_description="Valve Assembly",
        part_name="Suction Valve Plate",
        part_number="SV-101",
        drawing_number="DWG-1",
        drawing_position="1",
        specification="QTY: 2 PCS",
        spare_maker="Sperre",
        spare_model="HV2/200",
        is_critical=True,
        remarks="Snip diagram table on page 21",
        qc_status=QCStatus.pending,
        created_at=now,
    )

    xlsx_bytes = _qc_review_workbook(
        vessel_name="Test Vessel",
        components=[comp],
        jobs=[job],
        spares=[spare],
        component_lookup={comp_id: comp},
        manual_lookup={manual_id: manual},
        page_ref_last_updated={manual_id: now},
    )

    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes))
    expected_remarks = {
        "Components": "Need manual extraction for page 12",
        "Jobs": "Missing sub-steps on page 11",
        "Spares": "Snip diagram table on page 21",
    }

    for sheet_name, expected_remark in expected_remarks.items():
        ws = wb[sheet_name]
        headers = [ws.cell(1, c).value for c in range(1, ws.max_column + 1)]
        assert "Remarks" in headers
        assert "Reviewer QC" in headers
        assert "Reviewer Notes" in headers
        remarks_col = headers.index("Remarks") + 1
        assert ws.cell(2, remarks_col).value == expected_remark
