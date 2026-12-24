# Android APK release

## Why an API URL is required

An installed Android app cannot reach the desktop with `127.0.0.1`. For a
shareable APK, deploy the `backend` service and put its HTTPS origin in
`eas.json` for the `preview` and `production` profiles.

Example:

```json
"env": {
  "EXPO_PUBLIC_API_URL": "https://api.your-domain.example"
}
```

## Build a standalone demo APK without a backend

```bash
npm run build:demo-apk
```

On GitHub, use **Build Android APK Release**, select `demo`, and choose
`demo-apk` as the branch. GitHub Actions builds the APK directly with Expo prebuild
and Android Gradle—no Expo account or `EXPO_TOKEN` is required for this demo path.

This APK uses bundled sample photos and simulated sorting. It is suitable for UI
testing, sharing screenshots, and confirming installation on Android. Real desktop
sync and backend processing are intentionally disabled.

## Build an internal live-data APK

1. Sign in to Expo: `npx --yes eas-cli@latest login`
2. Initialize/link the EAS project: `npx --yes eas-cli@latest init`
3. Replace `REPLACE_WITH_YOUR_API_HOST` in `eas.json`
4. Build: `npm run build:apk`

The result is a signed, installable APK suitable for internal testing.

## GitHub Release build

The repository includes `.github/workflows/android-apk-release.yml`.

Every push to `demo-apk` builds a standalone demo APK, creates a versioned GitHub
Release, and reuses the Gradle cache. The release tag is derived from
`package.json` unless one is supplied manually. Demo APKs compile for
`arm64-v8a`, which is used by the Pixel test device and avoids spending time
building unused x86 and 32-bit native variants. Manual live builds retain the
full architecture set.

The workflow also supports a manual live build. Run `Build Android APK Release`,
choose `live`, and provide the public HTTPS API URL.

The app checks this GitHub repository from **More → Check for updates**. When a
new release exists, it shows the release notes and APK size. **Download and
update** downloads into temporary private app storage and opens Android's package
installer. Sideloaded apps cannot silently install APKs; the final Android
confirmation is a security requirement.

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

- Confirm `https://<api-host>/api/health` returns successfully
- Join an event code from the APK
- Import at least one photo
- Run one sort
- Open Home, People, Albums, and a single photo
- Test on the target Android version and screen sizes
