@echo off
cd /d "%~dp0"
if not defined QUACKSORT_FACE_MODEL if not exist "%~dp0backend\model-cache\face\models\auraface\glintr100.onnx" set "QUACKSORT_FACE_MODEL=buffalo_l"
if not defined QUACKSORT_FACE_CTX_ID set "QUACKSORT_FACE_CTX_ID=-1"
python -m backend.run_accuracy
if errorlevel 1 pause
