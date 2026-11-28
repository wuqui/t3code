import { describe, expect, it, vi } from "vite-plus/test";

import { fakeTimers } from "../../test/render";
import {
  observeSelectionActions,
  SELECTION_ACTION_PART_ATTRIBUTE,
  SELECTION_MULTI_CLICK_INTERVAL_MS,
} from "./selectionActions";

describe("observeSelectionActions", () => {
  it.each([
    { immediateMultiClick: false, nextFrame: [], afterInterval: [[{ x: 40, y: 12 }]] },
    { immediateMultiClick: true, nextFrame: [[null]], afterInterval: [[null]] },
  ])(
    "double-click with immediateMultiClick=$immediateMultiClick",
    ({ immediateMultiClick, nextFrame, afterInterval }) => {
      using stack = new DisposableStack();
      const element = stack.adopt(document.body.appendChild(document.createElement("div")), (e) =>
        e.remove(),
      );
      stack.use(fakeTimers());
      const onSelection = vi.fn();
      const actions = observeSelectionActions({
        element,
        immediateMultiClick,
        onSelection,
        onDismiss: () => {},
      });
      stack.defer(() => actions.dispose());

      element.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0 }),
      );
      element.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          button: 0,
          detail: 2,
          clientX: 40,
          clientY: 12,
        }),
      );

      vi.advanceTimersByTime(20);
      expect(onSelection.mock.calls).toEqual(nextFrame);
      vi.advanceTimersByTime(SELECTION_MULTI_CLICK_INTERVAL_MS - 21);
      expect(onSelection.mock.calls).toEqual(nextFrame);
      vi.advanceTimersByTime(50);
      expect(onSelection.mock.calls).toEqual(afterInterval);
    },
  );

  it("keeps the action card open for a press in a popup marked as part of it", () => {
    using stack = new DisposableStack();
    const append = () =>
      stack.adopt(document.body.appendChild(document.createElement("div")), (e) => e.remove());
    const element = append();
    const card = append();
    const popup = append();
    popup.setAttribute(SELECTION_ACTION_PART_ATTRIBUTE, "");
    const option = popup.appendChild(document.createElement("div"));
    const outside = append();
    const onDismiss = vi.fn();
    const actions = observeSelectionActions({
      element,
      getActionElement: () => card,
      onSelection: () => {},
      onDismiss,
    });
    stack.defer(() => actions.dispose());

    const press = (target: Element) =>
      target.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0 }),
      );
    press(option);
    expect(onDismiss).not.toHaveBeenCalled();
    press(outside);
    expect(onDismiss).toHaveBeenCalledWith("cancel");
  });
});
