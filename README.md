# QuackSort Mobile

QuackSort is an offline-first Expo/React Native application for importing a photo
library, finding recurring faces, organizing people and albums, and keeping the
resulting gallery private on the Android device.

The current standalone Android build does not require a server. It performs face
detection, face recognition, clustering, thumbnail generation, and gallery
management on device. A FastAPI backend remains available for desktop/event
synchronization and as a reference implementation of the notebook pipeline.

## Current release

- Application version: `1.0.38`
- Android application ID: `com.quacksort.mobile`
- Target test device: Pixel-class Android phones
- Demo APK architecture: `arm64-v8a`
- Stack: Expo 58, React Native 0.88, React 19, TypeScript 6
- ONNX Runtime: 1.24.3

The latest APK is published under
[GitHub Releases](https://github.com/Crypto-mindhunter/quacksort-mobile/releases).
APK updates are also available from **More > Check for updates**.

## Stable and Lab installations

The repository publishes two Android applications that can be installed
side-by-side:

| Channel | Branch | Android app ID | Release tags | Purpose |
| --- | --- | --- | --- | --- |
| Stable | `main` | `com.quacksort.mobile` | `v1.2.3` | Validated user build |
| Lab | `demo-apk` | `com.quacksort.mobile.lab` | `lab-v1.2.3-b45` | Experimental/device-testing build |

Pushes to `demo-apk` build **QuackSort Lab**. After testing, promote the
validated changes to `main` to build **QuackSort**. Android gives each package a
separate photo, model, and gallery storage area.

In-app updates stay inside the current channel: Lab never downloads a stable
APK, and stable never downloads a Lab APK. Lab releases include a GitHub run
number so repeated test builds can update without changing the displayed app
version every time. Lab releases are marked as prereleases, preserving the
stable `/releases/latest` endpoint for older stable app versions.

## User workflow

1. Import selected photos or the approved photo library.
2. QuackSort keeps an Android MediaStore reference to each original and
   creates a smaller display preview. It does not duplicate the original.
3. On the first sort, download the `buffalo_l` research model pack.
4. Start sorting.
5. Review the generated People groups.
6. Rename people, replace avatars, merge groups, or split incorrect groups.
7. Create/edit albums, favorite photos, search, or batch-select photos.
8. Keep using other tabs or minimize the app while the Android foreground
   notification reports progress.
9. Pause/resume the local run or cancel it safely from the Sort tab. A cancel
   request waits for the current ONNX stage, then keeps completed photos and
   discards the unfinished photo.
10. When connected to an event, download event enrollment templates and use
    notebook-style member evidence to identify matching people.
11. Review ambiguous suggestions in People, then confirm or reject them.
12. Sync confirmed aliases and assignment decisions as metadata only; photos
    and face embeddings remain local.

Initial installs contain no seeded photos, people, or albums.

## Implemented app features

### Gallery

- Selected-photo and full-library Android import
- Original photos referenced in place with 420 px private display previews
- Search and favorite filtering
- Single-photo viewer
- Multi-select
- Batch favorite, delete, and add-to-album
- Cancelable import progress
- Empty, loading, and retry image states
- Reduced-motion support

### On-device sorting

- SCRFD face detection
- ArcFace recognition embeddings
- Landmark-based alignment
- 112 x 112 face thumbnails
- Stable cross-photo clustering
- Prevention of two faces from one photo being merged into one person
- Requirement for recurring evidence before showing a person
- Stable person IDs and centroids across incremental runs
- Notebook-equivalent enrollment matching with member-distance evidence
- Automatic identity assignment when one enrollment is clearly supported
- Non-blocking ambiguity queue for uncertain event identities
- Persistent local `Quack` fallback when no enrollment matches
- Confirm/reject and alias corrections synchronized without photo upload
- Photo and stage progress
- 45-second timeout per decode/detection/recognition stage
- Pause/resume between safe processing stages
- Cancel after the active ONNX stage while preserving completed photos
- Checkpoints every three processed photos
- Failed-photo isolation so one bad image does not cancel the complete run

### People and albums

- Rename people and override avatars
- Delete, merge, and split person groups
- Create, rename, and delete albums
- Local connection graph and group-card generation from shared photo assignments
- Multi-person connection filtering with all/any match modes
- Immersive photo viewer with bottom actions
- Optional prompt-created albums using MobileCLIP-S0 semantic image/text
  embeddings
- MobileCLIP-S0 downloads directly from a pinned model source only when the
  semantic album feature is used
- CLIP is used for scene/activity/album retrieval only, never for face identity
- Edit album membership and covers
- Person/album counts and cover repair
- Confidence values calculated from embedding cohesion

### Local profile and storage

- Editable profile name and avatar
- Persistent favorites, albums, people, profile, embeddings, and sort state
- Storage reporting for photos, generated face thumbnails, models, and
  temporary downloads
- Temporary-file cleanup
- Full private-library reset

### Updates

- Checks the repository's latest GitHub Release
- Shows version, release notes, and APK size
- Downloads the APK inside the app
- Verifies the APK SHA-256 digest supplied by GitHub
- Opens Android's package installer after verification
- Retries failed APK downloads and offers a browser fallback
- Opens a structured GitHub bug-report form from **More > Report a bug**, with
  version, channel, and Android diagnostics prefilled
- Shows updates in a native-feeling bottom sheet with Lab/Stable identity,
  installed and available build numbers, beta warnings, license/privacy notes,
  cumulative changes since the last stable release, and download progress

Android intentionally requires the user to approve the final APK installation
or update prompt. A sideloaded application cannot silently install itself.

## Privacy and storage

Photo processing is local by default:

- Original photos remain in the Android gallery. Previews, embeddings, people,
  and album metadata remain in the app's private storage.
- Sorting does not upload photos to QuackSort or a cloud inference service.
- The one-time model download comes directly from the official InsightFace
  model release.
- The model files are not committed to this repository or redistributed in
  the APK.
- GitHub receives only the normal requests needed to check/download app
  updates.
- Original gallery images are not deleted when QuackSort storage is cleared.

QuackSort data is stored under:

```text
<app document storage>/
  quacksort-gallery/
    library.json
    <photo previews and metadata>
    face-thumbnails/
  quacksort-models/
    buffalo_l/
```

Temporary model downloads and extraction data are placed in app cache storage.

## On-device AI pipeline

The mobile pipeline in `src/sortingEngine.ts` performs:

1. Read image dimensions and resize the longest side to 640 px.
2. Decode the JPEG into RGBA pixels.
3. Letterbox the image for the SCRFD detector.
4. Run `det_10g.onnx` to find faces.
5. Convert detector output to boxes and landmarks and apply NMS.
6. Align each face using the five recognition landmarks.
7. Run `w600k_r50.onnx` to produce a normalized 512-value embedding.
8. Generate the face thumbnail from the aligned original crop geometry.
9. Cluster recurring embeddings and retain stable centroids.
10. Persist completed faces, person assignments, confidence, and quality data.

The official archive includes `2d106det.onnx`. QuackSort runs it for avatar
selection only. Recognition and clustering still use the detector's five
points and ArcFace embedding; the 106 points rank candidate thumbnails by pose,
eye openness, sharpness, centroid similarity, confidence, size, and border
clearance.

Clustering reuses a single pair-similarity pass and mergeable photo sets instead
of repeatedly recomputing cosine distances and rebuilding component metadata.
This matters for large imports because face clustering otherwise grows
quadratically with the number of detected faces.

Face thumbnails now follow the notebook crop:

1. Use the largest detected face side.
2. Expand it by 1.5x.
3. Build an exact square centered on the face.
4. Replicate edge pixels when the crop leaves the image.
5. Resize to 112 x 112 JPEG at 82% quality.
6. Rank eligible faces using notebook weights; largest area is the final
   tie-break/fallback.

The crop is produced directly from the already-decoded 640 px working image in
memory, avoiding a second full-size decode and temporary crop file.

### Model identity and integrity

```text
Archive: buffalo_l.zip
URL: https://github.com/deepinsight/insightface/releases/download/model-zoo/buffalo_l.zip
Size: 288,621,354 bytes
SHA-256: 80ffe37d8a5940d59a7384c201a2a38d4741f2f3c51eef46ebb28218a7b0ca2f
```

The archive is size-checked and SHA-256 verified with the constant-memory native
`quacksort-file-hash` module before extraction.

`buffalo_l` is downloaded for research/demo use. It is not presented here as a
commercially licensed production face-recognition model. Review model licensing
and applicable privacy/biometric regulations before commercial distribution.

## CPU, GPU, DSP, and NPU usage

The Android build includes ONNX Runtime's NNAPI execution provider.
`src/sortingEngine.ts` selects providers in this order:

1. **NNAPI with CPU fallback**
   - ONNX operations supported by the Android driver may run on the device's
     NPU, GPU, or DSP.
   - Unsupported operations remain on CPU.
   - FP32 is retained for recognition quality.
2. **XNNPACK + CPU fallback**
   - Used if NNAPI cannot initialize.
   - Uses an optimized CPU path with up to four intra-op threads.
3. **Failure**
   - If neither configuration can load the models, the run stops with an
     explicit error.

NNAPI is a driver-controlled abstraction. It does not guarantee that every
operation uses the NPU or that a GPU and NPU run simultaneously. The actual
assignment depends on the Android vendor driver, Pixel/Tensor generation,
model operators, thermal state, and ONNX Runtime support.

CPU-side image decode, crop, preprocessing, JavaScript orchestration, and
clustering still use the CPU. Future native preprocessing or a Pixel-specific
Neural Networks/QNN path can improve utilization further, but should only be
added after device benchmarks prove a speed, memory, and accuracy benefit.

## Motion and feedback

- Opacity, translation, and scale animations use the native animation driver
  on native platforms.
- Home, sheet, tab, and image motion honors the Android/iOS reduced-motion
  accessibility setting.
- Photo grids use React Native `FlatList` virtualization with bounded render
  windows and clipped off-screen views.
- Loading images use short opacity fades and optional skeleton motion.
- Taps use haptics, and completed sorts use success notification feedback.
- Sort and update screens remain mounted while their jobs run; other tabs
  unmount so their images and animations stop doing background work.

## Background sorting behavior

The app starts an Android data-sync foreground service during a local sort.
The persistent notification:

- Shows the current percentage and processing stage
- Includes a live elapsed-time chronometer
- Keeps the process at foreground priority
- Opens QuackSort when tapped
- Changes to a clear success or failure notification at completion
- Shows a neutral stopped result when the user cancels

JavaScript timer yields are used only while the app is visible. When minimized,
the sorter avoids background-delayed `setTimeout(0)` scheduling so stage
transitions and progress are not artificially throttled.

Android 13+ requires notification permission. If permission is denied, the app
explains why it is required and provides a shortcut to system settings.

### Android limitations

A foreground service improves background reliability, but it is not an
unlimited native background worker. Android may still suspend or terminate the
process because of:

- Battery-saver or vendor battery restrictions
- User-disabled notifications
- Low memory
- Device sleep/thermal policy
- Force-stop, OS update, or reboot

The face inference work currently runs through React Native/ONNX Runtime rather
than a dedicated native Android worker. Checkpoints are saved every three
photos, and incomplete progress can therefore be recovered without rerunning
the full gallery. The foreground service persists its last progress in Android
preferences. When the JavaScript runtime is recreated, QuackSort detects that
the service has no active JS owner and automatically resumes from the latest
checkpoint instead of showing an idle button beside an active notification.

## Application structure

```text
App.tsx
  Main application shell and Home, Sort, People, Albums, More flows

src/
  sortingEngine.ts   ONNX download, decoding, inference, clustering, checkpoints
  clustering.ts      Stable cross-photo assignment and fragment consolidation
  sortTypes.ts       Persisted embeddings, centroids, and sort-state contracts
  localLibrary.ts    MediaStore references, private previews, manifests, cleanup
  updates.ts         GitHub update check, APK download, SHA verification
  api.ts             Optional backend API contracts and client
  ui/SmartImage.tsx  Image loading, fade, retry, and reduced motion

modules/
  quacksort-file-hash/
    Constant-memory streaming SHA-256 native module
  quacksort-sort-service/
    Android foreground service and live notification module

backend/
  FastAPI optional backend
  Notebook-derived processing and clustering reference
  28-photo benchmark and API tests

.github/workflows/android-apk-release.yml
  Native Expo prebuild, Gradle APK build, and GitHub Release publishing
```

## Development

### Requirements

- Node.js 26+
- npm
- Java 17 for a local Android build
- Android SDK/NDK for local native builds
- Python 3 for the optional backend and benchmark

The original Windows workspace includes a portable Node runtime under
`../.tools/node-v26.15.1-win-x64`, so no administrator installation is needed.

### Install

```bash
npm ci
```

The `postinstall` script patches an ONNX Runtime React Native Gradle
compatibility check for the current React Native version.

### Run

Web:

```bash
npm run web
```

Expo development server:

```bash
npm start
```

Local Android:

```bash
npm run android
```

The primary face-sorting experience requires a native Android build. Web is
useful for UI and storage-flow development but offline ONNX inference is
Android-only.

### Type checking

```bash
npm run typecheck
```

### Generate native Android files

```bash
npx expo prebuild --platform android --no-install
```

### Build on GitHub

Every push to `demo-apk` runs **Build Android APK Release**, which:

1. Installs the locked npm dependencies.
2. Generates the Android project with Expo prebuild.
3. Configures Gradle with 2 GiB heap and 1 GiB metaspace.
4. Builds an `arm64-v8a` release APK for the standalone demo configuration.
5. Publishes `QuackSort-v<version>.apk` to a GitHub Release.
6. Includes a `sha256:` digest in the release asset metadata.

The workflow also supports a manual live build with an HTTPS backend URL. See
[APK_BUILD.md](./APK_BUILD.md).

## Optional FastAPI backend

The backend is not used by the standalone offline APK. It supports:

- Event creation and invite-code joining
- Photo uploads and stable manifests
- Sorting jobs and progress polling
- Enrollment matching
- People, album, group, and connection queries
- Desktop/mobile synchronization
- A notebook-equivalent Python reference pipeline

Install and run:

```bash
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8787
```

On Android, `127.0.0.1` points to the phone itself. For physical-device backend
testing, set `EXPO_PUBLIC_API_URL` to a reachable HTTPS or trusted LAN URL:

```text
EXPO_PUBLIC_API_URL=http://192.168.1.10:8787
```

AuraFace can be selected for the Python pipeline with environment configuration.
`buffalo_l` is the verified local reference fallback. If a Hugging Face model
requires authentication, set `HF_TOKEN` in the backend environment only; never
commit the token.

Backend APIs are documented interactively at:

```text
http://127.0.0.1:8787/docs
```

## Accuracy benchmark

The private 28-photo reference set is intentionally not committed.

To run the benchmark, place 28 test images in `backend/accuracy-data/Photos`
and provide the selected face model, then run:

```powershell
.\run-accuracy.cmd
```

The latest validated desktop reference with `buffalo_l` processed:

```text
Input photos:       28 / 28
Failed photos:      0
Detected faces:     125
Clustered faces:    99
Noise faces:        26
Person groups:      11
Coverage:           79.2%
Repeatability:      Passed
```

The mobile exact-embedding safety check additionally prevents two faces from
the same source photo from entering one person. It produced 95 recurring faces
in 14 safe recurring groups for that reference set.

These are unlabeled unsupervised clustering metrics. They measure processing,
coverage, cohesion, and repeatability; they are not a claim of labeled identity
accuracy.

## Tests

Backend tests:

```bash
python -m pytest backend/tests -q
```

Mobile static validation:

```bash
npm run typecheck
npx expo prebuild --platform android --no-install
```

## Dependency policy

Direct dependencies are kept to packages used by the application. The audit
removed unused blur/document-picker modules and applied compatible React and
SVG patch updates.

React Native, React Native Web, TypeScript, and ONNX Runtime currently have
newer major/minor releases, but those are not applied automatically. They need
an Expo compatibility pass, native rebuild, model-output comparison, and
real-device benchmark first.

`npm audit` currently reports transitive issues under Expo fingerprint tooling
and the SVG/CSS parser used by `react-native-svg`. QuackSort does not accept
user-provided SVG or HTML. The SVG path is used only for bundled Lucide icons.
The automatic fix suggests downgrading Expo from 58 to 52 and is intentionally
not applied. These transitive advisories should be rechecked when compatible
upstream releases are available.

## Reporting bugs

Use **More > Report a bug** in the app. It opens the repository's structured
GitHub issue form and prefills the app version, Lab/Stable channel, and Android
version. The user remains in control of the final submission and GitHub may
request sign-in.

The app never uploads logs, screenshots, gallery photos, face embeddings, or
device identifiers automatically. The report form asks the user to remove
private details before attaching evidence.

GitHub can reject large phone recordings. Trim the video to 5-30 seconds and
target under 10 MB, or provide a private Google Drive/OneDrive link in the
**Video link** field.

Pixel validation remains required for:

- 1, 28, 100, and 1,000-photo libraries
- Live NNAPI delegation and timing
- Thermal behavior and peak memory
- Background notification updates while the app is minimized
- Android 13+ notification permission
- Restart and checkpoint recovery
- Notification/runtime reconciliation after Android recreates JavaScript
- Stable people IDs after incremental sorts
- APK checksum and installer handoff

## Troubleshooting

### Progress appears stopped

- Check the notification text and elapsed-time chronometer.
- Confirm that Android notification permission is enabled.
- Exclude QuackSort from aggressive vendor battery optimization for long runs.
- Keep at least 900 MB temporarily available during initial model installation.
- A failed photo should time out without stopping other photos; inspect the
  final sort status after the run.

### The sort notification disappeared

- If the message changed to a completion/failure result, tap it to reopen the
  app.
- If it disappeared without a result, Android may have removed the process.
  Reopen QuackSort and continue from the saved checkpoint.
- Confirm the app is not marked as force-stopped or restricted in Android
  battery settings.

### GitHub update download failed

- Check connectivity and retry; the downloader makes two attempts.
- Choose **Open in browser** from the failure dialog.
- The SHA-256 check rejects incomplete or tampered APKs before installation.

### Sorting model will not install

- Use a stable connection; the archive is about 289 MB.
- Free temporary space; about 900 MB can be needed during extraction.
- Delete partial work from **More > Device storage > Clear temporary
  downloads**.
- A checksum failure deletes the invalid archive automatically.

### Backend is unreachable

- `localhost`/`127.0.0.1` on a phone is not the development computer.
- Use the computer's LAN address and ensure both devices are on the same
  trusted network.
- Use an HTTPS public endpoint for a shareable live APK.

## Release and commercial-readiness notes

This repository is a polished, testable demo, but a public commercial release
still needs:

- A commercially licensed face model
- Privacy/biometric consent and retention policy review
- Real-device performance and thermal qualification
- Labeled identity-quality datasets
- App signing/distribution credentials
- A documented Android/iOS support matrix
- Accessibility, security, and crash-reporting review

See [APP_AUDIT_BACKLOG.md](./APP_AUDIT_BACKLOG.md) and
[CAPABILITY_AUDIT.md](./CAPABILITY_AUDIT.md) for the tracked product audit.
See [ISSUE_VIDEO_UI_AUDIT.md](./ISSUE_VIDEO_UI_AUDIT.md) for the ordered,
video-derived UI issue matrix and Pixel verification workflow.
The audit uses Google Photos as an interaction reference while retaining
QuackSort's original colors, branding, privacy model, and visual identity.
Video is planned as a separate local media library. It will not be passed into
the photo sorter directly; a future video pipeline will sample bounded
keyframes, generate covers, and build semantic/person timelines.
