# Issue #2 video UI audit

Source: three screen recordings attached to
https://github.com/Crypto-mindhunter/quacksort-mobile/issues/2

## Working method

Fix and verify one item at a time. Do not combine unrelated UI, animation,
sorting, model, and feature changes in one verification build.

For each item:

1. Record a focused 5-20 second reproduction.
2. Install the targeted Lab APK.
3. Repeat only that scenario.
4. Mark `PASS`, `FAIL`, or `BLOCKED`.
5. Move to the next item only after the current item passes.

## Design reference

Use **Google Photos interaction patterns as a structural reference**, not a
visual clone.

Keep QuackSort's original:

- Teal, yellow, and sage color system
- Duck brand and original app icon
- Typography and rounded-card identity
- Privacy-first/local-processing language

Adopt Google Photos-style hierarchy for photo workflows:

- People and albums are photo-first; controls do not dominate the content.
- Person identity appears near the top with avatar, name, count, and compact
  overflow/edit actions.
- Photo grids use available screen width, predictable gutters, and
  virtualization.
- Tapping a photo opens an immersive edge-to-edge viewer without another
  content sheet animation.
- Primary photo actions stay at the bottom: Favorite, Share, Edit/Remove.
- Search and filters remain lightweight chips rather than large panels.
- Complex actions such as Rename, Merge, Split, and Delete use focused
  confirmation sheets.
- Motion is short, direct, and restrained; avoid decorative screen travel.
- No Google Photos branding, icon copying, or direct visual replication.

## Video product direction

Add a separate **Videos** media surface rather than mixing video files into the
photo face-sorting pipeline.

Recommended library behavior:

- Add Videos as its own tab or as a top-level Home media filter beside Photos.
- Show duration, date, favorite state, and a generated cover thumbnail.
- Open videos in a native full-screen player.
- Use bottom actions for Favorite, Share, Add to album, and Remove.
- Keep video storage in MediaStore; never duplicate originals.
- Generate and cache small cover thumbnails only.
- Support date, duration, resolution, and semantic filters.

Recommended processing later:

- Optional frame sampling at controlled intervals, not frame-by-frame inference.
- Extract 1-3 representative keyframes for semantic search and cover selection.
- Run face recognition only on explicitly approved sampled frames.
- Keep face photos and video frames separate in the data model.
- Use mobile CLIP to search scenes and activities in videos.
- Respect charging, battery, thermal, and storage limits.

Do not feed video directly into the current photo sorter:

- A video can contain hundreds of thousands of frames.
- Repeated inference would be slow, hot, and battery-heavy.
- Face/person results need timestamps, not only a photo-style assignment.
- A video-specific queue and checkpoint format is required.

Suggested future video capabilities:

1. Video library and playback
2. Automatic local cover generation
3. Semantic video search
4. Keyframe-only face discovery
5. Person appearance timeline
6. Highlight generation
7. Moment-based video albums
8. Optional short clip sharing

## Delivery tracker

### Release rule

- Work and validate in `demo-apk` / QuackSort Lab.
- Group 5-6 related items into one testable Lab release.
- Record a focused Pixel verification for every acceptance check.
- Keep failed items in the current batch; do not pull forward unrelated work.
- Promote the batch to `main` only when all blocking acceptance checks pass.
- A release note lists user-visible outcomes, known limitations, and verification
  evidence.

### Batch 1 — photo UI reliability and core actions

Status: in progress

1. Blank/gray person and gallery thumbnails — **PASS on Lab b46**
2. Actual quality ordering in Albums — Pixel verification pending
3. Content-sized utility sheets — Pixel verification pending
4. Google Photos-structured person header and top actions
5. Immersive viewer preview-to-original crossfade
6. Person/album count integrity from the exact visible photo list

Acceptance:

- Opening and fast-scrolling a 70+ photo person shows no blank batches.
- Album scores descend and the cover is the highest-quality photo.
- Device Storage closes at content height instead of filling 88% unnecessarily.
- Rename/Merge/Split/Avatar/Delete are reachable without scrolling the gallery.
- Viewer opens immediately from a preview and resolves to original media.
- Header, count, and grid all use the same person/photo dataset.

### Batch 2 — correction and media reliability

1. Compact album creation with a fixed primary action
2. Timed image loading, retry, and unavailable state
3. Album cover consistency
4. Undo for remove/delete actions
5. Manual album/person cover selection
6. Multi-person All/Any connection filtering verification

Acceptance:

- Album creation remains usable without vertical hunt for the submit action.
- Failed/missing images never remain as silent placeholders.
- Album covers resolve from one deterministic policy.
- Destructive actions can be undone or explicitly confirmed.
- A selected set of 2+ people opens the exact All/Any matching photos.

### Batch 3 — review and discovery

1. Unified review queue: ambiguous faces, failed photos, missing originals
2. Search across people, dates, albums, and favorites
3. Timeline grouping by day/month/year
4. Combined face + MobileCLIP prompt search
5. “On this day” and recent memories
6. New/changed MediaStore photo detection

Acceptance:

- Every uncertain or failed photo has one discoverable review path.
- Search filters can be combined without losing photo selection.
- Timeline groups are stable and restore position.
- New gallery items are detected incrementally without rescanning everything.

### Batch 4 — cleanup and storage

1. Duplicate/similar photo candidates
2. Blurry/poor-exposure candidate review
3. Screenshot/document grouping
4. Large-file report
5. Thumbnail tiers and cache eviction
6. int8 semantic embeddings with float32 face embeddings

Acceptance:

- No cleanup action deletes automatically.
- User sees why a photo is suggested and can keep/reject it.
- Thumbnail regeneration is deterministic.
- Semantic storage drops materially without changing person identity accuracy.

### Batch 5 — processing resilience and performance

1. Native image resize/crop/decode preprocessing
2. Per-photo incremental processing checkpoints
3. Thermal-aware slowdown/pause
4. Battery/charging processing policy
5. Local-only background task diagnostics
6. Cancellation and resume latency checks

Acceptance:

- No long JS-thread stalls during decode/preprocess.
- Resume starts from the last completed stage.
- The task slows or pauses on thermal/battery pressure.
- Diagnostic history contains no photo names, URIs, embeddings, or faces.

### Batch 6 — videos and richer media

1. Videos tab/library
2. Native video playback and local covers
3. Favorites, share, remove, and video albums
4. Bounded keyframe extraction
5. Semantic video search
6. Optional person-appearance timeline

Acceptance:

- Originals remain in MediaStore.
- No frame-by-frame face inference runs by default.
- Keyframes are bounded by duration/battery/storage policy.
- Video playback and gallery remain independent from the photo sorter.

### Batch 7 — privacy and product polish

1. Biometric private album
2. Swipe/keyboard viewer navigation
3. Multi-select across all media surfaces
4. Pin albums/people
5. Photo information sheet
6. Accessibility and motion polish
7. Explicit-opt-in crash/performance reporting

Acceptance:

- Private media does not appear in normal search or connection results.
- Viewer actions are keyboard/screen-reader accessible.
- Motion can be disabled without losing state or feedback.
- Any telemetry is off by default and excludes media content.

## Backlog not scheduled

- Cloud sync
- Social sharing network
- AI chat
- Automatic deletion
- Silent biometric/identity uploads

These wait until local sorting, correction, performance, and privacy workflows
are reliable.

## Findings

| ID | Priority | Type | Recording evidence | Expected | Status |
| --- | --- | --- | --- | --- | --- |
| UI-01 | P0 | Performance | Person/album grids show blank/gray cards while opening or scrolling 70-199 photos. | Only visible rows decode; every visible tile resolves predictably without a large blank batch. | PASS confirmed by user in Lab b46 |
| UI-02 | P0 | Correctness | “Best-ranked photos” visually shows 60, 23, 25 rather than descending order. | Featured cover and ranked strip are sorted by actual `raw_quality.total_score`. | Code complete in b47; Pixel verification pending |
| UI-03 | P1 | Layout | Device Storage and other short utility sheets fill most of the screen and leave large dead space. | Short sheets size to content, capped at 88%; complex galleries retain full height. | Code complete in b47; Pixel verification pending |
| UI-04 | P1 | UX | Album creation is tall: preview, five modes, prompt, name, description, and CTA require extended scrolling. | Compact mode selection, clear current choice, fewer fields above the fold, stable primary CTA. | Pending |
| UI-05 | P1 | Image loading | Blank cards do not distinguish loading, failed, unavailable, or completed decode. | Skeleton while loading, retry state on failure, and explicit unavailable state after timeout. | Pending |
| UI-06 | P0 | Feature behavior | Issue requests selecting any number of people and fetching photos containing that selection. | Select 1+ people; `All selected` or `Any selected`; open exact matching gallery. | Code complete in b44; Pixel verification pending |
| UI-07 | P1 | Navigation | Photo detail should resemble Google Photos rather than opening another sliding sheet. | Full-screen image with top back control and bottom Favorite/Share/Remove actions. | Code complete in b44; Pixel verification pending |
| UI-08 | P1 | Interaction | Android tab press feedback can appear as a rectangular selected region. | Rounded, clipped, borderless ripple with clear but restrained active pill. | Code complete in b42; Pixel verification pending |
| UI-09 | P1 | Person UX | Rename, merge, split, avatar, and delete are placed below the person’s photo gallery. | Person opens as a full-screen route; identity/actions stay near the top; photo gallery remains primary; complex actions use focused sheets. | Code updated; Pixel verification pending |
| UI-10 | P1 | Album cover consistency | Album screen alternates between rendered covers and placeholder tiles; count badges remain visible before the image resolves. | Covers use a stable local preview, explicit loading state, and one retry/fallback policy. | Pending |
| UI-11 | P1 | Dense/update content | Update sheet and some metadata text expose long cumulative release/commit text in small type. | Summarize user-facing highlights, limit visible notes, and place full details behind GitHub release link. | Pending |
| UI-12 | P2 | Immersive image quality | Photo viewer appears dim or low-detail during transition and can use a preview-sized source. | Resolve to original media URI after shell opens; crossfade preview to full resolution; preserve clean black/teal canvas. | Pending |
| UI-13 | P1 | Count integrity | Person heading reports 70+ photos while the first visible sheet can show missing/blank rows; albums show cover/count independently. | Counts derive from the exact same filtered photo list used by the grid; no stale precomputed count. | Partially addressed by UI-01; verify |
| UI-14 | P2 | Bottom navigation weight | Active Albums/More pill is clearer than before, but occupies a visually heavy block relative to inactive tabs. | Keep active state rounded and legible while reducing fill weight and animation travel. | Pending |
| UI-15 | P2 | Screen density | Home, Albums, More, and person sheets use different vertical density, making transitions feel inconsistent. | Shared 16/20 px content gutters, 14 px row rhythm, and consistent 12/20/24 px card radii. | Pending |
| UI-16 | P2 | Naming/copy | `Quack 1`, `Quack 2`, “All photos,” and “Quality collection” are functional labels but do not yet feel people/album oriented. | Preserve fallback names but improve contextual captions and action wording. | Pending |
| MEDIA-01 | P2 | New media type | Videos are not yet represented separately from photos. | Add a Videos library with local cover thumbnails, playback, duration, dates, favorites, and media-safe storage. | Planned after current UI audit |
| MEDIA-02 | P2 | Video AI | Photo pipeline is unsuitable for arbitrary video inference. | Add bounded keyframe extraction and a separate semantic/face timeline pipeline with pause/resume checkpoints. | Planned |

## Frame-by-frame observations

### Video 1 — albums and semantic album creation (28.4 s)

- `00.9–11.2 s`: repeated entry into the Create Album sheet. The flow is
  visually heavy because the preview, five mode cards, prompt, name, and
  description all compete for the first screen.
- `08.4–11.2 s`: the semantic mode changes correctly, but the primary CTA
  remains below the fold.
- `12.9–15.5 s`: album gallery opens and photos load. No crash or navigation
  dead-end is visible.
- `15.5–21.9 s`: collection covers and photo strips show that cached and
  uncached images use different visual readiness.
- `23.5–27.1 s`: incoming-call and Android screen-recorder overlays cover the
  app. These are system overlays, not QuackSort layout errors.

### Video 2 — utility sheets, update, More, Albums, People (27.7 s)

- `00.2 s`: Device Storage is a very tall sheet with large unused space.
- `05.0–07.6 s`: More and update content demonstrate excessive vertical
  whitespace and dense release information.
- `11.5–15.6 s`: Albums, update, and profile transitions are functional, but
  the user sees several full-screen/sheet transitions in sequence.
- `18.0–19.5 s`: connection screen loads correctly and pair rows are readable.
- `21.1–26.1 s`: album covers switch between image and placeholder states.
  Count badges remain while the cover is unavailable.

### Video 3 — Home, Albums, People, immersive viewer, upload storage (28.9 s)

- `00.9–02.5 s`: Albums and People navigation is responsive.
- `04.4–10.6 s`: gallery/photo opening is stable, but skeleton/preview and
  full-image readiness are visually inconsistent.
- `12.3–17.4 s`: two different person/album sheets show the same blank-row
  symptom and later fill in.
- `22.4–24.9 s`: immersive viewer displays the requested photo, but it is dark
  and the top/bottom controls depend on delayed source quality.
- `26.7–27.9 s`: People/album thumbnail states still vary by source readiness.

## Not application defects

The recordings also contain Android/system overlays that are not QuackSort UI:

- Incoming phone call UI
- Screen recorder timer and notification
- Android quick settings/status shade
- 5G, network, battery, and system notification indicators

## Pixel verification sequence

1. UI-01 — large person/gallery scrolling — PASS
2. UI-02 — actual quality order
3. UI-03 — utility sheet sizing
4. UI-09 — Google Photos-structured person header and top actions
5. UI-04 — compact album creation
6. UI-05 — image loading/error states
7. UI-06 — multi-person photo filtering
8. UI-07 — immersive photo viewer
9. UI-08 — bottom navigation feedback
10. UI-10 — album cover consistency
11. UI-05 — loading/error states across cover and viewer
12. UI-11/UI-12 — update density and immersive source quality
13. UI-13 — person/album count integrity
14. UI-14/UI-15/UI-16 — remaining visual cohesion pass

## Item UI-09 detail

Target layout:

- Header: avatar, person name, photo count, cohesion
- Compact actions: Rename, Merge, Split, Change photo, More/Delete
- Immediately below actions: photo grid
- Rename opens a small inline/input sheet
- Merge opens a person picker
- Split enters photo-selection mode and shows the confirm action near the
  top/bottom fixed action bar
- Destructive Delete stays behind a confirmation dialog
- Long person lists remain virtualized
