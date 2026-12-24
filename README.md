# QuackSort Mobile

A polished Expo + React Native prototype inspired by QuackSort's privacy-first photo organization workflow.

See [CAPABILITY_AUDIT.md](./CAPABILITY_AUDIT.md) for the notebook-to-app audit,
implemented photo-management features, and desktop synchronization contract.
See [APK_BUILD.md](./APK_BUILD.md) for shareable Android APK and backend deployment steps.

## Stack

- Expo 58
- React Native 0.88
- React 19
- TypeScript 6
- Expo gradients, blur and haptics
- Lucide icons
- QuackSort brand assets and locally optimized event imagery

## Visual system

- Deep teal `#12303A` for trust and ownership
- Signature yellow `#FFC93C` for the duck and primary actions
- Soft sage surfaces for a calm, private photo workflow
- 18–24 px mobile-first cards, prominent tap targets, and keyboard-safe bottom sheets

## Run

```bash
npm install
npm run web
```

For a physical phone, use `npm start` and scan the QR code with Expo Go.
On Windows, double-click `run-mobile.cmd` to use the portable Node runtime and launch the
web preview and local sorting API without administrator access.

The backend is available at `http://127.0.0.1:8787` with interactive docs at
`http://127.0.0.1:8787/docs`.

## Sorting backend

The backend extracts the production logic from `main_sorting_pipeline.ipynb` into a
FastAPI worker. It keeps stable photo IDs, AuraFace embeddings, cluster assignments,
quality scores, enrollment matching, connection graphs, avatars, and album manifests in
the event-local `backend/data/<event-id>` folder.

Install the Python dependencies once:

```bash
python -m pip install -r backend/requirements.txt
```

AuraFace is downloaded from the configured Hugging Face repository on the first sort.
If the repository requires an access token, set `HF_TOKEN` in the shell before launching:

```powershell
$env:HF_TOKEN = "hf_..."
.\run-mobile.cmd
```

The token is read from the environment and is never stored in the application.

## Mobile API verification

```bash
python -m pytest backend/tests -q
```

To run Expo from a physical phone, set `EXPO_PUBLIC_API_URL` in `.env` to the
computer's LAN address, for example `http://192.168.1.10:8787`. The phone and computer
must be on the same trusted network.

## 28-photo accuracy benchmark

Place the three AuraFace files in
`backend/model-cache/face/models/auraface/`, then run:

```powershell
.\run-accuracy.cmd
```

The runner processes the supplied real photos twice and reports detected/clustered
faces, coverage, clusters, silhouette, cohesion, album quality, connections, group
cards, and assignment repeatability. It also records model-independent photo quality
and the visual review sheet under `backend/accuracy-data/reports/`.

Without verified person-level labels, this benchmark measures unsupervised pipeline
quality and repeatability. It does not claim identity accuracy from unlabeled photos.

## Local Node

This workspace includes a portable Node 26 LTS runtime under `../.tools/`. No administrator permission is required.

PowerShell:

```powershell
$env:Path = "..\.tools\node-v26.15.1-win-x64;$env:Path"
node --version
npm run typecheck
```

## Included flows

- Event switching and creation
- Invite-code joining
- Enrollment with camera/gallery choices
- Animated local smart-sort experience
- Personal galleries and person matching
- Connections and group cards
- Album collections and secure sharing
