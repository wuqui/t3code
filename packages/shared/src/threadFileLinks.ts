import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const THREAD_FILE_LINK_PROTOCOL = "t3-file";
const PREFIX = `${THREAD_FILE_LINK_PROTOCOL}://v1/`;

/**
 * A file on a named machine, optionally from the thread that made it:
 * `t3-file://v1/<environmentId>/<absolute path>?thread=<threadId>`. A plain path names a file on
 * the message's own machine, which another machine's thread cannot open.
 */
export interface ThreadFileLink {
  readonly environmentId: EnvironmentId;
  /** Absolute: POSIX paths drop their leading `/` in the link, drive paths keep their letter. */
  readonly path: string;
  readonly threadId: ThreadId | null;
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeThreadId = Schema.decodeUnknownOption(ThreadId);

function decodePath(written: string): string {
  try {
    return decodeURIComponent(written);
  } catch {
    return written;
  }
}

export function parseThreadFileLinkHref(href: string): ThreadFileLink | null {
  if (!href.startsWith(PREFIX)) return null;
  const rest = href.slice(PREFIX.length);
  const queryStart = rest.indexOf("?");
  const location = queryStart < 0 ? rest : rest.slice(0, queryStart);
  const slash = location.indexOf("/");
  if (slash <= 0) return null;
  const environmentId = Option.getOrNull(decodeEnvironmentId(location.slice(0, slash)));
  const written = decodePath(location.slice(slash + 1));
  if (environmentId === null || written.trim() === "") return null;
  const path = /^[A-Za-z]:[\\/]/.test(written) ? written : `/${written.replace(/^\/+/, "")}`;
  const thread =
    queryStart < 0 ? null : new URLSearchParams(rest.slice(queryStart + 1)).get("thread");
  const threadId = thread ? Option.getOrNull(decodeThreadId(thread)) : null;
  return { environmentId, path, threadId };
}
