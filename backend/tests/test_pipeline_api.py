from pathlib import Path
import numpy as np

from fastapi.testclient import TestClient

from backend.api import jobs, queries, router, storage
from backend.main import app
from backend.models import AlbumCreate
from backend.pipeline_service import EnrollmentService, FaceModelProvider, JobManager
from backend.storage import EventStorage, atomic_json
from backend.queries import EventQueries


def test_event_and_album_workflow(tmp_path: Path) -> None:
    local_storage = EventStorage(tmp_path)
    event = local_storage.create_event("Integration wedding", "2026-06-12", "123456")
    output = local_storage.output_dir(event["id"])
    source = local_storage.input_dir(event["id"]) / "photo.jpg"
    source.write_bytes(b"fixture")
    db = {
        "files": {
            str(source): {
                "status": "done",
                "photo_id": "abc123",
                "original_name": "photo.jpg",
                "output_name": "abc123.jpg",
                "faces": [{"cluster": 3, "index": 4}],
                "quality_scores": {
                    "total_score": 0.8,
                    "face": {
                        "face_quality_score": 0.75,
                        "best_face_area_ratio": 0.04,
                        "best_face_pose_proxy": 0.9,
                        "n_faces": 1,
                    },
                    "image": {
                        "global_sharpness": 120,
                        "exposure_score": 0.9,
                        "image_quality_score": 0.85,
                    },
                    "composition": {"composition_score": 0.7},
                    "clutter": {"clutter_score": 0.65},
                },
            }
        },
        "clusters": {
            "3": {
                "cluster_id": 3,
                "name": "Person 3",
                "count": 1,
                "radius": 0.04,
            }
        },
        "cluster_names": {"3": "Person 3"},
        "next_face_index": 1,
    }
    atomic_json(output / "sorting_db.json", db)

    local_queries = EventQueries(local_storage)
    album = local_queries.create_album(
        event["id"],
        AlbumCreate(
            name="Best moments",
            person_ids=[3],
            thresholds={"total_score": 50},
        ),
    )

    assert album["photo_count"] == 1
    assert album["photo_ids"] == ["abc123"]
    assert local_queries.people(event["id"])[0]["photo_count"] == 1
    assert local_queries.people(event["id"])[0]["name"] == "Quack 1"
    assert local_queries.person_photos(event["id"], 3)[0]["id"] == "abc123"
    assert local_queries.group_cards(event["id"]) == []


def test_api_health(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_api_event_round_trip(client: TestClient) -> None:
    response = client.post(
        "/api/events",
        json={"name": "Mobile launch", "invite_code": "A1B2C3"},
    )
    assert response.status_code == 201
    event = response.json()
    assert client.get(f"/api/events/{event['id']}").status_code == 200
    assert any(item["id"] == event["id"] for item in client.get("/api/events").json())


def test_event_code_sync_and_capabilities(client: TestClient) -> None:
    created = client.post(
        "/api/events",
        json={"name": "Synced desktop event", "invite_code": "SYNC42"},
    ).json()
    joined = client.post(
        "/api/sync/join",
        json={"event_code": "sync42", "device_name": "test-mobile"},
    )
    assert joined.status_code == 200
    assert joined.json()["event"]["id"] == created["id"]
    assert joined.json()["manifest"]["revision"]

    capabilities = client.get("/api/capabilities").json()["features"]
    assert capabilities["desktop_event_code_sync"] is True
    assert capabilities["quality_albums"] is True
    assert capabilities["manual_cluster_merge"] is False


def test_unsorted_photo_is_visible_before_sorting(tmp_path: Path) -> None:
    from PIL import Image
    from backend.storage import EventStorage
    from backend.queries import EventQueries

    storage = EventStorage(tmp_path)
    event = storage.create_event("Pending photos")
    image_path = storage.input_dir(event["id"]) / "new-photo.jpg"
    Image.new("RGB", (20, 20), "#1F6F78").save(image_path)

    event_after = storage.get_event(event["id"])
    photo = EventQueries(storage).photos(event["id"])[0]

    assert event_after["photo_count"] == 1
    assert event_after["sorted_photo_count"] == 0
    assert event_after["pending_photo_count"] == 1
    assert photo["status"] == "pending"
    assert photo["id"]
    assert photo["thumbnail_url"].endswith(photo["id"])


def test_mobile_identity_templates_and_corrections(client: TestClient) -> None:
    from backend import api

    event = client.post(
        "/api/events",
        json={"name": "Identity review", "invite_code": "IDENT1"},
    ).json()
    enrollment_dir = api.storage.event_root(event["id"]) / "Enrollments"
    enrollment_dir.mkdir(parents=True, exist_ok=True)
    np.save(enrollment_dir / "person.npy", np.array([1.0, 0.0, 0.0], dtype=np.float32))
    atomic_json(
        enrollment_dir / "enrollments.json",
        {
            "version": 1,
            "people": [
                {
                    "id": "person-1",
                    "name": "Alex Smith",
                    "embedding_path": "Enrollments/person.npy",
                    "_face_quality": 0.9,
                }
            ],
        },
    )

    templates = client.get(
        f"/api/events/{event['id']}/identity-templates"
    )
    assert templates.status_code == 200
    assert templates.json() == [
        {
            "id": "person-1",
            "name": "Alex Smith",
            "embedding": [1.0, 0.0, 0.0],
            "quality": 0.9,
        }
    ]

    correction = client.post(
        f"/api/events/{event['id']}/identity-corrections",
        json={
            "cluster_id": 7,
            "enrollment_id": "person-1",
            "decision": "confirm",
            "alias": "Alex",
            "client_id": "pixel-test",
        },
    )
    assert correction.status_code == 201
    corrections = client.get(
        f"/api/events/{event['id']}/identity-corrections"
    ).json()
    assert corrections[-1]["cluster_id"] == 7
    assert corrections[-1]["alias"] == "Alex"
    assert "photo" not in corrections[-1]
    refreshed_templates = client.get(
        f"/api/events/{event['id']}/identity-templates"
    ).json()
    assert refreshed_templates[0]["name"] == "Alex"
