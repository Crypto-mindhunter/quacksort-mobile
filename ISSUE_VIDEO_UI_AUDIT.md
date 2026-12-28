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
| UI-09 | P1 | Person UX | Rename, merge, split, avatar, and delete are placed below the person’s photo gallery. | Person identity/action controls stay near the top; photo gallery remains primary; complex actions use focused sheets. | Next item |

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
