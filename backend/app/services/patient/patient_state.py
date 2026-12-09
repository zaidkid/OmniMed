import re
from datetime import datetime, timezone
from typing import Any, Iterable

from app.services.models.models import (
    PatientInput,
    PatientState,
    TimelineEvent,
)

_EPOCH = datetime.min.replace(tzinfo=timezone.utc)

# A part that is only a qualifier ("type 2", "stage 3", "controlled") belongs to the
# entry before it, so "Diabetes mellitus, type 2" must stay one condition.
_QUALIFIER_ONLY = re.compile(
    r"(?i)^(?:(?:type|stage|grade|class|nyha)\s*[\w.-]{1,4}"
    r"|unspecified|controlled|uncontrolled|acute|chronic|mild|moderate|severe"
    r"|left|right|bilateral|primary|secondary)$"
)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def split_list_entry(value: Any) -> list[str]:
    """Split a joined entry ("Hypertension, Type 2 diabetes") into separate items.

    Leaves the entry whole when a comma sits inside parentheses
    ("Penicillin (rash, hives)") or when a part is only a qualifier
    ("Diabetes mellitus, type 2").
    """
    text = " ".join(str(value or "").split())
    if not text:
        return []
    if "(" in text or not re.search(r"[,;]", text):
        return [text]
    parts = [part.strip() for part in re.split(r"[,;]", text) if part.strip()]
    if len(parts) < 2 or any(_QUALIFIER_ONLY.match(part) for part in parts):
        return [text]
    return parts


def normalize_list(values: Iterable[Any] | None, split: bool = True) -> list[str]:
    """Trim, drop blanks, optionally split joined entries, and de-duplicate
    case-insensitively while keeping the first spelling and the original order."""
    result: list[str] = []
    seen: set[str] = set()
    for value in values or []:
        for item in split_list_entry(value) if split else [" ".join(str(value or "").split())]:
            key = item.casefold()
            if item and key not in seen:
                seen.add(key)
                result.append(item)
    return result


def _timestamp_key(value: Any) -> datetime:
    """Sort timestamps chronologically. Plain string sorting misorders mixed
    offsets ('...T10:00+05:30' vs '...T06:00Z') and fails on datetime values."""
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


def build_patient_state(patient: PatientInput) -> PatientState:
    conditions = normalize_list(patient.conditions)
    medications = normalize_list(patient.medications)
    allergies = normalize_list(patient.allergies)
    symptoms = normalize_list(patient.symptoms, split=False)  # symptom phrases may contain commas
    notes = normalize_list(patient.notes, split=False)

    labs = [lab for lab in patient.labs or [] if str(lab.name or "").strip()]
    timeline = [
        TimelineEvent(
            timestamp=lab.timestamp,
            type="lab",
            name=str(lab.name).strip(),
            value=lab.value,
            unit=lab.unit,
        )
        for lab in labs
    ]
    timeline.sort(key=lambda event: _timestamp_key(event.timestamp))  # stable: equal times keep input order

    # Checked after normalising, so a list holding only blank strings counts as missing.
    # Labels must match the reassessment page, which adds and removes these same strings.
    missing_information = [
        label
        for label, present in (
            ("Current medications", medications),
            ("Allergy information", allergies),
            ("Current symptoms", symptoms),
            ("Recent laboratory results", timeline),
            ("Clinical notes", notes),
        )
        if not present
    ]

    return PatientState(
        patient_id=patient.patient_id.strip(),
        age=patient.age,
        sex=patient.sex,
        conditions=conditions,
        medications=medications,
        allergies=allergies,
        symptoms=symptoms,
        labs=labs,
        vitals=patient.vitals,
        notes=notes,
        timeline=timeline,
        missing_information=missing_information,
        updated_at=now_iso(),
    )