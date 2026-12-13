import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2RunStatus,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import {
  probeFromLocalWait,
  probeFromRemoteWait,
  remotePendingRead,
  runSendNotice,
  SEND_NOTICE_SLICE_MS,
  SEND_NOTICE_STALL_MS,
  SendNoticeError,
  type SendNoticeMessage,
  type SentRunEvent,
  type SentRunProbe,
  sendNoticeMessage,
  watchSentRun,
} from "./sendNotice.ts";

const targetId = ThreadId.make("thread:send-notice-target");
const callerId = ThreadId.make("thread:send-notice-caller");
const runId = RunId.make("run:send-notice");
const peerId = EnvironmentId.make("environment:send-notice-peer");

const running = (pendingRequests = 0): SentRunProbe => ({ _tag: "running", pendingRequests });
const ended = (status: OrchestrationV2RunStatus): SentRunProbe => ({ _tag: "ended", status });
const slicesFor = (ms: number) => Math.ceil(ms / SEND_NOTICE_SLICE_MS);
const openFor = (slices: number) => Array.from({ length: slices }, () => running(1));

/** Each look at a running run takes one slice, as a timed-out wait does. */
const scripted = (looks: ReadonlyArray<SentRunProbe>) => {
  let index = 0;
  return Effect.gen(function* () {
    const look = looks[Math.min(index, looks.length - 1)]!;
    index += 1;
    if (look._tag === "running") yield* Effect.sleep(SEND_NOTICE_SLICE_MS);
    return look;
  });
};

const watch = (looks: ReadonlyArray<SentRunProbe>, maxWaitMs?: number) =>
  Effect.gen(function* () {
    const events: Array<SentRunEvent> = [];
    const fiber = yield* watchSentRun({
      probe: scripted(looks),
      notify: (event) => Effect.sync(() => void events.push(event)),
      ...(maxWaitMs === undefined ? {} : { maxWaitMs }),
    }).pipe(Effect.forkChild);
    yield* TestClock.adjust("2 days");
    const reason = yield* Fiber.join(fiber);
    return { reason, events };
  });

describe("watchSentRun", () => {
  it.effect("reports a normal end once and no stall", () =>
    Effect.gen(function* () {
      const { reason, events } = yield* watch([running(), running(), ended("completed")]);
      expect(reason).toBe("ended");
      expect(events).toEqual([{ _tag: "ended", status: "completed" }]);
    }),
  );

  it.effect.each(["failed", "interrupted", "cancelled"] as const)(
    "reports a %s end with its status",
    (status) =>
      Effect.gen(function* () {
        const { events } = yield* watch([running(), ended(status)]);
        expect(events).toEqual([{ _tag: "ended", status }]);
      }),
  );

  it.effect("reports a card left open past the threshold exactly once, then the end", () =>
    Effect.gen(function* () {
      const open = openFor(slicesFor(SEND_NOTICE_STALL_MS) * 3);
      const { events } = yield* watch([running(), ...open, running(), ...open, ended("completed")]);
      expect(events).toEqual([
        { _tag: "stalled", pendingRequests: 1 },
        { _tag: "ended", status: "completed" },
      ]);
    }),
  );

  it.effect("stays quiet about a card answered before the threshold", () =>
    Effect.gen(function* () {
      const brief = openFor(slicesFor(SEND_NOTICE_STALL_MS) - 2);
      const { events } = yield* watch([...brief, running(0), ...brief, ended("completed")]);
      expect(events).toEqual([{ _tag: "ended", status: "completed" }]);
    }),
  );

  it.effect("gives up quietly after its longest wait", () =>
    Effect.gen(function* () {
      const { reason, events } = yield* watch([running()], 10 * SEND_NOTICE_SLICE_MS);
      expect(reason).toBe("timed_out");
      expect(events).toEqual([]);
    }),
  );
});

describe("probes", () => {
  const run = (status: OrchestrationV2RunStatus, cut = false) =>
    ({
      id: runId,
      status,
      ...(cut ? { restartCancelledBackgroundWork: [{ awaited: true }] } : {}),
    }) as unknown as OrchestrationV2Run;

  it("reads a local wait: a timed-out slice and its open card, or the run's outcome", () => {
    expect(probeFromLocalWait({ run: run("waiting"), timedOut: true }, true)).toEqual(running(1));
    expect(probeFromLocalWait({ run: run("running"), timedOut: true }, false)).toEqual(running(0));
    expect(probeFromLocalWait({ run: run("failed"), timedOut: false }, false)).toEqual({
      ...ended("failed"),
      resultRunId: runId,
    });
    // The answering run wins over the run sent to, and a lost run did not finish normally.
    expect(
      probeFromLocalWait(
        { run: run("completed"), resultRun: run("interrupted"), timedOut: false },
        false,
      ),
    ).toEqual({ ...ended("interrupted"), resultRunId: runId });
    expect(probeFromLocalWait({ run: null, timedOut: false }, false)).toEqual(ended("cancelled"));
  });

  it("reads a linked environment's wait, and only asks it for activity", () => {
    expect(probeFromRemoteWait({ status: "waiting", timedOut: true, runId }, 2)).toEqual(
      running(2),
    );
    expect(probeFromRemoteWait({ status: "completed", timedOut: false, runId }, 0)).toEqual({
      ...ended("completed"),
      resultRunId: runId,
    });
    expect(
      probeFromRemoteWait(
        {
          status: "completed",
          timedOut: false,
          runId: null,
          resultRun: { runId, status: "failed" },
        },
        0,
      ),
    ).toEqual({ ...ended("failed"), resultRunId: runId });
    expect(probeFromRemoteWait({ status: "idle", timedOut: false, runId: null }, 0)).toEqual(
      ended("cancelled"),
    );
    expect(remotePendingRead(targetId)).toEqual({
      threadId: targetId,
      view: "activity",
      limit: 1,
      runLimit: 1,
      maxCharsPerItem: 1,
    });
  });
});

describe("sendNoticeMessage", () => {
  const sent = { callerId, threadId: targetId, runId, link: "[Target](t3-thread://target)" };

  it("names the end, its outcome and how to read the thread, with ids a repeat replays", () => {
    const done = sendNoticeMessage(sent, { _tag: "ended", status: "completed" });
    expect(done.commandId).toBe(
      `server:send-notice:${JSON.stringify([callerId, null, targetId, runId])}`,
    );
    expect(done.messageId).toBe(
      `message:send-notice:${JSON.stringify([callerId, null, targetId, runId])}`,
    );
    expect(done.notification.outcome).toBe("completed");
    expect(done.text).toBe(
      `The thread you messaged, [Target](t3-thread://target), finished its turn: completed. Read it with t3_thread_read threadId ${targetId}.`,
    );
    expect(sendNoticeMessage(sent, { _tag: "ended", status: "completed" })).toEqual(done);
    expect(
      sendNoticeMessage(
        { ...sent, callerId: ThreadId.make("another-sender") },
        { _tag: "ended", status: "completed" },
      ).commandId,
    ).not.toBe(done.commandId);

    const failed = sendNoticeMessage(
      sent,
      { _tag: "ended", status: "failed" },
      peerId,
      "Provider\nerror",
    );
    expect(failed.commandId).toBe(
      `server:send-notice:${JSON.stringify([callerId, peerId, targetId, runId])}`,
    );
    expect(failed.notification.outcome).toBe("failed");
    expect(failed.text).toContain("ended its turn: failed. It did not finish normally");
    expect(failed.text).toContain(`t3_thread_read threadId ${targetId} environmentId ${peerId}`);
    expect(failed.text).toContain("Excerpt from the target thread: Provider error");
    expect(
      sendNoticeMessage(sent, { _tag: "ended", status: "interrupted" }).notification.outcome,
    ).toBe("cancelled");
  });

  it("names a stall apart from the end", () => {
    const stalled = sendNoticeMessage(sent, { _tag: "stalled", pendingRequests: 2 });
    expect(stalled.commandId).toBe(
      `server:send-stall:${JSON.stringify([callerId, null, targetId, runId])}`,
    );
    expect(stalled.notification.outcome).toBe("updated");
    expect(stalled.text).toContain("has waited over 2 minutes on 2 open cards");
    expect(sendNoticeMessage(sent, { _tag: "stalled", pendingRequests: 1 }).text).toContain(
      "on an open card (approval or question)",
    );
  });
});

describe("runSendNotice", () => {
  const notice = (input: {
    readonly looks: ReadonlyArray<SentRunProbe>;
    readonly reportEnd?: boolean;
    readonly senderAwake?: boolean;
    readonly failingProbe?: boolean;
    readonly environmentId?: EnvironmentId;
  }) =>
    Effect.gen(function* () {
      const delivered: Array<SendNoticeMessage> = [];
      let probes = 0;
      const fiber = yield* runSendNotice(
        {
          callerId,
          threadId: targetId,
          runId,
          link: undefined,
          reportEnd: input.reportEnd ?? true,
        },
        {
          probe:
            input.failingProbe === true
              ? Effect.suspend(() => {
                  probes += 1;
                  return Effect.fail(new SendNoticeError({ cause: "link lost" }));
                })
              : scripted(input.looks),
          senderAwake: Effect.succeed(input.senderAwake ?? true),
          deliver: (message) => Effect.sync(() => void delivered.push(message)),
        },
        input.environmentId,
      ).pipe(Effect.exit, Effect.forkChild);
      yield* TestClock.adjust("2 days");
      const exit = yield* Fiber.join(fiber);
      return { delivered, exit, probes };
    });

  it.effect("delivers a stall and then a failed end to the sender, once each", () =>
    Effect.gen(function* () {
      const { delivered } = yield* notice({
        looks: [...openFor(slicesFor(SEND_NOTICE_STALL_MS) + 2), ended("failed")],
      });
      expect(delivered.map((message) => message.commandId)).toEqual([
        `server:send-stall:${JSON.stringify([callerId, null, targetId, runId])}`,
        `server:send-notice:${JSON.stringify([callerId, null, targetId, runId])}`,
      ]);
      expect(delivered[1]!.text).toContain("ended its turn: failed");
    }),
  );

  it.effect("delivers an end across a link with the environment to read it in", () =>
    Effect.gen(function* () {
      const { delivered } = yield* notice({
        looks: [running(), ended("completed")],
        environmentId: peerId,
      });
      expect(delivered).toHaveLength(1);
      expect(delivered[0]!.text).toContain(`threadId ${targetId} environmentId ${peerId}`);
    }),
  );

  it.effect("delivers only the stall for a send that became a task", () =>
    Effect.gen(function* () {
      const { delivered } = yield* notice({
        looks: [...openFor(slicesFor(SEND_NOTICE_STALL_MS) + 2), ended("completed")],
        reportEnd: false,
      });
      expect(delivered.map((message) => message.notification.outcome)).toEqual(["updated"]);
    }),
  );

  it.effect("does not wake an archived or deleted sender", () =>
    Effect.gen(function* () {
      const { delivered } = yield* notice({
        looks: [...openFor(slicesFor(SEND_NOTICE_STALL_MS) + 2), ended("completed")],
        senderAwake: false,
      });
      expect(delivered).toEqual([]);
    }),
  );

  it.effect("stops after a few failed looks without delivering anything", () =>
    Effect.gen(function* () {
      const { delivered, exit, probes } = yield* notice({ looks: [], failingProbe: true });
      expect(exit._tag).toBe("Failure");
      expect(probes).toBe(4);
      expect(delivered).toEqual([]);
    }),
  );
});
