import { describe, expect, it } from "@effect/vitest";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { accountFingerprint, parseAntigravityUsageLimits } from "./antigravityUsageLimits.ts";

const checkedAt = "2026-11-30T07:00:00.000Z";
// `agy -p /usage --output-format json`, trimmed to the fields T3 reads plus some it ignores.
const output = JSON.stringify({
  status: "SUCCESS",
  response: "Gemini Models\tWeekly Limit Remaining\t47%\t2026-12-03T09:19:05Z\n",
  command: {
    name: "usage",
    data: {
      description: "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.47,
              reset_time: "2026-12-03T09:19:05Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.65,
              reset_time: "2026-11-30T09:46:00Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              window: "weekly",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
            { id: "3p-monthly", window: "monthly", remaining_fraction: 0.5 },
          ],
        },
      ],
    },
  },
});

describe("parseAntigravityUsageLimits", () => {
  it("reads each group's weekly and five-hour limits as windows", () => {
    const limits = parseAntigravityUsageLimits(output, checkedAt);
    expect(limits?.checkedAt).toBe(checkedAt);
    expect(limits?.windows.map(({ usedPercent: _used, ...window }) => window)).toEqual([
      {
        id: "gemini-weekly",
        kind: "weekly",
        label: "Weekly · Gemini",
        resetsAt: "2026-12-03T09:19:05.000Z",
        windowDurationMins: 10080,
      },
      {
        id: "gemini-5h",
        kind: "session",
        label: "Session · Gemini",
        resetsAt: "2026-11-30T09:46:00.000Z",
        windowDurationMins: 300,
      },
      // Unused: the epoch is no reset. An unknown window is left out.
      {
        id: "3p-weekly",
        kind: "weekly",
        label: "Weekly · Claude and GPT",
        windowDurationMins: 10080,
      },
    ]);
    expect(limits?.windows.map((window) => Math.round(window.usedPercent))).toEqual([53, 35, 0]);
  });

  it("reads nothing from output that is not the usage command", () => {
    expect(parseAntigravityUsageLimits("not json", checkedAt)).toBeUndefined();
    expect(
      parseAntigravityUsageLimits(JSON.stringify({ command: { name: "help" } }), checkedAt),
    ).toBeUndefined();
    expect(
      parseAntigravityUsageLimits(
        JSON.stringify({ command: { name: "usage", data: { groups: [] } } }),
        checkedAt,
      ),
    ).toBeUndefined();
  });
});

describe("accountFingerprint", () => {
  it.effect("names one account the same on every machine, and nothing for an empty file", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      const write = (name: string, text: string) =>
        fileSystem
          .writeFileString(path.join(directory, name), text)
          .pipe(Effect.as(path.join(directory, name)));
      const anglmb = yield* accountFingerprint(yield* write("a", "project-1\n"));
      const qmb = yield* accountFingerprint(yield* write("b", "project-1"));
      const other = yield* accountFingerprint(yield* write("c", "project-2"));
      expect(anglmb).toBe(qmb);
      expect(anglmb).toMatch(/^[0-9a-f]{64}$/);
      expect(other).not.toBe(anglmb);
      expect(yield* accountFingerprint(yield* write("d", "  \n"))).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
