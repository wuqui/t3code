import { EnvironmentId, ThreadId } from "@t3tools/contracts";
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
});
