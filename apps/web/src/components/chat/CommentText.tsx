import type { EnvironmentId } from "@t3tools/contracts";
import { Fragment } from "react";
import { replaceThreadLinks, type ThreadLink } from "@t3tools/shared/threadLinks";

import { useThreadRouteRef } from "~/hooks/useThreadRouteTarget";

import { MarkdownThreadLink } from "./MarkdownThreadLink";

/** `key` is unique within one comment, for rendering. */
export type CommentTextSegment = { readonly key: number } & (
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "thread"; readonly link: ThreadLink; readonly label: string | null }
);

// Private-use characters mark where each link stood; a comment has no reason to hold them.
const MARK_START = "";
const MARK_END = "";
const MARK = new RegExp(`${MARK_START}(\\d+)${MARK_END}`, "g");

/** A comment's text split around its thread links, so the links can show as threads. */
export function splitCommentThreadLinks(text: string): ReadonlyArray<CommentTextSegment> {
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
