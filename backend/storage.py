from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import json
import hashlib
import os
import secrets
import shutil
import tempfile
from typing import Any

from .config import DATA_ROOT, ensure_storage


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def atomic_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, ensure_ascii=False, allow_nan=False)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)


def read_json(path: Path, default: Any = None) -> Any:
    if not path.is_file():
        return default
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


class EventStorage:
    def __init__(self, root: Path = DATA_ROOT):
        ensure_storage()
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)
        self.index_path = self.root / "events.json"

    def _index(self) -> dict[str, Any]:
        return read_json(self.index_path, {"version": 1, "events": {}})

    def _save_index(self, data: dict[str, Any]) -> None:
        atomic_json(self.index_path, data)

    def list_events(self) -> list[dict[str, Any]]:
        events = self._index().get("events", {})
        return [self.get_event(event_id) for event_id in events]

    def create_event(
        self,
        name: str,
        event_date: str | None = None,
        invite_code: str | None = None,
    ) -> dict[str, Any]:
        index = self._index()
        event_id = secrets.token_hex(5)
        while event_id in index["events"]:
            event_id = secrets.token_hex(5)
        code = str(invite_code or secrets.token_hex(3)[:6]).upper()
        record = {
            "id": event_id,
            "name": name.strip(),
            "date": event_date,
            "invite_code": code,
            "created_at": utc_now(),
            "updated_at": utc_now(),
            "last_sort_time": None,
            "photo_count": 0,
            "people_count": 0,
        }
        index["events"][event_id] = {"id": event_id}
        event_root = self.root / event_id
        (event_root / "Photos").mkdir(parents=True, exist_ok=True)
        (event_root / "Output").mkdir(parents=True, exist_ok=True)
        (event_root / "Enrollments").mkdir(parents=True, exist_ok=True)
        atomic_json(event_root / "event.json", record)
        self._save_index(index)
        return record

    def find_by_invite_code(self, invite_code: str) -> dict[str, Any]:
        code = invite_code.strip().upper()
        for event_id in self._index().get("events", {}):
            record = self.get_event(event_id)
            if str(record.get("invite_code") or "").upper() == code:
                return record
        raise KeyError(invite_code)

    def sync_manifest(self, event_id: str) -> dict[str, Any]:
        record = self.get_event(event_id)
        db = self.sorting_db(event_id)
        files = db.get("files", {}) if isinstance(db, dict) else {}
        photos = []
        identity_corrections = read_json(
            self.event_root(event_id) / "identity-corrections.json",
            {"corrections": []},
        ).get("corrections", [])
        for info in files.values():
            if not isinstance(info, dict):
                continue
            photos.append(
                {
                    "id": str(info.get("photo_id") or ""),
                    "status": str(info.get("status") or "pending"),
                    "output_name": str(info.get("output_name") or ""),
                    "mtime_ns": int(info.get("mtime_ns") or 0),
                    "size_bytes": int(info.get("size_bytes") or 0),
                    "person_ids": sorted(
                        {
                            int(face.get("cluster", -1))
                            for face in info.get("faces", [])
                            if int(face.get("cluster", -1)) >= 0
                        }
                    ),
                }
            )
        revision = hashlib.sha256(
            json.dumps(
                {
                    "event": record.get("updated_at"),
                    "sorted": record.get("last_sort_time"),
                    "photos": photos,
                    "clusters": db.get("clusters", {}),
                    "identity_corrections": identity_corrections,
                },
                sort_keys=True,
                default=str,
            ).encode()
        ).hexdigest()
        return {
            "revision": revision,
            "event": record,
            "photos": photos,
            "people_count": len(db.get("clusters", {})),
            "album_count": len(
                read_json(
                    self.output_dir(event_id) / "albums.json",
                    {"albums": []},
                ).get("albums", [])
            ),
            "generated_at": utc_now(),
            "identity_correction_count": len(identity_corrections),
        }

    def get_event(self, event_id: str) -> dict[str, Any]:
        event_root = self.event_root(event_id)
        record = read_json(event_root / "event.json")
        if not isinstance(record, dict):
            raise KeyError(event_id)
        record = dict(record)
        sorting = self.sorting_db(event_id)
        files = sorting.get("files", {}) if isinstance(sorting, dict) else {}
        processed_photos = sum(
            1 for value in files.values() if isinstance(value, dict) and value.get("status") == "done"
        )
        failed_photos = sum(
            1 for value in files.values() if isinstance(value, dict) and value.get("status") == "failed"
        )
        source_photos = sum(
            1
            for path in self.input_dir(event_id).rglob("*")
            if path.is_file()
        )
        record["photo_count"] = max(processed_photos, source_photos)
        record["sorted_photo_count"] = processed_photos
        record["pending_photo_count"] = max(0, record["photo_count"] - processed_photos - failed_photos)
        record["failed_photo_count"] = failed_photos
        record["face_count"] = sum(
            len(value.get("faces", []))
            for value in files.values()
            if isinstance(value, dict) and value.get("status") == "done"
        )
        record["people_count"] = len(sorting.get("clusters", {}))
        group_keys = {
            tuple(
                sorted(
                    {
                        int(face.get("cluster", -1))
                        for face in info.get("faces", [])
                        if int(face.get("cluster", -1)) >= 0
                    }
                )
            )
            for info in files.values()
            if isinstance(info, dict) and info.get("status") == "done"
        }
        record["group_count"] = sum(1 for key in group_keys if len(key) > 1)
        record["last_sort_job"] = read_json(
            self.output_dir(event_id) / "last_sort_job.json",
            None,
        )
        return record

    def event_root(self, event_id: str) -> Path:
        root = (self.root / event_id).resolve()
        if root.parent != self.root.resolve():
            raise KeyError(event_id)
        if not (root / "event.json").is_file():
            raise KeyError(event_id)
        return root

    def input_dir(self, event_id: str) -> Path:
        return self.event_root(event_id) / "Photos"

    def output_dir(self, event_id: str) -> Path:
        return self.event_root(event_id) / "Output"

    def sorting_db(self, event_id: str) -> dict[str, Any]:
        return read_json(
            self.output_dir(event_id) / "sorting_db.json",
            {
                "files": {},
                "cluster_names": {},
                "clusters": {},
                "cluster_embeddings": {},
                "next_face_index": 0,
                "next_cluster_id": 0,
            },
        )

    def write_event_snapshot(self, event_id: str, **updates: Any) -> dict[str, Any]:
        path = self.event_root(event_id) / "event.json"
        record = read_json(path)
        record.update(updates)
        record["updated_at"] = utc_now()
        atomic_json(path, record)
        return record

    def delete_event(self, event_id: str) -> None:
        root = self.event_root(event_id)
        index = self._index()
        index["events"].pop(event_id, None)
        self._save_index(index)
        shutil.rmtree(root)
