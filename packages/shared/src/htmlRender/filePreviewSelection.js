import {
  FILE_PREVIEW_SELECTION_CONTEXT,
  FILE_PREVIEW_SELECTION_MAX_TEXT,
  FILE_PREVIEW_SELECTION_METHOD,
} from "./protocol.ts";

const SKIPPED = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/;
const BLOCK =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DD|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;

const host = window.parent;
if (host !== window) {
  function visibleText(range) {
    const walker = document.createTreeWalker(
      range.commonAncestorContainer,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          if (node.nodeType === Node.ELEMENT_NODE) {
            return SKIPPED.test(node.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
          }
          return range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
      },
    );
    let text = "";
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (BLOCK.test(node.tagName) && range.comparePoint(node, 0) === 0) text += "\n";
        continue;
      }
      text += node.data.slice(
        node === range.startContainer ? range.startOffset : 0,
        node === range.endContainer ? range.endOffset : node.data.length,
      );
    }
    return text.replace(/\s+/g, " ");
  }
  function send(params) {
    host.postMessage({ jsonrpc: "2.0", method: FILE_PREVIEW_SELECTION_METHOD, params }, "*");
  }
  function report() {
    const selection = getSelection();
    const text =
      selection && selection.rangeCount && !selection.isCollapsed ? String(selection) : "";
    if (!text.trim()) {
      send({ text: "" });
      return;
    }
    const range = selection.getRangeAt(0);
    const { left, top, right, bottom } = range.getBoundingClientRect();
    let prefix = "";
    let suffix = "";
    try {
      const around = document.createRange();
      around.selectNodeContents(document.body);
      around.setEnd(range.startContainer, range.startOffset);
      prefix = visibleText(around).slice(-FILE_PREVIEW_SELECTION_CONTEXT);
      around.selectNodeContents(document.body);
      around.setStart(range.endContainer, range.endOffset);
      suffix = visibleText(around).slice(0, FILE_PREVIEW_SELECTION_CONTEXT);
    } catch {
      // A selection outside the body has no text around it to report.
    }
    send({
      text: text.slice(0, FILE_PREVIEW_SELECTION_MAX_TEXT + 1),
      prefix,
      suffix,
      rect: { left, top, right, bottom },
    });
  }
  window.addEventListener("mouseup", () => setTimeout(report, 0));
  window.addEventListener("keyup", (event) => {
    if (event.shiftKey || event.key === "Shift") report();
  });
  document.addEventListener("selectionchange", () => {
    const selection = getSelection();
    if (!selection || selection.isCollapsed) send({ text: "" });
  });
}
