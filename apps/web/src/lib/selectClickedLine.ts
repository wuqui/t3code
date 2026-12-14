const LINE_BLOCK = "p, li, h1, h2, h3, h4, h5, h6, td, th";
const LINE_BREAK = "br, hr, div, p, ul, ol, pre, blockquote, table";

/**
 * Completes a triple-click to the whole line. Engines end the native selection at any box they
 * treat as a block, which a chip or its icon inside the line can be (SVG text, unselectable
 * glyphs). Run on mouseup, after the native selection.
 */
export function selectClickedLine(event: {
  readonly button: number;
  readonly detail: number;
  readonly target: EventTarget;
  readonly currentTarget: Element;
}) {
  if (event.button !== 0 || event.detail !== 3) return;
  const target = event.target as Element;
  if (target.closest("a, button, input, textarea, pre, [contenteditable]")) return;
  const block = target.closest(LINE_BLOCK);
  const selection = target.ownerDocument.getSelection();
  if (!block || !event.currentTarget.contains(block) || !selection || selection.isCollapsed) return;
  const native = selection.getRangeAt(0);
  if (!block.contains(native.startContainer)) return;

  const line = target.ownerDocument.createRange();
  line.selectNodeContents(block);
  const lineBreak = target.ownerDocument.createRange();
  let previous: Element | undefined;
  for (const element of block.querySelectorAll(LINE_BREAK)) {
    if (previous?.contains(element) || element.contains(native.startContainer)) continue;
    previous = element;
    lineBreak.selectNode(element);
    if (lineBreak.compareBoundaryPoints(Range.START_TO_START, native) < 0) {
      line.setStartAfter(element);
    } else {
      line.setEndBefore(element);
      break;
    }
  }

  // Only ever extends, so a triple-click drag keeps what it covered.
  if (line.compareBoundaryPoints(Range.START_TO_START, native) > 0) {
    line.setStart(native.startContainer, native.startOffset);
  }
  if (line.compareBoundaryPoints(Range.END_TO_END, native) < 0) {
    line.setEnd(native.endContainer, native.endOffset);
  }
  selection.setBaseAndExtent(
    line.startContainer,
    line.startOffset,
    line.endContainer,
    line.endOffset,
  );
}
