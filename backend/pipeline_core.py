"""Production sorting core extracted from main_sorting_pipeline.ipynb."""
from __future__ import annotations
import os
import sys
import json
import math
import argparse
import hashlib
import tempfile
import threading
import traceback
import shutil
import re
import importlib
from collections import defaultdict
from itertools import combinations
from datetime import datetime, timezone
from dataclasses import dataclass, asdict, field
from typing import Any, Dict, List, Optional, Tuple
FACE_MODEL_NAME = os.getenv("QUACKSORT_FACE_MODEL", "auraface")
import cv2
import numpy as np


# Production utilities copied from utils.py

IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff")

def is_image_file(fn: str) -> bool:
    return fn.lower().endswith(IMG_EXTS)

def ensure_dir(d: str):
    if d and not os.path.exists(d):
        os.makedirs(d, exist_ok=True)

def l2norm(x: np.ndarray) -> np.ndarray:
    norm = np.linalg.norm(x)
    return x / (norm + 1e-6) if norm > 0 else x

def norm_path(p: str) -> str:
    """
    Stable path normalization for Windows/macOS/Linux.
    """
    return os.path.normpath(os.path.abspath(p)).replace('\\', '/')

# Production model identity copied from core/face_model.py


import os

FACE_MODEL = "auraface"
FACE_MODEL_REVISION = "af6d057c9b0ec4071d4c49c80e3539258798b609"
FACE_MODEL_FILES = (
    "glintr100.onnx",
    "scrfd_10g_bnkps.onnx",
    "LICENSE.md",
    "README.md",
)


def face_model_identity(model: str = FACE_MODEL) -> str:
    if model == FACE_MODEL:
        return f"{model}@{FACE_MODEL_REVISION}"
    return model


def model_directory(insightface_root: str, model: str = FACE_MODEL) -> str:
    return os.path.join(insightface_root, "models", model)


def validate_face_model_files(insightface_root: str, model: str = FACE_MODEL) -> None:
    if model != FACE_MODEL:
        return

    model_dir = model_directory(insightface_root, model)
    missing = [
        filename for filename in FACE_MODEL_FILES
        if not os.path.isfile(os.path.join(model_dir, filename))
        or os.path.getsize(os.path.join(model_dir, filename)) == 0
    ]
    if missing:
        raise FileNotFoundError(
            f"AuraFace files are missing from '{model_dir}': {', '.join(missing)}. "
            "Run 'python download_model.py' to prepare the model."
        )


def invalidate_sorting_cache(db_data: dict, model: str = FACE_MODEL) -> bool:
    """Discard face-derived event data when its model identity is unknown or changed."""
    model_id = face_model_identity(model)
    files = db_data.get("files") or {}
    has_face_data = any(
        isinstance(entry, dict) and (
            entry.get("status") == "done"
            or bool(entry.get("faces"))
        )
        for entry in files.values()
    )
    if db_data.get("face_model") == model_id or not has_face_data:
        return False

    for entry in files.values():
        if isinstance(entry, dict):
            entry["status"] = "pending"
            entry["faces"] = []

    db_data["cluster_names"] = {}
    db_data["cluster_embeddings"] = {}
    db_data["cluster_median_distances"] = {}
    db_data["clusters"] = {}
    db_data["next_face_index"] = 0
    db_data["next_cluster_id"] = 0
    return True


# Production scorer copied from core/photo_scoring.py

#!/usr/bin/env python3
"""
create_album.py

Usage:
  python create_album.py Sorted
  python create_album.py Sorted --out Album
  python create_album.py path/to/image.jpg
  python create_album.py path/to/image.jpg --print

What it does:
- Accepts either a directory or a single image path.
- If directory: recursively scans for images under it (your "Sorted/<Person>/*" layout works).
- Computes multiple quality metrics per image:
    * face_quality_score (from face detection confidence, size, pose-ish, face sharpness, border-cut penalty)
    * image_quality_score (global sharpness + exposure)
    * composition_score (main face position + cut-off penalty)
    * clutter_score (edge density outside face region; lower clutter => higher score)
- Produces a final total_score and a human-readable description of how it was calculated.
- Outputs a JSON report:
    * For folder input: writes <out>/album_report.json (default out="Album" next to input)
    * For single image: prints JSON to stdout (and optionally writes to out)

Dependencies:
- opencv-python
- numpy
- insightface

Note:
- Metrics here are practical heuristics (fast + robust) and designed to be extended.
"""

import os
import sys
import json
import math
import argparse
from dataclasses import dataclass, asdict, field
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
FACE_MODEL = FACE_MODEL_NAME

# ----------------------------
# Constants / Helpers
# ----------------------------

IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff")

def is_image_file(path: str) -> bool:
    return path.lower().endswith(IMG_EXTS)

def ensure_dir(d: str) -> None:
    os.makedirs(d, exist_ok=True)

def clamp01(x: float) -> float:
    return float(max(0.0, min(1.0, x)))

def safe_read_image(path: str) -> Optional[np.ndarray]:
    img = cv2.imread(path)
    return img

def safe_read_image_reduced(path: str, scale: float = 0.4) -> Optional[np.ndarray]:
    """
    Read image and resize to a fraction of original size for faster processing.

    Args:
        path: Path to image
        scale: Scale factor (0.4 = 40% of original, 16% of pixels)

    Returns:
        Resized image or None if read failed
    """
    img = cv2.imread(path)
    if img is None:
        return None

    h, w = img.shape[:2]
    new_h, new_w = max(1, int(h * scale)), max(1, int(w * scale))

    # Use high-quality downscaling: LANCZOS4
    resized = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_LANCZOS4)
    return resized

def laplacian_var(gray: np.ndarray) -> float:
    """Variance of Laplacian (simple blur / sharpness proxy). Higher = sharper."""
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())

def to_gray(img_bgr: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)

def percentile_clip(x: float, lo: float, hi: float) -> float:
    return float(max(lo, min(hi, x)))

def norm_abs_path(p: str) -> str:
    return os.path.normcase(os.path.abspath(p))

# ----------------------------
# InsightFace init (lazy)
# ----------------------------

_FACE_APP = None

def get_face_app(model: str = FACE_MODEL,
                 ctx_id: int = -1,
                 det_size: int = 640,
                 insightface_home: Optional[str] = None):
    global _FACE_APP
    if _FACE_APP is not None:
        return _FACE_APP

    # Decide root: only use a string, never None
    root = None
    if insightface_home and isinstance(insightface_home, str):
        root = insightface_home
        os.environ["INSIGHTFACE_HOME"] = insightface_home
    else:
        env_root = os.environ.get("INSIGHTFACE_HOME")
        if env_root and isinstance(env_root, str) and env_root.strip():
            root = env_root
        else:
            # Default to repository/app-local insightface dir instead of user profile cache.
            root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "insightface"))
            os.environ["INSIGHTFACE_HOME"] = root

    from insightface.app import FaceAnalysis

    validate_face_model_files(root, model)
    # Important: only pass root if not None
    if root:
        app = FaceAnalysis(name=model, root=root, allowed_modules=["detection", "recognition"])
    else:
        app = FaceAnalysis(name=model, allowed_modules=["detection", "recognition"])

    app.prepare(ctx_id=ctx_id, det_size=(det_size, det_size))
    _FACE_APP = app
    return _FACE_APP

# ----------------------------
# Metric dataclasses
# ----------------------------

@dataclass
class FaceMetrics:
    n_faces: int = 0
    eyes_open_score: float = 0.0        # mean landmark-based estimate, not a blink detector
    best_det_score: float = 0.0          # detector confidence
    best_face_area_ratio: float = 0.0    # bbox area / image area
    best_face_sharpness: float = 0.0     # laplacian var on face crop
    best_face_border_penalty: float = 0.0# 0..1 penalty if bbox touches border
    best_face_pose_proxy: float = 0.0    # 0..1 (1=more frontal-ish)
    face_quality_score: float = 0.0      # 0..1

@dataclass
class ImageMetrics:
    global_sharpness: float = 0.0        # laplacian var on full image
    exposure_score: float = 0.0          # 0..1
    image_quality_score: float = 0.0     # 0..1

@dataclass
class CompositionMetrics:
    main_face_rule_of_thirds: float = 0.0  # 0..1
    composition_score: float = 0.0         # 0..1

@dataclass
class ClutterMetrics:
    edge_density_bg: float = 0.0         # fraction of edge pixels outside face
    clutter_score: float = 0.0           # 0..1 (higher means less clutter)

@dataclass
class AlbumScore:
    path: str = ""
    person: Optional[str] = None
    face: FaceMetrics = field(default_factory=FaceMetrics)
    image: ImageMetrics = field(default_factory=ImageMetrics)
    composition: CompositionMetrics = field(default_factory=CompositionMetrics)
    clutter: ClutterMetrics = field(default_factory=ClutterMetrics)

    total_score: float = 0.0            # 0..1
    total_score_breakdown: Dict[str, Any] = field(default_factory=dict)
    description: str = ""
    warnings: List[str] = field(default_factory=list)

# ----------------------------
# Metric functions (separate)
# ----------------------------

def face_border_penalty(bbox: np.ndarray, w: int, h: int, margin: int = 3) -> float:
    """Penalty if face is cut off / touches image borders (0..1)."""
    x1, y1, x2, y2 = [int(v) for v in bbox]
    touches = 0
    if x1 <= margin: touches += 1
    if y1 <= margin: touches += 1
    if x2 >= w - margin: touches += 1
    if y2 >= h - margin: touches += 1
    # 0 if not touching, up to 1 if touching many borders
    return clamp01(touches / 4.0)

def pose_proxy_from_landmarks(face) -> float:
    """
    A cheap "frontal-ish" proxy using 5-point landmarks if available.
    Many InsightFace models provide face.kps (5x2).
    We estimate symmetry: if nose is centered between eyes and mouth corners are roughly symmetric.
    Output 0..1 where 1 is better (more frontal).
    """
    kps = getattr(face, "kps", None)
    if kps is None:
        return 0.5  # unknown => neutral

    kps = np.asarray(kps, dtype=np.float32)
    if kps.shape != (5, 2):
        return 0.5

    # indices often: left_eye, right_eye, nose, left_mouth, right_mouth
    le, re, nose, lm, rm = kps
    eye_mid = 0.5 * (le + re)
    mouth_mid = 0.5 * (lm + rm)

    # nose should be near line between eye_mid and mouth_mid in x
    # also left/right distances should be similar
    eye_dist = np.linalg.norm(re - le) + 1e-6
    nose_offset_x = abs(nose[0] - eye_mid[0]) / eye_dist
    mouth_sym = abs((nose[0] - lm[0]) - (rm[0] - nose[0])) / eye_dist

    # Convert to score: smaller offsets => higher score
    raw = 1.0 - (0.9 * nose_offset_x + 0.6 * mouth_sym)
    return clamp01(raw)

def eye_open_ratio(face) -> float:
    """
    Approximate eye openness from 5-point landmarks.
    Returns 0..1 (1 = open, 0 = closed).
    """
    kps = getattr(face, "kps", None)

    if kps is None:
        return 1.0  # assume open if unknown

    kps = np.asarray(kps, dtype=np.float32)
    if kps.shape != (5, 2):
        return 1.0

    # left eye, right eye, nose, left mouth, right mouth
    le, re, _, lm, rm = kps

    eye_dist = np.linalg.norm(re - le) + 1e-6
    mouth_dist = np.linalg.norm(rm - lm) + 1e-6

    # heuristic: eyes open => eye_dist relatively large vs mouth
    ratio = eye_dist / mouth_dist

    # normalize
    return clamp01((ratio - 0.6) / (1.4 - 0.6))


def compute_face_metrics(img_bgr: np.ndarray, path: str, app) -> FaceMetrics:
    h, w = img_bgr.shape[:2]
    img_area = float(w * h + 1e-12)

    out = FaceMetrics()

    try:
        faces = app.get(img_bgr)
    except Exception:
        faces = []

    out.n_faces = len(faces)

    if not faces:
        out.face_quality_score = 0.0
        return out

    # ---------- Collect good faces ----------
    valid_faces = []

    for f in faces:
        det = float(getattr(f, "det_score", 0.0))

        # Only use reliable detections
        if det < 0.80:
            continue

        x1, y1, x2, y2 = [float(v) for v in f.bbox]
        area = max(0.0, (x2 - x1)) * max(0.0, (y2 - y1))

        if area <= 0:
            continue

        valid_faces.append((f, det, area))

    if not valid_faces:
        out.face_quality_score = 0.0
        return out

    # ---------- Area score: sum of good faces ----------
    total_face_area = sum(a for _, _, a in valid_faces)
    face_area_ratio = total_face_area / img_area

    # normalize (1%..20% → 0..1)
    area01 = clamp01((face_area_ratio - 0.01) / (0.20 - 0.01))

    # ---------- Per-face quality ----------
    per_face_scores = []
    face_sharpnesses = []

    for f, det, area in valid_faces:

        x1, y1, x2, y2 = [int(max(0, v)) for v in f.bbox]
        x2 = min(x2, w)
        y2 = min(y2, h)

        crop = img_bgr[y1:y2, x1:x2]

        # Face sharpness
        if crop.size > 0:
            sharp = laplacian_var(to_gray(crop))
        else:
            sharp = 0.0
        face_sharpnesses.append(sharp)

        sharp01 = clamp01((sharp - 40.0) / (250.0 - 40.0))

        # Border penalty
        border_pen = face_border_penalty(f.bbox, w, h)
        border_good = 1.0 - border_pen

        # Pose proxy
        pose01 = clamp01(pose_proxy_from_landmarks(f))

        # Eye openness
        eye_open = eye_open_ratio(f)

        # If eyes closed → strong penalty
        # Not used here, apparently was racist towards Asians
        eye_factor = 0.3 if eye_open < 0.35 else 1.0

        # Per-face quality
        face_score = (
            0.30 * clamp01(det) +
            0.30 * sharp01 +
            0.20 * pose01 +
            0.20 * border_good
        )

        #face_score *=
        # Blend eye openness smoothly (no hard cutoff)
        face_score = 0.8 * face_score + 0.2 * eye_open

        per_face_scores.append(face_score)

    # ---------- Aggregate ----------
    out.eyes_open_score = float(np.mean([eye_open_ratio(f) for f, _, _ in valid_faces]))
    avg_face_score = float(np.mean(per_face_scores))

    # Store best for debug
    out.best_det_score = max(det for _, det, _ in valid_faces)
    out.best_face_area_ratio = face_area_ratio
    out.best_face_sharpness = max(face_sharpnesses)

    out.best_face_border_penalty = min(
        face_border_penalty(f.bbox, w, h) for f, _, _ in valid_faces
    )

    out.best_face_pose_proxy = max(
        pose_proxy_from_landmarks(f) for f, _, _ in valid_faces
    )

    # ---------- Final face score ----------
    # Combine average face quality + total face coverage
    face_quality = (
        0.65 * avg_face_score +
        0.35 * area01
    )

    out.face_quality_score = clamp01(face_quality)
    return out

def compute_exposure_score(img_bgr: np.ndarray) -> float:
    """
    Very practical exposure score:
    - penalize too many pixels near 0 (underexposed) or near 255 (overexposed).
    """
    gray = to_gray(img_bgr)
    # Normalize to 0..255
    hist = cv2.calcHist([gray], [0], None, [256], [0, 256]).flatten()
    total = float(gray.size)

    low = float(hist[:10].sum() / (total + 1e-12))
    high = float(hist[245:].sum() / (total + 1e-12))

    # If low/high are small => good. If large => bad.
    penalty = clamp01((low + high) / 0.35)  # 0.35 is a heuristic "too much clipping"
    return clamp01(1.0 - penalty)

def compute_image_metrics(img_bgr: np.ndarray) -> ImageMetrics:
    out = ImageMetrics()
    gray = to_gray(img_bgr)

    gsharp = laplacian_var(gray)
    exposure = compute_exposure_score(img_bgr)

    # Normalize global sharpness to 0..1 (heuristic)
    gsharp01 = clamp01((gsharp - 30.0) / (220.0 - 30.0))  # 30..220 => 0..1

    out.global_sharpness = float(gsharp)
    out.exposure_score = float(exposure)

    out.image_quality_score = clamp01(0.65 * gsharp01 + 0.35 * exposure)
    return out

def rule_of_thirds_score(cx: float, cy: float, w: int, h: int) -> float:
    """
    Score how close (cx,cy) is to rule-of-thirds intersections or center.
    Album shots often look good if subject is near thirds OR centered.
    """
    thirds_x = [w / 3.0, 2 * w / 3.0]
    thirds_y = [h / 3.0, 2 * h / 3.0]
    targets = [(x, y) for x in thirds_x for y in thirds_y] + [(w / 2.0, h / 2.0)]

    d = min(math.hypot(cx - tx, cy - ty) for tx, ty in targets)
    diag = math.hypot(w, h) + 1e-6
    # closer => higher
    return clamp01(1.0 - (d / (0.35 * diag)))  # 0.35 diag is heuristic tolerance

def compute_composition_metrics(img_bgr: np.ndarray, face_metrics: FaceMetrics, app) -> CompositionMetrics:
    out = CompositionMetrics()
    h, w = img_bgr.shape[:2]

    try:
        faces = app.get(img_bgr)
    except Exception:
        faces = []

    if not faces:
        out.main_face_rule_of_thirds = 0.0
        out.composition_score = 0.0
        return out

    # largest face
    def area(f):
        x1, y1, x2, y2 = f.bbox
        return float(max(0.0, (x2 - x1)) * max(0.0, (y2 - y1)))

    main = max(faces, key=area)
    x1, y1, x2, y2 = [float(v) for v in main.bbox]
    cx = 0.5 * (x1 + x2)
    cy = 0.5 * (y1 + y2)

    thirds = rule_of_thirds_score(cx, cy, w, h)

    # Penalize cut-off face
    border_good = 1.0 - clamp01(face_metrics.best_face_border_penalty)

    out.main_face_rule_of_thirds = thirds
    out.composition_score = clamp01(0.70 * thirds + 0.30 * border_good)
    return out

def compute_clutter_metrics(img_bgr: np.ndarray, app) -> ClutterMetrics:
    """
    Approximate background clutter:
    - Compute edge map
    - Mask out face regions (largest face)
    - Edge density outside face -> clutter
    Lower clutter => higher clutter_score.
    """
    out = ClutterMetrics()
    h, w = img_bgr.shape[:2]
    gray = to_gray(img_bgr)

    edges = cv2.Canny(gray, 80, 160)
    edges01 = (edges > 0).astype(np.uint8)

    # mask face region (largest)
    mask = np.ones((h, w), dtype=np.uint8)

    try:
        faces = app.get(img_bgr)
    except Exception:
        faces = []

    if faces:
        def area(f):
            x1, y1, x2, y2 = f.bbox
            return float(max(0.0, (x2 - x1)) * max(0.0, (y2 - y1)))
        main = max(faces, key=area)
        x1, y1, x2, y2 = [int(max(0, v)) for v in main.bbox]
        x2 = min(x2, w)
        y2 = min(y2, h)
        # Expand a bit around face
        pad = int(0.06 * min(w, h))
        x1 = max(0, x1 - pad); y1 = max(0, y1 - pad)
        x2 = min(w, x2 + pad); y2 = min(h, y2 + pad)
        mask[y1:y2, x1:x2] = 0

    bg_edges = edges01[mask == 1]
    if bg_edges.size == 0:
        out.edge_density_bg = 0.0
        out.clutter_score = 1.0
        return out

    edge_density = float(bg_edges.mean())  # 0..1
    # Convert to score: lower density => better
    # Heuristic: 0.03 is "clean", 0.12 is "busy"
    clutter_score = clamp01(1.0 - (edge_density - 0.03) / (0.12 - 0.03))
    out.edge_density_bg = edge_density
    out.clutter_score = clutter_score
    return out

# ----------------------------
# Total scoring
# ----------------------------

def compute_total_score(face_q: float, img_q: float, comp_q: float, clutter_q: float, n_faces: int) -> Tuple[float, Dict[str, Any], str]:
    """
    Total score = weighted blend of the sub-scores.
    For group photos, you might later adjust weighting based on n_faces.
    """
    weights = {
        "face_quality_score": 0.25,
        "image_quality_score": 0.35,
        "composition_score": 0.25,
        "clutter_score": 0.15,
    }

    total = (
        weights["face_quality_score"] * face_q +
        weights["image_quality_score"] * img_q +
        weights["composition_score"] * comp_q +
        weights["clutter_score"] * clutter_q
    )
    total = clamp01(total)

    desc = (
        "total_score = 0.25*face_quality_score + 0.35*image_quality_score + "
        "0.25*composition_score + 0.15*clutter_score. "
        "face_quality_score combines detector confidence, face size, face sharpness, pose proxy, and border-cut penalty. "
        "image_quality_score combines global sharpness (Laplacian variance) and exposure. "
        "composition_score uses rule-of-thirds proximity plus border-cut penalty. "
        "clutter_score is based on edge density outside the main face region."
    )

    breakdown = {
        "weights": weights,
        "inputs": {
            "face_quality_score": face_q,
            "image_quality_score": img_q,
            "composition_score": comp_q,
            "clutter_score": clutter_q,
            "n_faces": n_faces,
        }
    }
    return total, breakdown, desc

# ----------------------------
# Scoring one image
# ----------------------------

def infer_person_from_path(root_dir: str, image_path: str) -> Optional[str]:
    """
    If your layout is Sorted/<Person>/<images>, infer person name.
    Works for nested directories too; uses the directory directly under root_dir.
    """
    try:
        rel = os.path.relpath(image_path, root_dir)
        parts = rel.split(os.sep)
        if len(parts) >= 2:
            return parts[0]
    except Exception:
        pass
    return None

def score_image(image_path: str, root_dir_for_person: Optional[str], app, use_reduced: bool = True, scale: float = 0.4) -> AlbumScore:
    """
    Score an image for album quality.

    Args:
        image_path: Path to image
        root_dir_for_person: Optional root dir for person inference
        app: FaceAnalysis app instance
        use_reduced: If True, reduce resolution to scale% for faster processing (default True for albums)
        scale: Scale factor for reduction (0.4 = 40% = 16% of pixels)

    Returns:
        AlbumScore object with metrics
    """
    rec = AlbumScore(path=norm_abs_path(image_path))
    if root_dir_for_person:
        rec.person = infer_person_from_path(root_dir_for_person, image_path)

    # Use reduced resolution for faster processing in album creation
    if use_reduced:
        img = safe_read_image_reduced(image_path, scale=scale)
    else:
        img = safe_read_image(image_path)

    if img is None:
        rec.warnings.append("Image unreadable")
        rec.total_score = 0.0
        rec.description = "Image unreadable; score=0."
        return rec

    # Detect once and share the same faces across all metrics.
    detected = app.get(img)
    class CachedFaces:
        def get(self, image):
            return detected
    app = CachedFaces()

    # Compute metrics via separate functions
    rec.face = compute_face_metrics(img, image_path, app)
    rec.image = compute_image_metrics(img)
    rec.composition = compute_composition_metrics(img, rec.face, app)
    rec.clutter = compute_clutter_metrics(img, app)

    # Total
    total, breakdown, desc = compute_total_score(
        rec.face.face_quality_score,
        rec.image.image_quality_score,
        rec.composition.composition_score,
        rec.clutter.clutter_score,
        rec.face.n_faces
    )
    rec.total_score = total
    rec.total_score_breakdown = breakdown
    rec.description = desc

    # Some quick warnings
    if rec.face.n_faces == 0:
        rec.warnings.append("No face detected")
    if rec.image.exposure_score < 0.35:
        rec.warnings.append("Likely over/under-exposed")
    if rec.image.image_quality_score < 0.25:
        rec.warnings.append("Low overall image quality")

    return rec

# ----------------------------
# Folder processing
# ----------------------------

def iter_images_in_dir(root_dir: str) -> List[str]:
    out = []
    for base, _, files in os.walk(root_dir):
        for fn in files:
            p = os.path.join(base, fn)
            if is_image_file(p):
                out.append(p)
    out.sort()
    return out

def write_json(path: str, obj: Any) -> None:
    ensure_dir(os.path.dirname(path) or ".")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)

# ----------------------------
# Main CLI
# ----------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input", help="Path to a directory (e.g. Sorted) or a single image file.")
    ap.add_argument("--out", default=None, help="Output directory. Default: <input>/../Album for folder, or ./Album for single.")
    ap.add_argument("--model", default=FACE_MODEL, help=f"InsightFace model name (default: {FACE_MODEL}).")
    ap.add_argument("--cpu", action="store_true", help="Force CPU (ctx_id=-1). Default is CPU anyway.")
    ap.add_argument("--det-size", type=int, default=640, help="Detector size (default 640).")
    ap.add_argument("--insightface-home", default=None, help="Optional INSIGHTFACE_HOME override.")
    ap.add_argument("--print", action="store_true", help="Print JSON to stdout (always true for single file).")
    args = ap.parse_args()

    input_path = args.input
    input_abs = norm_abs_path(input_path)
    is_file = os.path.isfile(input_abs)
    is_dir = os.path.isdir(input_abs)

    if not is_file and not is_dir:
        print(f"ERROR: input not found: {input_path}", file=sys.stderr)
        sys.exit(2)

    ctx_id = -1 if args.cpu else -1  # default to CPU for stability
    app = get_face_app(model=args.model, ctx_id=ctx_id, det_size=args.det_size, insightface_home=args.insightface_home)

    if is_file:
        if not is_image_file(input_abs):
            print(f"ERROR: not a supported image file: {input_abs}", file=sys.stderr)
            sys.exit(2)

        out_dir = args.out or os.path.join(os.getcwd(), "Album")
        ensure_dir(out_dir)

        rec = score_image(input_abs, root_dir_for_person=None, app=app)
        payload = asdict(rec)

        out_json = os.path.join(out_dir, "single_image_report.json")
        write_json(out_json, payload)

        if args.print or True:
            print(json.dumps(payload, indent=2))

        return

    # Directory mode
    root_dir = input_abs
    out_dir = args.out
    if out_dir is None:
        parent = os.path.dirname(root_dir.rstrip(os.sep))
        out_dir = os.path.join(parent if parent else os.getcwd(), "Album")
    ensure_dir(out_dir)

    images = iter_images_in_dir(root_dir)
    report: Dict[str, Any] = {
        "input_root": root_dir,
        "n_images": len(images),
        "scoring": {
            "notes": "Scores are heuristic 0..1. Extend/tune weights as you like.",
        },
        "images": [],
    }

    for p in images:
        rec = score_image(p, root_dir_for_person=root_dir, app=app)
        report["images"].append(asdict(rec))

    # Sort highest first (useful)
    report["images"].sort(key=lambda r: float(r.get("total_score", 0.0)), reverse=True)

    out_json = os.path.join(out_dir, "album_report.json")
    write_json(out_json, report)

    # Optional: summary on CLI
    topk = report["images"][:10]
    print(f"Wrote report: {out_json}")
    print("Top 10 images by total_score:")
    for i, r in enumerate(topk, 1):
        print(f"{i:2d}. {r['total_score']:.3f}  {r.get('person','-') or '-':12s}  {os.path.basename(r['path'])}")

# Production photo identity and quality-cache modules

"""Persistent, event-local photo identities; original files are never renamed."""
import hashlib
import json
import os
import tempfile
import threading

_LOCK = threading.RLock()
_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"
_SPACE = 36 ** 6
_OUTPUTS = {"Sorted", "Thumbs", "Album", "AlbumThumbs"}


def _key(path):
    return os.path.normcase(os.path.abspath(path))


def _encode(number):
    chars = []
    for _ in range(6):
        number, digit = divmod(number, 36)
        chars.append(_ALPHABET[digit])
    return "".join(reversed(chars))


def photo_records(event_root, paths):
    """Allocate under one process-wide lock and atomically persist before use.

    Retain deleted sources in the registry so their IDs are never recycled.
    Corrupt registries fail loudly rather than silently changing identities.
    """
    with _LOCK:
        registry_path = os.path.join(event_root, "photo_index.json")
        if os.path.exists(registry_path):
            with open(registry_path, encoding="utf-8") as handle:
                registry = json.load(handle)
        else:
            registry = {"version": 1, "photos": {}}
        photos = registry["photos"]
        by_path = {_key(record["source_path"]): record for record in photos.values()}
        result = {}
        changed = False
        for path in paths:
            source = os.path.abspath(path)
            key = _key(source)
            record = by_path.get(key)
            if record is None:
                try:
                    relative = os.path.relpath(source, os.path.abspath(event_root))
                except ValueError:
                    # Sources and event output may live on different drives.
                    relative = ""
                parts = relative.split(os.sep)
                stem = os.path.splitext(os.path.basename(source))[0]
                # Recognize copies already named by this registry, only inside
                # managed output folders (never arbitrary input basenames).
                candidate = photos.get(stem)
                if (parts[0] in _OUTPUTS and candidate
                        and os.path.basename(source) == candidate["output_name"]):
                    record = candidate
            if record is None:
                if len(photos) >= _SPACE:
                    raise RuntimeError("The six-character photo ID space is exhausted")
                number = int.from_bytes(hashlib.sha256(key.encode("utf-8")).digest(), "big") % _SPACE
                while _encode(number) in photos:
                    number = (number + 1) % _SPACE
                photo_id = _encode(number)
                record = {
                    "photo_id": photo_id,
                    "original_name": os.path.basename(source),
                    "source_path": source,
                    "output_name": photo_id + os.path.splitext(source)[1].lower(),
                }
                photos[photo_id] = record
                by_path[key] = record
                changed = True
            result[path] = dict(record)
        if changed:
            os.makedirs(event_root, exist_ok=True)
            fd, temporary = tempfile.mkstemp(prefix=".photo-index-", suffix=".tmp", dir=event_root)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    json.dump(registry, handle, indent=2)
                os.replace(temporary, registry_path)
            finally:
                if os.path.exists(temporary):
                    os.remove(temporary)
        return result


def photo_filename(event_root, path):
    return photo_records(event_root, [path])[path]["output_name"]


def update_photo_metadata(event_root, updates):
    """Merge metadata by photo ID without losing identities or other attributes."""
    with _LOCK:
        path = os.path.join(event_root, "photo_index.json")
        with open(path, encoding="utf-8") as handle:
            registry = json.load(handle)
        for photo_id, attributes in updates.items():
            registry["photos"][photo_id].update(attributes)
        fd, temporary = tempfile.mkstemp(prefix=".photo-index-", suffix=".tmp", dir=event_root)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(registry, handle, indent=2, allow_nan=False)
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.remove(temporary)


"""Quality cache format and album threshold definitions."""
import math
import os
from dataclasses import asdict

SCORE_VERSION = 1
# key, label, maximum, step, default (minimum, except the two penalties)
QUALITY_CONTROLS = [
    ("total_score", "Overall quality", 1, .01, 0),
    ("face.face_quality_score", "Face quality", 1, .01, 0),
    #("face.eyes_open_score", "Eyes open (landmark estimate)", 1, .01, 0),
    #("face.best_det_score", "Face detection confidence", 1, .01, 0),
    ("face.best_face_area_ratio", "Face coverage", 1, .01, 0),
    #("face.best_face_sharpness", "Face sharpness", 1000, 1, 0),
    ("face.best_face_pose_proxy", "Frontal pose", 1, .01, 0),
    #("face.best_face_border_penalty", "Maximum face border penalty", 1, .01, 1),
    ("image.global_sharpness", "Image sharpness", 1000, 1, 0),
    ("image.exposure_score", "Exposure quality", 1, .01, 0),
    ("image.image_quality_score", "Image quality", 1, .01, 0),
    #("composition.main_face_rule_of_thirds", "Rule of thirds", 1, .01, 0),
    ("composition.composition_score", "Composition quality", 1, .01, 0),
    #("clutter.edge_density_bg", "Maximum background edge density", 1, .01, 1),
    ("clutter.clutter_score", "Background simplicity", 1, .01, 0),
    ("face.n_faces", "Minimum number of faces", 100, 1, 0),
]
#MAXIMUM_KEYS = {"face.best_face_border_penalty", "clutter.edge_density_bg"}
# Quality thresholds are percentages of this event's highest saved value.
# Face count remains an actual count rather than a quality percentage.
QUALITY_CONTROLS = [(key, label, 100, 1, 0)
                    for key, label, _, _, _ in QUALITY_CONTROLS]


def metric_value(scores, key):
    value = scores
    for part in key.split("."):
        value = value.get(part) if isinstance(value, dict) else None
    if value is None:
        return None
    value = float(value)
    return value if math.isfinite(value) else None


def normalize_scores(records):
    """Derive percentages from cached metrics without modifying raw scores."""
    maxima = {}
    for key, *_ in QUALITY_CONTROLS:
        if key != "face.n_faces":
            maxima[key] = max((metric_value(record["quality_scores"], key) or 0
                               for record in records), default=0)
    normalized = {}
    for record in records:
        scores = {}
        for key, *_ in QUALITY_CONTROLS:
            value = metric_value(record["quality_scores"], key)
            if value is None:
                continue
            if key != "face.n_faces":
                value = 100 * value / maxima[key] if maxima[key] > 0 else 0
                value = max(0, min(100, value))
            target = scores
            parts = key.split(".")
            for part in parts[:-1]:
                target = target.setdefault(part, {})
            target[parts[-1]] = value
        normalized[record["photo_id"]] = scores
    return normalized, maxima


def source_signature(path):
    stat = os.stat(path)
    return {"size_bytes": stat.st_size, "mtime_ns": stat.st_mtime_ns}


def cache_valid(record, path):
    try:
        return (record.get("quality_version") == SCORE_VERSION
                and isinstance(record.get("quality_scores"), dict)
                and record.get("quality_source") == source_signature(path))
    except OSError:
        return False


def score_metadata(score, path):
    return {"quality_version": SCORE_VERSION, "quality_source": source_signature(path),
            "quality_scores": asdict(score)}


def validate_thresholds(thresholds):
    controls = {key: maximum for key, _, maximum, _, _ in QUALITY_CONTROLS}
    result = {}
    for key, value in (thresholds or {}).items():
        value = float(value)
        if key not in controls or not math.isfinite(value) or not 0 <= value <= controls[key]:
            raise ValueError("Invalid quality threshold: " + key)
        result[key] = value
    return result


def meets_thresholds(scores, thresholds):
    for key, threshold in thresholds.items():
        value = scores
        for part in key.split("."):
            value = value.get(part) if isinstance(value, dict) else None
        if value is None or not math.isfinite(float(value)):
            return False
        # if key in MAXIMUM_KEYS:
        #     if value > threshold:
        #         return False
        elif value < threshold:
            return False
    return True


# Production enrollment identity and matching logic

"""Face-based enrollment identity and best-template selection.

The thresholds are conservative defaults, not calibrated AuraFace guarantees.
Names never establish identity, and templates are never averaged.
"""
import numpy as np

DEDUP_MIN_SIMILARITY = 0.80
DEDUP_AMBIGUITY_MARGIN = 0.05


def normalize_embedding(vector):
    vector = np.asarray(vector, dtype=np.float32)
    if vector.ndim != 1 or not np.all(np.isfinite(vector)):
        raise ValueError("Invalid embedding")
    norm = float(np.linalg.norm(vector))
    if norm < 1e-12:
        raise ValueError("Zero embedding")
    return vector / norm


def find_duplicate(embedding, templates):
    """Return a uniquely strong face match, or None; ignore invalid old vectors."""
    query = normalize_embedding(embedding)
    scores = []
    for index, template in enumerate(templates):
        try:
            score = float(query @ normalize_embedding(template))
        except (ValueError, TypeError):
            continue
        scores.append((score, index))
    scores.sort(reverse=True)
    if not scores or scores[0][0] < DEDUP_MIN_SIMILARITY:
        return None
    if len(scores) > 1 and scores[0][0] - scores[1][0] < DEDUP_AMBIGUITY_MARGIN:
        return None
    return scores[0][1]


def face_quality(image, face):
    """Compare sharpness, face pixel size, frontal pose and detection confidence."""
    import cv2

    height, width = image.shape[:2]
    x1, y1, x2, y2 = np.asarray(face.bbox, dtype=int)
    x1, x2 = np.clip([x1, x2], 0, width)
    y1, y2 = np.clip([y1, y2], 0, height)
    crop = image[y1:y2, x1:x2]
    if not crop.size:
        raise ValueError("Empty enrollment face crop")
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    # Fixed size prevents crop resolution alone from driving sharpness.
    gray = cv2.resize(gray, (112, 112))
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    size = min(1.0, min(x2 - x1, y2 - y1) / 224.0)
    confidence = float(getattr(face, "det_score", 0.5) or 0.0)
    score = (0.4 * sharpness / (sharpness + 100.0)
             + 0.25 * size + 0.25 * pose_proxy_from_landmarks(face)
             + 0.1 * np.clip(confidence, 0, 1))
    if not np.isfinite(score):
        raise ValueError("Invalid enrollment photo quality")
    return float(score)


def unique_person_name(requested, names):
    """Keep same-name different faces separate in the legacy name-keyed DB."""
    used = {str(name).casefold() for name in names}
    candidate = requested
    suffix = 2
    while candidate.casefold() in used:
        candidate = f"{requested} ({suffix})"
        suffix += 1
    return candidate


def select_enrollment(names, templates, profiles, requested_name, embedding, quality):
    """Return updated arrays, canonical name, and whether to replace its photo."""
    embedding = normalize_embedding(embedding)
    index = find_duplicate(embedding, templates)
    if index is None:
        name = unique_person_name(requested_name, names)
        return (np.append(names, name),
                np.vstack([templates, embedding[None, :]]), name, True)
    name = str(names[index])
    old_quality = profiles.get(name, {}).get("_face_quality")
    # Unknown legacy quality is retained until its original can be evaluated.
    replace = old_quality is not None and quality > float(old_quality)
    updated = templates.copy()
    if replace:
        updated[index] = embedding
    return names.copy(), updated, name, replace


def duplicate_survivors(names, templates, profiles):
    """Choose best-quality representatives without transitive similarity chains."""
    ordered = sorted(range(len(names)), key=lambda i: -float(
        profiles.get(str(names[i]), {}).get("_face_quality", -1)))
    kept = []
    for index in ordered:
        if find_duplicate(templates[index], [templates[i] for i in kept]) is None:
            kept.append(index)
    return sorted(kept)


TOP_CANDIDATES = 5
MAX_MEMBERS = 32
MAX_DISTANCE = 0.45
AMBIGUITY_MARGIN = 0.03

def normalized(vector):
    vector = np.asarray(vector, dtype=np.float32)
    if vector.ndim != 1 or not np.all(np.isfinite(vector)):
        raise ValueError("Invalid embedding")
    norm = float(np.linalg.norm(vector))
    if norm < 1e-12:
        raise ValueError("Zero embedding")
    return vector / norm

def match_cluster(embedding, db_data, event_root, diagnostics=None):
    """Shortlist centroids, then require member evidence; reject ambiguous matches."""
    try:
        query = normalized(embedding)
    except (ValueError, TypeError):
        return None
    # Legacy/interrupted databases can have member embeddings but no centroids.
    member_paths = {}
    for entry in (db_data.get("files") or {}).values():
        if entry.get("status") != "done":
            continue
        for face in entry.get("faces", []):
            cid = str(face.get("cluster", -1))
            if cid != "-1" and face.get("embedding_path"):
                member_paths.setdefault(cid, []).append(face["embedding_path"])

    def load_member(path):
        return normalized(np.load(os.path.join(event_root, path.replace("\\", "/")), allow_pickle=False))

    centroids = dict(db_data.get("cluster_embeddings") or {})
    for cid, paths in member_paths.items():
        if cid in centroids:
            continue
        values = []
        for index in np.linspace(0, len(paths) - 1, min(len(paths), MAX_MEMBERS), dtype=int):
            try:
                values.append(load_member(paths[index]))
            except (OSError, ValueError, TypeError, EOFError):
                continue
        if values:
            centroids[cid] = np.mean(values, axis=0)
    candidates = []
    for cid, centroid in centroids.items():
        try:
            if int(cid) < 0:
                continue
            distance = float(np.clip(1 - np.dot(query, normalized(centroid)), 0, 2))
            candidates.append((distance, str(cid)))
        except (ValueError, TypeError, OverflowError):
            continue
    candidates.sort()
    candidates = candidates[:TOP_CANDIDATES]
    verified = []
    diagnostics = diagnostics if diagnostics is not None else []
    for centroid_distance, cid in candidates:
        paths = member_paths.get(cid, [])
        distances = []
        for index in np.linspace(0, len(paths) - 1, min(len(paths), MAX_MEMBERS), dtype=int):
            try:
                member = load_member(paths[index])
                distances.append(float(np.clip(1 - np.dot(query, member), 0, 2)))
            except (OSError, ValueError, TypeError, EOFError):
                continue
        # Multiple supporting faces prevent a single outlier from naming a cluster.
        member_distance = float(np.mean(sorted(distances)[:3])) if distances else None
        diagnostics.append({"cluster_id": int(cid), "centroid_distance": centroid_distance,
                            "member_distance": member_distance, "members_checked": len(distances)})
        if member_distance is not None and member_distance <= MAX_DISTANCE and centroid_distance <= MAX_DISTANCE:
            verified.append(((centroid_distance + member_distance) / 2, cid))
    verified.sort()
    if not verified or (len(verified) > 1 and verified[1][0] - verified[0][0] < AMBIGUITY_MARGIN):
        return None
    score, cid = verified[0]
    return int(cid), score, diagnostics

def parent_name(profile):
    parent = profile.get("parent") if isinstance(profile, dict) and profile.get("hasParent") else None
    return str(parent.get("name") or "").strip() if isinstance(parent, dict) else ""

def apply_enrollments(db_data, event_root, names, templates, profiles):
    """Recompute parents after sync or clustering; preserve cluster folder identities."""
    clusters = db_data.setdefault("clusters", {})
    for profile in clusters.values():
        profile["hasParent"] = False
        profile.pop("parent", None)
        profile.pop("enrollment_match", None)
    proposals = {}
    assignments = {}
    for name, template in zip(names, templates):
        diagnostics = []
        matched = match_cluster(template, db_data, event_root, diagnostics)
        assignments[str(name)] = {
            "status": "unmatched", "candidates": diagnostics,
            "reason": "No supported, unambiguous cluster match. Check member files, model compatibility and candidate distances.",
        }
        if matched:
            cid, distance, candidates = matched
            proposals.setdefault(str(cid), []).append((distance, str(name), candidates))
    for cid, matches in proposals.items():
        matches.sort()
        if len(matches) > 1 and matches[1][0] - matches[0][0] < AMBIGUITY_MARGIN:
            for _, name, _ in matches:
                assignments[name]["reason"] = "Multiple enrollments compete for the same cluster."
            continue
        distance, name, candidates = matches[0]
        profile = clusters.setdefault(cid, {"name": f"Person {cid}", "cluster_id": int(cid)})
        profile["hasParent"] = True
        profile["parent"] = dict(profiles.get(name, {}), name=name)
        details = profile["parent"]
        first, _, last = name.partition(" ")
        profile["first_name"] = str(details.get("f_name") or details.get("first_name") or first).strip()
        profile["last_name"] = str(details.get("l_name") or details.get("last_name") or last).strip()
        profile["email"] = str(details.get("email") or "").strip().lower()
        # Folder/name changes remain coordinated by save_cluster_names.
        profile["enrollment_match"] = {"distance": distance, "candidates": candidates}
        assignments[name] = {"status": "matched", "cluster_id": int(cid), "distance": distance}
    db_data["enrollment_assignments"] = assignments
    return assignments

# Production cluster-name storage copied from core/cluster_storage.py

"""Coordinate cluster names, storage folders and the sorting database."""
import copy
import json
import os
import re
import tempfile


STORAGE_FOLDERS = ("Sorted", "Thumbs", "Faces")
RESERVED_NAMES = {"CON", "PRN", "AUX", "NUL"}
RESERVED_NAMES.update(f"{prefix}{index}" for prefix in ("COM", "LPT") for index in range(1, 10))


def safe_folder_name(name):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(name)).strip()[:120].rstrip(". ")
    if not name or name in (".", ".."):
        raise ValueError("A non-empty folder name is required")
    if name.split(".")[0].upper() in RESERVED_NAMES:
        name = "_" + name
    return name


def _folder(event_root, sub, name):
    # Validate existing names too; never move a path outside this event.
    if not name or name in (".", "..") or os.path.basename(name) != name or "/" in name or "\\" in name:
        raise ValueError(f"Invalid cluster folder: {name!r}")
    root = os.path.realpath(os.path.join(event_root, sub))
    event = os.path.realpath(event_root)
    target = os.path.realpath(os.path.join(root, name))
    if os.path.commonpath([event, root]) != event or os.path.commonpath([root, target]) != root or target == root:
        raise ValueError("Cluster folder is outside the event storage")
    if os.path.islink(os.path.join(root, name)):
        raise ValueError("Cannot rename a linked cluster folder")
    return target


def save_cluster_names(event_root, db_data, requested_names):
    """Rename folders and atomically save JSON, undoing moves if persistence fails.

    Existing destinations are never merged or overwritten. A cluster ID suffix
    keeps names unique, including collisions with separately synced Faces folders.
    The caller's database is updated only after successful persistence.
    """
    updated = copy.deepcopy(db_data)
    names = updated.setdefault("cluster_names", {})
    clusters = updated.setdefault("clusters", {})
    moves = []
    for cid, requested in requested_names.items():
        cid = str(cid)
        if cid not in names:
            continue
        old = str(names[cid])
        base = safe_folder_name(requested)
        taken = {str(value).casefold() for key, value in names.items() if str(key) != cid}

        def available(candidate):
            if candidate.casefold() == "unsorted" or candidate.casefold() in taken:
                return False
            for sub in STORAGE_FOLDERS:
                target = _folder(event_root, sub, candidate)
                source = _folder(event_root, sub, old)
                if os.path.lexists(target) and os.path.normcase(target) != os.path.normcase(source):
                    return False
            return True

        # Preserve an existing suffix on repeated syncs.
        candidate = old if (old == base or old.startswith(base + f" ({cid})")) and available(old) else base
        counter = 1
        while not available(candidate):
            suffix = f" ({cid})" if counter == 1 else f" ({cid})-{counter}"
            candidate = base + suffix
            counter += 1
        for sub in STORAGE_FOLDERS:
            source = _folder(event_root, sub, old)
            target = _folder(event_root, sub, candidate)
            if os.path.normcase(source) == os.path.normcase(target):
                continue
            if os.path.exists(source):
                if not os.path.isdir(source):
                    raise ValueError(f"Cluster storage is not a directory: {source}")
                moves.append((source, target))
        names[cid] = candidate
        clusters.setdefault(cid, {})["name"] = candidate

    completed = []
    temporary = None
    try:
        for source, target in moves:
            if os.path.lexists(target):
                raise FileExistsError(target)
            os.rename(source, target)
            completed.append((source, target))
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=event_root,
                                         prefix=".sorting-", suffix=".tmp", delete=False) as file:
            temporary = file.name
            json.dump(updated, file, indent=2)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, os.path.join(event_root, "sorting_db.json"))
        temporary = None
    except Exception as error:
        failures = []
        for source, target in reversed(completed):
            try:
                os.rename(target, source)
            except OSError as rollback_error:
                failures.append(str(rollback_error))
        if failures:
            raise RuntimeError(f"Rename failed: {error}; rollback failed: {'; '.join(failures)}") from error
        raise
    finally:
        if temporary and os.path.exists(temporary):
            os.remove(temporary)
    db_data.clear()
    db_data.update(updated)
    return dict(names)


# Production connection graph copied from core/connection_graph_manager.py

class ConnectionGraphManager:
    """Build cluster-level connection graph data from sorting_db.json."""

    GRAPH_SCHEMA_VERSION = 6

    def __init__(self, engine):
        self.engine = engine

    def _load_sorting_db(self, event_root: str) -> dict[str, Any]:
        db_path = os.path.join(event_root, "sorting_db.json")
        if not os.path.exists(db_path):
            return {}

        with open(db_path, "r", encoding="utf-8") as file:
            return json.load(file)

    @staticmethod
    def _cache_path(event_root: str) -> str:
        return os.path.join(event_root, "connection_graph.json")

    @staticmethod
    def _sorting_db_revision(event_root: str) -> dict[str, int] | None:
        """Return an exact, cheap revision marker for the graph's source data."""
        sorting_db_path = os.path.join(event_root, "sorting_db.json")
        try:
            stat = os.stat(sorting_db_path)
            return {"mtime_ns": int(stat.st_mtime_ns), "size": int(stat.st_size)}
        except OSError:
            return None

    def _is_cache_fresh(self, event_root: str) -> bool:
        """
        A cache is fresh only when it records the exact sorting_db revision from
        which it was built. This avoids stale graph membership when both files
        are written within the same filesystem timestamp interval.
        """
        cache_path = self._cache_path(event_root)
        if not os.path.exists(cache_path):
            return False

        cached = self._load_cache(event_root)
        if not isinstance(cached, dict):
            return False
        return (
            cached.get("schema_version") == self.GRAPH_SCHEMA_VERSION
            and cached.get("source_revision") == self._sorting_db_revision(event_root)
        )

    def _load_cache(self, event_root: str) -> dict[str, Any] | None:
        cache_path = self._cache_path(event_root)
        if not os.path.exists(cache_path):
            return None

        try:
            with open(cache_path, "r", encoding="utf-8") as file:
                return json.load(file)
        except Exception:
            return None

    def _save_cache(self, event_root: str, graph: dict[str, Any]) -> None:
        cache_path = self._cache_path(event_root)
        with open(cache_path, "w", encoding="utf-8") as file:
            json.dump(graph, file, indent=2)

    @staticmethod
    def _safe_int(value: Any, default: int = -1) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return default

    @staticmethod
    def _display_name_from_profile(profile: Any, fallback_name: str = "") -> str:
        if not isinstance(profile, dict):
            return str(fallback_name or "")
        enrolled_name = parent_name(profile)
        if enrolled_name:
            return enrolled_name
        first_name = str(profile.get("first_name") or "").strip()
        if first_name:
            return first_name
        name = str(profile.get("name") or "").strip()
        if name:
            return name
        return str(fallback_name or "")

    def build_for_active_event(self) -> dict[str, Any]:
        """
        Build a Cytoscape-compatible graph where:
        - node = one person cluster
        - edge = two clusters that co-appear in one or more images
        """
        event = self.engine.get_active_event()
        if not event:
            return {
                "success": False,
                "error": "No active event selected.",
                "elements": {"nodes": [], "edges": []},
                "colorbar": {"min": 0, "max": 0},
            }

        event_root = self.engine._get_event_path()

        if self._is_cache_fresh(event_root):
            cached = self._load_cache(event_root)
            if isinstance(cached, dict):
                cached.setdefault("success", True)
                cached.setdefault("elements", {"nodes": [], "edges": []})
                cached.setdefault("colorbar", {"min": 0, "max": 0})
                return cached

        # Capture the revision before reading. If sorting writes again while the
        # graph is being built, the next request will see a mismatch and rebuild.
        source_revision = self._sorting_db_revision(event_root)
        db_data = self._load_sorting_db(event_root)
        if not db_data:
            empty_graph = {
                "success": True,
                "elements": {"nodes": [], "edges": []},
                "colorbar": {"min": 0, "max": 0},
                "source_revision": source_revision,
                "schema_version": self.GRAPH_SCHEMA_VERSION,
            }
            self._save_cache(event_root, empty_graph)
            return empty_graph

        cluster_names_raw = db_data.get("cluster_names", {}) or {}
        cluster_profiles_raw = db_data.get("clusters", {}) or {}
        cluster_names = {
            self._safe_int(cluster_id): str(name)
            for cluster_id, name in cluster_names_raw.items()
        }

        cluster_face_indices: dict[int, list[int]] = defaultdict(list)
        cluster_image_paths: dict[int, list[str]] = defaultdict(list)
        edge_lookup: dict[tuple[int, int], dict[str, Any]] = {}

        files = db_data.get("files", {}) or {}
        photo_ids = {
            os.path.normpath(os.path.abspath(str(path))): info.get("photo_id")
            for path, info in files.items() if isinstance(info, dict)
        }
        output_names = {
            os.path.normpath(os.path.abspath(str(path))): info.get("output_name", "")
            for path, info in files.items() if isinstance(info, dict)
        }

        for image_path, file_info in files.items():
            if not isinstance(file_info, dict):
                continue
            if file_info.get("status") != "done":
                continue

            faces = file_info.get("faces", []) or []
            clusters_in_image: set[int] = set()
            normalized_image_path = os.path.normpath(os.path.abspath(str(image_path)))
            image_name = os.path.basename(str(image_path))

            for face in faces:
                if not isinstance(face, dict):
                    continue

                cluster_id = self._safe_int(face.get("cluster"), -1)
                if cluster_id == -1:
                    continue

                face_index = self._safe_int(face.get("index"), -1)
                if face_index != -1:
                    cluster_face_indices[cluster_id].append(face_index)

                clusters_in_image.add(cluster_id)

                cluster_image_paths[cluster_id].append(normalized_image_path)

            if len(clusters_in_image) < 2:
                continue

            for cluster_a, cluster_b in combinations(sorted(clusters_in_image), 2):
                key = (cluster_a, cluster_b)
                if key not in edge_lookup:
                    edge_lookup[key] = {
                        "id": f"edge-{cluster_a}-{cluster_b}",
                        "source": str(cluster_a),
                        "target": str(cluster_b),
                        "weight": 0,
                        "image_names": [],
                        "image_paths": [],
                    }

                edge_lookup[key]["weight"] += 1
                if image_name:
                    edge_lookup[key]["image_names"].append(image_name)
                edge_lookup[key]["image_paths"].append(normalized_image_path)

        all_cluster_ids = set(cluster_names.keys()) | set(cluster_face_indices.keys())
        nodes = []

        for cluster_id in sorted(all_cluster_ids):
            face_indices = sorted(set(cluster_face_indices.get(cluster_id, [])))
            stored_name = cluster_names.get(cluster_id, f"Person {cluster_id}")
            profile = cluster_profiles_raw.get(str(cluster_id), {}) if isinstance(cluster_profiles_raw, dict) else {}
            person_name = self._display_name_from_profile(profile, stored_name)
            parent = profile.get("parent") if isinstance(profile, dict) and profile.get("hasParent") else None
            details = parent if isinstance(parent, dict) else profile
            first_name = str(details.get("f_name") or details.get("first_name") or "").strip() if isinstance(details, dict) else ""
            label = first_name or (person_name.split()[0] if person_name else "")
            # Keep anonymous cluster numbers visible so they remain distinguishable.
            if not first_name and person_name == f"Person {cluster_id}":
                label = person_name
            image_paths = sorted(set(cluster_image_paths.get(cluster_id, [])))
            image_names = [os.path.basename(path) for path in image_paths]

            nodes.append(
                {
                    "data": {
                        "id": str(cluster_id),
                        "cluster_id": cluster_id,
                        "cluster_name": person_name,
                        "folder_name": stored_name,
                        "label": label,
                        "size": len(face_indices),
                        "face_indices": face_indices,
                        "image_names": image_names,
                        "photo_ids": [photo_ids.get(path) for path in image_paths],
                        "image_count": len(image_paths),
                        "preview_image_name": image_names[0] if image_names else "",
                        "preview_output_name": output_names.get(image_paths[0], "") if image_paths else "",
                    }
                }
            )

        edges = []
        min_images = float('inf')
        max_images = 0
        for edge_data in edge_lookup.values():
            # Full normalized paths are the identity. Basenames are not unique
            # when an event contains photos from multiple source directories.
            image_paths = sorted(set(edge_data.get("image_paths", [])))
            edge_data["image_paths"] = image_paths
            edge_data["image_names"] = [os.path.basename(path) for path in image_paths]
            edge_data["photo_ids"] = [photo_ids.get(path) for path in image_paths]
            edge_data["output_names"] = [output_names.get(path, "") for path in image_paths]
            num_images = len(image_paths)
            edge_data["weight"] = num_images
            min_images = min(min_images, num_images)
            max_images = max(max_images, num_images)
            edges.append({"data": edge_data})

        # weights = [edge["data"].get("weight", 0) for edge in edges]
        # min_weight = min(weights) if weights else 0
        # max_weight = max(weights) if weights else 0

        graph = {
            "success": True,
            "elements": {
                "nodes": nodes,
                "edges": edges,
            },
            "colorbar": {
                #"min": int(min_weight),
                #"max": int(max_weight),
                "min": int(min_images) if min_images != float('inf') else 0,
                "max": int(max_images),
            },
            "source_revision": source_revision,
            "schema_version": self.GRAPH_SCHEMA_VERSION,
        }

        self._save_cache(event_root, graph)
        return graph

# Production sorting constants, helpers, and SortJob copied from core/sort_manager.py

# Face detection and clustering tuning
# Change these values here; the processing code below should not need edits.
# ---------------------------------------------------------------------------
FACE_MIN_RELATIVE_AREA = 0.15
FACE_BLUR_THRESHOLD = 60.0
FACE_BOUNDING_BOX_MARGIN = 0.15
FACE_THUMBNAIL_SIZE = (112, 112)

PCA_MIN_FACE_COUNT = 16
PCA_COMPONENTS_OR_VARIANCE = 0.70
PCA_RANDOM_STATE = 42

HDBSCAN_MAX_MIN_CLUSTER_SIZE = 2
HDBSCAN_METRIC = "euclidean"

MERGE_MIN_SOURCE_COHESION = 0.55
NOTEBOOK_FRAGMENT_MERGE_SIMILARITY = 0.168
MERGE_MIN_CENTROID_SIMILARITY = 0.55
MERGE_MIN_POINT_SIMILARITY = 0.65
MERGE_MIN_POINT_FRACTION = 0.40
MERGE_NEAREST_CLUSTER_COUNT = 3
MERGE_MAX_ITERATIONS = 50
# Reject a merge when the combined median cosine distance from its centroid
# exceeds this value. Lower values make merging more conservative.
MERGE_MAX_COMBINED_RADIUS = 0.45

SPLIT_MAX_SOURCE_COHESION = 0.50
SPLIT_MIN_CLUSTER_MEMBERS = 5
SPLIT_MIN_CHILD_MEMBERS = 2
SPLIT_MIN_SEPARATION_MARGIN = 0.12
SPLIT_MIN_COHESION_IMPROVEMENT = 0.01
SPLIT_MAX_RECURSION_DEPTH = 8
SPLIT_KMEANS_N_INIT = 10
SPLIT_KMEANS_RANDOM_STATE = 42

def _low_precision_float(value: float) -> float:
    """Store floats at low precision for compact JSON output."""
    try:
        if np is not None:
            return float(np.float16(value))
        return float(round(float(value), 4))
    except Exception:
        return 0.0

def _quantize_json_numbers(obj: Any) -> Any:
    """Recursively quantize floating-point values before writing sorting_db.json."""
    if isinstance(obj, dict):
        return {k: v if k == "parent" else _quantize_json_numbers(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_quantize_json_numbers(v) for v in obj]
    if isinstance(obj, tuple):
        return tuple(_quantize_json_numbers(v) for v in obj)
    if isinstance(obj, (float,)):
        return _low_precision_float(obj)
    if np is not None and isinstance(obj, np.floating):
        return _low_precision_float(float(obj))
    return obj

def _clip_embedding_paths(event_root: str) -> tuple[str, str]:
    return (
        os.path.join(event_root, "clip_embeddings.npy"),
        os.path.join(event_root, "clip_photo_names.txt"),
    )

def _load_clip_embedding_index(event_root: str) -> dict[str, Any]:
    embeddings_path, names_path = _clip_embedding_paths(event_root)
    if not os.path.exists(embeddings_path) or not os.path.exists(names_path):
        return {}

    try:
        clip_embeddings = np.load(embeddings_path)
        if clip_embeddings.ndim == 1:
            clip_embeddings = clip_embeddings.reshape(1, -1)

        with open(names_path, "r", encoding="utf-8") as file:
            clip_photo_names = [line.strip() for line in file if line.strip()]

        if len(clip_photo_names) != len(clip_embeddings):
            print(
                f"[Warn] CLIP cache mismatch in '{event_root}': "
                f"{len(clip_photo_names)} names vs {len(clip_embeddings)} embeddings"
            )
            return {}

        return {
            os.path.normpath(photo_name if os.path.isabs(photo_name) else os.path.join(event_root, photo_name)): np.asarray(embedding, dtype=np.float32)
            for photo_name, embedding in zip(clip_photo_names, clip_embeddings)
        }
    except Exception as exc:
        print(f"[Warn] Failed to load CLIP embeddings cache for '{event_root}': {exc}")
        return {}

def _save_clip_embedding_index(event_root: str, clip_index: dict[str, Any]) -> None:
    embeddings_path, names_path = _clip_embedding_paths(event_root)

    if not clip_index:
        for path in (embeddings_path, names_path):
            try:
                if os.path.exists(path):
                    os.remove(path)
            except Exception:
                pass
        return

    ordered_paths = sorted(clip_index.keys())
    ordered_embeddings = np.stack([np.asarray(clip_index[path], dtype=np.float32) for path in ordered_paths], axis=0)
    np.save(embeddings_path, ordered_embeddings.astype(np.float32))
    with open(names_path, "w", encoding="utf-8") as file:
        file.write("\n".join(ordered_paths))

class SortJob(threading.Thread):
    FACE_PROCESSING_VERSION = 4

    def __init__(
        self, engine, event_code: str, input_dir: str, output_dir: str,
        threshold: float = 0.5, refine_clusters: bool = True,
    ):
        super().__init__()
        self.engine = engine
        self.current_event = self.engine.get_current_event_context
        self.event_code = event_code
        self.input_dir = input_dir
        self.output_dir = output_dir
        self.threshold = threshold
        self.refine_clusters = bool(refine_clusters)

        self.status = "idle"
        self.progress = 0.0
        self.current_file = ""
        self.message = ""
        self._cancel_flag = False

        # Thresholds from face_clustering.py
        self.min_area_ratio = FACE_MIN_RELATIVE_AREA
        self.blur_threshold = FACE_BLUR_THRESHOLD
        self.bbox_margin = FACE_BOUNDING_BOX_MARGIN
        self.thumb_size = FACE_THUMBNAIL_SIZE

        # Conservative bounds for the post-HDBSCAN merge/split refinement.
        self.merge_quality_threshold = MERGE_MIN_SOURCE_COHESION
        self.split_quality_threshold = SPLIT_MAX_SOURCE_COHESION
        self.merge_centroid_threshold = MERGE_MIN_CENTROID_SIMILARITY
        self.merge_point_threshold = MERGE_MIN_POINT_SIMILARITY
        self.merge_point_fraction = MERGE_MIN_POINT_FRACTION
        self.merge_max_combined_radius = MERGE_MAX_COMBINED_RADIUS
        self.split_min_members = SPLIT_MIN_CLUSTER_MEMBERS
        self.split_min_child_size = SPLIT_MIN_CHILD_MEMBERS
        self.split_separation_margin = SPLIT_MIN_SEPARATION_MARGIN
        self.split_min_improvement = SPLIT_MIN_COHESION_IMPROVEMENT

    def cancel(self):
        self._cancel_flag = True

    @staticmethod
    def _normalize_rows(values: Any) -> Any:
        values = np.asarray(values, dtype=np.float32)
        return values / np.maximum(np.linalg.norm(values, axis=1, keepdims=True), 1e-12)

    @classmethod
    def _cluster_cohesion(cls, values: Any) -> float:
        """Return mean pairwise cosine similarity."""
        if len(values) < 2:
            return 1.0
        normalized = cls._normalize_rows(values)
        similarities = normalized @ normalized.T
        upper = similarities[np.triu_indices(len(normalized), k=1)]
        return float(upper.mean()) if upper.size else 1.0

    @classmethod
    def _cluster_radius(cls, values: Any) -> float:
        """Return median cosine distance from the normalized cluster centroid."""
        if not len(values):
            return float("inf")
        normalized = cls._normalize_rows(values)
        centroid = normalized.mean(axis=0)
        centroid /= max(float(np.linalg.norm(centroid)), 1e-12)
        distances = 1.0 - (normalized @ centroid)
        return float(np.median(distances))

    def _is_pointwise_merge(self, X: Any, labels: Any, cluster_a: int, cluster_b: int) -> bool:
        A = self._normalize_rows(X[labels == cluster_a])
        B = self._normalize_rows(X[labels == cluster_b])
        if not len(A) or not len(B):
            return False
        similarities = A @ B.T
        score_a = float(np.mean(similarities.max(axis=1) > self.merge_point_threshold))
        score_b = float(np.mean(similarities.max(axis=0) > self.merge_point_threshold))
        return score_a >= self.merge_point_fraction and score_b >= self.merge_point_fraction

    def _refine_merges(self, X: Any, labels: Any, max_iter: int = MERGE_MAX_ITERATIONS) -> Any:
        """Iteratively merge nearby, cohesive HDBSCAN clusters."""
        labels = np.asarray(labels, dtype=int).copy()
        for iteration in range(max_iter):
            if self._cancel_flag:
                break
            self.progress = 84.0 + 5.0 * (iteration / max_iter)
            cluster_ids = [int(c) for c in np.unique(labels) if c != -1]
            cohesion = {c: self._cluster_cohesion(X[labels == c]) for c in cluster_ids}
            candidates = [c for c in cluster_ids if cohesion[c] >= self.merge_quality_threshold]
            if len(candidates) < 2:
                break

            centroids = []
            for cluster_id in candidates:
                centroid = np.asarray(X[labels == cluster_id], dtype=np.float32).mean(axis=0)
                centroid /= max(float(np.linalg.norm(centroid)), 1e-12)
                centroids.append(centroid)
            similarities = np.asarray(centroids) @ np.asarray(centroids).T
            np.fill_diagonal(similarities, -np.inf)

            merged = False
            for i, cluster_a in enumerate(candidates):
                neighbor_count = min(MERGE_NEAREST_CLUSTER_COUNT, len(candidates) - 1)
                for j in np.argsort(similarities[i])[-neighbor_count:][::-1]:
                    cluster_b = candidates[int(j)]
                    if (float(similarities[i, j]) >= self.merge_centroid_threshold
                            or self._is_pointwise_merge(X, labels, cluster_a, cluster_b)):
                        combined = X[(labels == cluster_a) | (labels == cluster_b)]
                        combined_radius = self._cluster_radius(combined)
                        if combined_radius > self.merge_max_combined_radius:
                            print(
                                f"[ClusterRefine] Rejected merge {cluster_a}+{cluster_b}: "
                                f"combined radius {combined_radius:.3f} exceeds "
                                f"{self.merge_max_combined_radius:.3f}"
                            )
                            continue
                        # Keep the older ID when a newly imported cluster merges.
                        survivor, absorbed = sorted((cluster_a, cluster_b))
                        labels[labels == absorbed] = survivor
                        merged = True
                        break
                if merged:
                    break
            if not merged:
                break
        return labels

    def _recursive_split(self, X: Any, labels: Any, cluster: int,
                         depth: int = 0, max_depth: int = SPLIT_MAX_RECURSION_DEPTH) -> Any:
        """Recursively split a low-cohesion cluster into safer children."""
        labels = np.asarray(labels, dtype=int).copy()
        idxs = np.where(labels == cluster)[0]
        if self._cancel_flag or depth >= max_depth or len(idxs) < self.split_min_members:
            return labels

        normalized = self._normalize_rows(X[idxs])
        try:
            KMeans = importlib.import_module("sklearn.cluster").KMeans
            sublabels = KMeans(
                n_clusters=2,
                random_state=SPLIT_KMEANS_RANDOM_STATE,
                n_init=SPLIT_KMEANS_N_INIT,
            ).fit_predict(normalized)
        except Exception as exc:
            print(f"[Warn] Cluster refinement split failed for cluster {cluster}: {exc}")
            return labels

        A = normalized[sublabels == 0]
        B = normalized[sublabels == 1]
        if len(A) < self.split_min_child_size or len(B) < self.split_min_child_size:
            return labels

        old_cohesion = self._cluster_cohesion(normalized)
        cohesion_a = self._cluster_cohesion(A)
        cohesion_b = self._cluster_cohesion(B)
        new_cohesion = (len(A) * cohesion_a + len(B) * cohesion_b) / len(normalized)
        cross = A @ B.T
        cross_score = float((cross.max(axis=1).mean() + cross.max(axis=0).mean()) / 2)
        separation = min(cohesion_a, cohesion_b) - cross_score
        if (new_cohesion - old_cohesion < self.split_min_improvement
                or separation <= self.split_separation_margin):
            return labels

        new_label = max(int(max(np.max(labels), -1)) + 1, getattr(self, "_next_cluster_id", 0))
        self._next_cluster_id = new_label + 1
        labels[idxs[sublabels == 0]] = cluster
        labels[idxs[sublabels == 1]] = new_label

        for child_label in (cluster, new_label):
            child_values = X[labels == child_label]
            if (len(child_values) >= self.split_min_members
                    and self._cluster_cohesion(child_values) < self.split_quality_threshold):
                labels = self._recursive_split(X, labels, child_label, depth + 1, max_depth)
        return labels

    def _refine_cluster_labels(self, X: Any, labels: Any) -> Any:
        """Run notebook-derived iterative merges, then automatic low-cohesion splits."""
        self.message = "Quacking lookalike eggs into shared baskets..."
        self.progress = 84.0
        refined = self._consolidate_notebook_fragments(X, labels)
        refined = self._refine_merges(X, refined)
        self.progress = 89.0
        if HDBSCAN_MAX_MIN_CLUSTER_SIZE == 2:
            self.progress = 94.0
            return refined
        split_candidates = [
            int(cluster_id) for cluster_id in np.unique(refined)
            if cluster_id != -1
            and int(np.sum(refined == cluster_id)) >= self.split_min_members
            and self._cluster_cohesion(X[refined == cluster_id]) < self.split_quality_threshold
        ]
        if split_candidates:
            self.message = "Checking crowded baskets for mixed-up ducklings..."
        for index, cluster_id in enumerate(split_candidates):
            if self._cancel_flag:
                break
            self.progress = 89.0 + 5.0 * (index / len(split_candidates))
            if np.any(refined == cluster_id):
                refined = self._recursive_split(X, refined, cluster_id)
        self.progress = 94.0
        return refined

    def _consolidate_notebook_fragments(self, X: Any, labels: Any) -> Any:
        labels = np.asarray(labels, dtype=int).copy()
        while True:
            cluster_ids = [int(cluster) for cluster in np.unique(labels) if cluster != -1]
            if len(cluster_ids) < 2:
                return labels
            centroids: dict[int, Any] = {}
            for cluster_id in cluster_ids:
                centroid = np.asarray(X[labels == cluster_id], dtype=np.float32).mean(axis=0)
                centroids[cluster_id] = centroid / max(float(np.linalg.norm(centroid)), 1e-12)
            best: tuple[float, int, int] | None = None
            for index, left in enumerate(cluster_ids):
                for right in cluster_ids[index + 1:]:
                    similarity = float(np.dot(centroids[left], centroids[right]))
                    if similarity >= NOTEBOOK_FRAGMENT_MERGE_SIMILARITY:
                        if best is None or similarity > best[0]:
                            best = (similarity, left, right)
            if best is None:
                return labels
            _, left, right = best
            survivor, absorbed = sorted((left, right))
            labels[labels == absorbed] = survivor

    @staticmethod
    def _utc_now() -> str:
        return datetime.now(timezone.utc).isoformat()

    def _source_latest_mtime_iso(self) -> str:
        latest = 0.0
        try:
            for root, dirs, files in os.walk(self.input_dir):
                try:
                    latest = max(latest, os.path.getmtime(root))
                except Exception:
                    pass
                for d in dirs:
                    p = os.path.join(root, d)
                    try:
                        latest = max(latest, os.path.getmtime(p))
                    except Exception:
                        pass
                for f in files:
                    p = os.path.join(root, f)
                    try:
                        latest = max(latest, os.path.getmtime(p))
                    except Exception:
                        pass
        except Exception:
            pass

        if latest <= 0:
            return self._utc_now()
        return datetime.fromtimestamp(latest, tz=timezone.utc).isoformat()

    def _record_event_processed_snapshot(self):
        active_event = self.engine.get_active_event() or {}
        # An additional import must not mark the default source as processed.
        if os.path.normcase(os.path.abspath(active_event.get("event_dir") or ".")) != os.path.normcase(os.path.abspath(self.input_dir)):
            return
        event_id = str(active_event.get("id") or "")
        if not event_id:
            return
        try:
            self.engine.events.update_event_last_sort_time(event_id)
            self.engine.events.update_event_dir_last_updated(event_id, self._source_latest_mtime_iso())
        except Exception:
            pass

    def _best_existing_cluster_for_embedding(self, emb: Any, db_data: dict) -> int:
        """
        Assign a new face embedding to an existing cluster if it is close enough.

        Rule:
          - pick cluster with minimum cosine distance
          - accept only if distance <= median distance threshold for that cluster
        """
        cluster_embeddings = db_data.get("cluster_embeddings", {}) or {}
        cluster_medians = db_data.get("cluster_median_distances", {}) or {}

        if not cluster_embeddings:
            return -1

        best_cluster = -1
        min_dist = float("inf")

        for cid_str, centroid_list in cluster_embeddings.items():
            try:
                centroid = np.asarray(centroid_list, dtype=np.float32)
                centroid_norm = np.linalg.norm(centroid)
                if centroid_norm < 1e-12:
                    continue
                centroid = centroid / centroid_norm

                # cosine distance on normalized vectors
                dist = float(1.0 - float(np.dot(emb, centroid)))
                median_cluster_distance = float(cluster_medians.get(str(cid_str), 0.45))

                if dist > median_cluster_distance:
                    continue
                if dist < min_dist:
                    min_dist = dist
                    best_cluster = int(cid_str)
            except Exception:
                continue

        return best_cluster

    def _update_cluster_embedding_stats(self, db_data: dict, all_faces: list, embeddings: list[Any]):
        """Persist per-cluster centroid embeddings and median distances for incremental assignment."""
        by_cluster: dict[int, list[Any]] = {}
        for face, emb in zip(all_faces, embeddings):
            cid = int(face.get("cluster", -1))
            if cid == -1:
                continue
            by_cluster.setdefault(cid, []).append(emb)

        cluster_embeddings: dict[str, list[float]] = {}
        cluster_median_distances: dict[str, float] = {}

        for cid, vecs in by_cluster.items():
            if not vecs:
                continue
            mat = np.asarray(vecs, dtype=np.float32)
            centroid = mat.mean(axis=0)
            centroid_norm = float(np.linalg.norm(centroid))
            if centroid_norm > 1e-12:
                centroid = centroid / centroid_norm

            # Median cosine distance within cluster, used as adaptive assignment threshold.
            dists = 1.0 - np.dot(mat, centroid)
            if dists.size > 0:
                median_dist = float(np.median(dists))
            else:
                median_dist = 0.45

            cluster_embeddings[str(cid)] = np.asarray(centroid, dtype=np.float16).tolist()
            cluster_median_distances[str(cid)] = _low_precision_float(median_dist)

        db_data["cluster_embeddings"] = cluster_embeddings
        db_data["cluster_median_distances"] = cluster_median_distances

    def _remove_deleted_file_entries(self, db_data: dict, event_root: str, discovered: set[str]) -> int:
        """
        Remove file entries that no longer exist in the source set and clean orphaned artifacts.
        Returns number of removed file entries.
        """
        files_map = db_data.get("files", {}) or {}
        removed = 0

        for known_path in list(files_map.keys()):
            if known_path in discovered:
                continue
            try:
                source_root = os.path.normcase(os.path.abspath(self.input_dir))
                known_absolute = os.path.normcase(os.path.abspath(known_path))
                if os.path.commonpath([source_root, known_absolute]) != source_root:
                    continue
            except ValueError:
                continue

            entry = files_map.get(known_path)
            if isinstance(entry, dict):
                for face in entry.get("faces", []) or []:
                    emb_rel = face.get("embedding_path")
                    if emb_rel:
                        emb_abs = os.path.join(event_root, emb_rel)
                        try:
                            if os.path.exists(emb_abs):
                                os.remove(emb_abs)
                        except Exception:
                            pass

                    thumb_rel = face.get("thumb_path")
                    if thumb_rel:
                        thumb_abs = os.path.join(event_root, thumb_rel)
                        try:
                            if os.path.exists(thumb_abs):
                                os.remove(thumb_abs)
                        except Exception:
                            pass

            files_map.pop(known_path, None)
            removed += 1

        db_data["files"] = files_map
        return removed

    def _rebuild_cluster_object(self, db_data: dict):
        """
        Build and persist cluster counts from current done files.
        Also prunes cluster names/embeddings/medians for zero-count clusters.
        """
        cluster_to_files: dict[int, set[str]] = {}
        files_map = db_data.get("files", {}) or {}

        for file_path, file_info in files_map.items():
            if not isinstance(file_info, dict) or file_info.get("status") != "done":
                continue
            seen_in_file = set()
            for face in file_info.get("faces", []) or []:
                try:
                    cid = int(face.get("cluster", -1))
                except Exception:
                    cid = -1
                if cid == -1 or cid in seen_in_file:
                    continue
                seen_in_file.add(cid)
                cluster_to_files.setdefault(cid, set()).add(file_path)

        counts = {cid: len(paths) for cid, paths in cluster_to_files.items() if paths}
        valid_ids = set(counts.keys())

        raw_names = db_data.get("cluster_names", {}) or {}
        raw_medians = db_data.get("cluster_median_distances", {}) or {}
        raw_clusters = db_data.get("clusters", {}) or {}
        pruned_names: dict[str, str] = {}
        pruned_clusters: dict[str, dict[str, Any]] = {}
        for cid in sorted(valid_ids):
            name = raw_names.get(str(cid))
            if name is None:
                name = raw_names.get(cid)
            cluster_key = str(cid)
            existing_cluster = raw_clusters.get(cluster_key, {}) or {}
            if not isinstance(existing_cluster, dict):
                existing_cluster = {}

            radius = raw_medians.get(cluster_key)
            if radius is None:
                radius = existing_cluster.get("radius", 0.45)

            profile = dict(existing_cluster)
            profile["name"] = str(name) if name else f"Person {cid}"
            profile["count"] = int(counts[cid])
            profile["radius"] = _low_precision_float(radius)
            profile.setdefault("first_name", str(existing_cluster.get("first_name", "") or ""))
            profile.setdefault("last_name", str(existing_cluster.get("last_name", "") or ""))
            profile.setdefault("email", str(existing_cluster.get("email", "") or ""))
            profile["cluster_id"] = int(cid)

            pruned_names[cluster_key] = profile["name"]
            pruned_clusters[cluster_key] = profile
        db_data["cluster_names"] = pruned_names

        raw_embs = db_data.get("cluster_embeddings", {}) or {}
        db_data["cluster_embeddings"] = {
            str(cid): raw_embs[str(cid)]
            for cid in sorted(valid_ids)
            if str(cid) in raw_embs
        }

        db_data["cluster_median_distances"] = {
            str(cid): _low_precision_float(raw_medians[str(cid)])
            for cid in sorted(valid_ids)
            if str(cid) in raw_medians
        }

        db_data["clusters"] = {
            str(cid): pruned_clusters[str(cid)]
            for cid in sorted(valid_ids)
        }

    def run(self):
        try:
            self.status = "running"
            self.message = "The duck crew is getting ready..."
            self.progress = 0.0

            if cv2 is None or np is None:
                missing = []
                if cv2 is None:
                    missing.append("opencv-python")
                if np is None:
                    missing.append("numpy")
                self.status = "error"
                print(f"[Error] Missing sorting dependencies: {', '.join(missing)}")
                self.message = "A duckling wandered off, so sorting could not start."
                return

            event_name = self.engine.events.get_active_event_name()
            if not event_name:
                self.status = "error"
                self.message = "Pick an event so the ducks know where to waddle."
                return

            event_root = self.engine._get_event_path()
            db_path = os.path.join(event_root, "sorting_db.json")
            embeddings_dir = os.path.join(event_root, "embeddings")
            thumbnails_dir = os.path.join(event_root, "thumbnails")
            ensure_dir(embeddings_dir)
            ensure_dir(thumbnails_dir)

            # Load database
            db_data = self._load_db(db_path)
            configured_face_model = self.engine.cfg.model
            configured_face_model_id = face_model_identity(configured_face_model)
            model_cache_invalidated = invalidate_sorting_cache(db_data, configured_face_model)
            if model_cache_invalidated:
                print(
                    f"[Info] Face cache for '{event_name}' is missing a model marker or "
                    f"uses a different model. Reprocessing original photos with "
                    f"'{configured_face_model}'."
                )
            self._next_cluster_id = self._cluster_id_floor(db_data, event_root)

            # Scan files in input_dir
            all_files = []
            for root, _, files in os.walk(self.input_dir):
                for f in files:
                    if is_image_file(f):
                        all_files.append(os.path.normpath(os.path.abspath(os.path.join(root, f))))

            # Upsert file records and mark pending when unseen/changed.
            discovered = set(all_files)
            now_iso = self._utc_now()
            for file_path in all_files:
                try:
                    stat = os.stat(file_path)
                    size_bytes = int(stat.st_size)
                    mtime_ns = int(getattr(stat, "st_mtime_ns", int(stat.st_mtime * 1_000_000_000)))
                except OSError:
                    continue

                entry = db_data["files"].get(file_path)
                if not isinstance(entry, dict):
                    entry = {}

                prev_size = entry.get("size_bytes")
                prev_mtime = entry.get("mtime_ns")
                changed = (prev_size != size_bytes) or (prev_mtime != mtime_ns)
                processing_changed = entry.get("face_processing_version") != self.FACE_PROCESSING_VERSION

                entry["size_bytes"] = size_bytes
                entry["mtime_ns"] = mtime_ns
                entry["updated_at"] = now_iso

                if not entry.get("status"):
                    entry["status"] = "pending"
                    entry.setdefault("faces", [])
                elif (changed or processing_changed) and entry.get("status") == "done":
                    # Source or face-processing rules changed since the last scan.
                    entry["status"] = "pending"
                    entry["faces"] = []

                db_data["files"][file_path] = entry

            # Backfill stable identities without rerunning face detection.
            identities = photo_records(event_root, list(db_data["files"]))
            for source_path, identity in identities.items():
                entry = db_data["files"][source_path]
                entry.update(identity)
                for face in entry.get("faces", []):
                    face["photo_id"] = identity["photo_id"]
            self._save_db(db_path, db_data)

            # Remove stale records that no longer exist in source directory.
            removed_count = self._remove_deleted_file_entries(db_data, event_root, discovered)
            if removed_count > 0:
                self._rebuild_cluster_object(db_data)
                self._save_db(db_path, db_data)

            # Filter pending files
            pending_files = []
            for f in all_files:
                file_entry = db_data["files"].get(f)
                if not file_entry or file_entry.get("status") != "done":
                    pending_files.append(f)

            app = self.engine.get_app()
            # Backfill old events and refresh changed sources once, before sorting.
            quality_paths = [path for path in db_data["files"]
                             if os.path.isfile(path) and not cache_valid(identities[path], path)]
            self.message = "Saving photo quality scores..."
            quality_updates = {}
            for index, path in enumerate(quality_paths):
                if self._cancel_flag:
                    if quality_updates:
                        update_photo_metadata(event_root, quality_updates)
                    self.status = "cancelled"
                    return
                self.current_file = os.path.basename(path)
                self.progress = 10.0 * (index + 1) / len(quality_paths)
                score = score_image(path, None, app, use_reduced=True, scale=0.4)
                metadata = score_metadata(score, path)
                quality_updates[identities[path]["photo_id"]] = metadata
                db_data["files"][path].update(metadata)
                if len(quality_updates) >= 10:
                    update_photo_metadata(event_root, quality_updates)
                    quality_updates.clear()
            if quality_updates:
                update_photo_metadata(event_root, quality_updates)
            self._save_db(db_path, db_data)
            clip_index: dict[str, Any] = {}
            clip_tagger = None
            try:

                clip_tagger = ClipTagger(model="ViT-B-32", pretrained="laion2b_s34b_b79k")
                clip_index = _load_clip_embedding_index(event_root)
            except Exception as exc:
                print(f"[Warn] CLIP embedding capture disabled for '{event_name}': {exc}")
                clip_tagger = None
                clip_index = {}

            # Process pending files
            total_pending = len(pending_files)
            if total_pending > 0:
                self.message = f"The ducks are inspecting {total_pending} new photo(s)..."
                for idx, file_path in enumerate(pending_files):
                    if self._cancel_flag:
                        self.status = "cancelled"
                        return

                    self.progress = 10.0 + ((idx + 1) / total_pending) * 60.0
                    self.current_file = os.path.basename(file_path)

                    norm_f = os.path.normpath(file_path)
                    file_entry = db_data["files"].setdefault(norm_f, {
                        "status": "pending",
                        "faces": [],
                    })
                    img = self._load_oriented_image(file_path)
                    if img is None:
                        file_entry.update({
                            "status": "failed",
                            "faces": [],
                            "error": "Unreadable image",
                            "updated_at": self._utc_now(),
                        })
                        continue

                    if clip_tagger is not None:
                        try:
                            clip_embedding = clip_tagger.encode_image(file_path).squeeze(0).detach().cpu().numpy().astype(np.float32)
                            clip_index[norm_f] = clip_embedding
                        except Exception as exc:
                            print(f"[Warn] Failed to save CLIP embedding for '{file_path}': {exc}")

                    img, detected_faces = self._detect_faces_upright(app, img)
                    height, width = img.shape[:2]

                    # Filter faces by area
                    filtered_faces = self._reject_insignificant(detected_faces)
                    valid_faces = []

                    for face in filtered_faces:
                        bbox = self._clamp_bbox(face.bbox, width, height)
                        thumb_crop = self._crop_face(img, bbox)

                        # Check for blur
                        if self._detect_blur(thumb_crop):
                            continue

                        # Extract and save embedding & thumbnail
                        try:
                            emb = self._get_normed_embedding(face)
                            face_idx = db_data["next_face_index"]
                            db_data["next_face_index"] += 1
                            # New faces get their own clusters before global refinement.
                            assigned_cluster = -1

                            emb_rel_path = os.path.join("embeddings", f"{face_idx}.npy")
                            emb_abs_path = os.path.join(event_root, emb_rel_path)
                            np.save(emb_abs_path, emb)

                            thumb_rel_path = os.path.join("thumbnails", f"{face_idx}.jpg")
                            thumb_abs_path = os.path.join(event_root, thumb_rel_path)
                            cv2.imwrite(thumb_abs_path, thumb_crop)

                            valid_faces.append({
                                "index": face_idx,
                                "photo_id": file_entry["photo_id"],
                                "bbox": list(bbox),
                                "area": float(self._face_area(face)),
                                "embedding_path": emb_rel_path.replace("\\", "/"),
                                "thumb_path": thumb_rel_path.replace("\\", "/"),
                                "cluster": int(assigned_cluster)
                            })
                        except Exception as e:
                            print(f"[Warn] Face extraction failed for {file_path}: {e}")
                            continue

                    file_entry.update({
                        "status": "done",
                        "faces": valid_faces,
                        "error": "",
                        "face_model": configured_face_model_id,
                        "face_processing_version": self.FACE_PROCESSING_VERSION,
                        "updated_at": self._utc_now(),
                    })
                    db_data["files"][norm_f] = file_entry

                    # Periodic save
                    if idx % 10 == 0:
                        self._save_db(db_path, db_data)

                # Save final DB state after scanning
                self._save_db(db_path, db_data)

            if clip_tagger is not None:
                clip_index = {
                    path: embedding
                    for path, embedding in clip_index.items()
                    if path in db_data["files"]
                }
                _save_clip_embedding_index(event_root, clip_index)

            # File processing is complete. Clear the filename so the UI shows
            # phase messages instead of the last image for the rest of the job.
            self.current_file = ""
            self.message = "Gathering all the eggs into the sorting pond..."
            self.progress = 72.0

            # Collect all face nodes
            all_faces = []
            embeddings = []
            for file_path, file_info in db_data["files"].items():
                if file_info.get("status") == "done":
                    for face in file_info.get("faces", []):
                        emb_rel = face.get("embedding_path")
                        if emb_rel:
                            emb_abs = os.path.join(event_root, emb_rel)
                            if os.path.exists(emb_abs):
                                try:
                                    emb = np.load(emb_abs)
                                    embeddings.append(emb)
                                    all_faces.append(face)
                                except Exception:
                                    pass

            if not all_faces:
                db_data["cluster_names"] = {}
                db_data["cluster_embeddings"] = {}
                db_data["cluster_median_distances"] = {}
                db_data["clusters"] = {}
                db_data["face_model"] = configured_face_model_id
                self._rebuild_unsorted_only(db_data, event_root)
                self._save_db(db_path, db_data)
                self._record_event_processed_snapshot()
                self.status = "completed"
                self.progress = 100.0
                self.message = "All done! These photos were a little too shy for the ducks."
                return

            X = np.array(embeddings).astype(np.float32)
            # Ensure normalization
            X /= np.maximum(np.linalg.norm(X, axis=1, keepdims=True), 1e-12)
            # Keep established assignments. Cluster new/unassigned faces first.
            labels = np.asarray([int(face.get("cluster", -1)) for face in all_faces], dtype=int)
            unassigned = labels == -1
            X_new = X[unassigned]

            # Apply PCA if enough faces exist
            self.message = "Giving every egg a careful duck inspection..."
            self.progress = 76.0
            if len(X_new) >= PCA_MIN_FACE_COUNT:
                try:
                    pca_module = importlib.import_module("sklearn.decomposition")
                    PCA = pca_module.PCA
                    pca = PCA(
                        n_components=PCA_COMPONENTS_OR_VARIANCE,
                        whiten=True,
                        svd_solver="auto",
                        random_state=PCA_RANDOM_STATE,
                    )
                    X_input = pca.fit_transform(X_new).astype(np.float32)
                except Exception as e:
                    print(f"[Warn] PCA failed: {e}. Clustering on raw embeddings.")
                    X_input = X_new
            else:
                X_input = X_new

            # Run HDBSCAN
            self.message = "Putting matching eggs into cozy baskets..."
            self.progress = 80.0
            try:
                cluster_module = importlib.import_module("sklearn.cluster")
                HDBSCAN = cluster_module.HDBSCAN
            except Exception as e:
                self.status = "error"
                print(f"[Error] Missing clustering dependency: {e}")
                self.message = "The basket-sorting duck is missing, so we had to stop."
                return
            min_cluster_size = min(HDBSCAN_MAX_MIN_CLUSTER_SIZE, len(X_new))
            if min_cluster_size >= 2:
                try:
                    clusterer = HDBSCAN(
                        min_cluster_size=min_cluster_size,
                        min_samples=None,
                        metric=HDBSCAN_METRIC
                    )
                    new_labels = clusterer.fit_predict(X_input)
                except Exception as e:
                    print(f"[Error] HDBSCAN failed: {e}")
                    new_labels = np.array([-1] * len(X_new), dtype=int)
            else:
                new_labels = np.array([-1] * len(X_new), dtype=int)

            labels = self._append_cluster_labels(labels, unassigned, new_labels)
            db_data["next_cluster_id"] = self._next_cluster_id

            self.progress = 83.0

            if self.refine_clusters and not self._cancel_flag:
                try:
                    # Cosine refinement belongs in the original normalized embedding space.
                    labels = self._refine_cluster_labels(X, labels)
                except Exception as exc:
                    # Preserve valid HDBSCAN output if optional refinement fails.
                    print(f"[Warn] Cluster refinement failed; using HDBSCAN labels: {exc}")

            # Stable Mapping of Cluster IDs
            if self._cancel_flag:
                self.status = "cancelled"
                return
            self.message = "Labeling the baskets and counting the ducklings..."
            self.progress = 95.0

            old_names = db_data.get("cluster_names", {})
            new_cluster_names = {}
            for face, cluster_id in zip(all_faces, labels):
                cluster_id = int(cluster_id)
                face["cluster"] = cluster_id
                if cluster_id != -1:
                    new_cluster_names[str(cluster_id)] = old_names.get(str(cluster_id), f"Person {cluster_id}")
            db_data["next_cluster_id"] = self._next_cluster_id
            db_data["cluster_names"] = new_cluster_names
            db_data["face_model"] = configured_face_model_id
            self._update_cluster_embedding_stats(db_data, all_faces, embeddings)
            self._rebuild_cluster_object(db_data)
            EnrollmentManager.match_event_enrollments(
                self.engine.get_active_event_code() or "", event_root, db_data,
                app=app,
            )
            new_cluster_names = db_data["cluster_names"]

            # Rebuild filesystem folders
            self.message = "Waddling the baskets into their final folders..."
            self.progress = 98.0
            if self.refine_clusters or total_pending > 0:
                self._rebuild_folders_on_disk(db_data, event_root, new_cluster_names)

            self._save_db(db_path, db_data)
            self._record_event_processed_snapshot()

            self.status = "completed"
            self.progress = 100.0
            self.current_file = ""
            self.message = f"Quack! {len(all_faces)} eggs are snug in {len(new_cluster_names)} basket(s)."

        except Exception as e:
            traceback.print_exc()
            self.status = "error"
            self.current_file = ""
            self.message = "Oh, duck! The baskets got tangled. Please try sorting again."

    # ---------- Database Utilities ----------
    def _load_db(self, path: str) -> dict:
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                pass
        return {"files": {}, "cluster_names": {}, "next_face_index": 0}

    def _save_db(self, path: str, data: dict):
        try:
            ensure_dir(os.path.dirname(path))
            data_to_save = _quantize_json_numbers(data)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data_to_save, f, indent=2)
        except Exception as e:
            print(f"[Error] Failed to save database: {e}")

    # ---------- Image & Face Functions (from face_clustering.py) ----------
    def _face_area(self, face) -> float:
        x1, y1, x2, y2 = face.bbox.astype(float)
        return max(0.0, x2 - x1) * max(0.0, y2 - y1)

    @staticmethod
    def _load_oriented_image(path: str) -> Any:
        """Load a BGR image after applying its EXIF orientation metadata."""
        try:
            from PIL import Image, ImageOps

            with Image.open(path) as source:
                oriented = ImageOps.exif_transpose(source).convert("RGB")
                rgb = np.asarray(oriented)
            return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        except Exception as exc:
            # Preserve the previous behavior for formats Pillow cannot decode.
            print(f"[Warn] EXIF orientation could not be applied to '{path}': {exc}")
            return cv2.imread(path)

    @staticmethod
    def _faces_look_sideways(faces: list) -> bool:
        """Detect 90-degree faces from the eye-line direction in facial landmarks."""
        votes = []
        for face in faces:
            landmarks = getattr(face, "kps", None)
            if landmarks is None or len(landmarks) < 2:
                continue
            try:
                eye_delta = (
                    np.asarray(landmarks[1], dtype=np.float32)
                    - np.asarray(landmarks[0], dtype=np.float32)
                )
                votes.append(abs(float(eye_delta[1])) > abs(float(eye_delta[0])))
            except Exception:
                continue
        return bool(votes) and sum(votes) > len(votes) / 2

    @staticmethod
    def _detection_quality(faces: list) -> tuple[int, float]:
        """Prefer more detections, then greater total detector confidence."""
        confidence = 0.0
        for face in faces:
            try:
                confidence += float(getattr(face, "det_score", 0.0) or 0.0)
            except Exception:
                pass
        return len(faces), confidence

    def _detect_faces_upright(self, app: Any, image: Any) -> tuple[Any, list]:
        """Retry physically sideways images and return the best orientation."""
        try:
            initial_faces = list(app.get(image) or [])
        except Exception:
            initial_faces = []

        if initial_faces and not self._faces_look_sideways(initial_faces):
            return image, initial_faces

        candidates = [(image, initial_faces)]
        for rotation in (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE):
            rotated = cv2.rotate(image, rotation)
            try:
                faces = list(app.get(rotated) or [])
            except Exception:
                faces = []
            candidates.append((rotated, faces))

        return max(candidates, key=lambda item: self._detection_quality(item[1]))

    def _reject_insignificant(self, detected_faces: list) -> list:
        if not detected_faces:
            return []
        areas = np.array([self._face_area(f) for f in detected_faces], dtype=np.float32)
        largest = float(areas.max())
        if largest <= 0:
            return []
        keep = areas >= self.min_area_ratio * largest
        return [f for f, k in zip(detected_faces, keep) if k]

    def _detect_blur(self, face_crop_bgr: Any) -> bool:
        if face_crop_bgr is None or face_crop_bgr.size == 0:
            return True
        gray = cv2.cvtColor(face_crop_bgr, cv2.COLOR_BGR2GRAY)
        score = cv2.Laplacian(gray, cv2.CV_64F).var()
        return score < self.blur_threshold

    def _clamp_bbox(self, bbox: Any, width: int, height: int) -> tuple[int, int, int, int]:
        x1, y1, x2, y2 = bbox.astype(float)
        bw = x2 - x1
        bh = y2 - y1
        x1 -= self.bbox_margin * bw
        y1 -= self.bbox_margin * bh
        x2 += self.bbox_margin * bw
        y2 += self.bbox_margin * bh
        return (
            int(max(0, round(x1))),
            int(max(0, round(y1))),
            int(min(width, round(x2))),
            int(min(height, round(y2)))
        )

    def _crop_face(self, image_bgr: Any, bbox: tuple[int, int, int, int]) -> Any:
        x1, y1, x2, y2 = bbox
        height, width = image_bgr.shape[:2]
        face_width = max(1, x2 - x1)
        face_height = max(1, y2 - y1)
        side = max(face_width, face_height) * 1.5
        center_x = (x1 + x2) / 2
        center_y = (y1 + y2) / 2
        left = int(round(center_x - side / 2))
        top = int(round(center_y - side / 2))
        right = left + int(round(side))
        bottom = top + int(round(side))

        crop_left = max(0, left)
        crop_top = max(0, top)
        crop_right = min(width, right)
        crop_bottom = min(height, bottom)
        crop = image_bgr[crop_top:crop_bottom, crop_left:crop_right]
        if crop.size == 0:
            return crop
        pad_top = crop_top - top
        pad_left = crop_left - left
        pad_bottom = bottom - crop_bottom
        pad_right = right - crop_right
        if pad_top or pad_bottom or pad_left or pad_right:
            crop = cv2.copyMakeBorder(
                crop, pad_top, pad_bottom, pad_left, pad_right, cv2.BORDER_REPLICATE
            )
        return cv2.resize(crop, self.thumb_size, interpolation=cv2.INTER_AREA)

    def _get_normed_embedding(self, face) -> Any:
        emb = getattr(face, "normed_embedding", None)
        if emb is None:
            emb = getattr(face, "embedding", None)
        if emb is None:
            raise ValueError("No embedding found.")
        emb = np.asarray(emb, dtype=np.float32)
        norm = np.linalg.norm(emb)
        if norm < 1e-12:
            raise ValueError("Zero embedding.")
        return emb / norm

    # ---------- Cluster Stability ----------
    @staticmethod
    def _cluster_id_floor(db_data: dict, event_root: str) -> int:
        ids = [-1, int(db_data.get("next_cluster_id", 0)) - 1]
        for field in ("cluster_names", "clusters", "cluster_embeddings", "cluster_median_distances"):
            for value in db_data.get(field, {}):
                try:
                    ids.append(int(value))
                except (ValueError, TypeError):
                    pass
        for entry in db_data.get("files", {}).values():
            ids.extend(int(face.get("cluster", -1)) for face in entry.get("faces", []))
        sorted_root = os.path.join(event_root, "Sorted")
        if os.path.isdir(sorted_root):
            for name in os.listdir(sorted_root):
                match = re.fullmatch(r"(?:Person[ _]|Cluster[ _])?(\d+)", name, re.IGNORECASE)
                if match and os.path.isdir(os.path.join(sorted_root, name)):
                    ids.append(int(match.group(1)))
        return max(ids) + 1

    def _append_cluster_labels(self, labels: Any, unassigned: Any, new_labels: Any) -> Any:
        if not self.refine_clusters:
            return np.asarray(labels, dtype=int).copy()
        labels = labels.copy()
        mapped = np.full(len(new_labels), -1, dtype=int)
        for label in sorted(set(int(value) for value in new_labels) - {-1}):
            mapped[new_labels == label] = self._next_cluster_id
            self._next_cluster_id += 1
        labels[unassigned] = mapped
        return labels

    def _stabilize_clusters(self, all_faces: list, labels: Any, old_names: dict) -> dict:
        new_clusters = {}
        for face, label in zip(all_faces, labels):
            new_clusters.setdefault(int(label), []).append(face)

        all_old_ids = set()
        for face in all_faces:
            old_c = face.get("cluster", -1)
            if old_c != -1:
                all_old_ids.add(old_c)

        next_new_id = max(list(all_old_ids) + [-1]) + 1
        mapped_labels = {}
        used_old_ids = set()

        mapping_candidates = []
        for label, group in new_clusters.items():
            if label == -1:
                continue
            old_counts = {}
            for f in group:
                old_c = f.get("cluster", -1)
                if old_c != -1:
                    old_counts[old_c] = old_counts.get(old_c, 0) + 1

            if old_counts:
                dominant_old = max(old_counts.items(), key=lambda x: x[1])[0]
                mapping_candidates.append((label, dominant_old, len(group)))
            else:
                mapping_candidates.append((label, None, len(group)))

        mapping_candidates.sort(key=lambda x: (x[1] is None, -x[2]))

        for label, dominant_old, _ in mapping_candidates:
            if dominant_old is not None and dominant_old not in used_old_ids:
                mapped_labels[label] = dominant_old
                used_old_ids.add(dominant_old)
            else:
                mapped_labels[label] = next_new_id
                next_new_id += 1

        new_cluster_names = {}
        for label, group in new_clusters.items():
            if label == -1:
                for f in group:
                    f["cluster"] = -1
            else:
                mapped_id = mapped_labels[label]
                old_name = old_names.get(str(mapped_id)) or old_names.get(int(mapped_id))
                new_cluster_names[str(mapped_id)] = old_name or f"Person {mapped_id}"
                for f in group:
                    f["cluster"] = mapped_id

        return new_cluster_names

    # ---------- Filesystem Synchronization ----------
    def _photo_favorite_moves(self, db_data: dict, event_root: str) -> dict:
        """Resolve legacy favorites by bytes before rebuilding flattened folders.

        Old collision suffixes were nondeterministic, so basenames cannot safely
        identify which source a favorite referred to.
        """
        import filecmp

        sorted_root = norm_path(os.path.join(event_root, "Sorted")) + "/"
        output_names = {entry["output_name"] for entry in db_data["files"].values()}
        moves = {}
        for old_path in list(getattr(self.engine, "_favorites", {})):
            if not norm_path(old_path).startswith(sorted_root) or not os.path.isfile(old_path):
                continue
            if os.path.basename(old_path) in output_names:
                continue
            for source, entry in db_data["files"].items():
                try:
                    if filecmp.cmp(old_path, source, shallow=False):
                        new_path = norm_path(os.path.join(os.path.dirname(old_path), entry["output_name"]))
                        if new_path != norm_path(old_path):
                            moves[old_path] = new_path
                        break
                except OSError:
                    continue
        return moves

    def _apply_photo_favorite_moves(self, moves: dict):
        if not moves:
            return
        with self.engine._fav_lock:
            for old_path, new_path in moves.items():
                if old_path in self.engine._favorites and os.path.isfile(new_path):
                    self.engine._favorites[new_path] = self.engine._favorites.pop(old_path)
        self.engine._save_favorites()

    def _rebuild_unsorted_only(self, db_data: dict, event_root: str):
        favorite_moves = self._photo_favorite_moves(db_data, event_root)
        sorted_root = os.path.join(event_root, "Sorted")
        unsorted_dir = os.path.join(sorted_root, "Unsorted")
        if os.path.exists(unsorted_dir):
            shutil.rmtree(unsorted_dir)
        ensure_dir(unsorted_dir)

        for file_path, file_info in db_data["files"].items():
            if file_info.get("status") == "done":
                # Keep only files with no non-noise cluster assignment.
                faces = file_info.get("faces", [])
                has_person_cluster = any(int(face.get("cluster", -1)) != -1 for face in faces)
                if has_person_cluster:
                    continue
                filename = file_info["output_name"]
                dest = os.path.join(unsorted_dir, filename)
                try:
                    shutil.copy2(file_path, dest)
                except Exception:
                    pass

        self._apply_photo_favorite_moves(favorite_moves)
    def _rebuild_folders_on_disk(self, db_data: dict, event_root: str, new_cluster_names: dict):
        favorite_moves = self._photo_favorite_moves(db_data, event_root)
        sorted_root = os.path.join(event_root, "Sorted")
        thumbs_root = os.path.join(event_root, "Thumbs")
        faces_root = os.path.join(event_root, "Faces")

        valid_names = set(new_cluster_names.values())

        def _remove_stale_cluster_dirs(root_path: str, keep_unsorted: bool = False, protected_names=()):
            if not os.path.isdir(root_path):
                return
            for entry in os.listdir(root_path):
                full = os.path.join(root_path, entry)
                if not os.path.isdir(full):
                    continue
                if keep_unsorted and entry == "Unsorted":
                    continue
                if entry in protected_names:
                    continue
                if entry not in valid_names:
                    shutil.rmtree(full, ignore_errors=True)

        _remove_stale_cluster_dirs(sorted_root, keep_unsorted=True)
        _remove_stale_cluster_dirs(thumbs_root)
        # Synced enrollment photos may occupy a different folder from a cluster
        # whose name needed a collision suffix. Preserve those source photos.
        enrollment_names, _, _ = load_db(self.engine.get_active_event_code() or "")
        _remove_stale_cluster_dirs(faces_root, protected_names=set(enrollment_names.tolist()))

        # Map files to cluster IDs
        cluster_to_files = {}
        cluster_to_avatar = {}

        for file_path, file_info in db_data["files"].items():
            if file_info.get("status") == "done":
                for face in file_info.get("faces", []):
                    c_id = face.get("cluster", -1)
                    if c_id != -1:
                        cluster_to_files.setdefault(c_id, set()).add(file_path)
                        try:
                            face_area = float(face.get("area", 0))
                        except (TypeError, ValueError):
                            face_area = 0.0
                        current_avatar = cluster_to_avatar.get(c_id)
                        if current_avatar is None or face_area > current_avatar[0]:
                            cluster_to_avatar[c_id] = (
                                face_area, face.get("index"), file_path, face.get("bbox")
                            )

        # Recreate folders
        for c_id, name in new_cluster_names.items():
            # Sorted
            c_sorted_dir = os.path.join(sorted_root, name)
            if os.path.exists(c_sorted_dir):
                shutil.rmtree(c_sorted_dir)
            ensure_dir(c_sorted_dir)

            # Thumbs
            c_thumbs_dir = os.path.join(thumbs_root, name)
            if os.path.exists(c_thumbs_dir):
                shutil.rmtree(c_thumbs_dir)
            ensure_dir(c_thumbs_dir)

            # Faces
            c_faces_dir = os.path.join(faces_root, name)
            ensure_dir(c_faces_dir)

            # Avatar
            avatar = cluster_to_avatar.get(int(c_id))
            if avatar is not None:
                _, face_idx, source_path, bbox = avatar
                src_face_crop = os.path.join(event_root, "thumbnails", f"{face_idx}.jpg")
                refreshed = False
                if isinstance(bbox, (list, tuple)) and len(bbox) == 4:
                    source_image = self._load_oriented_image(source_path)
                    if source_image is not None:
                        face_crop = self._crop_face(source_image, tuple(map(int, bbox)))
                        if face_crop is not None and face_crop.size:
                            refreshed = bool(cv2.imwrite(
                                os.path.join(c_faces_dir, "thumb.jpg"), face_crop
                            ))
                if not refreshed and os.path.exists(src_face_crop):
                    shutil.copy2(src_face_crop, os.path.join(c_faces_dir, "thumb.jpg"))

        # Copy Sorted & Thumbs
        for c_id, files in cluster_to_files.items():
            name = new_cluster_names[str(c_id)]
            c_sorted_dir = os.path.join(sorted_root, name)
            c_thumbs_dir = os.path.join(thumbs_root, name)

            for file_path in files:
                if self._cancel_flag:
                    return
                filename = db_data["files"][file_path]["output_name"]
                dest = os.path.join(c_sorted_dir, filename)
                try:
                    shutil.copy2(file_path, dest)
                    # Thumbnail
                    img = self._load_oriented_image(file_path)
                    if img is not None:
                        self.engine.save_thumb(img, os.path.join(c_thumbs_dir, filename))
                except Exception:
                    pass

        # Also rebuild Unsorted
        self._rebuild_unsorted_only(db_data, event_root)
        self._apply_photo_favorite_moves(favorite_moves)


def _low_precision_float_strict(value: float) -> float:
    numeric = float(value)
    if not np.isfinite(numeric):
        return 0.0
    float16_limit = float(np.finfo(np.float16).max)
    if abs(numeric) <= float16_limit:
        return float(np.float16(numeric))
    return float(round(numeric, 4))


def _save_db_strict(self, path: str, data: dict) -> None:
    ensure_dir(os.path.dirname(path))
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(_quantize_json_numbers(data), handle, indent=2, allow_nan=False)


_low_precision_float = _low_precision_float_strict
SortJob._save_db = _save_db_strict
SortJob.FACE_PROCESSING_VERSION = max(SortJob.FACE_PROCESSING_VERSION, 8)