"""Inputs for explicit, local selection and confirmation of an application's resume."""
from datetime import datetime, timezone
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

PositiveID = Annotated[int, Field(gt=0, le=2**53 - 1)]


class PlanError(ValueError):
    def __init__(self, reason: str = "changed", status: int = 409):
        self.code = f"submission_plan_{reason}"
        self.status = status
        super().__init__(self.code)


class ReviewedWrite(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    review_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    idempotency_key: str = Field(pattern=r"^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$")
    confirmed: bool

    @field_validator("confirmed")
    @classmethod
    def require_confirmation(cls, value: bool) -> bool:
        if not value:
            raise ValueError("explicit confirmation required")
        return value


class SelectResume(ReviewedWrite):
    resume_id: PositiveID
    jd_version_id: PositiveID


class ConfirmSubmission(ReviewedWrite):
    selection_id: PositiveID
    include_material: bool
    submitted_at: AwareDatetime

    @field_validator("submitted_at")
    @classmethod
    def past(cls, value: datetime) -> datetime:
        try:
            utc = value.astimezone(timezone.utc)
        except OverflowError as error:
            raise ValueError("invalid time") from error
        if utc > datetime.now(timezone.utc):
            raise ValueError("future submission")
        return utc
