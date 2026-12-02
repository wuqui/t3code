import { describe, expect, it } from "vite-plus/test";

import { parseThreadFileLinkHref } from "./threadFileLinks.ts";

describe("parseThreadFileLinkHref", () => {
  it("reads the machine, the absolute path and the source thread", () => {
    expect(
      parseThreadFileLinkHref(
        "t3-file://v1/env-qmb/Users/me/reports/Jour%20fixe%20&%20plan.html?thread=thread-1",
      ),
    ).toEqual({
      environmentId: "env-qmb",
      path: "/Users/me/reports/Jour fixe & plan.html",
      threadId: "thread-1",
    });
  });

  it("keeps written spaces, drive letters and a missing thread", () => {
    expect(parseThreadFileLinkHref("t3-file://v1/env/Users/me/a b.md")).toEqual({
      environmentId: "env",
      path: "/Users/me/a b.md",
      threadId: null,
    });
    expect(parseThreadFileLinkHref("t3-file://v1/env/C:/work/a.md")?.path).toBe("C:/work/a.md");
    expect(parseThreadFileLinkHref("t3-file://v1/env/tmp/100%.md")?.path).toBe("/tmp/100%.md");
  });

  it("rejects links without a machine or a path", () => {
    expect(parseThreadFileLinkHref("t3-file://v1/env")).toBeNull();
    expect(parseThreadFileLinkHref("t3-file://v1//Users/me/a.md")).toBeNull();
    expect(parseThreadFileLinkHref("t3-file://v1/env/")).toBeNull();
    expect(parseThreadFileLinkHref("file:///Users/me/a.md")).toBeNull();
  });
});
