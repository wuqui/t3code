import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  providerProbeEnvironment,
  spawnAndCollect,
} from "@t3tools/provider-core/server/snapshotProbe";
import { makeUnavailableUsageLimits } from "@t3tools/provider-core/server/usageLimits";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";

const UsageBucket = Schema.Struct({
  id: Schema.String,
  window: Schema.String,
  remaining_fraction: Schema.Number,
  reset_time: Schema.optional(Schema.String),
});
const UsageOutput = Schema.Struct({
  command: Schema.Struct({
    name: Schema.Literal("usage"),
    data: Schema.Struct({
      groups: Schema.Array(
        Schema.Struct({ name: Schema.String, buckets: Schema.Array(UsageBucket) }),
      ),
    }),
  }),
});
const decodeUsageOutput = Schema.decodeUnknownOption(Schema.fromJsonString(UsageOutput));

const WINDOWS = {
  weekly: { kind: "weekly", label: "Weekly", minutes: 7 * 24 * 60 },
  "5h": { kind: "session", label: "Session", minutes: 5 * 60 },
} as const;

/** "Gemini Models" reads as "Gemini" beside a window's name. */
const groupLabel = (name: string) => name.replace(/\s+models$/i, "").trim() || name;

/**
 * Antigravity's `/usage` output as limit windows: per model group, a weekly and a five-hour limit.
 * A limit not used yet reports a reset at the epoch, which is no reset to show.
 */
export function parseAntigravityUsageLimits(
  output: string,
  checkedAt: string,
): ServerProviderUsageLimits | undefined {
  const parsed = Option.getOrUndefined(decodeUsageOutput(output.trim()));
  if (parsed === undefined) return undefined;
  const windows: ServerProviderUsageWindow[] = [];
  for (const group of parsed.command.data.groups) {
    for (const bucket of group.buckets) {
      const window = WINDOWS[bucket.window as keyof typeof WINDOWS];
      if (window === undefined || bucket.id.trim() === "") continue;
      const resetsAt = Option.getOrUndefined(
        DateTime.make(bucket.reset_time ?? "").pipe(
          Option.filter((time) => DateTime.toEpochMillis(time) > 0),
        ),
      );
      const usedPercent = Math.min(100, Math.max(0, (1 - bucket.remaining_fraction) * 100));
      windows.push({
        id: bucket.id.trim(),
        kind: window.kind,
        label: `${window.label} · ${groupLabel(group.name)}`,
        usedPercent,
        ...(resetsAt === undefined ? {} : { resetsAt: DateTime.formatIso(resetsAt) }),
        windowDurationMins: window.minutes,
      });
    }
  }
  return windows.length === 0 ? undefined : { checkedAt, windows };
}

/**
 * Names the CLI's Google account by a hash of its default Cloud project, which the CLI caches per
 * sign-in. Every machine signed in to the same account reads the same value, so their limits show
 * as one account instead of one per machine.
 */
export const accountFingerprint = Effect.fn("antigravityAccountFingerprint")(function* (
  projectIdPath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const projectId = (yield* fileSystem.readFileString(projectIdPath)).trim();
  if (projectId === "") return undefined;
  return yield* digest
    .digest(Digest.sha256, new TextEncoder().encode(`antigravity-project\0${projectId}`))
    .pipe(Effect.map(Hex.encode));
});

/**
 * Reads the limits with `agy -p /usage`, which answers without a model call. The print mode reads
 * the CLI's own Google sign-in, not a T3 profile's, so it shows that account's limits.
 */
export const readAntigravityUsageLimits = Effect.fn("readAntigravityUsageLimits")(
  function* (input: {
    readonly executablePath: string;
    readonly environment: NodeJS.ProcessEnv;
    readonly cwd: string;
    /** The CLI's cached default project, `~/.gemini/antigravity-cli/cache/default_project_id.txt`. */
    readonly projectIdPath: string;
  }) {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const unavailable = makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" });
    const result = yield* spawnAndCollect(
      input.executablePath,
      ChildProcess.make(
        input.executablePath,
        ["-p", "/usage", "--output-format", "json", "--print-timeout", "30s"],
        {
          cwd: input.cwd,
          env: providerProbeEnvironment(input.environment),
          extendEnv: false,
          shell: false,
        },
      ),
    ).pipe(Effect.timeoutOption("45 seconds"), Effect.option);
    const collected = Option.flatten(result);
    if (Option.isNone(collected) || collected.value.code !== 0) return unavailable;
    const limits = parseAntigravityUsageLimits(collected.value.stdout, checkedAt);
    if (limits === undefined) return unavailable;
    const fingerprint = yield* accountFingerprint(input.projectIdPath).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    return fingerprint === undefined ? limits : { ...limits, credentialFingerprint: fingerprint };
  },
);
