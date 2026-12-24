from __future__ import annotations

from pathlib import Path
from typing import Any
import hashlib
import json
import shutil
import time

import numpy as np
from sklearn.metrics import silhouette_score

from .config import DATA_ROOT, MODEL_CACHE_ROOT, FACE_MODEL_FILES, FACE_MODEL_NAME
from .models import AlbumCreate
from .pipeline_service import FaceModelProvider, JobManager
from .queries import EventQueries
from .storage import EventStorage, atomic_json, utc_now


ACCURACY_ROOT = Path(__file__).resolve().parent / "accuracy-data"
PHOTO_ROOT = ACCURACY_ROOT / "Photos"
REPORT_ROOT = ACCURACY_ROOT / "reports"


def verify_inputs() -> None:
    photos = sorted(PHOTO_ROOT.glob("*")) if PHOTO_ROOT.is_dir() else []
    photos = [path for path in photos if path.is_file()]
    if len(photos) != 28:
        raise RuntimeError(f"Expected 28 real photos in {PHOTO_ROOT}; found {len(photos)}.")
    model_dir = (
        Path.home() / ".insightface" / "models" / FACE_MODEL_NAME
        if FACE_MODEL_NAME == "buffalo_l"
        else MODEL_CACHE_ROOT / "face" / "models" / FACE_MODEL_NAME
    )
    missing_models = [name for name in FACE_MODEL_FILES if not (model_dir / name).is_file()]
    if missing_models:
        raise RuntimeError(
            f"{FACE_MODEL_NAME} is unavailable. Supply these model files under "
            f"{model_dir}: {', '.join(missing_models)}"
        )


def assignment_digest(db: dict[str, Any]) -> str:
    assignments = []
    for source_path, info in sorted(db.get("files", {}).items()):
        for face in info.get("faces", []):
            assignments.append(
                {
                    "photo_id": info.get("photo_id"),
                    "face_index": face.get("index"),
                    "cluster": face.get("cluster"),
                }
            )
    canonical = json.dumps(assignments, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def cluster_metrics(event_root: Path, db: dict[str, Any]) -> dict[str, Any]:
    labels: list[int] = []
    vectors: list[np.ndarray] = []
    cluster_vectors: dict[int, list[np.ndarray]] = {}
    for info in db.get("files", {}).values():
        for face in info.get("faces", []):
            embedding_path = face.get("embedding_path")
            cluster = int(face.get("cluster", -1))
            if not embedding_path or cluster < 0:
                continue
            try:
                vector = np.load(event_root / embedding_path, allow_pickle=False)
            except (OSError, ValueError, EOFError):
                continue
            vector = np.asarray(vector, dtype=np.float32)
            norm = float(np.linalg.norm(vector))
            if norm == 0:
                continue
            vector = vector / norm
            labels.append(cluster)
            vectors.append(vector)
            cluster_vectors.setdefault(cluster, []).append(vector)
    matrix = np.stack(vectors) if vectors else np.empty((0, 0))
    silhouette = None
    if matrix.size and len(set(labels)) > 1 and len(set(labels)) < len(labels):
        silhouette = float(silhouette_score(matrix, labels, metric="cosine"))
    cohesions = []
    for values in cluster_vectors.values():
        if len(values) < 2:
            continue
        normalized = np.stack(values)
        similarities = normalized @ normalized.T
        cohesions.append(float(np.mean(similarities[np.triu_indices(len(values), 1)])))
    return {
        "clustered_faces": len(labels),
        "silhouette": silhouette,
        "mean_cohesion": float(np.mean(cohesions)) if cohesions else None,
    }


def wait_for_job(manager: JobManager, job_id: str) -> dict[str, Any]:
    while True:
        job = manager.get(job_id)
        print(
            f"{job['status']:9s} {job['progress']:6.2f}% "
            f"{job['message']} {job['error']}".rstrip(),
            flush=True,
        )
        if job["status"] in {"completed", "error", "cancelled"}:
            return job
        time.sleep(1.5)


def main() -> None:
    verify_inputs()
    storage = EventStorage()
    queries = EventQueries(storage)
    event = storage.create_event(
        "QuackSort 28-photo accuracy benchmark",
        "2026-12-24",
        "ACCURACY",
    )
    target = storage.input_dir(event["id"])
    for source in sorted(PHOTO_ROOT.iterdir()):
        if source.is_file():
            shutil.copy2(source, target / source.name)

    manager = JobManager(storage, FaceModelProvider())
    first = wait_for_job(manager, manager.start_sort(event["id"])["id"])
    if first["status"] != "completed":
        raise RuntimeError(f"First sort failed: {first['message']} {first['error']}")
    first_db = storage.sorting_db(event["id"])
    first_digest = assignment_digest(first_db)

    second = wait_for_job(manager, manager.start_sort(event["id"])["id"])
    if second["status"] != "completed":
        raise RuntimeError(f"Repeat sort failed: {second['message']} {second['error']}")
    db = storage.sorting_db(event["id"])
    second_digest = assignment_digest(db)

    face_count = sum(
        len(info.get("faces", []))
        for info in db.get("files", {}).values()
        if info.get("status") == "done"
    )
    metrics = cluster_metrics(storage.output_dir(event["id"]), db)
    album = queries.create_album(
        event["id"],
        AlbumCreate(
            name="Top quality benchmark",
            thresholds={"total_score": 50, "image.image_quality_score": 40},
            limit=12,
        ),
    )
    graph = queries.connections(event["id"])
    groups = queries.group_cards(event["id"])
    quality_records = [
        info.get("quality_scores", {})
        for info in db.get("files", {}).values()
        if info.get("status") == "done" and isinstance(info.get("quality_scores"), dict)
    ]
    mean_photo_quality = float(
        np.mean(
            [
                float(scores.get("total_score", 0))
                for scores in quality_records
                if np.isfinite(float(scores.get("total_score", 0)))
            ]
        )
    )
    report = {
        "face_model": FACE_MODEL_NAME,
        "event_id": event["id"],
        "generated_at": utc_now(),
        "input_photos": 28,
        "processed_photos": sum(
            1 for info in db.get("files", {}).values() if info.get("status") == "done"
        ),
        "failed_photos": sum(
            1 for info in db.get("files", {}).values() if info.get("status") != "done"
        ),
        "detected_faces": face_count,
        "clustered_faces": metrics["clustered_faces"],
        "noise_faces": face_count - metrics["clustered_faces"],
        "coverage": metrics["clustered_faces"] / face_count if face_count else 0,
        "clusters": len(db.get("clusters", {})),
        "silhouette": metrics["silhouette"],
        "mean_cohesion": metrics["mean_cohesion"],
        "mean_photo_quality": mean_photo_quality,
        "connections": len(graph.get("elements", {}).get("edges", [])),
        "group_cards": len(groups),
        "album_photo_count": album["photo_count"],
        "repeatability": {
            "passed": first_digest == second_digest,
            "first": first_digest,
            "second": second_digest,
        },
        "note": (
            "These are unsupervised quality and repeatability metrics. "
            "Labeled identity accuracy still requires verified person ground truth."
        ),
    }
    REPORT_ROOT.mkdir(parents=True, exist_ok=True)
    atomic_json(REPORT_ROOT / "accuracy_report.json", report)
    print(json.dumps(report, indent=2))
    print(f"Report: {REPORT_ROOT / 'accuracy_report.json'}")


if __name__ == "__main__":
    main()
