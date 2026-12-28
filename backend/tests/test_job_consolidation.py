import uuid
from types import SimpleNamespace

from app.services.extractor import _filter_text_to_pages, _jobs_are_mergeable


def test_jobs_are_mergeable_for_same_component_and_frequency():
    manual_id = uuid.uuid4()
    comp_id = uuid.uuid4()

    j1 = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=500,
        frequency_type="hourly",
        job_name="Check oil level",
        page_reference=12,
    )
    j2 = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=500,
        frequency_type="hourly",
        job_name="Clean suction filter",
        page_reference=15,
    )
    j3 = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=1000,
        frequency_type="hourly",
        job_name="Replace oil",
        page_reference=15,
    )
    j_no_freq_a = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=None,
        frequency_type=None,
        job_name="Hydrostatic pressure test",
        page_reference=10,
    )
    j_no_freq_b = SimpleNamespace(
        source_manual_id=manual_id,
        component_id=comp_id,
        frequency=None,
        frequency_type=None,
        job_name="Boiler blowdown procedure",
        page_reference=11,
    )

    assert _jobs_are_mergeable(j1, j2) is True
    assert _jobs_are_mergeable(j1, j3) is False
    assert _jobs_are_mergeable(j_no_freq_a, j_no_freq_b) is False


def test_filter_text_to_pages_without_context_excludes_unmarked_pages():
    text = "[PAGE 10]\nUnmarked context page\n[PAGE 11]\nMarked job page\n[PAGE 12]\nAnother unmarked page"
    filtered = _filter_text_to_pages(text, [11], include_context=False)
    assert "[PAGE 11]" in filtered
    assert "Marked job page" in filtered
    assert "[PAGE 10]" not in filtered
    assert "[CONTEXT PAGE 10]" not in filtered
    assert "[PAGE 12]" not in filtered
