import {
  CommandId,
  type EnvironmentId,
  MessageId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2RunStatus,
} from "@t3tools/contracts/orchestrationV2";
import type {
  OrchestratorMcpThreadReadInput,
  OrchestratorMcpThreadWaitResult,
} from "@t3tools/contracts/orchestratorMcp";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { runOutcome } from "../orchestration-v2/RestartBackgroundNote.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import { loadCaller } from "./threadAccess.ts";

/** How long a sent turn may wait on an open approval or question before the sender hears of it. */
export const SEND_NOTICE_STALL_MS = 2 * 60 * 1000;
/** One probe waits at most this long, so a stall shows within a slice of the threshold. */
export const SEND_NOTICE_SLICE_MS = 15 * 1000;
/** A watch gives up after a day, as a launch's notice does. */
export const SEND_NOTICE_MAX_WAIT_MS = 24 * 60 * 60 * 1000;
/** A probe that answers at once (a remote that cuts a wait short) still leaves this gap. */
const SEND_NOTICE_MIN_GAP_MS = 1000;

/** A look at the sent run, or a notice to the sender, that could not be made. */
export class SendNoticeError extends Schema.TaggedError<SendNoticeError>()("SendNoticeError", {
  cause: Schema.Defect(),
}) {}
const noticeError = (cause: unknown) => new SendNoticeError({ cause });

/** One look at the sent run: its outcome once it ended, or how many cards it waits on. */
export type SentRunProbe =
  | {
      readonly _tag: "ended";
      readonly status: OrchestrationV2RunStatus;
      readonly resultRunId?: RunId | undefined;
    }
  | { readonly _tag: "running"; readonly pendingRequests: number };

/** What the sender is told: once at most about a stall, then once about the end. */
export type SentRunEvent =
  | { readonly _tag: "stalled"; readonly pendingRequests: number }
  | Extract<SentRunProbe, { _tag: "ended" }>;

/**
 * Watches one sent run until it ends. `probe` waits up to a slice; cards open for `stallAfterMs`
 * across probes are reported once per run, the end once. Returns why the watch stopped.
 */
export const watchSentRun = Effect.fn("mcp.watchSentRun")(function* <E, R, E2, R2>(input: {
  readonly probe: Effect.Effect<SentRunProbe, E, R>;
  readonly notify: (event: SentRunEvent) => Effect.Effect<void, E2, R2>;
  readonly stallAfterMs?: number;
  readonly maxWaitMs?: number;
}) {
  const stallAfterMs = input.stallAfterMs ?? SEND_NOTICE_STALL_MS;
  const maxWaitMs = input.maxWaitMs ?? SEND_NOTICE_MAX_WAIT_MS;
  const startedAt = yield* Clock.currentTimeMillis;
  let pendingSince: number | undefined;
  let stallReported = false;
  while (true) {
    const probeStartedAt = yield* Clock.currentTimeMillis;
    if (probeStartedAt - startedAt >= maxWaitMs) return "timed_out" as const;
    const probed = yield* input.probe;
    if (probed._tag === "ended") {
      yield* input.notify(probed);
      return "ended" as const;
    }
    const now = yield* Clock.currentTimeMillis;
    if (probed.pendingRequests > 0) {
      pendingSince ??= now;
      if (!stallReported && now - pendingSince >= stallAfterMs) {
        stallReported = true;
        yield* input.notify({ _tag: "stalled", pendingRequests: probed.pendingRequests });
      }
    } else {
      pendingSince = undefined;
    }
    if (now - probeStartedAt < SEND_NOTICE_MIN_GAP_MS) {
      yield* Effect.sleep(SEND_NOTICE_MIN_GAP_MS - (now - probeStartedAt));
    }
  }
});

/** A local wait slice, read as a probe. A settled wait with no run lost the run. */
export function probeFromLocalWait(
  result: {
    readonly run: OrchestrationV2Run | null;
    readonly timedOut: boolean;
    readonly resultRun?: OrchestrationV2Run;
  },
  cardOpen: boolean,
): SentRunProbe {
  if (result.timedOut) return { _tag: "running", pendingRequests: cardOpen ? 1 : 0 };
  const run = result.resultRun ?? result.run;
  return run === null
    ? { _tag: "ended", status: "cancelled" }
    : { _tag: "ended", status: runOutcome(run), resultRunId: run.id };
}

/** A linked environment's wait slice, read as a probe; "idle" there is a run gone. */
export function probeFromRemoteWait(
  result: Pick<OrchestratorMcpThreadWaitResult, "status" | "timedOut" | "resultRun" | "runId">,
  pendingRequests: number,
): SentRunProbe {
  if (result.timedOut) return { _tag: "running", pendingRequests };
  const status = result.resultRun?.status ?? result.status;
  const resultRunId = result.resultRun?.runId ?? result.runId;
  return {
    _tag: "ended",
    status: status === "idle" ? "cancelled" : status,
    ...(resultRunId === null ? {} : { resultRunId }),
  };
}

/** An activity read of one short item: it reads no message, so no task result counts delivered. */
export const remotePendingRead = (threadId: ThreadId) =>
  ({
    threadId,
    view: "activity",
    limit: 1,
    runLimit: 1,
    maxCharsPerItem: 1,
  }) satisfies OrchestratorMcpThreadReadInput;

/** The message and notification one event queues to the sender. Stable ids replay a repeat. */
export function sendNoticeMessage(
  sent: {
    readonly callerId: ThreadId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly link: string | undefined;
  },
  event: SentRunEvent,
  environmentId?: EnvironmentId,
  excerpt?: string,
) {
  const key = JSON.stringify([sent.callerId, environmentId ?? null, sent.threadId, sent.runId]);
  const where = environmentId === undefined ? "" : ` environmentId ${environmentId}`;
  const name = sent.link ?? sent.threadId;
  const read = `t3_thread_read threadId ${sent.threadId}${where}`;
  if (event._tag === "stalled") {
    const cards =
      event.pendingRequests === 1 ? "an open card" : `${event.pendingRequests} open cards`;
    return {
      commandId: CommandId.make(`server:send-stall:${key}`),
      messageId: MessageId.make(`message:send-stall:${key}`),
      text: `The thread you messaged, ${name}, has waited over ${Math.round(
        SEND_NOTICE_STALL_MS / 60_000,
      )} minutes on ${cards} (approval or question). Someone must answer it there. Read it with ${read}.`,
      notification: {
        source: { kind: "system" as const },
        outcome: "updated" as const,
        summary: "Messaged thread waits on a card",
      },
    };
  }
  const { status } = event;
  const detail = excerpt?.replace(/\s+/gu, " ").trim();
  const short = detail ? Array.from(detail).slice(0, 320).join("") : undefined;
  const result = short === undefined ? "" : `\n\nExcerpt from the target thread: ${short}`;
  return {
    commandId: CommandId.make(`server:send-notice:${key}`),
    messageId: MessageId.make(`message:send-notice:${key}`),
    text:
      status === "completed"
        ? `The thread you messaged, ${name}, finished its turn: ${status}. Read it with ${read}.${result}`
        : `The thread you messaged, ${name}, ended its turn: ${status}. It did not finish normally; read its last items with ${read} before you rely on it.${result}`,
    notification: {
      source: { kind: "system" as const },
      outcome:
        status === "completed" || status === "failed"
          ? status
          : status === "cancelled" || status === "interrupted"
            ? ("cancelled" as const)
            : ("unknown" as const),
      summary: `Messaged thread ${status}`,
    },
  };
}

export type SendNoticeMessage = ReturnType<typeof sendNoticeMessage>;

/** What a watch needs from its environment, so it runs the same here, across a link and in tests. */
export interface SendNoticePorts {
  readonly probe: Effect.Effect<SentRunProbe, SendNoticeError>;
  /** False once the sender is archived or deleted: it is not woken then. */
  readonly senderAwake: Effect.Effect<boolean, SendNoticeError>;
  readonly deliver: (message: SendNoticeMessage) => Effect.Effect<void, SendNoticeError>;
  readonly excerpt?: (
    runId: RunId,
    status: OrchestrationV2RunStatus,
  ) => Effect.Effect<string | undefined, SendNoticeError>;
}

const PROBE_RETRY = { times: 3, schedule: Schedule.spaced("5 seconds") } as const;

/**
 * Watches the sent run through `ports` and delivers each event to the sender. With
 * `reportEnd: false` (a follow-up that became a task, whose completion already wakes the sender)
 * only a stall is delivered. A probe that keeps failing ends the watch.
 */
export const runSendNotice = Effect.fn("mcp.runSendNotice")(function* (
  sent: {
    readonly callerId: ThreadId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly link: string | undefined;
    readonly reportEnd: boolean;
  },
  ports: SendNoticePorts,
  environmentId?: EnvironmentId,
) {
  const notify = Effect.fn("mcp.runSendNotice.notify")(function* (event: SentRunEvent) {
    if (event._tag === "ended" && !sent.reportEnd) return;
    if (!(yield* ports.senderAwake)) return;
    const excerpt =
      event._tag === "ended" && event.resultRunId !== undefined && ports.excerpt !== undefined
        ? yield* ports
            .excerpt(event.resultRunId, event.status)
            .pipe(Effect.orElseSucceed(() => undefined))
        : undefined;
    yield* ports.deliver(sendNoticeMessage(sent, event, environmentId, excerpt));
  });
  return yield* watchSentRun({ probe: ports.probe.pipe(Effect.retry(PROBE_RETRY)), notify });
});

/**
 * Starts the detached watch behind `t3_thread_send` with `notifyOnCompletion`. Best effort: a
 * restart or a lost link drops it.
 */
export const notifyWhenSendEnds = Effect.fn("mcp.notifyWhenSendEnds")(
  function* (
    sent: {
      readonly callerId: ThreadId;
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly link: string | undefined;
      readonly reportEnd: boolean;
    },
    environmentId?: EnvironmentId,
  ) {
    const { scope, threads } = yield* loadCaller();
    const wait = {
      threadId: sent.threadId,
      runId: sent.runId,
      timeoutMs: SEND_NOTICE_SLICE_MS,
    } as const;
    let probe: Effect.Effect<SentRunProbe, SendNoticeError>;
    let excerpt: NonNullable<SendNoticePorts["excerpt"]>;
    if (environmentId === undefined) {
      const shell = yield* threads.getThreadShell(sent.threadId);
      if (shell === null || shell.deletedAt !== null) return;
      const projectId = shell.projectId;
      probe = Effect.gen(function* () {
        const result = yield* threads.waitForThread({ ...wait, projectId });
        const current = result.timedOut ? yield* threads.getThreadShell(sent.threadId) : null;
        return probeFromLocalWait(
          result,
          current?.pendingRuntimeRequest != null && current.activeRunId === result.run?.id,
        );
      }).pipe(Effect.mapError(noticeError));
      excerpt = (runId, status) =>
        threads
          .getThreadRecords(sent.threadId, ["messages", "turnItems"], {
            messageRoles: ["assistant"],
            messageRunIds: [runId],
            turnItemTypes: ["error", "run_interrupt_result"],
            turnItemRunIds: [runId],
          })
          .pipe(
            Effect.map(({ messages, turnItems }) => {
              const failure = status === "completed" ? undefined : turnItems.at(-1);
              if (failure?.type === "error") return failure.failure.message;
              if (failure?.type === "run_interrupt_result") return failure.message;
              return messages.at(-1)?.text;
            }),
            Effect.mapError(noticeError),
          );
    } else {
      const forwarding = yield* Effect.serviceOption(PeerForwarding.PeerForwarding);
      if (Option.isNone(forwarding)) return;
      const peer = forwarding.value;
      probe = Effect.gen(function* () {
        const result = yield* peer.waitForThread(scope, environmentId, wait);
        const pending =
          result.timedOut && result.runId !== null
            ? (yield* peer.readThread(scope, environmentId, remotePendingRead(sent.threadId)))
                .thread
            : undefined;
        return probeFromRemoteWait(
          result,
          pending && pending.activeRunId === result.runId ? pending.pendingRequestCount : 0,
        );
      }).pipe(Effect.mapError(noticeError));
      excerpt = (runId, status) =>
        peer
          .readThread(scope, environmentId, {
            ...remotePendingRead(sent.threadId),
            limit: 30,
            maxCharsPerItem: 320,
          })
          .pipe(
            Effect.map(({ items }) => {
              const own = items.filter((item) => item.runId === runId);
              const failure =
                status === "completed"
                  ? undefined
                  : own.findLast(
                      (item) => item.type === "error" || item.type === "run_interrupt_result",
                    );
              return (
                (failure ?? own.findLast((item) => item.type === "assistant_message"))?.text ??
                undefined
              );
            }),
            Effect.mapError(noticeError),
          );
    }
    yield* runSendNotice(
      sent,
      {
        probe,
        excerpt,
        // A deleted or archived sender is not woken.
        senderAwake: threads.getThreadShell(sent.callerId).pipe(
          Effect.map(
            (caller) => caller !== null && caller.deletedAt === null && caller.archivedAt === null,
          ),
          Effect.mapError(noticeError),
        ),
        deliver: (message) =>
          threads
            .dispatch({
              type: "message.dispatch",
              commandId: message.commandId,
              threadId: sent.callerId,
              messageId: message.messageId,
              text: message.text,
              notification: message.notification,
              attachments: [],
              dispatchMode: { type: "queue_after_active" },
              createdBy: "agent",
              creationSource: "server",
            })
            .pipe(Effect.asVoid, Effect.mapError(noticeError)),
      },
      environmentId,
    );
  },
  (effect) => effect.pipe(Effect.ignoreCause({ log: true }), Effect.forkDetach, Effect.asVoid),
);
