from pathlib import Path
import os


BACKEND_ROOT = Path(__file__).resolve().parent
DATA_ROOT = Path(
    os.environ.get("QUACKSORT_DATA_ROOT", BACKEND_ROOT / "data")
).expanduser().resolve()
MODEL_CACHE_ROOT = Path(
    os.environ.get("QUACKSORT_MODEL_CACHE", BACKEND_ROOT / "model-cache")
).expanduser().resolve()

FACE_MODEL_NAME = os.environ.get("QUACKSORT_FACE_MODEL", "auraface")
FACE_MODEL_REVISION = os.environ.get(
    "QUACKSORT_FACE_REVISION",
    "af6d057c9b0ec4071d4c49c80e3539258798b609",
)
FACE_MODEL_REPOSITORY = os.environ.get("QUACKSORT_FACE_REPOSITORY", "fal/AuraFace-v1")
FACE_MODEL_FILES_BY_NAME = {
    "auraface": ("glintr100.onnx", "scrfd_10g_bnkps.onnx", "2d106det.onnx"),
    "buffalo_l": ("w600k_r50.onnx", "det_10g.onnx", "2d106det.onnx"),
}
FACE_MODEL_FILES = FACE_MODEL_FILES_BY_NAME.get(
    FACE_MODEL_NAME, ("glintr100.onnx", "scrfd_10g_bnkps.onnx", "2d106det.onnx")
)
FACE_ALLOWED_MODULES = ("detection", "recognition", "landmark_2d_106")
FACE_CTX_ID = int(os.environ.get("QUACKSORT_FACE_CTX_ID", "-1"))
FACE_DET_SIZE = int(os.environ.get("QUACKSORT_FACE_DET_SIZE", "640"))

API_PREFIX = "/api"


def ensure_storage() -> None:
    DATA_ROOT.mkdir(parents=True, exist_ok=True)
    (MODEL_CACHE_ROOT / "face").mkdir(parents=True, exist_ok=True)
