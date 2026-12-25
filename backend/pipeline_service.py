from __future__ import annotations

from pathlib import Path
from threading import RLock
from types import SimpleNamespace
from typing import Any
import json
import os
import shutil
import threading
import uuid

import cv2
import numpy as np
import truststore
from huggingface_hub import hf_hub_download
from insightface.app import FaceAnalysis

from .config import (
    FACE_ALLOWED_MODULES,
    FACE_CTX_ID,
    FACE_DET_SIZE,
    FACE_MODEL_FILES,
    FACE_MODEL_NAME,
    FACE_MODEL_REPOSITORY,
    FACE_MODEL_REVISION,
    MODEL_CACHE_ROOT,
)
from .storage import EventStorage, atomic_json, read_json, utc_now
from . import pipeline_core

truststore.inject_into_ssl()


class DisabledClipTagger:
    def __init__(self, *args: Any, **kwargs: Any):
        raise RuntimeError("Optional CLIP embedding capture is disabled")


class EventsAdapter:
    def __init__(self, storage: EventStorage, event_id: str):
        self.storage = storage
        self.event_id = event_id

    def get_active_event_name(self) -> str:
        return str(self.storage.get_event(self.event_id).get("name") or self.event_id)

    def update_event_last_sort_time(self, event_id: str) -> None:
        self.storage.write_event_snapshot(event_id, last_sort_time=utc_now())

    def update_event_dir_last_updated(self, event_id: str, timestamp: str) -> None:
        self.storage.write_event_snapshot(event_id, source_updated_at=timestamp)


class FaceModelProvider:
    def __init__(self):
        self._app: FaceAnalysis | None = None
        self._lock = threading.Lock()

    def _download_models(self) -> Path:
        if FACE_MODEL_NAME == "buffalo_l":
            local_root = Path.home() / ".insightface"
            model_dir = local_root / "models" / FACE_MODEL_NAME
            missing = [name for name in FACE_MODEL_FILES if not (model_dir / name).is_file()]
            if missing:
                raise FileNotFoundError(
                    f"Local {FACE_MODEL_NAME} cache is incomplete: {', '.join(missing)}"
                )
            return local_root.resolve()
        model_root = (MODEL_CACHE_ROOT / "face").resolve()
        model_dir = model_root / "models" / FACE_MODEL_NAME
        model_dir.mkdir(parents=True, exist_ok=True)
        for filename in FACE_MODEL_FILES:
            target = model_dir / filename
            if target.is_file() and target.stat().st_size > 0:
                continue
            hf_hub_download(
                repo_id=FACE_MODEL_REPOSITORY,
                filename=filename,
                revision=FACE_MODEL_REVISION,
                local_dir=str(model_dir),
            )
        missing = [name for name in FACE_MODEL_FILES if not (model_dir / name).is_file()]
        if missing:
            raise FileNotFoundError(f"Face model download incomplete: {missing}")
        return model_root

    def get(self) -> FaceAnalysis:
        if self._app is not None:
            return self._app
        with self._lock:
            if self._app is None:
                root = self._download_models()
                app = FaceAnalysis(
                    name=FACE_MODEL_NAME,
                    root=str(root),
                    allowed_modules=list(FACE_ALLOWED_MODULES),
                )
                app.prepare(ctx_id=FACE_CTX_ID, det_size=(FACE_DET_SIZE, FACE_DET_SIZE))
                if "recognition" not in app.models:
                    raise RuntimeError(f"{FACE_MODEL_NAME} recognition model did not initialize")
                self._app = app
        return self._app


class EnrollmentService:
    def __init__(self, storage: EventStorage):
        self.storage = storage

    def _database_path(self, event_id: str) -> Path:
        return self.storage.event_root(event_id) / "Enrollments" / "enrollments.json"

    def list(self, event_id: str) -> list[dict[str, Any]]:
        data = read_json(self._database_path(event_id), {"people": []})
        return list(data.get("people", []))

    def templates(self, event_id: str) -> list[dict[str, Any]]:
        storage = self.storage
        people = self.list(event_id)
        corrections = read_json(
            storage.event_root(event_id) / "identity-corrections.json",
            {"corrections": []},
        ).get("corrections", [])
        aliases: dict[str, str] = {}
        for correction in corrections:
            if correction.get("decision") != "confirm" or not correction.get("alias"):
                continue
            aliases[str(correction.get("enrollment_id"))] = str(correction["alias"])
        templates: list[dict[str, Any]] = []
        for person in people:
            embedding_path = storage.event_root(event_id) / str(person.get("embedding_path") or "")
            if not embedding_path.is_file():
                continue
            try:
                embedding = pipeline_core.normalize_embedding(
                    np.load(embedding_path, allow_pickle=False)
                )
            except (OSError, TypeError, ValueError, EOFError):
                continue
            templates.append(
                {
                    "id": str(person["id"]),
                    "name": aliases.get(str(person["id"]), str(person["name"])),
                    "embedding": embedding.astype(float).tolist(),
                    "quality": float(person.get("_face_quality") or 0),
                }
            )
        return templates

    def _load_arrays(
        self, event_id: str
    ) -> tuple[np.ndarray, np.ndarray, dict[str, dict[str, Any]]]:
        people = self.list(event_id)
        names: list[str] = []
        embeddings: list[np.ndarray] = []
        profiles: dict[str, dict[str, Any]] = {}
        for person in people:
            embedding_path = self.storage.event_root(event_id) / person["embedding_path"]
            if not embedding_path.is_file():
                continue
            try:
                embedding = pipeline_core.normalize_embedding(
                    np.load(embedding_path, allow_pickle=False)
                )
            except (OSError, TypeError, ValueError, EOFError):
                continue
            name = str(person["name"])
            names.append(name)
            embeddings.append(embedding)
            profiles[name] = person
        matrix = (
            np.stack(embeddings).astype(np.float32)
            if embeddings
            else np.empty((0, 512), dtype=np.float32)
        )
        return np.asarray(names, dtype=str), matrix, profiles

    def load_for_pipeline(
        self, event_id: str
    ) -> tuple[np.ndarray, np.ndarray, dict[str, dict[str, Any]]]:
        self.storage.get_event(event_id)
        return self._load_arrays(event_id)

    def enroll(
        self,
        event_id: str,
        image_bytes: bytes,
        first_name: str,
        last_name: str,
        email: str,
        face_app: FaceAnalysis,
    ) -> dict[str, Any]:
        self.storage.get_event(event_id)
        encoded = np.frombuffer(image_bytes, dtype=np.uint8)
        image = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("The enrollment image is unreadable.")
        faces = list(face_app.get(image) or [])
        if not faces:
            raise ValueError("No face was detected in the enrollment image.")
        face = max(
            faces,
            key=lambda item: (item.bbox[2] - item.bbox[0]) * (item.bbox[3] - item.bbox[1]),
        )
        embedding = pipeline_core.normalize_embedding(face.embedding)
        quality = pipeline_core.face_quality(image, face)
        requested_name = " ".join(part for part in (first_name.strip(), last_name.strip()) if part)

        names, templates, profiles = self._load_arrays(event_id)
        updated_names, updated_templates, canonical_name, replace = (
            pipeline_core.select_enrollment(
                names, templates, profiles, requested_name, embedding, quality
            )
        )
        people = self.list(event_id)
        person = next((item for item in people if item["name"] == canonical_name), None)
        enrollment_dir = self.storage.event_root(event_id) / "Enrollments"

        if person is None:
            person_id = uuid.uuid4().hex[:12]
            person = {
                "id": person_id,
                "name": canonical_name,
                "f_name": first_name.strip(),
                "l_name": last_name.strip(),
                "email": email.strip().lower(),
                "photo_path": "",
                "embedding_path": "",
                "_face_quality": quality,
                "created_at": utc_now(),
                "updated_at": utc_now(),
            }
            people.append(person)
        else:
            replace = True
            person["updated_at"] = utc_now()

        if replace or not person.get("photo_path"):
            person["photo_path"] = f"Enrollments/{person['id']}.jpg"
            person["embedding_path"] = f"Enrollments/{person['id']}.npy"
            person["_face_quality"] = quality
            person["f_name"] = first_name.strip()
            person["l_name"] = last_name.strip()
            person["email"] = email.strip().lower()
            cv2.imwrite(str(self.storage.event_root(event_id) / person["photo_path"]), image)
            np.save(
                str(self.storage.event_root(event_id) / person["embedding_path"]),
                embedding.astype(np.float32),
            )

        index_names = list(updated_names)
        index_names = index_names or [canonical_name]
        atomic_json(self._database_path(event_id), {"version": 1, "people": people})
        return person


class EventEngine:
    def __init__(
        self,
        storage: EventStorage,
        event_id: str,
        model_provider: FaceModelProvider,
    ):
        self.storage = storage
        self.event_id = event_id
        self.events = EventsAdapter(storage, event_id)
        self.cfg = SimpleNamespace(
            model=FACE_MODEL_NAME, ctx_id=FACE_CTX_ID, det_size=FACE_DET_SIZE
        )
        self._model_provider = model_provider
        self._favorites: dict[str, bool] = {}
        self._fav_lock = RLock()

    @property
    def get_current_event_context(self) -> dict[str, Any]:
        return self.get_active_event()

    def get_active_event(self) -> dict[str, Any]:
        return {
            **self.storage.get_event(self.event_id),
            "event_dir": str(self.storage.input_dir(self.event_id)),
        }

    def get_active_event_code(self) -> str:
        return self.event_id

    def _get_event_path(self) -> str:
        return str(self.storage.output_dir(self.event_id))

    def get_app(self) -> FaceAnalysis:
        return self._model_provider.get()

    def _save_favorites(self) -> None:
        atomic_json(
            self.storage.event_root(self.event_id) / "favorites.json",
            self._favorites,
        )

    @staticmethod
    def save_thumb(image: Any, destination: str, max_size: int = 400) -> None:
        height, width = image.shape[:2]
        if max(height, width) > max_size:
            scale = max_size / max(height, width)
            image = cv2.resize(
                image, (int(width * scale), int(height * scale)), interpolation=cv2.INTER_AREA
            )
        Path(destination).parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(destination, image)


class EventEnrollmentManager:
    def __init__(self, enrollment_service: EnrollmentService):
        self.enrollment_service = enrollment_service

    def match_event_enrollments(
        self,
        event_code: str,
        event_root: str,
        db_data: dict[str, Any] | None = None,
        app: FaceAnalysis | None = None,
    ) -> dict[str, Any]:
        if db_data is None:
            raise ValueError("The pipeline requires the active sorting database.")
        names, templates, profiles = self.enrollment_service.load_for_pipeline(event_code)
        assignments = pipeline_core.apply_enrollments(
            db_data, event_root, names, templates, profiles
        )
        requested_names = {
            cid: pipeline_core.parent_name(profile)
            for cid, profile in db_data.get("clusters", {}).items()
            if pipeline_core.parent_name(profile)
        }
        pipeline_core.save_cluster_names(event_root, db_data, requested_names)
        return {
            "status": "complete",
            "matched": [
                name for name, item in assignments.items() if item["status"] == "matched"
            ],
            "unmatched": [
                name for name, item in assignments.items() if item["status"] != "matched"
            ],
            "details": assignments,
        }


class JobManager:
    def __init__(self, storage: EventStorage, model_provider: FaceModelProvider):
        self.storage = storage
        self.model_provider = model_provider
        self.enrollments = EnrollmentService(storage)
        self.jobs: dict[str, SortJobRecord] = {}
        self._lock = threading.Lock()
        self._configure_pipeline_globals()

    def _configure_pipeline_globals(self) -> None:
        pipeline_core.ClipTagger = DisabledClipTagger
        pipeline_core.EnrollmentManager = EventEnrollmentManager(self.enrollments)
        pipeline_core.load_db = self.enrollments.load_for_pipeline

    def start_sort(self, event_id: str, refine_clusters: bool = True) -> dict[str, Any]:
        self.storage.get_event(event_id)
        with self._lock:
            active = next(
                (
                    job
                    for job in self.jobs.values()
                    if job.event_id == event_id and job.status in {"queued", "running"}
                ),
                None,
            )
            if active is not None:
                return active.snapshot()
            record = SortJobRecord(
                id=uuid.uuid4().hex[:12],
                event_id=event_id,
                refine_clusters=refine_clusters,
            )
            self.jobs[record.id] = record
        thread = threading.Thread(target=self._run_sort, args=(record,), daemon=True)
        record.thread = thread
        thread.start()
        return record.snapshot()

    def _run_sort(self, record: SortJobRecord) -> None:
        record.status = "running"
        record.started_at = utc_now()
        try:
            engine = EventEngine(self.storage, record.event_id, self.model_provider)
            engine.get_app()
            refine_clusters = record.refine_clusters and self._requires_refinement(record.event_id)
            job = pipeline_core.SortJob(
                engine=engine,
                event_code=record.event_id,
                input_dir=str(self.storage.input_dir(record.event_id)),
                output_dir=str(self.storage.output_dir(record.event_id)),
                refine_clusters=refine_clusters,
            )
            record.pipeline_job = job
            job.run()
            record.status = str(job.status)
            record.progress = float(job.progress)
            record.message = str(job.message)
        except Exception as exc:
            record.status = "error"
            record.error = f"{type(exc).__name__}: {exc}"
            record.message = (
                "AuraFace could not start. Set HF_TOKEN if the model repository "
                "requires access, then retry."
            )
        finally:
            record.finished_at = utc_now()
            atomic_json(
                self.storage.output_dir(record.event_id) / "last_sort_job.json",
                record.snapshot(),
            )

    def _requires_refinement(self, event_id: str) -> bool:
        db = self.storage.sorting_db(event_id)
        files = db.get("files", {}) or {}
        input_dir = self.storage.input_dir(event_id)
        discovered = {
            str(path.resolve())
            for path in input_dir.rglob("*")
            if path.is_file() and path.suffix.lower() in pipeline_core.IMG_EXTS
        }
        known = {str(Path(path).resolve()) for path in files}
        if discovered - known or known - discovered:
            return True
        for path_text in discovered:
            entry = files.get(path_text)
            if not isinstance(entry, dict):
                return True
            try:
                stat = Path(path_text).stat()
            except OSError:
                return True
            if (
                entry.get("status") != "done"
                or entry.get("face_processing_version")
                != pipeline_core.SortJob.FACE_PROCESSING_VERSION
                or entry.get("size_bytes") != int(stat.st_size)
                or entry.get("mtime_ns") != int(stat.st_mtime_ns)
            ):
                return True
        return False

    def get(self, job_id: str) -> dict[str, Any]:
        record = self.jobs.get(job_id)
        if record is None:
            raise KeyError(job_id)
        return record.snapshot()

    def cancel(self, job_id: str) -> dict[str, Any]:
        record = self.jobs.get(job_id)
        if record is None:
            raise KeyError(job_id)
        if record.pipeline_job is not None and record.status in {"queued", "running"}:
            record.pipeline_job.cancel()
        return record.snapshot()


class SortJobRecord:
    def __init__(self, id: str, event_id: str, refine_clusters: bool):
        self.id = id
        self.event_id = event_id
        self.refine_clusters = refine_clusters
        self.status = "queued"
        self.progress = 0.0
        self.message = "Waiting for the duck crew."
        self.error = ""
        self.created_at = utc_now()
        self.started_at: str | None = None
        self.finished_at: str | None = None
        self.thread: threading.Thread | None = None
        self.pipeline_job: pipeline_core.SortJob | None = None

    def snapshot(self) -> dict[str, Any]:
        if self.pipeline_job is not None:
            self.progress = float(self.pipeline_job.progress)
            self.message = str(self.pipeline_job.message or self.message)
            if self.status == "running":
                self.status = str(self.pipeline_job.status)
        return {
            "id": self.id,
            "event_id": self.event_id,
            "status": self.status,
            "progress": round(self.progress, 2),
            "message": self.message,
            "current_file": str(
                self.pipeline_job.current_file if self.pipeline_job is not None else ""
            ),
            "error": self.error,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
        }
