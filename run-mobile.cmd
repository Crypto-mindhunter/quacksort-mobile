@echo off
set "NODE_HOME=%~dp0..\.tools\node-v26.15.1-win-x64"
set "PATH=%NODE_HOME%;%PATH%"
cd /d "%~dp0"
if not defined QUACKSORT_FACE_MODEL if not exist "%~dp0backend\model-cache\face\models\auraface\glintr100.onnx" set "QUACKSORT_FACE_MODEL=buffalo_l"
if not defined QUACKSORT_FACE_CTX_ID set "QUACKSORT_FACE_CTX_ID=-1"
start "QuackSort API" /min "%ComSpec%" /d /c "python -m uvicorn backend.main:app --host 127.0.0.1 --port 8787"
call "%NODE_HOME%\npm.cmd" run web
if errorlevel 1 pause
