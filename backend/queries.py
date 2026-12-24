from __future__ import annotations

from pathlib import Path
from typing import Any
import hashlib
import os
import uuid

from .models import AlbumCreate
from .pipeline_core import (
    QUALITY_CONTROLS,
    IMG_EXTS,
    ConnectionGraphManager,
    meets_thresholds,
    normalize_scores,
    photo_records,
    save_cluster_names,
    validate_thresholds,
)
from .storage import EventStorage, atomic_json, read_json, utc_now


class EventQueries:
    def __init__(self, storage: EventStorage):
        self.storage = storage

    def people(self, event_id: str) -> list[dict[str, Any]]:
        db = self.storage.sorting_db(event_id)
        clusters = db.get("clusters", {}) or {}
        names = db.get("cluster_names", {}) or {}
        results: list[dict[str, Any]] = []
        for position, (cluster_id, profile) in enumerate(
            sorted(clusters.items(), key=lambda item: int(item[0])),
            start=1,
        ):
            cid = int(cluster_id)
            folder_name = str(names.get(str(cid)) or profile.get("name") or f"Person {cid}")
            enrolled_name = ""
            parent = profile.get("parent") if profile.get("hasParent") else None
            if isinstance(parent, dict):
                enrolled_name = str(parent.get("name") or "").strip()
            stored_name = str(profile.get("name") or folder_name)
            is_internal_name = stored_name.startswith("Person ")
            display_name = enrolled_name or (f"Quack {position}" if is_internal_name else stored_name)
            results.append(
                {
                    "id": cid,
                    "name": display_name,
                    "folder_name": folder_name,
                    "first_name": str(profile.get("first_name") or ""),
                    "last_name": str(profile.get("last_name") or ""),
                    "email": str(profile.get("email") or ""),
                    "photo_count": int(profile.get("count") or 0),
                    "cluster_radius": float(profile.get("radius") or 0),
                    "is_enrolled": bool(profile.get("hasParent")),
                    "avatar_url": f"/api/events/{event_id}/people/{cid}/avatar",
                }
            )
        return results

    def photos(
        self,
        event_id: str,
        person_ids: set[int] | None = None,
        photo_ids: set[str] | None = None,
    ) -> list[dict[str, Any]]:
        db = self.storage.sorting_db(event_id)
        input_paths = sorted(
            path
            for path in self.storage.input_dir(event_id).rglob("*")
            if path.is_file() and path.suffix.lower() in IMG_EXTS
        )
        identities = photo_records(
            str(self.storage.output_dir(event_id)),
            [str(path.resolve()) for path in input_paths],
        )
        favorite_data = read_json(
            self.storage.event_root(event_id) / "favorites.json",
            {"photo_ids": []},
        )
        favorites = set(favorite_data.get("photo_ids", []))
        quality_records = self._quality_records(db)
        normalized, _ = normalize_scores(quality_records)
        by_photo = {record["photo_id"]: record for record in quality_records}
        results: list[dict[str, Any]] = []
        pipeline_files = db.get("files", {})
        source_infos = []
        for source_path in input_paths:
            normalized_source = str(source_path.resolve())
            info = pipeline_files.get(normalized_source)
            if isinstance(info, dict):
                source_infos.append((normalized_source, info))
                continue
            identity = identities[normalized_source]
            source_infos.append(
                (
                    normalized_source,
                    {
                        **identity,
                        "status": "pending",
                        "faces": [],
                    },
                )
            )
        for source_path, info in source_infos:
            photo_id = str(info.get("photo_id") or "")
            if photo_ids is not None and photo_id not in photo_ids:
                continue
            clustered_people = sorted(
                {
                    int(face.get("cluster", -1))
                    for face in info.get("faces", [])
                    if int(face.get("cluster", -1)) >= 0
                }
            )
            if person_ids and not person_ids.intersection(clustered_people):
                continue
            quality = by_photo.get(photo_id, {})
            raw_scores = quality.get("quality_scores", {})
            results.append(
                {
                    "id": photo_id,
                    "original_name": info.get("original_name") or Path(source_path).name,
                    "output_name": info.get("output_name") or Path(source_path).name,
                    "person_ids": clustered_people,
                    "face_count": len(info.get("faces", [])),
                    "status": str(info.get("status") or "pending"),
                    "is_favorite": photo_id in favorites,
                    "quality": normalized.get(photo_id, {}),
                    "raw_quality": raw_scores,
                    "thumbnail_url": f"/api/events/{event_id}/photos/{photo_id}",
                    "source_path": str(source_path),
                }
            )
        return results

    def person_photos(self, event_id: str, person_id: int) -> list[dict[str, Any]]:
        photos = self.photos(event_id, person_ids={person_id})
        photos.sort(key=lambda item: item.get("raw_quality", {}).get("total_score", 0), reverse=True)
        return photos

    def source_for_photo(self, event_id: str, photo_id: str) -> Path:
        db = self.storage.sorting_db(event_id)
        for source, info in db.get("files", {}).items():
            if isinstance(info, dict) and str(info.get("photo_id")) == photo_id:
                path = Path(source).resolve()
                if path.is_file():
                    return path
        output_dir = self.storage.output_dir(event_id)
        identities = photo_records(
            str(output_dir),
            [
                str(path.resolve())
                for path in self.storage.input_dir(event_id).rglob("*")
                if path.is_file() and path.suffix.lower() in IMG_EXTS
            ],
        )
        for source in identities:
            if identities[source]["photo_id"] == photo_id:
                path = Path(source)
                if path.is_file():
                    return path
        raise KeyError(photo_id)

    def thumbnail_for_photo(self, event_id: str, photo_id: str) -> Path:
        source = self.source_for_photo(event_id, photo_id)
        target = self.storage.output_dir(event_id) / "PhotoThumbs" / f"{photo_id}.jpg"
        if target.is_file():
            return target
        target.parent.mkdir(parents=True, exist_ok=True)
        from PIL import Image, ImageOps

        with Image.open(source) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
            image.thumbnail((720, 720), Image.Resampling.LANCZOS)
            temporary = target.with_suffix(".tmp")
            image.save(temporary, format="JPEG", quality=84, optimize=True)
            os.replace(temporary, target)
        return target

    def avatar_for_person(self, event_id: str, person_id: int) -> Path:
        db = self.storage.sorting_db(event_id)
        folder = (db.get("cluster_names") or {}).get(str(person_id))
        if folder:
            path = self.storage.output_dir(event_id) / "Faces" / str(folder) / "thumb.jpg"
            if path.is_file():
                return path
        fallback: tuple[float, Path] | None = None
        for info in (db.get("files") or {}).values():
            if not isinstance(info, dict):
                continue
            for face in info.get("faces", []):
                if int(face.get("cluster", -1)) != person_id:
                    continue
                thumb_index = face.get("index")
                if thumb_index is None:
                    continue
                path = self.storage.output_dir(event_id) / "thumbnails" / f"{thumb_index}.jpg"
                if not path.is_file():
                    continue
                candidate = (float(face.get("area") or 0), path)
                if fallback is None or candidate[0] > fallback[0]:
                    fallback = candidate
        if fallback is not None:
            return fallback[1]
        raise KeyError(person_id)

    def connections(self, event_id: str) -> dict[str, Any]:
        engine = _GraphEngine(self.storage, event_id)
        graph = ConnectionGraphManager(engine).build_for_active_event()
        return graph

    def group_cards(self, event_id: str) -> list[dict[str, Any]]:
        db = self.storage.sorting_db(event_id)
        groups: dict[tuple[int, ...], set[str]] = {}
        files = db.get("files", {}) or {}
        for info in files.values():
            if not isinstance(info, dict) or info.get("status") != "done":
                continue
            people = sorted(
                {
                    int(face.get("cluster", -1))
                    for face in info.get("faces", [])
                    if int(face.get("cluster", -1)) >= 0
                }
            )
            if len(people) > 1:
                groups.setdefault(tuple(people), set()).add(str(info.get("photo_id")))
        results = []
        for person_ids, photo_ids in sorted(
            groups.items(), key=lambda item: (-len(item[1]), -len(item[0]))
        ):
            digest = hashlib.sha1(",".join(map(str, person_ids)).encode()).hexdigest()[:10]
            results.append(
                {
                    "id": digest,
                    "person_ids": list(person_ids),
                    "photo_ids": sorted(photo_ids),
                    "photo_count": len(photo_ids),
                    "cover_url": (
                        f"/api/events/{event_id}/photos/{next(iter(photo_ids))}"
                        if photo_ids
                        else None
                    ),
                }
            )
        return results

    def quality_controls(self) -> list[dict[str, Any]]:
        return [
            {"key": key, "label": label, "maximum": maximum, "step": step, "default": default}
            for key, label, maximum, step, default in QUALITY_CONTROLS
        ]

    def create_album(self, event_id: str, request: AlbumCreate) -> dict[str, Any]:
        validated = validate_thresholds(request.thresholds)
        photos = self.photos(
            event_id,
            person_ids=set(request.person_ids) if request.person_ids else None,
        )
        photos = [
            photo
            for photo in photos
            if meets_thresholds(photo.get("quality", {}), validated)
        ]
        photos.sort(
            key=lambda photo: float(
                photo.get("raw_quality", {}).get("total_score", 0)
            ),
            reverse=True,
        )
        if request.limit is not None:
            photos = photos[: request.limit]
        album_id = uuid.uuid4().hex[:12]
        album = {
            "id": album_id,
            "name": request.name.strip(),
            "description": request.description.strip(),
            "person_ids": request.person_ids,
            "thresholds": validated,
            "limit": request.limit,
            "photo_ids": [photo["id"] for photo in photos],
            "photo_count": len(photos),
            "created_at": utc_now(),
            "updated_at": utc_now(),
        }
        albums = self.albums(event_id)
        albums = [existing for existing in albums if existing["id"] != album_id]
        albums.append(album)
        atomic_json(
            self.storage.output_dir(event_id) / "albums.json",
            {"version": 1, "albums": albums},
        )
        return album

    def albums(self, event_id: str) -> list[dict[str, Any]]:
        self.storage.get_event(event_id)
        data = read_json(
            self.storage.output_dir(event_id) / "albums.json",
            {"version": 1, "albums": []},
        )
        photos = {photo["id"]: photo for photo in self.photos(event_id)}
        albums = []
        for stored in data.get("albums", []):
            album = dict(stored)
            cover_id = next((photo_id for photo_id in stored.get("photo_ids", []) if photo_id in photos), None)
            album["cover_photo_id"] = cover_id
            album["cover_url"] = (
                f"/api/events/{event_id}/photos/{cover_id}/thumbnail" if cover_id else None
            )
            album["top_score"] = (
                photos[cover_id].get("raw_quality", {}).get("total_score", 0)
                if cover_id
                else 0
            )
            albums.append(album)
        albums.sort(key=lambda album: (album.get("top_score", 0), album["created_at"]), reverse=True)
        return albums

    def album(self, event_id: str, album_id: str) -> dict[str, Any]:
        match = next((album for album in self.albums(event_id) if album["id"] == album_id), None)
        if match is None:
            raise KeyError(album_id)
        result = dict(match)
        result["photos"] = self.photos(event_id, photo_ids=set(match["photo_ids"]))
        result["photos"].sort(key=lambda photo: match["photo_ids"].index(photo["id"]))
        result["cover_photo_id"] = result["photos"][0]["id"] if result["photos"] else None
        result["cover_url"] = (
            f"/api/events/{event_id}/photos/{result['cover_photo_id']}/thumbnail"
            if result["cover_photo_id"]
            else None
        )
        return result

    def rename_person(self, event_id: str, person_id: int, name: str) -> dict[str, Any]:
        db = self.storage.sorting_db(event_id)
        save_cluster_names(
            str(self.storage.output_dir(event_id)),
            db,
            {str(person_id): name},
        )
        return next(
            (person for person in self.people(event_id) if person["id"] == person_id),
            {"id": person_id, "name": name},
        )

    def reset_event(self, event_id: str) -> None:
        output = self.storage.output_dir(event_id)
        for child in output.iterdir():
            if child.is_file():
                child.unlink()
            else:
                os_path = str(child)
                if os.path.isdir(os_path):
                    import shutil

                    shutil.rmtree(os_path)
        output.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _quality_records(db: dict[str, Any]) -> list[dict[str, Any]]:
        records = []
        for info in db.get("files", {}).values():
            if not isinstance(info, dict) or info.get("status") != "done":
                continue
            scores = info.get("quality_scores")
            photo_id = info.get("photo_id")
            if isinstance(scores, dict) and photo_id:
                records.append({"photo_id": str(photo_id), "quality_scores": scores})
        return records


class _GraphEngine:
    def __init__(self, storage: EventStorage, event_id: str):
        self.storage = storage
        self.event_id = event_id

    def get_active_event(self) -> dict[str, Any]:
        return self.storage.get_event(self.event_id)

    def _get_event_path(self) -> str:
        return str(self.storage.output_dir(self.event_id))
