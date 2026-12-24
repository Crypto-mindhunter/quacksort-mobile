# QuackSort capability audit

## Notebook pipeline

| Capability | Mobile/backend status |
| --- | --- |
| Stable six-character photo IDs | Implemented |
| Incremental mtime/size processing | Implemented |
| EXIF orientation and sideways retry | Implemented |
| Face quality, blur, and area filtering | Implemented |
| AuraFace / Buffalo-L 106-landmark model pipeline | Implemented; Buffalo-L is the local fallback |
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
| Manual cluster merge/split UI | Planned |
| CLIP semantic search | Planned; notebook has it disabled |
| Curated avatar overrides | Planned |
| Experimental correction persistence UI | Planned |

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
| Multi-select and batch actions in UI | Planned |
| Album rename/delete/edit membership | Planned |
| ZIP export and sharing links | UX prototype only |
| Offline local photo and metadata persistence | Implemented |
| On-device face detection, recognition, and clustering | Implemented in the demo APK via ONNX Runtime |
| One-tap research model download from official source | Implemented |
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
