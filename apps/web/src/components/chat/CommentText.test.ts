import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { splitCommentThreadLinks } from "./CommentText";

describe("splitCommentThreadLinks", () => {
  it("splits a comment around its thread links", () => {
    expect(
      splitCommentThreadLinks("Ok, gib's an [bot-tools](t3-thread://v2/env/t1) weiter."),
    ).toEqual([
      { key: 0, kind: "text", text: "Ok, gib's an " },
      {
        key: 13,
        kind: "thread",
        link: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("t1") },
        label: "bot-tools",
      },
      { key: 16, kind: "text", text: " weiter." },
    ]);
  });

  it("keeps a comment without links as one text segment", () => {
    expect(splitCommentThreadLinks("plain [link](https://example.com)")).toEqual([
      { key: 0, kind: "text", text: "plain [link](https://example.com)" },
    ]);
    expect(splitCommentThreadLinks("")).toEqual([]);
  });

  it("shows images pasted into a comment as chips beside its thread links", () => {
    expect(
      splitCommentThreadLinks(
        "Hier ![shot.png](t3-context://v1/image/image_a) wie in [bot](t3-thread://v2/env/t1)",
      ),
    ).toEqual([
      { key: 0, kind: "text", text: "Hier " },
      { key: 5, kind: "image", label: "shot.png" },
      { key: 47, kind: "text", text: " wie in " },
      {
        key: 55,
        kind: "thread",
        link: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("t1") },
        label: "bot",
      },
    ]);
  });
});
