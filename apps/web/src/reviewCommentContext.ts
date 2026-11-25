import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs";
import { PullRequestContextMetadata } from "@t3tools/contracts/composerContext";
import type { PullRequestReviewPosition } from "@t3tools/contracts/pullRequest";
import * as Schema from "effect/Schema";
import { quoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import {
  type DiffExcerptLine,
  diffChangeMarker,
  findDiffExcerpt,
  formatDiffExcerpt,
} from "@t3tools/shared/diffExcerpt";
import {
  FILE_COMMENT_SECTION_TITLE,
  inferReviewCommentFenceLanguage,
  isFileReviewSectionId,
  resolveReviewCommentSectionTitle,
} from "@t3tools/shared/reviewCommentFormat";

import { isLineInFileDiff } from "./components/pullRequest/pullRequestDiff.logic";

const ReviewCommentSelectionSchema = Schema.Struct({
  start: Schema.Number,
  side: Schema.Literals(["additions", "deletions"]),
  end: Schema.Number,
  endSide: Schema.Literals(["additions", "deletions"]),
});
type ReviewCommentSelection = typeof ReviewCommentSelectionSchema.Type;

export const ReviewCommentContextSchema = Schema.Struct({
  id: Schema.String,
  sectionId: Schema.String,
  sectionTitle: Schema.String,
  filePath: Schema.String,
  startIndex: Schema.Number,
  endIndex: Schema.Number,
  rangeLabel: Schema.String,
  text: Schema.String,
  diff: Schema.String,
  fenceLanguage: Schema.optional(Schema.String),
  selection: Schema.optional(ReviewCommentSelectionSchema),
  pullRequest: Schema.optional(PullRequestContextMetadata),
});

export interface ReviewCommentContext {
  readonly id: string;
  readonly sectionId: string;
  readonly sectionTitle: string;
  readonly filePath: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly rangeLabel: string;
  readonly text: string;
  readonly diff: string;
  readonly fenceLanguage?: string | undefined;
  readonly selection?: ReviewCommentSelection | undefined;
  readonly pullRequest?: PullRequestContextMetadata | undefined;
}

export function formatReviewCommentFence(language: string, contents: string): string {
  const longestBacktickRun = Math.max(
    0,
    ...Array.from(contents.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));
  return [`${fence}${language}`, contents.trimEnd(), fence].join("\n");
}

export { inferReviewCommentFenceLanguage };

/** Lines break where the editor breaks them: at `\n`, `\r\n` and a lone `\r`. */
export function fileLineRange(contents: string, startLine: number, endLine: number): string[] {
  return contents.split(/\r\n|\r|\n/, Math.min(endLine, 0xffffffff)).slice(startLine - 1);
}

/** Whether the lines a file comment points at still hold the code it quotes. */
export function fileReviewCommentMatches(comment: ReviewCommentContext, contents: string): boolean {
  const lines = fileLineRange(contents, comment.startIndex + 1, comment.endIndex + 1);
  return (
    lines.length === comment.endIndex - comment.startIndex + 1 && lines.join("\n") === comment.diff
  );
}

const QUOTE_FENCE_LANGUAGE = "quote";
const QUOTE_CONTEXT_LENGTH = 32;
const QUOTE_BEFORE = /^before: …(.*)$/u;
const QUOTE_AFTER = /^after: (.*)…$/u;

type TextQuote = { readonly text: string; readonly prefix: string; readonly suffix: string };

/** The quote, then the text around it on its own lines, as the agent reads it. */
function formatQuoteDiff(quote: TextQuote): string {
  const lines = [quote.text];
  const before = quote.prefix.replace(/\s+/g, " ").trim();
  const after = quote.suffix.replace(/\s+/g, " ").trim();
  if (before) lines.push(`before: …${before}`);
  if (after) lines.push(`after: ${after}…`);
  return lines.join("\n");
}

/** The quote a text-selection comment carries, or null for a line or diff comment. */
export function parseQuoteReviewComment(comment: {
  readonly diff: string;
  readonly fenceLanguage?: string | undefined;
}): TextQuote | null {
  if (comment.fenceLanguage !== QUOTE_FENCE_LANGUAGE) return null;
  const lines = comment.diff.split("\n");
  const suffix = lines.length > 1 ? (QUOTE_AFTER.exec(lines.at(-1)!)?.[1] ?? null) : null;
  if (suffix !== null) lines.pop();
  const prefix = lines.length > 1 ? (QUOTE_BEFORE.exec(lines.at(-1)!)?.[1] ?? null) : null;
  if (prefix !== null) lines.pop();
  return { text: lines.join("\n"), prefix: prefix ?? "", suffix: suffix ?? "" };
}

export function buildFileReviewComment(input: {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  text: string;
  contents: string;
  /** A selected span within the lines; columns are 1-based and the end is exclusive. */
  quote?: { text: string; startColumn: number; endColumn: number } | undefined;
}): ReviewCommentContext {
  const startLine = Math.max(1, Math.min(input.startLine, input.endLine));
  const endLine = Math.max(startLine, Math.max(input.startLine, input.endLine));
  const selectedLines = fileLineRange(input.contents, startLine, endLine);
  const trimmedText = input.text.trim();
  const sectionId = `file:${input.filePath}`;
  if (input.quote && input.quote.text.trim()) {
    const { startColumn, endColumn } = input.quote;
    const lines = input.contents.split("\n");
    const offset = (line: number, column: number) =>
      lines.slice(0, line - 1).reduce((total, text) => total + text.length + 1, 0) + column - 1;
    const start = offset(startLine, startColumn);
    const end = offset(endLine, endColumn);
    return {
      id: input.id,
      sectionId,
      sectionTitle: FILE_COMMENT_SECTION_TITLE,
      filePath: input.filePath,
      startIndex: startLine - 1,
      endIndex: endLine - 1,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
      rangeLabel: `L${startLine}:${startColumn} to L${endLine}:${endColumn}`,
      text: trimmedText,
      diff: formatQuoteDiff({
        text: input.quote.text,
        prefix: input.contents.slice(Math.max(0, start - QUOTE_CONTEXT_LENGTH), start),
        suffix: input.contents.slice(end, end + QUOTE_CONTEXT_LENGTH),
      }),
      fenceLanguage: QUOTE_FENCE_LANGUAGE,
    };
  }
  return {
    id: input.id,
    sectionId,
    sectionTitle: resolveReviewCommentSectionTitle({
      sectionId,
      sectionTitle: FILE_COMMENT_SECTION_TITLE,
      text: trimmedText,
    }),
    filePath: input.filePath,
    startIndex: startLine - 1,
    endIndex: endLine - 1,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    rangeLabel: startLine === endLine ? `L${startLine}` : `L${startLine} to L${endLine}`,
    text: trimmedText,
    diff: selectedLines.join("\n"),
    fenceLanguage: inferReviewCommentFenceLanguage(input.filePath),
  };
}

/**
 * A quote from a rendered document. `page` is 1-based and only PDFs have one; `quote` carries
 * whitespace-normalized context around the selected text.
 */
export function buildQuoteReviewComment(input: {
  id: string;
  filePath: string;
  page?: number | undefined;
  text: string;
  quote: { readonly text: string; readonly prefix: string; readonly suffix: string };
}): ReviewCommentContext {
  const page = input.page === undefined ? null : Math.max(1, Math.floor(input.page));
  return {
    id: input.id,
    sectionId: `${page === null ? "file" : "pdf"}:${input.filePath}`,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    sectionTitle: page === null ? "File comment" : "PDF comment",
    filePath: input.filePath,
    startIndex: (page ?? 1) - 1,
    endIndex: (page ?? 1) - 1,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    rangeLabel: page === null ? "rendered text" : `p. ${page}`,
    text: input.text.trim(),
    diff: formatQuoteDiff({ ...input.quote, text: input.quote.text.replace(/\s+/g, " ").trim() }),
    fenceLanguage: QUOTE_FENCE_LANGUAGE,
  };
}

const WEB_SECTION_PREFIX = "web:";
const MAX_URL_LENGTH = 2_048;
const MAX_TITLE_LENGTH = 200;

/** A quote from a web page in the browser panel. The page's URL takes the file's place. */
export function buildWebQuoteReviewComment(input: {
  id: string;
  url: string;
  title: string | null;
  text: string;
  quote: { readonly text: string; readonly prefix: string; readonly suffix: string };
}): ReviewCommentContext {
  const url = input.url.slice(0, MAX_URL_LENGTH);
  const title =
    input.title?.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH) ||
    url.slice(0, MAX_TITLE_LENGTH);
  return {
    id: input.id,
    sectionId: `${WEB_SECTION_PREFIX}${url}`.slice(0, 255),
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    sectionTitle: "Web page comment",
    filePath: url,
    startIndex: 0,
    endIndex: 0,
    rangeLabel: title,
    text: input.text.trim(),
    diff: formatQuoteDiff({ ...input.quote, text: input.quote.text.replace(/\s+/g, " ").trim() }),
    fenceLanguage: QUOTE_FENCE_LANGUAGE,
  };
}

export function isWebQuoteReviewComment(comment: { readonly sectionId: string }): boolean {
  return comment.sectionId.startsWith(WEB_SECTION_PREFIX);
}

const HTML_RENDER_SECTION_PREFIX = "html-render:";

/** Where comments on an HTML render the agent showed in the chat are filed. */
export function htmlRenderQuoteSectionId(attachmentId: string): string {
  return `${HTML_RENDER_SECTION_PREFIX}${attachmentId}`.slice(0, 255);
}

/** A quote from an HTML render in the chat. The render's title takes the file's place. */
export function buildHtmlRenderQuoteReviewComment(input: {
  id: string;
  attachmentId: string;
  title: string;
  text: string;
  quote: { readonly text: string; readonly prefix: string; readonly suffix: string };
}): ReviewCommentContext {
  return {
    id: input.id,
    sectionId: htmlRenderQuoteSectionId(input.attachmentId),
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    sectionTitle: "HTML render comment",
    filePath: input.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH),
    startIndex: 0,
    endIndex: 0,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    rangeLabel: "rendered text",
    text: input.text.trim(),
    diff: formatQuoteDiff({ ...input.quote, text: input.quote.text.replace(/\s+/g, " ").trim() }),
    fenceLanguage: QUOTE_FENCE_LANGUAGE,
  };
}

export function isHtmlRenderQuoteReviewComment(comment: { readonly sectionId: string }): boolean {
  return comment.sectionId.startsWith(HTML_RENDER_SECTION_PREFIX);
}

/** The site a web page quote came from, such as "example.com". */
export function webQuoteSiteName(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./u, "") || url;
  } catch {
    return url;
  }
}

function stripTrailingNewline(value: string): string {
  return value.replace(/\r?\n$|\r$/, "");
}

function buildDiffReviewLines(
  fileDiff: FileDiffMetadata,
  includeExpandedContext: boolean,
  slice?: { readonly startIndex: number; readonly endIndex: number },
): ReadonlyArray<DiffExcerptLine> {
  const rows: DiffExcerptLine[] = [];
  let rowIndex = 0;
  let oldContextStart = 1;
  let newContextStart = 1;
  const pushRow = (row: DiffExcerptLine) => {
    if (!slice || (rowIndex >= slice.startIndex && rowIndex <= slice.endIndex)) {
      rows.push(row);
    }
    rowIndex += 1;
  };
  const pushContextGap = (oldStart: number, newStart: number, lineCount: number) => {
    const count = Math.max(0, lineCount);
    const firstOffset = slice ? Math.max(0, slice.startIndex - rowIndex) : 0;
    const lastOffset = slice ? Math.min(count - 1, slice.endIndex - rowIndex) : count - 1;
    for (let offset = firstOffset; offset <= lastOffset; offset += 1) {
      rows.push({
        change: "context",
        oldLineNumber: oldStart + offset,
        newLineNumber: newStart + offset,
        oldPosition: oldStart + offset,
        newPosition: newStart + offset,
        content: stripTrailingNewline(fileDiff.additionLines[newStart + offset - 1] ?? ""),
      });
    }
    rowIndex += count;
  };

  for (const hunk of fileDiff.hunks) {
    if (includeExpandedContext) {
      const oldHunkStart = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
      const newHunkStart = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
      const contextLines = Math.min(oldHunkStart - oldContextStart, newHunkStart - newContextStart);
      pushContextGap(oldContextStart, newContextStart, contextLines);
    }

    // A side with no lines names the line before the hunk.
    let oldLineNumber = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
    let newLineNumber = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
    let deletionLineIndex = hunk.deletionLineIndex;
    let additionLineIndex = hunk.additionLineIndex;

    for (const segment of hunk.hunkContent) {
      if (segment.type === "context") {
        for (let index = 0; index < segment.lines; index += 1) {
          pushRow({
            change: "context",
            oldLineNumber,
            newLineNumber,
            oldPosition: oldLineNumber,
            newPosition: newLineNumber,
            content: stripTrailingNewline(
              fileDiff.additionLines[additionLineIndex] ??
                fileDiff.deletionLines[deletionLineIndex] ??
                "",
            ),
          });
          oldLineNumber += 1;
          newLineNumber += 1;
          deletionLineIndex += 1;
          additionLineIndex += 1;
        }
        continue;
      }

      for (let index = 0; index < segment.deletions; index += 1) {
        pushRow({
          change: "delete",
          oldLineNumber,
          newLineNumber: null,
          oldPosition: oldLineNumber,
          newPosition: newLineNumber,
          content: stripTrailingNewline(fileDiff.deletionLines[deletionLineIndex] ?? ""),
        });
        oldLineNumber += 1;
        deletionLineIndex += 1;
      }

      for (let index = 0; index < segment.additions; index += 1) {
        pushRow({
          change: "add",
          oldLineNumber: null,
          newLineNumber,
          oldPosition: oldLineNumber,
          newPosition: newLineNumber,
          content: stripTrailingNewline(fileDiff.additionLines[additionLineIndex] ?? ""),
        });
        newLineNumber += 1;
        additionLineIndex += 1;
      }
    }

    oldContextStart = hunk.deletionStart + hunk.deletionCount;
    newContextStart = hunk.additionStart + hunk.additionCount;
    if (hunk.deletionCount === 0) oldContextStart += 1;
    if (hunk.additionCount === 0) newContextStart += 1;
  }

  if (includeExpandedContext) {
    const trailingLines = Math.min(
      fileDiff.deletionLines.length - oldContextStart + 1,
      fileDiff.additionLines.length - newContextStart + 1,
    );
    pushContextGap(oldContextStart, newContextStart, trailingLines);
  }

  return rows;
}

function getDiffReviewSelectionPoint(
  line: DiffExcerptLine,
): { lineNumber: number; side: SelectionSide } | null {
  if (line.change === "delete" && line.oldLineNumber !== null) {
    return { lineNumber: line.oldLineNumber, side: "deletions" };
  }
  if (line.newLineNumber !== null) {
    return { lineNumber: line.newLineNumber, side: "additions" };
  }
  if (line.oldLineNumber !== null) {
    return { lineNumber: line.oldLineNumber, side: "deletions" };
  }
  return null;
}

export function restoreDiffReviewCommentRange(
  fileDiff: FileDiffMetadata,
  comment: ReviewCommentContext,
): SelectedLineRange | null {
  // A refresh can move the quoted lines; follow them before trusting the stored line numbers.
  const moved = relocateDiffReviewComment(fileDiff, comment)?.selection;
  if (moved) return moved;
  if (comment.selection) return comment.selection;

  const includeExpandedContext = !fileDiff.isPartial;
  const startLine = buildDiffReviewLines(fileDiff, includeExpandedContext, {
    startIndex: comment.startIndex,
    endIndex: comment.startIndex,
  })[0];
  const endLine =
    comment.endIndex === comment.startIndex
      ? startLine
      : buildDiffReviewLines(fileDiff, includeExpandedContext, {
          startIndex: comment.endIndex,
          endIndex: comment.endIndex,
        })[0];
  if (!startLine || !endLine) return null;
  const start = getDiffReviewSelectionPoint(startLine);
  const end = getDiffReviewSelectionPoint(endLine);
  if (!start || !end) return null;
  return {
    start: start.lineNumber,
    side: start.side,
    end: end.lineNumber,
    endSide: end.side,
  };
}

function findDiffReviewLineIndex(
  fileDiff: FileDiffMetadata,
  lineNumber: number,
  side: SelectionSide | undefined,
  includeExpandedContext = !fileDiff.isPartial,
): number {
  const findOnSide = (selectedSide: "left" | "right") => {
    let rowIndex = 0;
    let oldContextStart = 1;
    let newContextStart = 1;
    const findContextIndex = (oldStart: number, newStart: number, lineCount: number) => {
      const count = Math.max(0, lineCount);
      const selectedStart = selectedSide === "left" ? oldStart : newStart;
      const offset = lineNumber - selectedStart;
      return offset >= 0 && offset < count ? rowIndex + offset : -1;
    };

    for (const hunk of fileDiff.hunks) {
      if (includeExpandedContext) {
        const oldContextEnd = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
        const newContextEnd = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
        const contextLines = Math.min(
          oldContextEnd - oldContextStart,
          newContextEnd - newContextStart,
        );
        const contextIndex = findContextIndex(oldContextStart, newContextStart, contextLines);
        if (contextIndex >= 0) return contextIndex;
        rowIndex += Math.max(0, contextLines);
      }

      let oldLineNumber = hunk.deletionStart;
      let newLineNumber = hunk.additionStart;
      for (const segment of hunk.hunkContent) {
        if (segment.type === "context") {
          const contextIndex = findContextIndex(oldLineNumber, newLineNumber, segment.lines);
          if (contextIndex >= 0) return contextIndex;
          rowIndex += segment.lines;
          oldLineNumber += segment.lines;
          newLineNumber += segment.lines;
          continue;
        }

        if (
          selectedSide === "left" &&
          lineNumber >= oldLineNumber &&
          lineNumber < oldLineNumber + segment.deletions
        ) {
          return rowIndex + lineNumber - oldLineNumber;
        }
        rowIndex += segment.deletions;
        oldLineNumber += segment.deletions;

        if (
          selectedSide === "right" &&
          lineNumber >= newLineNumber &&
          lineNumber < newLineNumber + segment.additions
        ) {
          return rowIndex + lineNumber - newLineNumber;
        }
        rowIndex += segment.additions;
        newLineNumber += segment.additions;
      }

      oldContextStart = hunk.deletionStart + hunk.deletionCount;
      newContextStart = hunk.additionStart + hunk.additionCount;
      if (hunk.deletionCount === 0) oldContextStart += 1;
      if (hunk.additionCount === 0) newContextStart += 1;
    }

    if (!includeExpandedContext) return -1;
    const trailingLines = Math.min(
      fileDiff.deletionLines.length - oldContextStart + 1,
      fileDiff.additionLines.length - newContextStart + 1,
    );
    return findContextIndex(oldContextStart, newContextStart, trailingLines);
  };

  const selectedSide = side === "deletions" ? "left" : "right";
  const preferredIndex = findOnSide(selectedSide);
  return preferredIndex >= 0
    ? preferredIndex
    : findOnSide(selectedSide === "left" ? "right" : "left");
}

export function resolveDiffReviewPosition(
  fileDiff: FileDiffMetadata,
  lineNumber: number,
  side: SelectionSide | undefined,
): PullRequestReviewPosition | null {
  const lineIndex = findDiffReviewLineIndex(fileDiff, lineNumber, side);
  if (lineIndex < 0) return null;
  const line = buildDiffReviewLines(fileDiff, !fileDiff.isPartial, {
    startIndex: lineIndex,
    endIndex: lineIndex,
  })[0];
  if (line === undefined) return null;

  // An explicit selection must not resolve to a same-numbered line on the other side.
  if (
    (side === "additions" && line.newLineNumber !== lineNumber) ||
    (side === "deletions" && line.oldLineNumber !== lineNumber)
  ) {
    return null;
  }

  switch (line.change) {
    case "add":
      return line.newLineNumber === null ? null : { kind: "added", newLine: line.newLineNumber };
    case "delete":
      return line.oldLineNumber === null ? null : { kind: "deleted", oldLine: line.oldLineNumber };
    case "context":
      // An expanded file also shows the gaps between hunks, and GitHub rejects a whole review
      // over one comment anchored there.
      return line.oldLineNumber === null ||
        line.newLineNumber === null ||
        !isLineInFileDiff(fileDiff, "right", line.newLineNumber)
        ? null
        : {
            kind: "context",
            oldLine: line.oldLineNumber,
            newLine: line.newLineNumber,
            side: side === "deletions" ? "left" : "right",
          };
  }
}

function reviewHunkIndex(fileDiff: FileDiffMetadata, position: PullRequestReviewPosition): number {
  const [side, line] =
    position.kind === "deleted"
      ? (["left", position.oldLine] as const)
      : (["right", position.newLine] as const);
  return fileDiff.hunks.findIndex((hunk) =>
    side === "left"
      ? line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount
      : line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount,
  );
}

/**
 * Where a review comment on `range` is anchored. With `ranged`, a selection inside one hunk
 * keeps its first line, in diff order, as `startPosition`, because hosts refuse a range that
 * crosses hunks. Otherwise the comment sits on the line the selection ended on.
 */
export function resolveDiffReviewAnchor(
  fileDiff: FileDiffMetadata,
  range: SelectedLineRange,
  ranged: boolean,
): {
  readonly position: PullRequestReviewPosition;
  readonly startPosition?: PullRequestReviewPosition;
} | null {
  const endSide = range.endSide ?? range.side;
  const last = resolveDiffReviewPosition(fileDiff, range.end, endSide);
  if (last === null) return null;
  const first = ranged ? resolveDiffReviewPosition(fileDiff, range.start, range.side) : null;
  if (first === null) return { position: last };
  const startIndex = findDiffReviewLineIndex(fileDiff, range.start, range.side);
  const endIndex = findDiffReviewLineIndex(fileDiff, range.end, endSide);
  if (startIndex === endIndex) return { position: last };
  const [start, end] = startIndex < endIndex ? [first, last] : [last, first];
  const hunk = reviewHunkIndex(fileDiff, end);
  return hunk >= 0 && reviewHunkIndex(fileDiff, start) === hunk
    ? { position: end, startPosition: start }
    : { position: last };
}

function formatDiffReviewRangeLabel(lines: ReadonlyArray<DiffExcerptLine>): string {
  const firstLine = lines[0];
  const lastLine = lines.at(-1);
  if (!firstLine || !lastLine) return "line";
  const firstNumber = firstLine.newLineNumber ?? firstLine.oldLineNumber;
  const lastNumber = lastLine.newLineNumber ?? lastLine.oldLineNumber;
  if (firstNumber === null || lastNumber === null || firstNumber > lastNumber) {
    return lines.length === 1 ? "line" : `${lines.length} lines`;
  }

  const firstMarker = diffChangeMarker(firstLine.change).trim();
  const marker =
    firstMarker.length > 0 && lines.every((line) => line.change === firstLine.change)
      ? firstMarker
      : "";
  return firstNumber === lastNumber
    ? `${marker}${firstNumber}`
    : `${marker}${firstNumber} to ${marker}${lastNumber}`;
}

/** The endpoint drawn lower in stacked view, where Pierre pins the comment button. */
export function diffSelectionBottom(
  fileDiff: FileDiffMetadata,
  range: SelectedLineRange,
): { lineNumber: number; side: SelectionSide | undefined } {
  const start = { lineNumber: range.start, side: range.side };
  const end = { lineNumber: range.end, side: range.endSide ?? range.side };
  return findDiffReviewLineIndex(fileDiff, start.lineNumber, start.side) >
    findDiffReviewLineIndex(fileDiff, end.lineNumber, end.side)
    ? start
    : end;
}

export function diffReviewSelectionId(fileKey: string, range: SelectedLineRange): string {
  return `${fileKey}:${range.side ?? "additions"}:${range.start}:${range.endSide ?? range.side ?? "additions"}:${range.end}`;
}

export function buildDiffReviewComment(input: {
  id: string;
  sectionId: string;
  sectionTitle: string;
  filePath: string;
  fileDiff: FileDiffMetadata;
  range: SelectedLineRange;
  text: string;
}): ReviewCommentContext | null {
  const includeExpandedContext = !input.fileDiff.isPartial;
  const startIndex = findDiffReviewLineIndex(
    input.fileDiff,
    input.range.start,
    input.range.side,
    includeExpandedContext,
  );
  const endIndex = findDiffReviewLineIndex(
    input.fileDiff,
    input.range.end,
    input.range.endSide ?? input.range.side,
    includeExpandedContext,
  );
  if (startIndex < 0 || endIndex < 0) return null;

  const normalizedStartIndex = Math.min(startIndex, endIndex);
  const normalizedEndIndex = Math.max(startIndex, endIndex);
  const startSide = input.range.side ?? "additions";
  const endSide = input.range.endSide ?? startSide;
  const selection =
    startIndex > endIndex
      ? { start: input.range.end, side: endSide, end: input.range.start, endSide: startSide }
      : { start: input.range.start, side: startSide, end: input.range.end, endSide };
  const selectedLines = buildDiffReviewLines(input.fileDiff, includeExpandedContext, {
    startIndex: normalizedStartIndex,
    endIndex: normalizedEndIndex,
  });
  return {
    id: input.id,
    sectionId: input.sectionId,
    sectionTitle: input.sectionTitle,
    filePath: input.filePath,
    startIndex: normalizedStartIndex,
    endIndex: normalizedEndIndex,
    rangeLabel: formatDiffReviewRangeLabel(selectedLines),
    text: input.text.trim(),
    diff: formatDiffExcerpt(selectedLines),
    fenceLanguage: "diff",
    selection,
  };
}

interface RelocationRecord {
  readonly additionLines: FileDiffMetadata["additionLines"];
  readonly deletionLines: FileDiffMetadata["deletionLines"];
  readonly isPartial: FileDiffMetadata["isPartial"];
  readonly result: ReviewCommentContext | null;
}

// Keyed by the hunks array because diff views rewrap the same parsed file on every fold. Pierre's
// in-place hydration can keep the hunks while swapping the line arrays and `isPartial`.
const relocationCache = new WeakMap<
  FileDiffMetadata["hunks"],
  WeakMap<ReviewCommentContext, RelocationRecord>
>();

/** Moves a diff comment to the rows it quotes in a refreshed diff, or null when they are gone. */
export function relocateDiffReviewComment(
  fileDiff: FileDiffMetadata,
  comment: ReviewCommentContext,
): ReviewCommentContext | null {
  let byComment = relocationCache.get(fileDiff.hunks);
  const cached = byComment?.get(comment);
  if (
    cached &&
    cached.additionLines === fileDiff.additionLines &&
    cached.deletionLines === fileDiff.deletionLines &&
    cached.isPartial === fileDiff.isPartial
  ) {
    return cached.result;
  }
  const result = relocateDiffReviewCommentUncached(fileDiff, comment);
  if (!byComment) {
    byComment = new WeakMap();
    relocationCache.set(fileDiff.hunks, byComment);
  }
  byComment.set(comment, {
    additionLines: fileDiff.additionLines,
    deletionLines: fileDiff.deletionLines,
    isPartial: fileDiff.isPartial,
    result,
  });
  return result;
}

function relocateDiffReviewCommentUncached(
  fileDiff: FileDiffMetadata,
  comment: ReviewCommentContext,
): ReviewCommentContext | null {
  const quoted = (diff: string) => diff.replace(/^@@.*(\n|$)/gm, "");
  // Unmoved lines stay put, even when a repeated copy sits nearer the old row index.
  const inPlace = comment.selection
    ? buildDiffReviewComment({ ...comment, fileDiff, range: comment.selection })
    : null;
  if (inPlace && quoted(inPlace.diff) === quoted(comment.diff)) return inPlace;
  const rows = buildDiffReviewLines(fileDiff, !fileDiff.isPartial);
  const found = findDiffExcerpt(
    rows,
    comment.diff,
    comment.startIndex,
    comment.endIndex - comment.startIndex + 1,
  );
  if (!found) return null;
  const start = getDiffReviewSelectionPoint(rows[found.startIndex]!);
  const end = getDiffReviewSelectionPoint(rows[found.endIndex]!);
  if (!start || !end) return null;
  return buildDiffReviewComment({
    id: comment.id,
    sectionId: comment.sectionId,
    sectionTitle: comment.sectionTitle,
    filePath: comment.filePath,
    text: comment.text,
    fileDiff,
    range: { start: start.lineNumber, side: start.side, end: end.lineNumber, endSide: end.side },
  });
}

export function buildReviewCommentRenderablePatch(comment: ReviewCommentContext): string {
  // A Files panel comment quotes file lines, not hunks, even when the file is a `.diff`.
  if ((comment.fenceLanguage ?? "diff") !== "diff" || isFileReviewSectionId(comment.sectionId)) {
    return "";
  }
  if (comment.diff.trim().length === 0) {
    return "";
  }
  const diff = comment.diff.trimStart().replace(/\n+$/, "");
  if (diff.startsWith("diff --git ")) {
    return diff;
  }

  const normalizedPath = comment.filePath.replaceAll("\\", "/");
  const oldPath = quoteGitPatchPath(`a/${normalizedPath}`);
  const newPath = quoteGitPatchPath(`b/${normalizedPath}`);
  return [`diff --git ${oldPath} ${newPath}`, `--- ${oldPath}`, `+++ ${newPath}`, diff].join("\n");
}
