import "~/index.css";

import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; importing it here
// keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer, as in ChatView.browser.test.tsx; this file loads the app CSS
// that one leaves out, so the timeline scrolls inside a window-sized layout.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- fork-only test; swaps only the socket for the fake environment
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const LONG_PARAGRAPH =
  "The sidebar width changes how every paragraph wraps, so each row's height changes with it. " +
  "A reader halfway up the history should still see the same message once the layout settles. ";

/** A long thread whose answers wrap differently at each width; `running` leaves its last turn streaming. */
function longThread(name: string, running = false) {
  const thread = threadWithHistory(name, 30);
  const last = thread.items.length - 1;
  return {
    ...thread,
    runs: running
      ? thread.runs.map((run, index) =>
          index === thread.runs.length - 1
            ? { ...run, status: "running" as const, completedAt: null }
            : run,
        )
      : thread.runs,
    items: thread.items.map((item, index) =>
      item.type === "assistant_message"
        ? {
            ...item,
            text: `${item.text}\n\n${LONG_PARAGRAPH.repeat(4)}\n\n${LONG_PARAGRAPH.repeat(3)}`,
            ...(running && index === last
              ? { streaming: true, status: "running" as const, completedAt: null }
              : {}),
          }
        : item,
    ),
  };
}

function scrollNode() {
  let node = document.querySelector<HTMLElement>("[data-timeline-row-id]");
  while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
  return node!;
}

/** The row under a line a little below the viewport's top, where the reader's eye is. */
function firstVisibleRow() {
  const node = scrollNode();
  const line = node.getBoundingClientRect().top + 80;
  for (const row of node.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
    const box = row.getBoundingClientRect();
    if (box.top <= line && box.bottom > line) return row.dataset.timelineRowId;
  }
  return undefined;
}

function atEnd() {
  const node = scrollNode();
  return node.scrollHeight - node.clientHeight - node.scrollTop < 4;
}

async function openThread(name: string, running = false) {
  const thread = longThread(name, running);
  const environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1900, 1000);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 29 for ${name}.`)).toBeVisible();
  await vi.waitFor(() => expect(atEnd()).toBe(true));
  return {
    ref: scopeThreadRef(ENVIRONMENT_ID, thread.id),
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

/** Scrolls the reader up into the history, as a wheel gesture does. */
async function scrollIntoHistory() {
  await act(async () => {
    const node = scrollNode();
    node.dispatchEvent(new WheelEvent("wheel", { deltaY: -4000, bubbles: true }));
    node.scrollTop -= 4000;
  });
  await vi.waitFor(() => expect(atEnd()).toBe(false));
  // The list renders the rows it scrolled to a moment later.
  return vi.waitFor(() => {
    const row = firstVisibleRow();
    expect(row).toBeDefined();
    return row;
  });
}

async function maximizeThenClose(ref: ReturnType<typeof scopeThreadRef>) {
  const chatWidth = scrollNode().clientWidth;
  act(() => useRightPanelStore.getState().openFile(ref, "/tmp/project/notes.md"));
  await vi.waitFor(() => expect(scrollNode().clientWidth).toBeLessThan(chatWidth));
  act(() => useRightPanelStore.getState().setMaximized(ref, true));
  // Behind the maximized panel the chat keeps a readable layout instead of squeezing to nothing.
  await vi.waitFor(() =>
    expect(document.querySelector('[data-chat-column-maximized-away="true"]')).not.toBeNull(),
  );
  expect(scrollNode().clientWidth).toBeGreaterThan(400);
  act(() => useRightPanelStore.getState().close(ref));
  await vi.waitFor(() => expect(scrollNode().clientWidth).toBe(chatWidth));
}

it("opening and closing the right panel keeps the message the reader was looking at", async () => {
  await using thread = await openThread("thread-reading");
  const row = await scrollIntoHistory();
  const chatWidth = scrollNode().clientWidth;

  act(() => useRightPanelStore.getState().openFile(thread.ref, "/tmp/project/notes.md"));
  await vi.waitFor(() => expect(scrollNode().clientWidth).toBeLessThan(chatWidth));
  await vi.waitFor(() => expect(firstVisibleRow()).toBe(row));

  act(() => useRightPanelStore.getState().close(thread.ref));
  await vi.waitFor(() => expect(scrollNode().clientWidth).toBe(chatWidth));
  await vi.waitFor(() => expect(firstVisibleRow()).toBe(row));
  expect(atEnd()).toBe(false);
});

it("closing a maximized panel brings back the message the reader was looking at", async () => {
  for (const running of [false, true]) {
    await using thread = await openThread(`thread-maximized-${running}`, running);
    const row = await scrollIntoHistory();
    await maximizeThenClose(thread.ref);
    await vi.waitFor(() => expect(firstVisibleRow()).toBe(row));
    expect(atEnd()).toBe(false);
  }
});

it("closing a maximized panel keeps a reader who followed the end at the end", async () => {
  for (const running of [false, true]) {
    await using thread = await openThread(`thread-following-${running}`, running);
    await maximizeThenClose(thread.ref);
    await vi.waitFor(() => expect(atEnd()).toBe(true));
  }
});
