import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";

/** The thread a quick reply goes to, when its dialog is open. */
export const threadQuickReplyAtom = Atom.make<ScopedThreadRef | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-quick-reply:target"),
);

export function openThreadQuickReply(threadRef: ScopedThreadRef): void {
  appAtomRegistry.set(threadQuickReplyAtom, threadRef);
}
