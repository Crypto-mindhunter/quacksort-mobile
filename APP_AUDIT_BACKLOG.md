# QuackSort App Audit Backlog

## Release policy

- Ship one focused improvement group per APK release.
- Every item must include a measurable acceptance check.
- Keep local/offline behavior as the default.
- Do not present prototype behavior as completed functionality.

## Audit baseline

- Current baseline: `v1.0.39`
- TypeScript and Expo Android prebuild pass.
- Demo photos, people, and albums are removed from initial app state.
- Native ONNX Runtime starts lazily and is linked for Android.
- Android NNAPI is attempted before optimized CPU execution, with unsupported
  operations falling back to CPU.
- Foreground/background progress is retained across tab switching and reflected
  in a live notification with completion/failure results.
- Stable and Lab use distinct Android package IDs and isolated GitHub Release
  update channels so both apps can be installed together.
- Real-device face sorting, hardware-provider delegation, and the new local
  controls still require Pixel timing and memory validation.

## Dependency, motion, and performance audit (2026-12-25)

Completed:

- Removed unused `expo-blur` and `expo-document-picker`.
- Updated React/React DOM to 19.3.1 and `react-native-svg` to 15.16.2.
- Kept Expo 58.1.5 and React Native 0.88.2 on the currently compatible stack.
- Kept only Sort and More mounted so active jobs retain state without keeping
  animations from Home, People, and Albums running off-screen.
- Added reduced-motion handling to tab and sheet transitions.
- Retained native-driver animations for opacity, translation, and scale.
- Reused FlatList virtualization limits for long photo libraries.
- Serialized local manifest writes to prevent stale checkpoint races.
- Changed library manifest loading from synchronous to asynchronous file read.
- Reference Android gallery originals in place and store only small display
  previews, face thumbnails, embeddings, and metadata.
- Reduced clustering similarity work to one pair pass and reused reciprocal
  nearest-neighbor results.
- Reused component photo sets during clustering union operations.
- Added a dedicated event enrollment-template endpoint with 512-value
  embeddings downloaded to private local storage only.
- Ported notebook enrollment evidence rules: centroid distance, top member
  distances, 0.45 support threshold, and 0.03 ambiguity margin.
- Added automatic matches, `Quack` fallback groups, ambiguous review cards,
  confirm/reject actions, and persistent alias corrections.
- Added metadata-only identity correction sync containing no photos, source
  URIs, or face embeddings.
- Manual rename of an enrolled person creates a persisted/syncable alias.
- Persisted foreground-service progress and runtime ownership state.
- App reopen now resumes from the latest checkpoint when the native notification
  reports an active sort but the old JavaScript task no longer exists.
- Added **More > Report a bug** using a structured GitHub issue form. Version,
  Lab/Stable channel, and Android version are prefilled; no diagnostic or photo
  data is uploaded automatically.
- Added explicit recording-size guidance and a video-link fallback to the bug
  form because large phone videos can fail during GitHub upload.
- Fixed Lab update detection so releases with the same semantic version compare
  the `lab-v…-b…` workflow build number instead of reporting “up to date.”
- Replaced legacy alert-based update prompts with a polished in-app bottom
  sheet showing channel, installed/available build, publication date,
  beta/disclaimer notices, cumulative changes since stable, model license,
  download progress, checksum status, and release link.
- Matched notebook thumbnail behavior: 1.5x square crop, edge replication,
  112 x 112 JPEG, and largest-area face selected as the person avatar.
- Added the `2d106det.onnx` session for notebook cell 14 avatar-quality ranking:
  pose, eye openness/EAR, sharpness, centroid cohesion, confidence, size, and
  border clearance. Eligible eye/pose candidates are preferred, with largest
  area retained as the final tie-break/fallback.
- Added optional MobileCLIP-S0 semantic album creation. Image and custom text
  prompts produce 512-D normalized embeddings locally; CLIP never participates
  in face identity decisions. Model files and tokenizer are downloaded only
  after the user selects the semantic album mode.
- Kept the original duck artwork and verified the existing 1024 px legacy,
  adaptive foreground/background, monochrome, and web icons remain within the
  Android adaptive-icon safe zone.
- Replaced bounded Android tab rectangles with a borderless clipped ripple,
  rounded active pill, larger 22 px icons, and 58 x 64 dp touch target.
- Added explicit album creation modes and automatic best-photo selection.
- Removed the six-photo person-gallery cap.
- Added More > Connections and real group cards. The graph is built locally
  from person IDs in shared photos, weighted by recurrence, and opens the
  matching photo gallery without uploading relationship data.
- Redesigned the person sheet with Google Photos-style hierarchy: compact
  identity header, Rename/Photo/More top actions, inline merge/rename panels,
  split selection bar, and the virtualized photo gallery as the primary area.
- Corrected Person from a partial-height modal into a true edge-to-edge
  full-screen route with back/share controls and photo-first scrolling.
- Connections now supports selecting any number of people and matching photos
  with either “All selected” or “Any selected.”
- Photo detail now uses an immersive Google Photos-style viewer with bottom
  actions instead of opening another animated content sheet.
- Issue #2 video analysis found large person/album sheets rendering every image
  at once. Replaced them with a virtualized two-column photo grid so only visible
  rows decode, removing blank-thumbnail bursts and reducing peak memory.
- Video review found “Best-ranked photos” using import order. Albums now sort by
  the actual quality score for both the featured cover and ranked strip.
- Short utility sheets now size to their content with an 88% maximum, while
  gallery, person, album, and connection workflows retain full-height behavior.

Deferred until a dedicated compatibility cycle:

- React Native 0.89.x
- React Native Web 0.22.x
- TypeScript 7
- ONNX Runtime 1.31.x

Those updates are not patch-level changes for this project. Validate the Expo
SDK support matrix, NNAPI provider behavior, native Gradle build, face outputs,
benchmark counts, and Pixel timing before adopting them.

Dependency scan:

- `npm audit` reports 6 moderate and 2 high transitive advisories.
- The high path is `react-native-svg -> css-select -> css-what/domutils`.
- QuackSort renders local Lucide icons and does not process untrusted SVG or
  HTML with this parser, so current runtime exposure is limited.
- The remaining moderate path is Expo fingerprint build tooling through
  `minimatch`.
- `npm audit fix --force` proposes an unsafe Expo 58 to Expo 52 downgrade and
  must not be used.
- Recheck after the upstream Expo/React Native SVG dependency trees publish
  compatible patched versions.

## P0 — sorting and installation correctness

### 1. Verify downloaded model integrity

Status: code complete; Pixel corruption/retry validation pending

- Verify the `buffalo_l.zip` SHA-256 against:
  `80ffe37d8a5940d59a7384c201a2a38d4741f2f3c51eef46ebb28218a7b0ca2f`
- Delete incomplete or corrupt downloads.
- Do not extract until verification succeeds.

Acceptance:

- Corrupted archive is rejected.
- Retry starts cleanly.
- Valid archive becomes ready without manual file selection.

### 2. Persist stable face embeddings and clusters

Status: code complete; Pixel incremental/rerun validation pending

- Persist face embeddings per photo.
- Store the stable model identity with each embedding.
- Reuse existing centroids and person IDs during incremental sorting.
- Preserve user-renamed people across reruns.
- Use strong direct matches plus reciprocal nearest-neighbor matching for pose/lighting variation.
- Require a cluster to appear in at least two distinct photos before creating a person card.

Acceptance:

- Sort unchanged photos twice and keep person IDs stable.
- Add new photos and rerun without renaming or regrouping existing people.
- Delete/reinstall models without corrupting gallery metadata.

### 3. Benchmark real Android sorting

Status: desktop benchmark verified; Pixel timing/memory still pending

Foreground/background resilience:

- Per-photo progress and timeout protection implemented.
- Successful chunks are checkpointed during long runs.
- Android foreground service and persistent notification keep the process active while the app is switched away.
- Complete OS-independent background execution remains unsupported on Android unless this service is allowed by the user.

Latest desktop reference run:

- 28/28 photos processed
- 0 failed
- 125 detected faces
- 99 clustered, 26 noise
- 11 clusters, 79.2% coverage
- Repeatability passed
- Backend tests: 5 passed

Regression note:

- The previous 61/64/8/48.8% result used the incorrect minimum cluster setting.
- The notebook reference settings are restored: min cluster size 2 plus fragment consolidation.
- Mobile exact-embedding check: 95 recurring faces, 14 safe groups; same-photo identity duplicates are blocked.

- Test 1, 10, and 28 photos on Pixel 10.
- Record startup, download, extraction, inference, clustering, and peak-memory behavior.
- Compare face/cluster counts with the backend benchmark.

Acceptance:

- No crash or thermal/system freeze.
- Progress is continuous and cancel/retry behavior is clear.
- Results are reported with measured device facts.

### 4. Verify APK integrity before installation

Status: code complete; Pixel valid/tampered APK validation pending

- Verify the GitHub Release APK digest after download.
- Abort before Android installer launch if the digest mismatches.

Acceptance:

- Tampered or incomplete APK never reaches the installer.
- Valid APK opens the Android update prompt.

## P1 — local product completeness

### 5. Editable profile

Status: code complete; Pixel persistence/photo validation pending

- User-editable display name.
- Profile photo selection and removal.
- Persist profile in local library storage.
- Reuse the avatar in Home, More, sharing, and event views.

Acceptance:

- Name/avatar persist across app restarts.
- Clear/remove action restores initials.

### 6. Implement or hide prototype-only actions

Status: code complete; prototype actions removed from offline flow; real implementations deferred

Current prototype actions:

- Enrollment camera/gallery and save
- Private-link sharing
- ZIP export
- Desktop event sync/join
- Event creation/switching

Acceptance:

- Every visible action performs its advertised behavior, or is hidden/clearly labeled unavailable.
- No button returns a success-shaped toast for work it did not perform.

### 7. Large-library import robustness

Status: code complete; Pixel 1/100/1,000-photo validation pending

- Show import count, storage estimate, and progress.
- Add cancel and retry.
- Generate display thumbnails separately from originals.
- Copy/process in bounded batches.

Acceptance:

- Import and restart works for 1, 100, and 1,000 photos.
- Cancel leaves no broken manifest entries.

### 8. Album correctness

Status: code complete; Pixel interaction validation pending

- Choose album membership.
- Rename and delete albums.
- Keep cover/photo lists synchronized after photo deletion.
- Rebuild broken covers automatically.

Acceptance:

- Delete photo removes it from every album and updates the cover/count.
- Album contents persist and reopen correctly.

### 9. Batch photo and person controls

Status: code complete; Pixel batch/merge/split validation pending

- Multi-select photos.
- Batch favorite, delete, and add-to-album.
- Manual person merge/split/delete.
- Confirm destructive operations.

Acceptance:

- Batch action count matches selected count.
- Undo or confirmation exists for destructive actions.
- Person deletion never deletes original photos.

### 10. Storage management

Status: code complete; Pixel storage-value and cleanup validation pending

- Display photo/model/cache storage usage.
- Clear generated thumbnails/cache.
- Offer remove-all imported photos with confirmation.
- Never silently remove originals or model files.

Acceptance:

- Storage values match on-device files.
- Clearing cache does not remove photos or person assignments.

## P2 — UX, animation, accessibility

### 11. Motion cleanup

Status: code complete; Pixel reduced-motion and image-retry validation pending

- Stop `SmartImage` pulse animation after load.
- Reset image loading when the source changes.
- Add image failure/retry state.
- Honor reduced-motion settings.
- Avoid continuous/repeated animation for offscreen grid items.

Acceptance:

- No unnecessary animation loops after media loads.
- Core UI remains understandable with reduced motion.

### 12. Icon and action consistency

Status: code complete; Pixel accessibility check pending

- Equal visual weight and touch targets in navigation.
- Use one icon/action meaning per feature.
- Improve labels for ambiguous photo, person, update, and sort actions.

Acceptance:

- No oversized nav tab.
- Every icon has an accessible label and a matching text action when needed.

### 13. Accessibility and readability

Status: code complete; Pixel readability/touch-target check pending

- Minimum readable text size.
- Accessibility announcements for progress and success/error.
- Better disabled-state explanations.
- Confirm all controls through a Pixel-like 412×915 viewport.

Acceptance:

- All primary controls remain visible and reachable.
- No text or control overlaps notch, navbar, or gesture bar.

## Optional later work

### 14. CLIP semantic search

Status: deferred

- Download separately only after face sorting is stable.
- Requires its own model license check, storage prompt, verification, and benchmark.
- Do not couple it to the required face-sorting download.

### 15. Commercial licensing

Status: required before commercial release

- Replace or separately license InsightFace/AuraFace weights.
- Keep research-only model restrictions visible in the demo.

## Validation matrix

- Android startup/update: pass/fail on Pixel 10
- Full and limited photo permissions
- Import 1 / 100 / 1,000 photos
- Restart persistence
- Rename/delete person and restart
- Add photos, rerun sort, verify stable IDs
- Kill app during model download/extraction
- Low-storage behavior
- Corrupt model/APK behavior
- Compare 28-photo mobile and backend benchmark
- Reduced-motion and screen-reader smoke tests
