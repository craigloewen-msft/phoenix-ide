/**
 * ImageDiffBody — before/after comparison for an image in the review viewer.
 *
 * Images have no reviewable text diff, so the review surface renders the two
 * sides instead. Each side is a full [`ImageViewerBody`] surface, so zoom and
 * pan work exactly as they do in source mode; the sides zoom independently
 * because comparing a crop against a whole frame is a normal thing to want.
 *
 * A missing side is genuinely missing — added on the left, deleted on the
 * right — and is rendered as a labelled placeholder rather than an empty box,
 * so "no image here" is never indistinguishable from a failed load.
 */

import { ImageViewerBody } from './ImageViewerBody';
import type { ReviewImageSide } from '../../api';
import { api } from '../../api';
import './ImageDiffBody.css';

export interface ImageDiffBodyProps {
  conversationId: string;
  /** Repo-relative path — identifies the file and derives the content type. */
  path: string;
  fileName: string;
  old?: ReviewImageSide | undefined;
  new?: ReviewImageSide | undefined;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ImageDiffPane({
  label,
  side,
  conversationId,
  path,
  fileName,
  absentNote,
}: {
  label: string;
  side: ReviewImageSide | undefined;
  conversationId: string;
  path: string;
  fileName: string;
  absentNote: string;
}) {
  return (
    <section className="image-diff-pane" aria-label={label}>
      <header className="image-diff-pane-header">
        <span className="image-diff-pane-label">{label}</span>
        {side?.byte_len !== undefined && (
          <span className="image-diff-pane-meta">{formatBytes(side.byte_len)}</span>
        )}
      </header>
      {side ? (
        <ImageViewerBody
          fileName={fileName}
          url={api.reviewBlobUrl(conversationId, side, path)}
          viewKey={side.object_id}
        />
      ) : (
        <div className="image-diff-pane-absent">{absentNote}</div>
      )}
    </section>
  );
}

export function ImageDiffBody({
  conversationId,
  path,
  fileName,
  old: oldSide,
  new: newSide,
}: ImageDiffBodyProps) {
  return (
    <div className="image-diff-body" data-testid="image-diff-body">
      <ImageDiffPane
        label="Before"
        side={oldSide}
        conversationId={conversationId}
        path={path}
        fileName={fileName}
        absentNote="Added in this change"
      />
      <ImageDiffPane
        label="After"
        side={newSide}
        conversationId={conversationId}
        path={path}
        fileName={fileName}
        absentNote="Deleted in this change"
      />
    </div>
  );
}
