# Render images in the review (DIFF) viewer instead of an empty text diff

## Symptom

Opening an image from the git review surface shows an effectively blank editor:
a file header and nothing under it. The same image opened in SOURCE mode
renders correctly with zoom/pan.

## Root cause

The two viewer modes take different paths and only one knows about images.

- `git_ops/review.rs::file_diff_full` / `file_diff_since_review` shell out to
  `git diff --no-ext-diff`, which emits the one-line `Binary files a/x.png and
  b/x.png differ` notice for images.
- `pierreDiffMapping` parses that into a header-only item with zero hunks
  (already covered by its own test), and `PhoenixDiffCodeView` renders nothing
  below the header.
- `FileReviewDiffView` has no image branch at all; it is unconditionally a
  text-diff surface.
- `specs/diff-review/requirements.md` says nothing about images or binaries, so
  this gap is unspecified rather than deliberate.

The classification layer is already correct end to end
(`phoenix-core::file_viewer::classify_for_viewer`, `FileViewerKind::Image`,
`ReadFileResponse::Image`, `ImageViewerBody`) — nothing there needs changing.

## Goal

When a review-opened file is image-classified, DIFF mode renders a before/after
image comparison instead of an empty text diff. Mark-reviewed, file-level notes,
and file navigation keep working unchanged.

## Plan

### 1. Server: address image blob bytes by object id

`read_blob_by_oid` is text-only (returns `ExpansionUnavailable::Binary`), and
`/preview/*filepath` serves only the working tree — so the *base* side of the
comparison is currently unreachable.

Add a read-only, conversation-scoped route serving raw blob bytes by oid, e.g.
`GET /api/conversations/:id/review/blob?oid=<oid>&path=<path>`:

- resolve the worktree the way `get_conversation_diff_expansion` already does;
- reject unless `FileViewerKind::for_path(path)` is `Image` — this is an image
  affordance, not a general binary-exfiltration route;
- reuse the existing `MAX_FILE_CONTENT_BYTES` (10MB) cap;
- respond with the `mime_guess` content type and an immutable `Cache-Control`
  (oid-addressed content is safe to cache hard);
- 404 a missing oid rather than falling back to the working tree — silently
  substituting a different version is exactly the bug class the expansion
  endpoint already guards against.

### 2. Server: report the image sides on the file-diff response

Extend `ReviewFileDiffResponse` with a typed discriminator rather than making
the client sniff the `Binary files ... differ` string:

```rust
/// How this file's review diff should be rendered. Decided server-side from
/// the same classification the file explorer and /api/files/read use.
pub enum ReviewDiffRendering {
    Text,
    Image { old: Option<ImageSide>, new: Option<ImageSide> },
}
pub struct ImageSide { object_id: String, mime_type: String, byte_len: u64 }
```

`None` on a side encodes add/delete unambiguously. Parse the object ids from the
diff's `index <old>..<new>` line (git emits it for binary files too), so the
sides are addressed by the same ids the diff was computed against. Regenerate
`ui/src/generated/` via `./dev.py codegen`.

### 3. UI: an image branch in the review viewer

- New `ui/src/components/viewer/ImageDiffBody.tsx`: side-by-side before/after
  built on the existing `ImageViewerBody` surface, covering added / deleted /
  modified, with per-side dimensions and byte size inline (for an image, "what
  changed" is usually size or crop).
- `FileReviewDiffView` dispatches on the rendering discriminator: `text` keeps
  today's `PhoenixDiffCodeView`, `image` renders `ImageDiffBody`.
- Keep the `ViewerShell` header, mark-reviewed controls, `]f`/`[f` navigation,
  and *file-level* notes. Line notes are structurally impossible for an image —
  omit the line-annotate handler rather than disabling one, matching how `onEdit`
  is already omitted for images.
- `FileViewer` already computes `capability`; the existing Edit-omission for
  images needs no change.

### 4. Spec + tests

- `specs/diff-review/requirements.md`: new REQ — a review diff for an
  image-classified file renders an image comparison addressed by the object ids
  the diff recorded, and line-anchored notes are unavailable for it.
- `specs/file-explorer/requirements.md`: extend the openability paragraph so
  "images open in the image preview" covers DIFF mode too.
- Rust: `get_review_file_diff` reports `Image` sides for a changed PNG; added and
  deleted images yield `None` on the absent side; the blob route rejects a
  non-image path and an unknown oid.
- UI: `FileReviewDiffView` renders `ImageDiffBody` for an image response and
  still offers mark-reviewed. `pierreDiffMapping` tests stay as-is (text path
  unchanged).

## Out of scope

- Widening the image extension allowlist (`avif`, `heic`, `jfif`, `apng` are
  classified as text today and fail to open in *both* modes). Real, but a
  separate one-line-classifier task.
- Pixel-level image diffing / onion-skin overlay. Before-and-after is the
  reviewable unit; overlay can follow if wanted.

## Verification

1. `./dev.py up`, open a work conversation whose branch changes a `.png`.
2. Open that file from the review sidebar — image comparison renders.
3. Toggle DIFF to SOURCE and back; both render, no blank state.
4. Mark reviewed, `]f` to the next file, return — state holds.
5. `./dev.py check`.
