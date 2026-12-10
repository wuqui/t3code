import type { ClipboardEvent } from "react";

import type { ComposerImageAttachment } from "../../composerDraftStore";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { imageContextReference } from "~/lib/composerContextRecords";

import { classifyComposerAttachmentFile } from "./composerAttachmentFiles";

/** Takes images into the composer draft and returns the ones it kept. */
type CommentImageIntake = (files: File[]) => Promise<ReadonlyArray<ComposerImageAttachment>>;

// Comments are written beside the composer whose next message they join; the newest mounted
// composer is the one on screen.
const intakes: CommentImageIntake[] = [];

export function registerCommentImageIntake(intake: CommentImageIntake): () => void {
  intakes.push(intake);
  return () => {
    const index = intakes.lastIndexOf(intake);
    if (index !== -1) intakes.splice(index, 1);
  };
}

/** The images in a paste, for a comment; empty when it holds none. */
export function pastedCommentImages(data: DataTransfer): File[] {
  return Array.from(data.files).filter((file) => classifyComposerAttachmentFile(file) === "image");
}

/**
 * Attaches `files` to the composer's next message and returns the text a comment links them
 * with, or null when no composer takes them.
 */
export async function attachCommentImages(files: File[]): Promise<string | null> {
  const intake = intakes.at(-1);
  if (intake === undefined) return null;
  const images = await intake(files);
  return images.length === 0
    ? null
    : images.map((image) => formatInlineContextReference(imageContextReference(image))).join(" ");
}

/**
 * Paste handler for a comment textarea: images go to the composer's next message, and the
 * comment links them where the caret was.
 */
export function commentImagePasteHandler(onValueChange: (value: string) => void) {
  return (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pastedCommentImages(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    const element = event.currentTarget;
    const { selectionStart, selectionEnd } = element;
    void attachCommentImages(files).then((references) => {
      if (references === null || !element.isConnected) return;
      const value = element.value;
      const start = Math.min(selectionStart, value.length);
      const end = Math.min(selectionEnd, value.length);
      const before = value.slice(0, start);
      const after = value.slice(end);
      const text = `${before.length > 0 && !/\s$/.test(before) ? " " : ""}${references}${/^\s/.test(after) ? "" : " "}`;
      onValueChange(before + text + after);
      const caret = start + text.length;
      requestAnimationFrame(() => element.setSelectionRange(caret, caret));
    });
  };
}
