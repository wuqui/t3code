import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ShieldQuestionIcon } from "lucide-react";
import { memo } from "react";

import { useThreadRouteRef } from "../../hooks/useThreadRouteTarget";
import { threadApprovalsInboxAtom } from "../../state/threads";
import { ThreadApprovalCard } from "../chat/ChildThreadApprovals";
import { openThreadQuickReply } from "../chat/threadQuickReplyState";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

/**
 * Approvals other threads wait for, on every environment, answered without opening them. The
 * answer goes through the same client request as the thread's own card.
 */
export const SidebarApprovalInbox = memo(function SidebarApprovalInbox() {
  const gt = useGT();
  const navigate = useNavigate();
  const route = useThreadRouteRef();
  const openKey = route === null ? null : threadKey(route);
  // The open thread shows its own card.
  const approvals = useAtomValue(threadApprovalsInboxAtom).filter(
    (entry) => threadKey(entry.thread) !== openKey,
  );
  if (approvals.length === 0) return null;
  const only = approvals.length === 1 ? approvals[0]! : null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="warning-outline"
            size="compact"
            className="w-full shrink-0 justify-start"
          />
        }
      >
        <ShieldQuestionIcon />
        <span className="min-w-0 truncate">
          {only === null
            ? gt("{count} approvals waiting", { count: approvals.length })
            : gt("Approval waiting: {title}", { title: only.title })}
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="start" padding="compact" width="lg">
        <div className="flex max-h-[min(36rem,70vh)] flex-col gap-3 overflow-auto">
          {approvals.map((entry) => (
            <div
              key={JSON.stringify([
                entry.thread.environmentId,
                entry.thread.threadId,
                entry.approval.requestId,
              ])}
              className="flex flex-col gap-1"
            >
              <ThreadApprovalCard
                entry={entry}
                onOpenThread={(threadId) =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: { environmentId: entry.thread.environmentId, threadId },
                  })
                }
              />
              <div className="flex gap-3">
                <InlineButton tone="muted" onClick={() => openThreadQuickReply(entry.thread)}>
                  {gt("Reply…")}
                </InlineButton>
                <InlineButton
                  tone="muted"
                  onClick={() =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: {
                        environmentId: entry.thread.environmentId,
                        threadId: entry.thread.threadId,
                      },
                    })
                  }
                >
                  {gt("Open thread")}
                </InlineButton>
              </div>
            </div>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
});
