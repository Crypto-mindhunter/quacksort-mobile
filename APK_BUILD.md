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

For the optional EAS/live path, configure these once:

1. Initialize EAS in this project with `npx --yes eas-cli@latest login` and `npx --yes eas-cli@latest init`.
2. Add `EXPO_TOKEN` as a GitHub Actions repository secret.
3. Run the `Build Android APK Release` workflow.
4. Enter the public HTTPS API URL and release tag.

The workflow builds the signed APK through EAS and publishes it as an asset on a
GitHub Release. GitHub is the distribution endpoint; EAS performs the native
Android build and signing.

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
