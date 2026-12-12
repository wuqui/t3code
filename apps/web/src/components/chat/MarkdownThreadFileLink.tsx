import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { isMacPlatform } from "@t3tools/shared/keybindingMatching";
import type { ThreadFileLink } from "@t3tools/shared/threadFileLinks";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { MouseEvent as ReactMouseEvent } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { documentChipKindForFileName } from "../../pierre-icons";
import { useRightPanelStore } from "../../rightPanelStore";
import { useThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ContextChip } from "../ContextChip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FileTagChipContent } from "./FileTagChip";

/**
 * A `t3-file:` link: a file on a named machine, made in a named thread. A click opens it in that
 * thread, where comments reach the agent that wrote it; Option-click opens it in this one.
 */
export function MarkdownThreadFileLink(props: {
  readonly link: ThreadFileLink;
  readonly label: string | null;
  readonly href: string;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly copyMarkdown: string;
  readonly theme: "light" | "dark";
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const view = useOwnerWindow();
  const { link, threadRef } = props;
  const sourceRef =
    link.threadId === null ? null : { environmentId: link.environmentId, threadId: link.threadId };
  const source = useThreadShell(sourceRef);
  const sourceIsHere =
    sourceRef !== null &&
    threadRef !== undefined &&
    sourceRef.environmentId === threadRef.environmentId &&
    sourceRef.threadId === threadRef.threadId;
  const sourceTitle = source?.title.trim() || null;
  const canOpenInSource = sourceRef !== null && !sourceIsHere;
  const basename = link.path.split(/[\\/]/).findLast(Boolean) ?? link.path;
  const label = props.label?.trim() || basename;

  const openHere = () => {
    if (!threadRef) return;
    useRightPanelStore
      .getState()
      .openFile(threadRef, link.path, undefined, undefined, link.environmentId);
  };
  const openInSource = () => {
    if (!sourceRef) return;
    useRightPanelStore.getState().openFile(sourceRef, link.path);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(resolveThreadOpenRoute(sourceRef, source, view !== window)),
    });
  };
  const open = (here: boolean) => (canOpenInSource && !here ? openInSource() : openHere());

  const showMenu = async (position: { x: number; y: number }, menuSource: ContextMenuSource) => {
    const api = readLocalApi();
    if (!api) return;
    const clicked = await api.contextMenu.show(
      [
        ...(canOpenInSource
          ? ([
              {
                id: "open-in-source",
                label: sourceTitle ? gt`Open in ${{ title: sourceTitle }}` : gt`Open in its thread`,
              },
            ] as const)
          : []),
        ...(threadRef ? ([{ id: "open-here", label: gt`Open here` }] as const) : []),
        { id: "copy-path", label: gt`Copy full path` },
      ] as const,
      position,
      menuSource,
    );
    if (clicked === "open-in-source") openInSource();
    if (clicked === "open-here") openHere();
    if (clicked === "copy-path") void navigator.clipboard?.writeText(link.path).catch(() => {});
  };
  const handleContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const position =
      event.clientX === 0 && event.clientY === 0
        ? { x: bounds.left, y: bounds.bottom }
        : { x: event.clientX, y: event.clientY };
    void showMenu(position, contextMenuSourceOf(event));
  };

  const modifier = isMacPlatform(navigator.platform) ? "Option" : "Alt";
  const hint = canOpenInSource
    ? sourceTitle
      ? gt`Opens in ${{ title: sourceTitle }} · ${{ modifier }}-click opens here`
      : gt`Opens in its thread · ${{ modifier }}-click opens here`
    : null;
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind={documentChipKindForFileName(link.path) ?? "mention"}
          dir="ltr"
          render={<a href={props.href} />}
          className="chat-markdown-file-link"
          data-markdown-copy={props.copyMarkdown}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            open(event.altKey);
          }}
          onContextMenu={handleContextMenu}
          onKeyDown={openContextMenuFromKeyboard}
        >
          <FileTagChipContent
            path={link.path}
            environmentId={link.environmentId}
            label={label}
            theme={props.theme}
          />
        </ContextChip>
      }
      label={
        <>
          {link.path}
          {hint ? (
            <>
              <br />
              {hint}
            </>
          ) : null}
        </>
      }
      variant="code"
      className="pointer-events-auto"
    />
  );
}
