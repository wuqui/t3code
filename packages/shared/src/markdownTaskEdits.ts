// Callers pass the start of an item remark-gfm parsed as a task, so this only locates the marker:
// after the bullet, or on the next line (past any blockquote prefix) when the bullet stands alone.
const taskMarker =
  /[ \t]*(?:[-+*]|\d+[.)])(?:[ \t]+|[ \t]*(?:\r\n?|\n)(?:[ \t]*>)*[ \t]*)\[[ xX]\]/y;

/** Offset of the `[ ]` marker of the task list item starting at `listItemStart`. */
export function taskListMarkerOffset(markdown: string, listItemStart: number): number | null {
  taskMarker.lastIndex = listItemStart;
  return taskMarker.exec(markdown) ? taskMarker.lastIndex - 3 : null;
}

export function setMarkdownTaskChecked(
  markdown: string,
  markerOffset: number,
  checked: boolean,
): string {
  if (!isTaskMarkerAt(markdown, markerOffset)) return markdown;

  return `${markdown.slice(0, markerOffset + 1)}${checked ? "x" : " "}${markdown.slice(markerOffset + 2)}`;
}

function isTaskMarkerAt(markdown: string, markerOffset: number): boolean {
  return (
    markerOffset >= 0 &&
    markdown[markerOffset] === "[" &&
    /[ xX]/.test(markdown[markerOffset + 1] ?? "") &&
    markdown[markerOffset + 2] === "]"
  );
}

function taskLineWithoutState(markdown: string, markerOffset: number): string | null {
  if (!isTaskMarkerAt(markdown, markerOffset)) return null;
  const lineStart = markdown.lastIndexOf("\n", markerOffset - 1) + 1;
  const lineEnd = markdown.indexOf("\n", markerOffset);
  return `${markdown.slice(lineStart, markerOffset + 1)}${markdown.slice(markerOffset + 2, lineEnd < 0 ? undefined : lineEnd)}`;
}

/**
 * Applies a tap on the checkbox the user saw in `seen` to `latest`, the file as it is now. Null when
 * that task's line moved or changed, since the offset would then tick a different line.
 */
export function rebaseMarkdownTaskChecked(
  seen: string,
  latest: string,
  markerOffset: number,
  checked: boolean,
): string | null {
  const line = taskLineWithoutState(seen, markerOffset);
  if (line === null || line !== taskLineWithoutState(latest, markerOffset)) return null;
  return setMarkdownTaskChecked(latest, markerOffset, checked);
}
