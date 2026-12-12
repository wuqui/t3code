import "~/index.css";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";

const startTurn = vi.fn(async (_input: unknown) => ({
  _tag: "Success" as const,
  value: undefined,
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; replaces the live stores this component reads
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => startTurn,
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; replaces the live stores this component reads
vi.mock("~/state/entities", () => ({
  useThreadShell: () => ({
    title: "fnz",
    runtimeMode: "auto",
    interactionMode: "default",
  }),
}));

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";

import { ThreadQuickReplyDialogHost } from "./ThreadQuickReply";
import { openThreadQuickReply, threadQuickReplyAtom } from "./threadQuickReplyState";

it("sends the reply as the person's own message, queued behind the thread's turn", async () => {
  const thread = { environmentId: EnvironmentId.make("qmb"), threadId: ThreadId.make("fnz") };
  await using screen = await render(
    <AppAtomRegistryProvider>
      <ThreadQuickReplyDialogHost />
    </AppAtomRegistryProvider>,
  );
  await act(() => openThreadQuickReply(thread));
  await screen.getByRole("textbox", { name: "Reply" }).fill("  Go QCS  ");
  await act(() =>
    (screen.getByRole("button", { name: "Send" }).element() as HTMLButtonElement).click(),
  );
  expect(startTurn).toHaveBeenCalledTimes(1);
  expect(startTurn.mock.calls[0]![0]).toMatchObject({
    environmentId: "qmb",
    input: {
      threadId: "fnz",
      message: { role: "user", text: "Go QCS", attachments: [] },
      runtimeMode: "auto",
      interactionMode: "default",
      dispatchMode: "queue",
    },
  });
  // A sent reply closes the dialog.
  expect(appAtomRegistry.get(threadQuickReplyAtom)).toBeNull();
});
