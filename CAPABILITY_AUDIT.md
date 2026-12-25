# QuackSort capability audit

## Notebook pipeline

| Capability | Mobile/backend status |
| --- | --- |
| Stable six-character photo IDs | Implemented |
| Incremental mtime/size processing | Implemented |
| EXIF orientation and sideways retry | Implemented |
| Face quality, blur, and area filtering | Implemented |
| AuraFace / Buffalo-L model pipeline | Implemented; recognition uses the detector's 5 points |
| 106-point landmark avatar selection | Implemented for eye, eligibility, and weighted avatar ranking |
| HDBSCAN clustering | Implemented |
| Merge/split cluster refinement | Implemented |
| Stable assignments on unchanged reruns | Implemented |
| Enrollment embedding matching and ambiguity rejection | Implemented |
| Cluster naming and safe folder storage | Implemented |
| Sorted, thumbnail, face, and unsorted outputs | Implemented |
| Quality scoring and threshold-based album manifests | Implemented |
| Real photo covers and ranked galleries | Implemented |
| Person/avatar browsing | Implemented |
| Connection graph and group cards | Implemented through APIs |
| Reproducible accuracy benchmark | Implemented |
| Unsupervised cohesion/silhouette report | Implemented |
| Manual cluster merge/split UI | Implemented; persisted in local library |
| Enrollment templates on mobile | Implemented through metadata-only event endpoint |
| Notebook member-evidence enrollment matching | Implemented on-device |
| Ambiguous identity review queue | Implemented; sorting continues without blocking |
| Identity correction/alias sync | Implemented without uploading photos or embeddings |
| OpenCLIP/MobileCLIP semantic search | Implemented as optional on-device MobileCLIP-S0 prompt albums |
| Local connection graph and group cards | Implemented under More from on-device co-occurrence |
| Curated avatar overrides | Implemented for profiles and people |
| Experimental correction persistence UI | Implemented with person rename/delete/merge/split |

## Modern photo management

| Capability | Status |
| --- | --- |
| Photo-first Home library | Implemented |
| View every photo, album, and single-photo detail | Implemented |
| Best-photo quality ranking | Implemented |
| Favorites | Implemented and persisted |
| Multi-photo upload | Implemented |
| Event-code desktop synchronization | Implemented through revisioned manifests |
| Polling for desktop changes | Implemented |
| Batch favorite/unfavorite API | Implemented |
| Event switcher | Implemented |
| Search across local photo filenames | Implemented |
| Search across dates, quality, people | Planned |
| Multi-select and batch actions in UI | Implemented |
| Album rename/delete/edit membership | Implemented |
| ZIP export and sharing links | Not in the offline production flow |
| Offline local photo and metadata persistence | Implemented |
| On-device face detection, recognition, and clustering | Implemented in the demo APK via ONNX Runtime |
| Hardware-aware Android inference | Implemented through NNAPI with XNNPACK/CPU fallback |
| One-tap research model download from official source | Implemented with size and SHA-256 verification |
| Background sort notification and live progress | Implemented with an Android foreground service |
| Commercially licensed production face models | Required before public commercial release |

## Desktop synchronization contract

The mobile joins with the existing event code. The server resolves the event and returns:

- Event metadata
- A deterministic sync revision
- Stable photo IDs and file signatures
- Photo-to-person IDs
- People and album counts

The mobile polls the revision every five seconds and refreshes only when the desktop state
changed. Both QuackSort surfaces should use this same event service and event-code registry.

## Accuracy wording

Unlabeled photos support coverage, silhouette, cohesion, quality, and repeatability
measurement. They do not establish labeled identity accuracy. Enrollment or a reviewed
person ground-truth dataset is required before reporting recognition accuracy.
