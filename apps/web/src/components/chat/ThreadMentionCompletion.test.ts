import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { insertThreadMention, threadMentionAt } from "./ThreadMentionCompletion";

describe("threadMentionAt", () => {
  it("reads the query after @ and @@ at the caret", () => {
    expect(threadMentionAt("see @plan", 9)).toEqual({ query: "plan", rangeStart: 4, rangeEnd: 9 });
    expect(threadMentionAt("see @@plan", 10)).toEqual({
      query: "plan",
      rangeStart: 4,
      rangeEnd: 10,
    });
    expect(threadMentionAt("see @", 5)).toEqual({ query: "", rangeStart: 4, rangeEnd: 5 });
    expect(threadMentionAt("no mention", 10)).toBeNull();
  });
});

describe("insertThreadMention", () => {
  const item = {
    thread: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("t1") },
    label: "Release plan",
  };

  it("replaces the mention with a thread link and leaves the caret after it", () => {
    const next = insertThreadMention("see @rel", { rangeStart: 4, rangeEnd: 8 }, item);
    expect(next.text).toBe("see [Release plan](t3-thread://v2/env/t1) ");
    expect(next.cursor).toBe(next.text.length);
  });

  it("reuses a following space", () => {
    const next = insertThreadMention("see @rel now", { rangeStart: 4, rangeEnd: 8 }, item);
    expect(next.text).toBe("see [Release plan](t3-thread://v2/env/t1) now");
    expect(next.text.slice(next.cursor)).toBe("now");
  });
});
