from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import api
from backend.main import app
from backend.pipeline_service import FaceModelProvider, JobManager
from backend.queries import EventQueries
from backend.storage import EventStorage


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    storage = EventStorage(tmp_path)
    model_provider = FaceModelProvider()
    jobs = JobManager(storage, model_provider)
    queries = EventQueries(storage)
    monkeypatch.setattr(api, "storage", storage)
    monkeypatch.setattr(api, "jobs", jobs)
    monkeypatch.setattr(api, "queries", queries)
    monkeypatch.setattr(api, "face_models", model_provider)
    with TestClient(app) as test_client:
        yield test_client
