import {
  matchComposerThreadItems,
  type ComposerThreadItem,
} from "@t3tools/client-runtime/composerThreadItems";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import { msg, useGT, useMessages } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { useId, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";

import { detectComposerTrigger } from "~/composer-logic";
import { SELECTION_ACTION_PART_ATTRIBUTE } from "~/lib/selectionActions";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import { useLinkedEnvironments } from "~/state/peerLinks";
import { useThreadSearch } from "~/state/queries";
import { threadOpens } from "~/state/threadOpens";

import { Popover, PopoverPopup } from "../ui/popover";

/** The `@` mention being typed at `caret`, `@@` too; null when the caret is in no mention. */
export function threadMentionAt(
  text: string,
  caret: number,
): { readonly query: string; readonly rangeStart: number; readonly rangeEnd: number } | null {
  const trigger = detectComposerTrigger(text, caret);
  if (trigger?.kind !== "path") return null;
  return {
    query: trigger.query.startsWith("@") ? trigger.query.slice(1) : trigger.query,
    rangeStart: trigger.rangeStart,
    rangeEnd: trigger.rangeEnd,
  };
}

/** Replaces the mention with a link to the thread, and a space to keep typing after it. */
export function insertThreadMention(
  text: string,
  mention: { readonly rangeStart: number; readonly rangeEnd: number },
  item: Pick<ComposerThreadItem, "thread" | "label">,
): { readonly text: string; readonly cursor: number } {
  const link = formatThreadLink(item.thread, item.label);
  const after = text.slice(mention.rangeEnd);
  const replacement = after.startsWith(" ") ? link : `${link} `;
  return {
    text: text.slice(0, mention.rangeStart) + replacement + after,
    cursor: mention.rangeStart + replacement.length + (after.startsWith(" ") ? 1 : 0),
  };
}

/**
 * `@` completion of threads for a plain comment textarea: the picked thread goes in as a link.
 * Spread `textareaProps`, call `onKeyDown` first in the textarea's own key handler (true means it
 * handled the key), and render `popup`.
 */
export function useThreadMentionCompletion(input: {
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /**
   * The thread the comment is written in, left out of the suggestions. Passed in rather than read
   * from the route, because the preview browser renders outside the router.
   */
  readonly threadRef: ScopedThreadRef | null;
  /** The environment to search; defaults to the thread's. */
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly disabled?: boolean | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const listId = useId();
  const { threadRef } = input;
  const environmentId = input.environmentId ?? threadRef?.environmentId ?? null;
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const [now] = useState(() => Date.now());
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [highlight, setHighlight] = useState({ query: "", index: 0 });

  const mention =
    environmentId === null || caret === null || input.disabled
      ? null
      : threadMentionAt(input.value, caret);
  const open = mention !== null && mention.rangeStart !== dismissedAt;
  const shells = useVisibleThreadShells(open);
  // Mounts older settled threads matching the mention, which shells may leave out.
  useThreadSearch(
    open && environmentId !== null ? [environmentId, ...linkedEnvironments.keys()] : [],
    mention?.query ?? "",
    { titlesOnly: true },
  );
  const items =
    open && environmentId !== null
      ? matchComposerThreadItems(
          {
            shells,
            environmentId,
            linkedEnvironments,
            excludeThreadId: threadRef?.environmentId === environmentId ? threadRef.threadId : null,
            query: mention.query,
            now,
            threadOpens,
            recentWhenEmpty: true,
          },
          messages,
        )
      : [];
  const activeIndex =
    mention !== null && highlight.query === mention.query
      ? Math.min(highlight.index, Math.max(0, items.length - 1))
      : 0;
  const active = open ? items[activeIndex] : undefined;
  const optionId = (item: ComposerThreadItem) => `${listId}-${item.id}`;
  // Every entry is a thread, so only a machine or a side chat is worth saying.
  const plainThread = messages(msg({ context: "noun, search result type" })`Thread`);

  const syncCaret = (target: HTMLTextAreaElement) => {
    setCaret(target.selectionStart === target.selectionEnd ? target.selectionStart : null);
  };

  const select = (item: ComposerThreadItem) => {
    const element = input.textareaRef.current;
    if (mention === null || element === null) return;
    const next = insertThreadMention(input.value, mention, item);
    flushSync(() => input.onValueChange(next.text));
    element.setSelectionRange(next.cursor, next.cursor);
    setCaret(next.cursor);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // Some IMEs confirm a composition with an Enter that reports keyCode 229 but not isComposing.
    if (!open || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
    const handled = (() => {
      if (event.key === "Escape") {
        setDismissedAt(mention.rangeStart);
        return true;
      }
      if (items.length === 0) return false;
      const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && plain) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight({
          query: mention.query,
          index: (activeIndex + step + items.length) % items.length,
        });
        return true;
      }
      if ((event.key === "Enter" || event.key === "Tab") && plain && active) {
        select(active);
        return true;
      }
      return false;
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
    return handled;
  };

  const textareaProps = {
    role: "combobox" as const,
    "aria-autocomplete": "list" as const,
    "aria-expanded": open,
    "aria-controls": open && items.length > 0 ? listId : undefined,
    "aria-activedescendant": active ? optionId(active) : undefined,
    onSelect: (event: { currentTarget: HTMLTextAreaElement }) => syncCaret(event.currentTarget),
    onFocus: (event: { currentTarget: HTMLTextAreaElement }) => syncCaret(event.currentTarget),
    onBlur: () => setCaret(null),
    onInput: (event: { currentTarget: HTMLTextAreaElement }) => {
      syncCaret(event.currentTarget);
      setDismissedAt(null);
    },
  };

  const popup = (
    <Popover
      open={open}
      modal={false}
      onOpenChange={(next, details) => {
        if (next || details.event?.target === input.textareaRef.current) return;
        if (mention !== null) setDismissedAt(mention.rangeStart);
      }}
    >
      <PopoverPopup
        anchor={input.textareaRef}
        side="bottom"
        align="start"
        padding="compact"
        width="lg"
        initialFocus={false}
        finalFocus={false}
        {...{ [SELECTION_ACTION_PART_ATTRIBUTE]: "" }}
      >
        {items.length > 0 ? (
          <div id={listId} role="listbox" aria-label={gt`Link a thread`} className="-mx-1.5">
            {items.map((item, index) => (
              <div
                key={item.id}
                id={optionId(item)}
                role="option"
                aria-selected={index === activeIndex}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm",
                  index === activeIndex && "bg-accent text-accent-foreground",
                )}
                onMouseMove={() => {
                  if (index !== activeIndex) setHighlight({ query: mention?.query ?? "", index });
                }}
                // Keeps focus, and the caret, in the textarea.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(item)}
              >
                <MessagesSquareIcon aria-hidden="true" className="size-4 shrink-0 opacity-70" />
                <span className="min-w-0 truncate font-medium">{item.label}</span>
                {item.description === plainThread ? null : (
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {item.description}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="px-1 text-xs text-muted-foreground">{gt`No matching threads.`}</p>
        )}
      </PopoverPopup>
    </Popover>
  );

  return { textareaProps, onKeyDown, popup };
}
