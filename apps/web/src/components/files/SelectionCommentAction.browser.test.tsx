import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SelectionCommentCard } from "./SelectionCommentAction";

describe("SelectionCommentCard", () => {
  it("comments on a selection outside the router, as the preview browser does", async () => {
    const onComment = vi.fn(() => true);
    await using _screen = await render(
      <SelectionCommentCard
        quote={{ text: "Projeckt" }}
        position={{ x: 20, y: 20 }}
        threadRef={{ environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") }}
        onComment={onComment}
        onDismiss={vi.fn()}
      />,
      { router: false },
    );

    await page.getByRole("button", { name: "Comment on the selected text" }).click();
    await page.getByRole("combobox", { name: "Comment on the selected text" }).fill("Typo");
    await page.getByRole("button", { name: "Add to composer" }).click();

    expect(onComment).toHaveBeenCalledWith({ text: "Projeckt" }, "Typo");
  });
});
