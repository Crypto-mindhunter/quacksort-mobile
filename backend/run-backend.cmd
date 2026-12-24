@echo off
cd /d "%~dp0.."
if not defined QUACKSORT_FACE_MODEL if not exist "%~dp0model-cache\face\models\auraface\glintr100.onnx" set "QUACKSORT_FACE_MODEL=buffalo_l"
if not defined QUACKSORT_FACE_CTX_ID set "QUACKSORT_FACE_CTX_ID=-1"
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8787 --reload
if errorlevel 1 pause
