import logging
import math
import re
from datetime import datetime, timezone
from typing import Any

from app.services.models.models import (
    PatientState,
    CarePlan,
    ReassessmentResponse,
)
from app.services.evidence.evidence import search_evidence

log = logging.getLogger(__name__)

LIST_FIELDS = (
    ("conditions", "condition"),
    ("medications", "medication"),
    ("allergies", "allergy"),
    ("symptoms", "symptom"),
)

# Fixed order and display labels so the UI shows vitals consistently
# (set iteration order changes between processes; "spo2".title() gives "Spo2").
VITAL_LABELS = {
    "blood_pressure": "Blood pressure",
    "heart_rate": "Heart rate",
    "spo2": "SpO₂",
    "temperature": "Temperature",
    "respiratory_rate": "Respiratory rate",
}

MAX_QUERY_CHARS = 1000
_EPOCH = datetime.min.replace(tzinfo=timezone.utc)
_BP = re.compile(r"^\s*(\d{2,3})\s*/\s*(\d{2,3})\s*(?:mm\s*hg)?\s*$", re.IGNORECASE)
_NUMBER_WITH_UNIT = re.compile(
    r"^\s*(-?\d+(?:\.\d+)?)\s*(?:%|bpm|mm\s*hg|°?[cf]|mmol/l|breaths/min)?\s*$",
    re.IGNORECASE,
)


def _norm(value: Any) -> str:
    return " ".join(str(value or "").split()).casefold()


def _list_parts(value: Any) -> set[str]:
    return {part for part in (_norm(p) for p in re.split(r"[,;]", str(value or ""))) if part}


def _covered(parts: set[str], others: set[str], name_prefix: bool = False) -> bool:
    """True when every part already appears in `others` (optionally as a bare name
    of a fuller entry, e.g. 'metformin' vs 'metformin 500 mg', in either direction)."""
    def found(part: str) -> bool:
        return part in others or (name_prefix and any(
            o.startswith(part + " ") or part.startswith(o + " ") for o in others))
    return all(found(part) for part in parts)


def _is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _comparable(value: Any) -> Any:
    """Reduce a value to a form where '120 / 80 mmHg' == '120/80' and '98%' == 98."""
    if _is_blank(value):
        return None
    if isinstance(value, bool):
        return _norm(value)
    if isinstance(value, (int, float)):
        return None if math.isnan(value) else float(value)
    text = str(value)
    bp = _BP.match(text)
    if bp:
        return (int(bp.group(1)), int(bp.group(2)))
    number = _NUMBER_WITH_UNIT.match(text)
    if number:
        return float(number.group(1))
    return _norm(text)


def _same_value(left: Any, right: Any) -> bool:
    return _comparable(left) == _comparable(right)


def _parse_timestamp(value: Any) -> datetime:
    """Timestamps may be datetimes or ISO strings in mixed formats/offsets;
    comparing them as raw strings picks the wrong 'latest' lab."""
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            return _EPOCH
    else:
        return _EPOCH
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _latest_labs(state: PatientState) -> dict[str, Any]:
    latest: dict[str, tuple[tuple[datetime, int], Any]] = {}
    for index, item in enumerate(state.timeline or []):
        if _norm(item.type) != "lab" or not _norm(item.name):
            continue
        key = _norm(item.name)
        rank = (_parse_timestamp(item.timestamp), index)
        existing = latest.get(key)
        if existing is None or rank >= existing[0]:
            latest[key] = (rank, item)
    return {name: item for name, (_, item) in latest.items()}


def _vitals_dict(state: PatientState) -> dict[str, Any]:
    vitals = state.vitals
    if vitals is None:
        return {}
    return vitals.model_dump() if hasattr(vitals, "model_dump") else dict(vitals)


def detect_changes(previous: PatientState, current: PatientState) -> list[dict[str, Any]]:
    changes: list[dict[str, Any]] = []

    for field, label in LIST_FIELDS:
        old_values = {_norm(v): v for v in getattr(previous, field) or [] if _norm(v)}
        new_values = {_norm(v): v for v in getattr(current, field) or [] if _norm(v)}
        # Compare by comma/semicolon parts so "Hypertension, Type 2 diabetes" matches
        # separately saved "Hypertension" + "Type 2 diabetes" (and vice versa).
        old_parts = set().union(*map(_list_parts, old_values)) if old_values else set()
        new_parts = set().union(*map(_list_parts, new_values)) if new_values else set()
        # A medication named without its dose ("Metformin") matches the saved
        # "Metformin 500 mg"; a different dose on both sides still shows as a change.
        dose_aware = field == "medications"
        for key in sorted(new_values):
            if key not in old_values and not _covered(_list_parts(key), old_parts, dose_aware):
                changes.append({"type": f"new_{label}", "name": label.title(), "old": None, "new": new_values[key]})
        for key in sorted(old_values):
            if key not in new_values and not _covered(_list_parts(key), new_parts, dose_aware):
                changes.append({"type": f"removed_{label}", "name": label.title(), "old": old_values[key], "new": None})

    old_vitals, new_vitals = _vitals_dict(previous), _vitals_dict(current)
    extra = sorted((old_vitals.keys() | new_vitals.keys()) - VITAL_LABELS.keys())
    for name in [*VITAL_LABELS, *extra]:
        old_value, new_value = old_vitals.get(name), new_vitals.get(name)
        if not _same_value(old_value, new_value):
            changes.append({
                "type": "vitals_change",
                "name": VITAL_LABELS.get(name, name.replace("_", " ").capitalize()),
                "old": None if _is_blank(old_value) else old_value,
                "new": None if _is_blank(new_value) else new_value,
            })

    old_labs, new_labs = _latest_labs(previous), _latest_labs(current)
    for key in sorted(new_labs):
        current_lab, old_lab = new_labs[key], old_labs.get(key)
        if old_lab is None:
            changes.append({"type": "new_lab", "name": current_lab.name, "old": None,
                            "new": current_lab.value, "unit": current_lab.unit})
        elif not _same_value(old_lab.value, current_lab.value) or _norm(old_lab.unit) != _norm(current_lab.unit):
            changes.append({"type": "changed_lab", "name": current_lab.name,
                            "old": old_lab.value, "new": current_lab.value,
                            "old_unit": old_lab.unit, "unit": current_lab.unit})

    old_notes = {_norm(n) for n in previous.notes or [] if _norm(n)}
    seen_notes: set[str] = set()
    for note in current.notes or []:
        key = _norm(note)
        if key and key not in old_notes and key not in seen_notes:
            seen_notes.add(key)
            changes.append({"type": "new_note", "name": "Clinical note", "old": None, "new": note})

    return changes


def _evidence_query(care_plan: CarePlan, current: PatientState, changes: list[dict[str, Any]]) -> str:
    """Build a search query from clinical terms only: no 'None', bare numbers,
    or free-text notes, which add noise and can overflow the search backend."""
    terms: list[str] = [str(getattr(care_plan, "pathway", "") or "")]
    for change in changes:
        if change["type"] == "new_note":
            continue
        terms.append(str(change.get("name") or ""))
        if change["type"] != "vitals_change":
            for key in ("old", "new"):
                value = change.get(key)
                if isinstance(value, str):
                    terms.append(value)
    for field, _ in LIST_FIELDS:
        terms.extend(str(v) for v in getattr(current, field) or [])

    seen: set[str] = set()
    unique: list[str] = []
    for term in terms:
        key = _norm(term)
        if key and key not in seen and not _NUMBER_WITH_UNIT.match(key):
            seen.add(key)
            unique.append(term.strip())
    return " ".join(unique)[:MAX_QUERY_CHARS]


def _rationale_and_questions(changes: list[dict[str, Any]]) -> tuple[list[str], list[str]]:
    counts: dict[str, int] = {}
    for change in changes:
        counts[change["name"]] = counts.get(change["name"], 0) + 1
    summary = ", ".join(f"{name} ({count})" for name, count in counts.items())
    rationale = [
        f"{len(changes)} patient-state change{'s' if len(changes) != 1 else ''} detected: {summary}.",
        "The active care plan should be reviewed by the clinician.",
    ]

    types = {change["type"] for change in changes}
    questions = ["Does the new information change the clinical interpretation?"]
    if "new_allergy" in types:
        new_allergies = ", ".join(str(c["new"]) for c in changes if c["type"] == "new_allergy")
        questions.append(f"Do any planned medications or interventions conflict with the new allergy information ({new_allergies})?")
    if types & {"new_medication", "removed_medication"}:
        questions.append("Do the medication changes affect interactions, dosing, or monitoring in the current plan?")
    if types & {"new_condition", "new_symptom"}:
        questions.append("Do the new conditions or symptoms need further assessment before continuing the plan?")
    if types & {"vitals_change", "new_lab", "changed_lab"}:
        questions.append("Are the changed vitals or lab results clinically significant for this pathway?")
    questions += [
        "Does the current care plan remain appropriate?",
        "Is additional information needed before changing the plan?",
    ]
    return rationale, questions


def reassess(previous: PatientState, current: PatientState, care_plan: CarePlan) -> ReassessmentResponse:
    changes = detect_changes(previous, current)

    if not changes:
        impact = "no_material_change_detected"
        rationale = ["No monitored patient-state changes were detected."]
        questions: list[str] = []
        evidence: list[Any] = []  # Nothing changed, so there is nothing to look up evidence for.
    else:
        impact = "review_required"
        rationale, questions = _rationale_and_questions(changes)
        try:
            evidence = search_evidence(_evidence_query(care_plan, current, changes), top_k=5) or []
        except Exception:
            # Evidence enriches a review, but an outage must not block the
            # deterministic comparison or the clinician decision workflow.
            log.exception("Evidence retrieval failed during reassessment")
            evidence = []

    return ReassessmentResponse(
        patient_id=current.patient_id,
        changed_items=changes,
        care_plan_impact=impact,
        rationale=rationale,
        reassessment_questions=questions,
        evidence=evidence,
        safety_note="OmniMed does not autonomously modify the clinician-approved care plan.",
    )