from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


JobStatus = Literal["queued", "running", "completed", "cancelled", "error"]


class EventCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    event_date: str | None = None
    invite_code: str | None = Field(default=None, min_length=4, max_length=12)


class SortStart(BaseModel):
    refine_clusters: bool = True


class EnrollmentCreate(BaseModel):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(default="", max_length=80)
    email: str = ""


class AlbumCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    person_ids: list[int] = Field(default_factory=list)
    limit: int | None = Field(default=None, ge=1, le=1000)
    thresholds: dict[str, float] = Field(default_factory=dict)


class PersonRename(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class SyncJoin(BaseModel):
    event_code: str = Field(min_length=4, max_length=12)
    device_name: str = Field(default="mobile", max_length=80)

class IdentityCorrection(BaseModel):
    cluster_id: int = Field(ge=0)
    enrollment_id: str = Field(min_length=1, max_length=120)
    decision: Literal["confirm", "reject"]
    alias: str | None = Field(default=None, max_length=120)
    client_id: str = Field(min_length=1, max_length=120)


class PhotoAction(BaseModel):
    photo_ids: list[str] = Field(min_length=1)
    action: Literal["favorite", "unfavorite"]
