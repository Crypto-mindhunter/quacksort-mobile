# Android APK build and release

## Build modes

QuackSort supports two Android release modes:

| Mode | Backend required | Photo sorting | Release use |
| --- | --- | --- | --- |
| `demo` | No | Real on-device ONNX inference | Main standalone/offline APK |
| `live` | Yes | Backend API flow plus local gallery support | Internal desktop/event sync build |

The standalone `demo` name means "standalone configuration", not simulated
sorting. It starts empty and processes the user's own imported photos on device.

An installed Android app cannot use the development computer's `127.0.0.1`.
For a shareable live APK, deploy `backend` and provide its public HTTPS origin
in EAS or the manual GitHub workflow.

Example environment:

```json
"env": {
  "EXPO_PUBLIC_API_URL": "https://api.your-domain.example"
}
```

## Build a standalone APK without a backend

```bash
npm run build:demo-apk
```

On GitHub, use **Build Android APK Release**, select `demo`, and choose
`demo-apk` as the branch. GitHub Actions builds the APK directly with Expo
prebuild and Android Gradle—no Expo account or `EXPO_TOKEN` is required.

This APK:

- Starts with an empty gallery
- Imports selected or approved gallery photos
- References originals in place and stores previews/embeddings privately on device
- Downloads the official 289 MB research model on first use
- Runs NNAPI-accelerated ONNX inference with CPU fallback
- Does not include or redistribute model weights
- Works without the FastAPI backend after the model is installed

The `buffalo_l` model is for research/non-commercial demo use. Confirm suitable
licensing before commercial distribution.

## Stable and Lab branches

- Pushes to `demo-apk` build `com.quacksort.mobile.lab` as **QuackSort Lab**
  and publish `lab-v<version>-b<run-number>` as a GitHub prerelease.
- Pushes to `main` build `com.quacksort.mobile` as **QuackSort** and publish
  `v<version>`.
- Different Android package IDs allow both APKs to coexist on one device.
- Each app has isolated private photo, embedding, model, and gallery storage.
- `src/updates.ts` filters releases by channel so an APK cannot cross-install.
- Promote a Lab build only after target-device checks pass.
- Before promotion, ensure the package/app version is new; stable release tags
  are immutable.

## Build an internal live-data APK

1. Sign in to Expo: `npx --yes eas-cli@latest login`
2. Initialize/link the EAS project: `npx --yes eas-cli@latest init`
3. Replace `REPLACE_WITH_YOUR_API_HOST` in `eas.json`
4. Build: `npm run build:apk`

The result is a signed, installable APK suitable for internal testing.

## GitHub Release build

The repository includes `.github/workflows/android-apk-release.yml`.

Every push to `demo-apk` builds QuackSort Lab, while every push to `main` builds
the stable QuackSort APK. Both paths create GitHub Releases and reuse the Gradle
cache. The workflow:

1. Uses Node 26 and Java 17.
2. Installs the locked dependencies with `npm ci`.
3. Runs Expo prebuild for Android.
4. Sets Gradle to 2 GiB heap and 1 GiB metaspace.
5. Builds release `arm64-v8a` for the Pixel target.
6. Creates a channel-specific APK filename and release tag.
7. Publishes the APK to GitHub Releases with release-asset SHA-256 metadata.

The release tag comes from `package.json` unless a manual tag is supplied.
Manual live builds retain the full architecture set.

The workflow also supports a manual live build. Run `Build Android APK Release`,
choose `live`, and provide the public HTTPS API URL.

The app checks this GitHub repository from **More → Check for updates**. When a
new release exists, it shows the release notes and APK size. **Download and
update** downloads into temporary private app storage, retries transient
failures, verifies the SHA-256 asset digest, and opens Android's package
installer. If in-app download fails, the UI offers the GitHub/browser download.
Sideloaded apps cannot silently install APKs; the final Android confirmation is
a security requirement.

Native dependency or Android configuration changes always require a new APK.
JavaScript-only over-the-air updates are a separate EAS Update capability and
require linking the project to an Expo account.

## Build a Play Store app bundle

```bash
npm run build:aab
```

An AAB is for Play Store distribution; Android users install APK files directly.

## Backend deployment

The root `Dockerfile` starts FastAPI on port 8787. Mount persistent storage at:

- `/data` for events, photos, embeddings, albums, and jobs
- `/models` for model caches

Required production environment:

```text
QUACKSORT_DATA_ROOT=/data
QUACKSORT_MODEL_CACHE=/models
QUACKSORT_FACE_MODEL=auraface
HF_TOKEN=<Hugging Face token when AuraFace access requires it>
```

The cloud endpoint must be HTTPS. Do not put a token or other secret in `eas.json`,
`app.json`, or `.env` files committed to source control.

## Before sharing the APK

- Install the APK on the target arm64 Android device
- Import at least one photo
- Download and verify the model pack
- Run one sort and minimize the app
- Confirm notification percentage, stage, and completion state
- Open Home, People, Albums, and a single photo
- Rename a person and verify persistence after restart
- Test in-app update checksum and installer handoff
- Test the target Android version and screen sizes

For a live build, also:

- Confirm `https://<api-host>/api/health` returns successfully
- Join an event code from the APK
- Verify event synchronization and backend sort polling
