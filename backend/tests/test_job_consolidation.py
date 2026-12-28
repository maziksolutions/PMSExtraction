import uuid
from types import SimpleNamespace

from app.services.extractor import _filter_text_to_pages, _jobs_are_mergeable


def test_jobs_are_mergeable_for_short_intervals_one_month_or_less():
    manual_id = uuid.uuid4()
    comp_id = uuid.uuid4()

    # <= 1 month (monthly=1, weekly=1, daily=1, hourly=100) -> merge distinct tasks
    m1_a = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=1,
        frequency_type="monthly",
        job_name="Check oil level",
        page_reference=12,
    )
    m1_b = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=1,
        frequency_type="monthly",
        job_name="Clean suction filter",
        page_reference=15,
    )
    # > 1 month (3 months, 500 hours) -> keep separate unless names are near-duplicates
    m3_a = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=3,
        frequency_type="monthly",
        job_name="Inspect impeller",
        page_reference=15,
    )
    m3_b = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=3,
        frequency_type="monthly",
        job_name="Test pressure relief valve",
        page_reference=16,
    )
    h500_a = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=500,
        frequency_type="hourly",
        job_name="Change lube oil",
        page_reference=12,
    )
    h500_b = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=500,
        frequency_type="hourly",
        job_name="Clean strainer",
        page_reference=13,
    )

    assert _jobs_are_mergeable(m1_a, m1_b) is True
    assert _jobs_are_mergeable(m3_a, m3_b) is False
    assert _jobs_are_mergeable(h500_a, h500_b) is False
    assert _jobs_are_mergeable(m1_a, m3_a) is False

    # Unmapped jobs (component_id=None) in the same manual with <= 1 month frequency also merge
    j_unmapped_a = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=None,
        frequency=1,
        frequency_type="weekly",
        job_name="Check air dryer filter",
        page_reference=13,
    )
    j_unmapped_b = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=None,
        frequency=1,
        frequency_type="weekly",
        job_name="Clean drain trap",
        page_reference=31,
    )
    assert _jobs_are_mergeable(j_unmapped_a, j_unmapped_b) is True


def test_filter_text_to_pages_without_context_excludes_unmarked_pages():
    text = "[PAGE 10]\nUnmarked context page\n[PAGE 11]\nMarked job page\n[PAGE 12]\nAnother unmarked page"
    filtered = _filter_text_to_pages(text, [11], include_context=False)
    assert "[PAGE 11]" in filtered
    assert "Marked job page" in filtered
    assert "[PAGE 10]" not in filtered
    assert "[CONTEXT PAGE 10]" not in filtered
    assert "[PAGE 12]" not in filtered


def test_dedupe_records_preserves_same_job_name_with_different_frequencies():
    from app.services.deduplication import is_duplicate_job
    from app.services.extractor import _dedupe_records

    rows = [
        {"job_name": "Inspect valve", "job_code": "", "frequency": 1, "frequency_type": "monthly", "source_page_number": 32},
        {"job_name": "Inspect valve", "job_code": "", "frequency": 1, "frequency_type": "yearly", "source_page_number": 32},
        {"job_name": "Inspect valve", "job_code": "", "frequency": None, "frequency_type": None, "source_page_number": 32},
    ]
    deduped = _dedupe_records(rows, "job")
    assert len(deduped) == 3
    assert is_duplicate_job(rows[0], rows[1]) is False
    assert is_duplicate_job(rows[0], rows[2]) is False
