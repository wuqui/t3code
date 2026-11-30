import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { replaceThreadLinks, type ThreadLink } from "@t3tools/shared/threadLinks";
import { ImageIcon } from "lucide-react";
import { Fragment } from "react";

import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";

import { MarkdownThreadLink } from "./MarkdownThreadLink";

/** `key` is unique within one comment, for rendering. */
export type CommentTextSegment = { readonly key: number } & (
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "thread"; readonly link: ThreadLink; readonly label: string | null }
  | { readonly kind: "image"; readonly label: string }
);

// Private-use characters mark where each link stood; a comment has no reason to hold them.
const MARK_START = "";
const MARK_END = "";
const MARK = new RegExp(`${MARK_START}(\\d+)${MARK_END}`, "g");

/** Splits a text segment around the images pasted into the comment. */
function splitImages(
  segment: Extract<CommentTextSegment, { kind: "text" }>,
): ReadonlyArray<CommentTextSegment> {
  const images = collectComposerContextReferences(segment.text).filter(
    (occurrence) => occurrence.kind === "image",
  );
  if (images.length === 0) return [segment];
  const segments: CommentTextSegment[] = [];
  let cursor = 0;
  for (const image of images) {
    if (image.start > cursor) {
      segments.push({
        key: segment.key + cursor,
        kind: "text",
        text: segment.text.slice(cursor, image.start),
      });
    }
    segments.push({ key: segment.key + image.start, kind: "image", label: image.label });
    cursor = image.end;
  }
  if (cursor < segment.text.length) {
    segments.push({ key: segment.key + cursor, kind: "text", text: segment.text.slice(cursor) });
  }
  return segments;
}

/** A comment's text split around its thread links and images, so those show as chips. */
export function splitCommentThreadLinks(text: string): ReadonlyArray<CommentTextSegment> {
  return splitThreadLinks(text).flatMap((segment) =>
    segment.kind === "text" ? splitImages(segment) : [segment],
  );
}

function splitThreadLinks(text: string): ReadonlyArray<CommentTextSegment> {
  const links: Array<{ link: ThreadLink; label: string | null }> = [];
  const marked = replaceThreadLinks(text, (link, label) => {
    links.push({ link, label: label?.trim() || null });
    return `${MARK_START}${links.length - 1}${MARK_END}`;
  });
  if (links.length === 0) return text.length > 0 ? [{ key: 0, kind: "text", text }] : [];
  const segments: CommentTextSegment[] = [];
  let cursor = 0;
  for (const match of marked.matchAll(MARK)) {
    if (match.index > cursor)
      segments.push({ key: cursor, kind: "text", text: marked.slice(cursor, match.index) });
    segments.push({ key: match.index, kind: "thread", ...links[Number(match[1])]! });
    cursor = match.index + match[0].length;
  }
  if (cursor < marked.length) {
    segments.push({ key: cursor, kind: "text", text: marked.slice(cursor) });
  }
  return segments;
}

/** A user's comment as written, with its thread links shown as threads. */
export function CommentText(props: {
  readonly text: string;
  /** The environment the comment was written in; defaults to the routed thread's. */
  readonly environmentId?: EnvironmentId | null | undefined;
}) {
  const routeRef = useThreadRouteRef();
  const environmentId = props.environmentId ?? routeRef?.environmentId ?? null;
  return splitCommentThreadLinks(props.text).map((segment) =>
    segment.kind === "text" ? (
      <Fragment key={segment.key}>{segment.text}</Fragment>
    ) : segment.kind === "image" ? (
      <span
        key={segment.key}
        className="inline-flex items-baseline gap-1 rounded-sm bg-muted px-1 text-foreground"
      >
        <ImageIcon aria-hidden="true" className="size-3 self-center opacity-70" />
        {segment.label}
      </span>
    ) : environmentId === null ? (
      <span key={segment.key}>{segment.label ?? segment.link.threadId}</span>
    ) : (
      <MarkdownThreadLink
        key={segment.key}
        environmentId={environmentId}
        threadRef={routeRef ?? undefined}
        link={segment.link}
        label={segment.label}
      />
    ),
  );
}
