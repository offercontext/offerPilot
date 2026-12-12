"""Explicit edits against the saved, exportable fields of one resume.

Only the user-confirmed text crosses into the new version. Raw input, private
hints, the original upload and the source's parsing state stay on the parent.
"""
from __future__ import annotations

import json
from collections import defaultdict
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from offerpilot import resume_export
from offerpilot.models import Resume

PositiveID = Annotated[int, Field(gt=0, le=2**53 - 1)]
Index = Annotated[int, Field(ge=0, lt=resume_export.MAX_ITEMS)]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class TailoringError(ValueError):
    def __init__(self, code: str = "invalid_edit", status: int = 422):
        self.code = f"resume_tailoring_{code}"
        self.status = status
        super().__init__(self.code)


class StrictInput(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Reference(StrictInput):
    kind: Literal["story", "history"]
    id: PositiveID
    fingerprint: Digest


class Edit(StrictInput):
    section: Literal["projects", "experience", "additional_text"]
    item: Index | None
    line: Annotated[int, Field(ge=0, le=32768)] | None
    text: str = Field(min_length=2, max_length=400)
    promote: bool
    reference: Reference | None


class ConfirmTailoring(StrictInput):
    application_id: PositiveID
    jd_version_id: PositiveID
    source_fingerprint: Digest
    idempotency_key: str = Field(pattern=r"^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$")
    confirmed: bool
    title: str = Field(min_length=1, max_length=120)
    edits: list[Edit] = Field(min_length=1, max_length=32)


def read_content(source: Resume) -> tuple[dict[str, Any], bool]:
    # Use the exact same whitelist and field checks as PDF/DOCX. A raw-only
    # upload may receive a first explicit supplement, never an automatic one.
    empty = False
    try:
        resume_export.snapshot(source, "zh-CN")
    except resume_export.ResumeExportError as error:
        if error.code != "resume_export_empty_content":
            raise
        empty = True
    content = json.loads(source.content_json)
    if not content and source.parsed_data:
        content["raw_text"] = source.parsed_data
    content.pop("import_review", None)
    return content, empty


def _apply_lines(original: list[str], edits: list[Edit]) -> list[str]:
    # Indexes always refer to the original, even if another edit moved a line.
    result = original.copy()
    moved: set[int] = set()
    used: set[int] = set()
    values: set[str] = set()
    for edit in edits:
        value = edit.text
        if value != value.strip() or "\n" in value or "\r" in value or value in values:
            raise TailoringError()
        values.add(value)
        if edit.line is None:
            if edit.promote or value in original:
                raise TailoringError()
            result.append(value)
            continue
        index = edit.line
        if index >= len(original) or index in used:
            raise TailoringError()
        if value == original[index] and not (edit.promote and index > 0):
            raise TailoringError()
        if any(index != i and value == line for i, line in enumerate(original)):
            raise TailoringError()
        used.add(index)
        result[index] = value
        if edit.promote:
            moved.add(index)
    if moved:
        result = [result[i] for i in sorted(moved)] + [
            line for i, line in enumerate(result) if i not in moved
        ]
    if result == original:
        raise TailoringError()
    return result


def make_child(parent: Resume, command: ConfirmTailoring) -> Resume:
    content, _ = read_content(parent)
    content.pop("raw_text", None)
    grouped: dict[tuple[str, int | None], list[Edit]] = defaultdict(list)
    for change in command.edits:
        grouped[(change.section, change.item)].append(change)
    for (section, item), edits in grouped.items():
        if section == "additional_text":
            if item is not None or any(edit.promote for edit in edits):
                raise TailoringError()
            previous = content.get(section, "")
            lines = previous.split("\n") if previous else []
            content[section] = "\n".join(_apply_lines(lines, edits))
        else:
            records = content.get(section, [])
            if item is None or item >= len(records):
                raise TailoringError()
            record = records[item]
            record["highlights"] = _apply_lines(record.get("highlights", []), edits)
    child = Resume(
        name=command.title, title=command.title, parent_resume_id=parent.id, is_master=False,
        source="sample_copy" if parent.source in {"sample", "sample_copy"} else "manual",
        parse_status="structured-ready",
        content_json=json.dumps(content, ensure_ascii=False, separators=(",", ":")),
    )
    # Reject unrenderable content before committing a copy. The final PDF
    # preview still uses the persisted snapshot and its own export fingerprint.
    resume_export.check_characters(resume_export.snapshot(child, "zh-CN"))
    return child
