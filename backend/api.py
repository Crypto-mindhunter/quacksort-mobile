from __future__ import annotations

from pathlib import Path
import shutil

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from .models import (
    AlbumCreate,
    EnrollmentCreate,
    EventCreate,
    IdentityCorrection,
    PersonRename,
    PhotoAction,
    SortStart,
    SyncJoin,
)
from .pipeline_service import FaceModelProvider, JobManager
from .pipeline_core import IMG_EXTS
from .config import FACE_MODEL_NAME
from .queries import EventQueries
from .storage import EventStorage, atomic_json, read_json, utc_now


router = APIRouter(prefix="/api")
storage = EventStorage()
face_models = FaceModelProvider()
jobs = JobManager(storage, face_models)
queries = EventQueries(storage)


def not_found(message: str) -> HTTPException:
    return HTTPException(status_code=404, detail=message)


@router.get("/health")
def health() -> dict[str, str | bool]:
    return {
        "status": "ok",
        "pipeline": "local",
        "face_model": FACE_MODEL_NAME,
        "model_cached": face_models._app is not None,
    }


@router.get("/capabilities")
def capabilities() -> dict:
    return {
        "version": 1,
        "features": {
            "stable_photo_ids": True,
            "incremental_sort": True,
            "quality_albums": True,
            "people": True,
            "connections": True,
            "group_cards": True,
            "enrollments": True,
            "desktop_event_code_sync": True,
            "favorites": True,
            "batch_photo_actions": True,
            "manual_cluster_merge": False,
            "manual_cluster_split": False,
            "clip_search": False,
            "curated_avatar_overrides": False,
            "identity_templates": True,
            "identity_corrections": True,
        },
    }


@router.get("/events")
def list_events() -> list[dict]:
    return storage.list_events()


@router.post("/events", status_code=201)
def create_event(payload: EventCreate) -> dict:
    return storage.create_event(payload.name, payload.event_date, payload.invite_code)


@router.get("/events/{event_id}")
def get_event(event_id: str) -> dict:
    try:
        return storage.get_event(event_id)
    except KeyError:
        raise not_found("Event not found")


@router.post("/sync/join")
def join_event(payload: SyncJoin) -> dict:
    try:
        event = storage.find_by_invite_code(payload.event_code)
    except KeyError:
        raise HTTPException(status_code=404, detail="No event matches that event code.")
    return {
        "event": event,
        "manifest": storage.sync_manifest(event["id"]),
        "device": {"name": payload.device_name, "joined_at": utc_now()},
    }


@router.get("/events/{event_id}/sync")
def sync_manifest(event_id: str) -> dict:
    try:
        return storage.sync_manifest(event_id)
    except KeyError:
        raise not_found("Event not found")


@router.post("/events/{event_id}/photos")
async def upload_photos(event_id: str, files: list[UploadFile] = File(...)) -> dict:
    target = storage.input_dir(event_id)
    saved = []
    for upload in files:
        original = Path(upload.filename or "photo").name
        suffix = Path(original).suffix.lower()
        if suffix not in IMG_EXTS:
            raise HTTPException(status_code=415, detail=f"Unsupported image type: {suffix}")
        destination = target / original
        if destination.exists():
            destination = target / f"{destination.stem}-{len(saved)+1}{destination.suffix}"
        with destination.open("wb") as handle:
            shutil.copyfileobj(upload.file, handle)
        saved.append({"name": destination.name, "bytes": destination.stat().st_size})
    storage.write_event_snapshot(
        event_id,
        last_import_time=utc_now(),
        imported_photo_count=len(saved),
    )
    return {"saved": saved, "count": len(saved)}


@router.post("/events/{event_id}/sort", status_code=202)
def start_sort(event_id: str, payload: SortStart) -> dict:
    try:
        return jobs.start_sort(event_id, payload.refine_clusters)
    except KeyError:
        raise not_found("Event not found")


@router.get("/jobs/{job_id}")
def get_job(job_id: str) -> dict:
    try:
        return jobs.get(job_id)
    except KeyError:
        raise not_found("Sort job not found")


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict:
    try:
        return jobs.cancel(job_id)
    except KeyError:
        raise not_found("Sort job not found")


@router.get("/events/{event_id}/people")
def list_people(event_id: str) -> list[dict]:
    try:
        return queries.people(event_id)
    except KeyError:
        raise not_found("Event not found")


@router.patch("/events/{event_id}/people/{person_id}")
def rename_person(event_id: str, person_id: int, payload: PersonRename) -> dict:
    try:
        return queries.rename_person(event_id, person_id, payload.name)
    except KeyError:
        raise not_found("Person or event not found")


@router.get("/events/{event_id}/people/{person_id}/photos")
def person_photos(event_id: str, person_id: int) -> list[dict]:
    return queries.person_photos(event_id, person_id)


@router.get("/events/{event_id}/people/{person_id}/avatar")
def person_avatar(event_id: str, person_id: int) -> FileResponse:
    try:
        return FileResponse(queries.avatar_for_person(event_id, person_id), media_type="image/jpeg")
    except KeyError:
        raise not_found("Avatar not found")


@router.get("/events/{event_id}/photos/{photo_id}")
def photo(event_id: str, photo_id: str) -> FileResponse:
    try:
        path = queries.source_for_photo(event_id, photo_id)
        return FileResponse(path)
    except KeyError:
        raise not_found("Photo not found")


@router.get("/events/{event_id}/photos/{photo_id}/thumbnail")
def photo_thumbnail(event_id: str, photo_id: str) -> FileResponse:
    try:
        return FileResponse(
            queries.thumbnail_for_photo(event_id, photo_id),
            media_type="image/jpeg",
        )
    except KeyError:
        raise not_found("Photo not found")


@router.get("/events/{event_id}/photos")
def all_photos(event_id: str) -> list[dict]:
    photos = queries.photos(event_id)
    for photo in photos:
        photo["thumbnail_url"] = (
            f"/api/events/{event_id}/photos/{photo['id']}/thumbnail"
        )
    photos.sort(
        key=lambda photo: float(photo.get("raw_quality", {}).get("total_score", 0)),
        reverse=True,
    )
    return photos


@router.post("/events/{event_id}/photos/actions")
def apply_photo_action(event_id: str, payload: PhotoAction) -> dict:
    favorites_path = storage.event_root(event_id) / "favorites.json"
    favorites = read_json(favorites_path, {"photo_ids": []})
    selected = set(str(photo_id) for photo_id in favorites.get("photo_ids", []))
    known = {photo["id"] for photo in queries.photos(event_id)}
    unknown = set(payload.photo_ids) - known
    if unknown:
        raise HTTPException(status_code=404, detail=f"Unknown photos: {sorted(unknown)}")
    if payload.action == "favorite":
        selected.update(payload.photo_ids)
    else:
        selected.difference_update(payload.photo_ids)
    atomic_json(favorites_path, {"photo_ids": sorted(selected), "updated_at": utc_now()})
    return {"action": payload.action, "photo_ids": sorted(selected), "count": len(selected)}


@router.get("/events/{event_id}/connections")
def connections(event_id: str) -> dict:
    return queries.connections(event_id)


@router.get("/events/{event_id}/groups")
def group_cards(event_id: str) -> list[dict]:
    return queries.group_cards(event_id)


@router.get("/events/{event_id}/quality-controls")
def quality_controls() -> list[dict]:
    return queries.quality_controls()


@router.get("/events/{event_id}/albums")
def list_albums(event_id: str) -> list[dict]:
    try:
        return queries.albums(event_id)
    except KeyError:
        raise not_found("Event not found")


@router.post("/events/{event_id}/albums", status_code=201)
def create_album(event_id: str, payload: AlbumCreate) -> dict:
    try:
        return queries.create_album(event_id, payload)
    except KeyError:
        raise not_found("Event not found")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/events/{event_id}/albums/{album_id}")
def get_album(event_id: str, album_id: str) -> dict:
    try:
        return queries.album(event_id, album_id)
    except KeyError:
        raise not_found("Album not found")


@router.get("/events/{event_id}/enrollments")
def list_enrollments(event_id: str) -> list[dict]:
    return jobs.enrollments.list(event_id)

@router.get("/events/{event_id}/identity-templates")
def identity_templates(event_id: str) -> list[dict]:
    try:
        return jobs.enrollments.templates(event_id)
    except KeyError:
        raise not_found("Event not found")

@router.get("/events/{event_id}/identity-corrections")
def identity_corrections(event_id: str) -> list[dict]:
    try:
        event_root = storage.event_root(event_id)
        return read_json(
            event_root / "identity-corrections.json",
            {"corrections": []},
        ).get("corrections", [])
    except KeyError:
        raise not_found("Event not found")

@router.post("/events/{event_id}/identity-corrections", status_code=201)
def save_identity_correction(
    event_id: str,
    payload: IdentityCorrection,
) -> dict:
    try:
        event_root = storage.event_root(event_id)
        path = event_root / "identity-corrections.json"
        data = read_json(path, {"version": 1, "corrections": []})
        corrections = data.setdefault("corrections", [])
        record = dict(payload.model_dump(), updated_at=utc_now())
        corrections[:] = [
            existing for existing in corrections
            if not (
                existing.get("client_id") == record["client_id"]
                and existing.get("cluster_id") == record["cluster_id"]
                and existing.get("enrollment_id") == record["enrollment_id"]
            )
        ]
        corrections.append(record)
        atomic_json(path, {"version": 1, "corrections": corrections})
        return record
    except KeyError:
        raise not_found("Event not found")


@router.post("/events/{event_id}/enrollments", status_code=201)
async def create_enrollment(
    event_id: str,
    photo: UploadFile = File(...),
    first_name: str = Form(...),
    last_name: str = Form(""),
    email: str = Form(""),
) -> dict:
    EnrollmentCreate(first_name=first_name, last_name=last_name, email=email)
    try:
        content = await photo.read()
        return jobs.enrollments.enroll(
            event_id,
            content,
            first_name,
            last_name,
            email,
            face_models.get(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
