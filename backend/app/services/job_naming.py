from __future__ import annotations

import re
from typing import Iterable, Sequence, Any
from sqlalchemy.ext.asyncio import AsyncSession

SOURCE_HEADER = "Source References:"
_BODY_ACTION_RE = re.compile(r"^\s*(.+?)\s+-\s+(.+?)\s*$")
_UNMAPPED_PREFIX_RE = re.compile(r"^\s*(?:unmapped component(?:\s*[/,:;|\-]\s*|\s+))*", re.I)

_ACTION_PHRASES = [
    "alignment",
    "tension",
    "back wash",
    "backwash",
    "discharge",
    "clean",
    "cleaning",
    "inspect",
    "inspection",
    "check",
    "replace",
    "install",
    "replenish",
    "overhaul",
    "lubricate",
    "grease",
    "repair",
    "renew",
    "adjust",
    "measure",
    "verify",
    "test",
    "service",
    "flush",
    "drain",
    "monitor",
    "calibrate",
    "tighten",
    "remove",
]
_ACTION_LABELS = {
    "alignment": "Adjustment",
    "tension": "Adjustment",
    "back wash": "Cleaning",
    "backwash": "Cleaning",
    "discharge": "Cleaning",
    "clean": "Cleaning",
    "cleaning": "Cleaning",
    "flush": "Cleaning",
    "drain": "Cleaning",
    "remove": "Cleaning",
    "check": "Inspection",
    "inspect": "Inspection",
    "inspection": "Inspection",
    "verify": "Inspection",
    "test": "Inspection",
    "monitor": "Inspection",
    "measure": "Inspection",
    "calibrate": "Inspection",
    "replace": "Replacement",
    "install": "Replacement",
    "renew": "Replacement",
    "replenish": "Replenishment",
    "overhaul": "Overhaul",
    "service": "Service",
    "lubricate": "Lubrication",
    "grease": "Lubrication",
    "repair": "Repair",
    "adjust": "Adjustment",
    "tighten": "Adjustment",
}
_PREPOSITIONS = ("of",)
_BODY_STOP_PHRASES = (
    " by ",
    " using ",
    " while ",
    " when ",
    " where ",
    " because ",
    " due to ",
    " in order to ",
    " to ",
    " with ",
    " after ",
    " before ",
    " during ",
    " if ",
)
_LEADING_NOISE_PHRASES = (
    "after ",
    "before ",
    "then ",
    "when ",
    "while ",
    "if ",
    "because ",
    "due to ",
    "in order to ",
)
_GENERIC_BODY_TOKENS = {
    "1st",
    "2nd",
    "3rd",
    "4th",
    "5th",
    "6th",
    "7th",
    "8th",
    "9th",
    "10th",
    "all",
    "any",
    "another",
    "other",
    "unmapped",
    "times",
    "time",
    "minute",
    "minutes",
    "hour",
    "hours",
    "day",
    "days",
    "week",
    "weeks",
    "month",
    "months",
    "of",
    "the",
}
_GENERIC_COMPONENT_LABELS = {
    "unmapped",
    "unmapped component",
    "component",
    "unknown component",
}
_REF_RE = re.compile(
    r"^\s*(.+?)\s*\(\s*(?:pp?\.?|pages?)\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*\)\s*$",
    re.I,
)
_REF_PLAIN_PARENS_RE = re.compile(
    r"^\s*(.+?)\s*\(\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*\)\s*$"
)
_REF_NO_PARENS_RE = re.compile(
    r"^\s*(.+?)\s+(?:pp?\.?|pages?)\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*$",
    re.I,
)
_PAGE_ONLY_RE = re.compile(
    r"^\(?\s*(?:pp?\.?|pages?)?\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*\)?$",
    re.I,
)
_SOURCE_HEADER_RE = re.compile(
    r"(?:^|\n+)(?:/\*-?\s*|[-#*•]\s*)*Source\s+References?(?:\s*:)?",
    re.I,
)
_FOOTER_SPLIT_RE = re.compile(
    r"\n+(?:/\*-?\s*|[-#*•]\s*)*Source\s+References?(?:\s*:)?",
    re.I,
)


def _unique_nonempty(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for value in values:
        cleaned = re.sub(r"\s+", " ", (value or "").strip())
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        ordered.append(cleaned)
    return ordered


def _normalise_compare_text(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").lower()).strip()


def _is_component_fragment(value: str | None, component_name: str | None) -> bool:
    value_tokens = _normalise_compare_text(value).split()
    component_tokens = _normalise_compare_text(component_name).split()
    if not value_tokens or not component_tokens:
        return False
    if value_tokens == component_tokens:
        return True
    if len(value_tokens) <= len(component_tokens) and value_tokens == component_tokens[: len(value_tokens)]:
        return True
    return False


def strip_source_reference_footer(text: str | None) -> str | None:
    cleaned = (text or "").strip()
    if not cleaned:
        return None
    match = _FOOTER_SPLIT_RE.search(cleaned)
    if match:
        return cleaned[:match.start()].rstrip() or None

    lines = cleaned.split("\n")
    cut_idx = len(lines)
    while cut_idx > 0:
        l = lines[cut_idx - 1].strip()
        if not l:
            cut_idx -= 1
            continue
        l_clean = re.sub(r"^(?:/\*-?\s*|[-*•]\s*)+", "", l).strip()
        if _REF_RE.match(l_clean) or re.match(r"^Source\s+References?", l_clean, re.I):
            cut_idx -= 1
        else:
            break

    if cut_idx < len(lines):
        result = "\n".join(lines[:cut_idx]).rstrip()
        return result or None
    return cleaned


def _strip_component_prefix(text: str | None, component_name: str | None) -> str:
    cleaned = strip_source_reference_footer(text) or ""
    component = re.sub(r"\s+", " ", (component_name or "").strip())
    cleaned = _UNMAPPED_PREFIX_RE.sub("", cleaned).strip(" -:/,.;")
    if not cleaned or not component:
        return cleaned
    pattern = re.compile(
        r"^\s*(?:"
        + re.escape(component).replace(r"\ ", r"\s+")
        + r"(?:\s*[/,:;|\-]\s*|\s+))*",
        flags=re.I,
    )
    stripped = pattern.sub("", cleaned)
    stripped = stripped.strip(" -:/,.;")
    if _is_component_fragment(stripped, component):
        return ""
    return stripped


def _compact_body_phrase(value: str) -> str:
    body = re.sub(r"\s+", " ", (value or "").strip(" -:/,.;")).strip()
    if not body:
        return ""
    lowered = body.lower()
    for noise in _LEADING_NOISE_PHRASES:
        if lowered.startswith(noise):
            return ""
    body = re.sub(r"^(the|a|an|all|any)\s+", "", body, flags=re.I)
    body = re.sub(r"^(&|and|or)\s+", "", body, flags=re.I)
    body = re.sub(r"^(of|the)\s+", "", body, flags=re.I)
    changed = True
    while changed:
        changed = False
        for phrase in sorted(_ACTION_PHRASES, key=len, reverse=True):
            pattern = re.compile(r"^\s*" + re.escape(phrase).replace(r"\ ", r"\s+") + r"\b\s*", flags=re.I)
            updated = pattern.sub("", body)
            if updated != body:
                body = updated
                changed = True
                body = re.sub(r"^(&|and|or)\s+", "", body, flags=re.I)
    body = re.sub(r"\b(?:then|therefore|please|carefully)\b", "", body, flags=re.I)
    body = re.sub(r"\s+", " ", body).strip(" -:/,.;")
    body = re.sub(r"(?<=\w)\s*-\s*(?=\w)", "-", body)

    for stop in (",", ";", ":", " then ", " and then ", " followed by "):
        idx = body.lower().find(stop.strip().lower()) if len(stop.strip()) > 1 else body.find(stop)
        if idx > 0:
            candidate = body[:idx].strip(" -:/,.;")
            if candidate:
                body = candidate
                break

    for connector in (" in the ", " in ", " on the ", " on ", " at the ", " at ", " within "):
        idx = body.lower().find(connector)
        if idx > 0:
            candidate = body[:idx].strip(" -:/,.;")
            if candidate:
                body = candidate
                break

    if " of " in body.lower():
        tail = body.split(" of ", 1)[1].strip(" -:/,.;")
        if tail:
            body = tail

    body = re.sub(r"^(the|a|an)\s+", "", body, flags=re.I)
    body = re.sub(r"^\d+(?:st|nd|rd|th)?\s+", "", body, flags=re.I)
    tokens = [token for token in body.split() if _normalise_compare_text(token) not in _GENERIC_BODY_TOKENS]
    if not tokens:
        return ""
    if len(tokens) > 2:
        tokens = tokens[:2]
    return " ".join(tokens).strip(" -:/,.;")


def _join_body_parts(parts: Sequence[str]) -> str:
    unique_parts = _unique_nonempty(parts)
    if not unique_parts:
        return ""
    if len(unique_parts) == 1:
        return unique_parts[0]
    if len(unique_parts) == 2:
        return f"{unique_parts[0]} and {unique_parts[1]}"
    return ", ".join(unique_parts[:-1]) + f", and {unique_parts[-1]}"


def _normalize_page_spec(raw: str) -> str:
    return re.sub(r"\s+", "", raw.replace("–", "-"))


def has_source_reference_section(text: str | None) -> bool:
    return bool(text and _SOURCE_HEADER_RE.search(text))


def extract_reference_entries_from_description(
    text: str | None,
    default_pdf: str | None = None,
) -> list[str]:
    """Extracts reference entries (e.g. 'Manual.pdf (p.15)') from description footer or body lines."""
    if not text:
        return []

    entries: list[str] = []
    header_match = _SOURCE_HEADER_RE.search(text)
    has_explicit_header = header_match is not None
    section = text[header_match.start():] if header_match else text

    for line in section.split("\n"):
        line_clean = re.sub(r"^(?:/\*-?\s*|[-*•]\s*)+", "", line.strip()).strip()
        if not line_clean:
            continue
        if re.match(r"^Source\s+References?", line_clean, re.I):
            line_clean = re.sub(r"^Source\s+References?(?:\s*:)?\s*", "", line_clean, flags=re.I).strip()
            if not line_clean:
                continue

        m = _REF_RE.match(line_clean) or _REF_PLAIN_PARENS_RE.match(line_clean) or _REF_NO_PARENS_RE.match(line_clean)
        if m:
            entries.append(f"{m.group(1).strip()} (p.{_normalize_page_spec(m.group(2))})")
            continue

        page_only_m = _PAGE_ONLY_RE.match(line_clean)
        if page_only_m:
            pages_spec = _normalize_page_spec(page_only_m.group(1))
            if default_pdf:
                entries.append(f"{default_pdf.strip()} (p.{pages_spec})")
            elif has_explicit_header:
                entries.append(f"p.{pages_spec}")
            continue

        if has_explicit_header:
            entries.append(line_clean)

    return _unique_nonempty(entries)


def split_reference_entries(
    *,
    pdf_reference: str | None = None,
    page_reference: int | None = None,
    source_reference: str | None = None,
    description: str | None = None,
    authoritative_description: bool = False,
) -> list[str]:
    entries: list[str] = []
    seen_pdfs: set[str] = set()
    seen_entries: set[tuple[str, str | None]] = set()

    # 1. Authoritative user edits in description take priority!
    desc_entries = extract_reference_entries_from_description(description, default_pdf=pdf_reference)
    for de in desc_entries:
        entries.append(de)
        m = _REF_RE.match(de)
        if m:
            pdf_key = m.group(1).strip().lower()
            page_spec = _normalize_page_spec(m.group(2)).lower()
            seen_pdfs.add(pdf_key)
            seen_entries.add((pdf_key, page_spec))
        else:
            key = de.strip().lower()
            seen_pdfs.add(key)
            seen_entries.add((key, None))

    if authoritative_description and has_source_reference_section(description):
        return _unique_nonempty(entries)

    # 2. Check source_reference for any (manual, page) pairs not already covered by description
    raw_source = (source_reference or "").strip()
    if raw_source:
        for part in re.split(r";\s*", raw_source):
            part_clean = part.strip().lstrip("-").strip()
            if part_clean and not re.match(r"^Source\s+References?", part_clean, re.I):
                m = _REF_RE.match(part_clean)
                if m:
                    pdf_name = m.group(1).strip()
                    page_spec_raw = _normalize_page_spec(m.group(2))
                    entry_key = (pdf_name.lower(), page_spec_raw.lower())
                    if entry_key in seen_entries:
                        continue
                    entries.append(f"{pdf_name} (p.{page_spec_raw})")
                    seen_pdfs.add(pdf_name.lower())
                    seen_entries.add(entry_key)
                else:
                    entry_key = (part_clean.lower(), None)
                    if entry_key in seen_entries:
                        continue
                    entries.append(part_clean)
                    seen_pdfs.add(part_clean.lower())
                    seen_entries.add(entry_key)

    elif pdf_reference:
        pdf_key = pdf_reference.strip().lower()
        if pdf_key not in seen_pdfs:
            entries.append(f"{pdf_reference} (p.{page_reference})" if page_reference else pdf_reference)
            seen_pdfs.add(pdf_key)
    elif page_reference and not entries:
        entries.append(f"p.{page_reference}")

    return _unique_nonempty(entries)


def summarize_reference_entries(entries: Sequence[str]) -> tuple[str | None, int | None, str | None]:
    unique_entries = _unique_nonempty(entries)
    if not unique_entries:
        return None, None, None

    pdf_names: list[str] = []
    pages: list[int] = []
    for entry in unique_entries:
        match = _REF_RE.match(entry)
        if match:
            pdf_names.append(match.group(1).strip())
            first_num = re.search(r"\d+", match.group(2))
            if first_num:
                pages.append(int(first_num.group(0)))
        else:
            page_only_m = _PAGE_ONLY_RE.match(entry)
            if page_only_m:
                first_num = re.search(r"\d+", page_only_m.group(1))
                if first_num:
                    pages.append(int(first_num.group(0)))
            elif entry.lower().endswith((".pdf", ".doc", ".docx", ".xls", ".xlsx")):
                pdf_names.append(entry)

    pdf_reference = "; ".join(_unique_nonempty(pdf_names)) or None
    primary_page = min(pages) if pages else None
    source_reference = "; ".join(unique_entries)
    return pdf_reference, primary_page, source_reference


def append_source_references_to_description(
    description: str | None,
    entries: Sequence[str],
) -> str | None:
    body = strip_source_reference_footer(description)
    unique_entries = _unique_nonempty(entries)
    if not unique_entries:
        return body
    footer_lines = [f"/* {SOURCE_HEADER}"]
    for entry in unique_entries:
        clean = re.sub(r"^(?:/\*-?\s*|[-*•]\s*)+", "", entry).strip()
        if clean:
            footer_lines.append(f"/* {clean}")
    footer = "\n".join(footer_lines)
    return f"{body}\n\n{footer}" if body else footer


def _trim_body_text(value: str) -> str:
    body = re.sub(r"\s+", " ", (value or "").strip(" -:/,.;")).strip()
    body = re.sub(r"^(the|a|an)\s+", "", body, flags=re.I)
    for stop in _BODY_STOP_PHRASES:
        idx = body.lower().find(stop)
        if idx > 0:
            body = body[:idx].rstrip(" -:/,.;")
            break
    body = body.rstrip(" -:/,.;")
    return _compact_body_phrase(body)


def _normalise_action_label(action: str) -> str:
    key = (action or "").strip().lower()
    return _ACTION_LABELS.get(key, action.title())


def _extract_known_action_labels(text: str | None) -> list[str]:
    cleaned = re.sub(r"\s+", " ", (text or "").strip(" -:/,.;")).strip()
    if not cleaned:
        return []
    labels: list[str] = []
    lowered = cleaned.lower()
    for phrase in sorted(_ACTION_PHRASES, key=len, reverse=True):
        pattern = r"\b" + re.escape(phrase).replace(r"\ ", r"\s+") + r"\b"
        if re.search(pattern, lowered):
            labels.append(_normalise_action_label(phrase))
    return _unique_nonempty(labels)


def _extract_body_and_actions(text: str | None) -> tuple[list[str], list[str]]:
    cleaned = strip_source_reference_footer(text) or ""
    canonical_match = _BODY_ACTION_RE.match(cleaned)
    if canonical_match:
        canonical_body = _trim_body_text(canonical_match.group(1))
        canonical_actions = _extract_known_action_labels(canonical_match.group(2))
        if canonical_actions:
            return _unique_nonempty([canonical_body]), canonical_actions
        cleaned = canonical_body

    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -:/")
    cleaned = re.sub(r"^(item|step|procedure|job)\s*[\d.()-]*\s*[:\-]?\s*", "", cleaned, flags=re.I)
    if not cleaned:
        return [], []
    if any(cleaned.lower().startswith(prefix) for prefix in _LEADING_NOISE_PHRASES):
        return [], []

    lowered = cleaned.lower()
    actions = _extract_known_action_labels(cleaned)

    body = ""
    for phrase in sorted(_ACTION_PHRASES, key=len, reverse=True):
        pattern = re.compile(
            r"^\s*" + re.escape(phrase).replace(r"\ ", r"\s+") + r"\b\s*",
            flags=re.I,
        )
        match = pattern.match(cleaned)
        if match:
            candidate = _trim_body_text(cleaned[match.end():])
            if candidate and not re.match(r"^(?:of|the)\b", candidate, flags=re.I):
                body = candidate
                break

    prep_match = re.search(
        r"\b(?:"
        + "|".join(_PREPOSITIONS)
        + r")\b\s+(.+)$",
        cleaned,
        flags=re.I,
    )
    if not body and prep_match:
        body = _trim_body_text(prep_match.group(1))
    if not body:
        body = cleaned
        for phrase in _ACTION_PHRASES:
            body = re.sub(
                r"\b" + re.escape(phrase).replace(r"\ ", r"\s+") + r"\b",
                "",
                body,
                flags=re.I,
            )
        body = re.sub(r"^(&|and|or|/|,|-|\.)+\s*", "", body, flags=re.I)
        body = _trim_body_text(body)

    if not actions and cleaned:
        first_token_raw = cleaned.split(" ", 1)[0].strip(" -:/").lower()
        if first_token_raw in _ACTION_LABELS:
            actions = [_normalise_action_label(first_token_raw)]

    if not body:
        body = _trim_body_text(cleaned)
    return _unique_nonempty([body]), _unique_nonempty(actions)


def identify_job_action(job_name: str | None, job_desc: str | None) -> str | None:
    text = f"{(job_name or '')} {(job_desc or '')}".lower()
    
    # Map keywords to approved actions
    if any(k in text for k in ["replace", "renew", "fitting", "exchange"]):
        return "Replacement/Renew"
    if any(k in text for k in ["clean", "wash", "flush", "soot blow"]):
        return "Cleaning"
    if any(k in text for k in ["test", "calibrate", "calibration"]):
        return "Testing"
    if any(k in text for k in ["overhaul", "dismantle"]):
        return "Overhaul"
    if any(k in text for k in ["analyse", "analysis", "laboratory", "sample"]):
        return "Analysis"
    if any(k in text for k in ["inspect", "inspection", "check", "verify", "measure", "observe"]):
        return "Inspection"
    if any(k in text for k in ["maintain", "maintenance", "service", "lubricate", "grease", "adjust", "retight"]):
        return "Maintenance"
    
    return None


def identify_job_action_enhanced(
    job_name: str | None,
    job_desc: str | None,
    frequency: int | None = None,
    frequency_type: str | None = None,
) -> str:
    name = (job_name or "").lower()
    desc = (job_desc or "").lower()
    combined = f"{name} {desc}"

    # 1. Check for Analysis (sampling, laboratory, lab analysis, testing oil properties)
    if any(k in combined for k in ["analyse", "analysis", "laboratory", "sample", "lab test"]):
        return "Analysis"

    # 2. Check for Overhaul (dismantle, overhaul, complete overhaul, recondition)
    if any(k in combined for k in ["overhaul", "dismantle", "recondition"]):
        return "Overhaul"

    # 3. Check for Replacement/Renew (replace, renew, exchange, swap, install new)
    if any(k in combined for k in ["replace", "renew", "exchange", "fitting", "swap"]):
        return "Replacement/Renew"

    # 4. Check for Testing (test, calibrate, calibration, function test, rendering test, performance check)
    if any(k in combined for k in ["test", "calibrate", "calibration", "performance check", "rendering test"]):
        return "Testing"

    # 5. Check for Cleaning (clean, wash, flush, soot blow, soot-blow, sootblow, blow through)
    if any(k in combined for k in ["clean", "wash", "flush", "soot blow", "sootblow", "soot-blow", "blow through", "cleaning"]):
        return "Cleaning"

    # 6. Frequency-based inference:
    if frequency_type == "daily" or frequency_type == "weekly":
        return "Inspection"

    if frequency_type == "hourly" and frequency and frequency <= 250:
        return "Inspection"

    # 7. Check for Inspection (inspect, inspection, check, verify, measure, observe, gauge)
    if any(k in combined for k in ["inspect", "inspection", "check", "verify", "measure", "observe", "gauge"]):
        return "Inspection"

    # 8. Check for Maintenance (maintain, maintenance, service, lubricate, grease, adjust, retight, tighten)
    if any(k in combined for k in ["maintain", "maintenance", "service", "lubricate", "grease", "adjust", "retight", "tighten"]):
        return "Maintenance"

    # 9. Long running frequency triggers Overhaul
    if frequency_type == "yearly" and frequency and frequency >= 4:
        return "Overhaul"
    if frequency_type == "hourly" and frequency and frequency >= 8000:
        return "Overhaul"

    # Default fallback
    return "Maintenance"


async def build_canonical_job_name(
    db: AsyncSession,
    *,
    component_name: str | None,
    job_names: Sequence[str | None] = (),
    job_descriptions: Sequence[str | None] = (),
    tenant_id: Any = None,
    frequency: int | None = None,
    frequency_type: str | None = None,
    job_id: Any = None,
    component_id: Any = None,
) -> str | None:
    # 1. Try to fetch the original raw name from job_name_backup if job_id is provided
    original_name = None
    if job_id:
        try:
            from sqlalchemy import text
            backup_res = await db.execute(text("""
                SELECT original_job_name FROM job_name_backup WHERE job_id = :job_id LIMIT 1;
            """))
            row = backup_res.fetchone()
            if row and row[0]:
                original_name = row[0]
        except Exception:
            pass

    input_name = original_name or (job_names[0] if job_names else "")
    input_desc = job_descriptions[0] if job_descriptions else ""
    
    # Enhanced action identification using procedure (description) and frequency
    action = identify_job_action_enhanced(input_name, input_desc, frequency, frequency_type)

    # Tiered component name resolution if not provided
    if not component_name:
        # 1. Hyphen split in name
        if input_name and " - " in input_name:
            parts = input_name.split(" - ", 1)
            component_name = parts[0].strip()
            
        # 2. Scan name/description for library component keywords
        if not component_name:
            from sqlalchemy import text
            lib_comp_res = await db.execute(text("""
                SELECT DISTINCT canonical_data->>'component_name' 
                FROM global_job_library 
                WHERE (canonical_data->>'component_name') IS NOT NULL;
            """))
            lib_comp_names = [r[0] for r in lib_comp_res.fetchall() if r[0]]
            lib_comp_names.sort(key=len, reverse=True)
            
            if input_name:
                job_name_lower = input_name.lower()
                for name in lib_comp_names:
                    if name.lower() in job_name_lower:
                        component_name = name
                        break
            if not component_name and input_desc:
                job_desc_lower = input_desc.lower()
                for name in lib_comp_names:
                    if name.lower() in job_desc_lower:
                        component_name = name
                        break

        # 3. Action-split fallback (extract text preceding action keyword)
        if not component_name and input_name:
            import re
            pattern = r"\b(maintenance|inspection|analysis|overhaul|testing|replacement|renew|cleaning|check|inspect)\b"
            match = re.search(pattern, input_name.lower())
            if match:
                part = input_name[:match.start()].strip(" -:/,.;")
                if part:
                    component_name = part

        # 4. Word-count fallback
        if not component_name and input_name:
            words = input_name.split()
            if len(words) > 3:
                component_name = " ".join(words[:3])
            else:
                component_name = input_name

    if not component_name:
        component_name = "General"

    # Resolve tenant_id if not provided
    from sqlalchemy import text
    if not tenant_id:
        res = await db.execute(text("SELECT tenant_id FROM vessel_projects LIMIT 1;"))
        row = res.fetchone()
        tenant_id = row[0] if row else "00000000-0000-0000-0000-000000000001"

    # Step 2: Check whether the component name exists in the Job Title library.
    stmt = text("""
        SELECT 
            canonical_data->>'job_name' AS job_name,
            (canonical_data->>'frequency')::integer AS frequency,
            canonical_data->>'frequency_type' AS frequency_type
        FROM global_job_library
        WHERE tenant_id = :tenant_id
          AND is_deleted = false
          AND (
            LOWER(canonical_data->>'component_name') = LOWER(:component_name)
            OR LOWER(canonical_data->>'component_name') LIKE '%' || LOWER(:component_name) || '%'
            OR LOWER(:component_name) LIKE '%' || LOWER(canonical_data->>'component_name') || '%'
            OR (
                LOWER(:component_name) IN ('auxiliary boiler flame eye', 'boiler flame eye', 'flame eye', 'main burner', 'burner')
                AND LOWER(canonical_data->>'component_name') IN ('auxiliary boiler flame eye', 'boiler flame eye', 'flame eye', 'main burner', 'burner', 'auxiliary boiler main burner')
            )
          )
    """)
    result = await db.execute(stmt, {
        "tenant_id": str(tenant_id),
        "component_name": component_name.strip()
    })
    library_jobs = result.fetchall()

    if library_jobs:
        # Component exists in library. Select best job title based on action, frequency, and similarity.
        best_lib_name = None
        best_score = -1
        
        for lib_job_name, lib_freq, lib_freq_type in library_jobs:
            if not lib_job_name:
                continue
            lib_action = identify_job_action_enhanced(lib_job_name, None, None, None)
            
            # 1. Action Match
            action_match = (lib_action == action)
            
            # 2. String similarity of titles
            from difflib import SequenceMatcher
            similarity = SequenceMatcher(None, input_name.lower(), lib_job_name.lower()).ratio()
            
            # 3. Procedure keyword match
            desc_lower = input_desc.lower() if input_desc else ""
            lib_name_words = [w.strip("(),.-:\"'") for w in lib_job_name.lower().split() if len(w) > 3]
            comp_words = set(component_name.lower().split())
            filtered_words = [
                w for w in lib_name_words 
                if w not in comp_words 
                and w not in ["check", "test", "inspect", "clean", "aux", "boiler"]
            ]
            
            word_match_ratio = 0.0
            if filtered_words and desc_lower:
                matches = sum(1 for w in filtered_words if w in desc_lower)
                word_match_ratio = matches / len(filtered_words)
                
            # If action matches OR we have a strong procedure keyword overlap OR high title similarity
            if action_match or word_match_ratio >= 0.5 or similarity >= 0.6:
                score = 0
                if action_match:
                    score += 5
                if word_match_ratio >= 0.5:
                    score += 4 * word_match_ratio
                if similarity >= 0.6:
                    score += 3 * similarity
                    
                # Frequency matching
                if frequency_type and lib_freq_type and frequency_type.lower() == lib_freq_type.lower():
                    score += 2
                    if frequency is not None and lib_freq is not None and frequency == lib_freq:
                        score += 3
                
                if score > best_score:
                    best_score = score
                    best_lib_name = lib_job_name
                    
        if best_lib_name:
            return best_lib_name

    # Step 3: Fallback format
    default_name = f"{component_name.strip()} - {action}"

    # Extract the Job Body
    bodies, _ = _extract_body_and_actions(input_name)
    job_body = bodies[0] if bodies else None

    # Filter out component name from job body if it's redundant
    if job_body and component_name.lower() in job_body.lower():
        import re
        pattern = re.compile(r"^\s*" + re.escape(component_name) + r"\s*[:\-]?\s*", re.I)
        job_body = pattern.sub("", job_body).strip(" -:/,.;")

    if not job_body:
        job_body = input_name

    # Check database for duplicates if component_id is provided
    has_duplicate = False
    if component_id and job_id:
        dup_stmt = text("""
            SELECT EXISTS (
                SELECT 1 FROM jobs
                WHERE component_id = :component_id
                  AND id != :job_id
                  AND job_name = :default_name
                  AND is_deleted = false
            );
        """)
        dup_res = await db.execute(dup_stmt, {
            "component_id": str(component_id),
            "job_id": str(job_id),
            "default_name": default_name
        })
        has_duplicate = dup_res.scalar()

    if has_duplicate and job_body and job_body.lower() != component_name.lower():
        return f"{component_name.strip()} - {job_body} - {action}"

    return default_name
