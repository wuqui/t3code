import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { newMessageId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { threadQuickReplyAtom } from "./threadQuickReplyState";

export function ThreadQuickReplyDialogHost() {
  const threadRef = useAtomValue(threadQuickReplyAtom);
  if (threadRef === null) return null;
  return (
    <ThreadQuickReplyDialog
      key={`${threadRef.environmentId}:${threadRef.threadId}`}
      threadRef={threadRef}
      onClose={() => appAtomRegistry.set(threadQuickReplyAtom, null)}
    />
  );
}

/**
 * A short message to another thread without opening it. It is the person's own message, sent
 * like the composer sends one, and waits behind a running turn instead of steering it.
 */
function ThreadQuickReplyDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const thread = useThreadShell(threadRef);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSend = thread !== null && text.trim().length > 0 && !sending;

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    const result = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        message: { messageId: newMessageId(), role: "user", text: text.trim(), attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
      },
    });
    setSending(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Failed to send the reply."));
      return;
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sending) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>
              Reply to <Var>{thread?.title ?? ""}</Var>
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>Sent as your message. It waits until the thread's current turn ends.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Textarea
            autoFocus
            value={text}
            aria-label={gt("Reply")}
            placeholder={gt("Your reply")}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }}
          />
          {error !== null ? (
            <p role="alert" className="mt-2 text-destructive text-sm">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={sending}>
            {gt("Cancel")}
          </Button>
          <Button onClick={() => void send()} disabled={!canSend}>
            {gt("Send", { $context: "verb, sends the reply" })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
