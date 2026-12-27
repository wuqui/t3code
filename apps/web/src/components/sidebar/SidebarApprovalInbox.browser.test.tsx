import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  approvals: [] as ReadonlyArray<ChildThreadApproval>,
  respond: vi.fn(),
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; replaces the live stores this component reads
vi.mock("../../hooks/useThreadRouteTarget", () => ({ useThreadRouteRef: () => null }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; replaces the live stores this component reads
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (() => true) as never,
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; replaces the live stores this component reads
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; replaces the live stores this component reads
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    threadApprovalsInboxAtom: Atom.make(() => state.approvals),
    threadEnvironment: { respondToApproval: {} },
  };
});

import { SidebarApprovalInbox } from "./SidebarApprovalInbox";

it("shows command with cwd, file path, MCP args, and reason in the bundled approvals popover", async () => {
  const env = EnvironmentId.make("env-1");
  state.approvals = [
    {
      thread: { environmentId: env, threadId: ThreadId.make("t-cmd") },
      title: "Deploy thread",
      approval: {
        requestId: RuntimeRequestId.make("req-cmd"),
        requestKind: "command",
        detail: "git push origin main\ncwd /workspace/app",
        reason: "Runs outside sandbox",
        createdAt: "2026-12-08T08:00:00.000Z",
        responseCapability: "live",
      },
    },
    {
      thread: { environmentId: env, threadId: ThreadId.make("t-mcp") },
      title: "Mail thread",
      approval: {
        requestId: RuntimeRequestId.make("req-mcp"),
        requestKind: "permission",
        detail: "fastmail/draft_email",
        appName: "fastmail",
        reason: '{"to":"user@example.com"}',
        createdAt: "2026-12-08T08:01:00.000Z",
        responseCapability: "live",
      },
    },
    {
      thread: { environmentId: env, threadId: ThreadId.make("t-edit") },
      title: "Refactor thread",
      approval: {
        requestId: RuntimeRequestId.make("req-edit"),
        requestKind: "file-change",
        detail: "Edit: /workspace/app/src/index.ts",
        reason: "Path is outside allowed working directories",
        createdAt: "2026-12-08T08:02:00.000Z",
        responseCapability: "live",
      },
    },
  ];

  await using screen = await render(<SidebarApprovalInbox />);
  await screen.getByRole("button", { name: "3 approvals waiting" }).click();

  await expect.element(page.getByText(/git push origin main/)).toBeVisible();
  await expect.element(page.getByText(/cwd \/workspace\/app/)).toBeVisible();
  await expect.element(page.getByText("Runs outside sandbox", { exact: true })).toBeVisible();

  await expect.element(page.getByText("fastmail/draft_email", { exact: true })).toBeVisible();
  await expect.element(page.getByText("fastmail", { exact: true })).toBeVisible();
  await expect.element(page.getByText('{"to":"user@example.com"}', { exact: true })).toBeVisible();

  await expect
    .element(page.getByText("Edit: /workspace/app/src/index.ts", { exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByText("Path is outside allowed working directories", { exact: true }))
    .toBeVisible();
});
