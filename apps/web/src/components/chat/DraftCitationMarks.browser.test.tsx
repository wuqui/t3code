import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { act, render } from "../../../test/render";
import { DraftCitationMarks } from "./DraftCitationMarks";

const draftTarget = DraftId.make("draft-citation-marks");
const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");
const messageId = MessageId.make("message");
const MESSAGE =
  "Ja, du hast es richtig verstanden. Google und OpenAI bieten einen direkten Abo-Weg für beide Bots. " +
  "Bei Anthropic kommt es auf den Bot an. Der Pilot läuft laut Google bis Januar. " +
  "Bei Hermes sind die genauen Tarif- und Kontingentregeln weniger klar dokumentiert.";

function quote(text: string, comment: string) {
  const start = MESSAGE.indexOf(text);
  if (start < 0) throw new Error(`"${text}" is not in the message`);
  const end = start + text.length;
  return serializeAssistantCitation(
    withAssistantCitationComment(
      {
        version: 1,
        environmentId,
        threadId,
        messageId,
        text,
        start,
        end,
        prefix: MESSAGE.slice(Math.max(0, start - 32), start),
        suffix: MESSAGE.slice(end, end + 32),
      },
      comment,
    ),
  );
}

function Timeline({
  viewportWidth,
  columnWidth,
}: {
  viewportWidth: number;
  columnWidth: number | "100%";
}) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  return (
    <div
      ref={setViewport}
      data-testid="viewport"
      style={{ position: "relative", width: viewportWidth, height: 600, overflow: "hidden" }}
    >
      <div style={{ position: "absolute", top: 0, left: 0, right: 0 }}>
        <div
          data-testid="source"
          data-assistant-citation-source={messageId}
          data-assistant-citation-environment={environmentId}
          data-assistant-citation-thread={threadId}
          style={{
            width: columnWidth,
            margin: "0 auto",
            boxSizing: "border-box",
            font: "16px/24px sans-serif",
          }}
        >
          <p data-testid="text" style={{ margin: 0 }}>
            {MESSAGE}
          </p>
        </div>
      </div>
      <DraftCitationMarks viewport={viewport} draftTarget={draftTarget} onOpen={() => true} />
    </div>
  );
}

function marks() {
  return [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Edit comment"]')];
}

// Test pages load no Tailwind, so the mark's place is read from the inline position it gets.
function markRect(button: HTMLButtonElement) {
  const left = Number.parseFloat(button.style.left);
  const top = Number.parseFloat(button.style.top);
  return { left, top, right: left + 20, height: 20 };
}

function textRight() {
  const text = document.querySelector<HTMLElement>('[data-testid="text"]')!;
  const range = document.createRange();
  range.selectNodeContents(text);
  return Math.max(...[...range.getClientRects()].map((rect) => rect.right));
}

function quoteLine(text: string) {
  const node = document.querySelector<HTMLElement>('[data-testid="text"]')!.firstChild as Text;
  const start = MESSAGE.indexOf(text);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + text.length);
  const rects = range.getClientRects();
  return rects.item(rects.length - 1)!;
}

async function draft(prompt: string) {
  await act(() => useComposerDraftStore.getState().setPrompt(draftTarget, prompt));
  return {
    [Symbol.asyncDispose]: () =>
      act(() => useComposerDraftStore.getState().setPrompt(draftTarget, "")),
  };
}

function expectBesideQuote(button: HTMLButtonElement | undefined, text: string) {
  expect(button).toBeDefined();
  const mark = markRect(button!);
  const line = quoteLine(text);
  expect(Math.abs(mark.top + mark.height / 2 - (line.top + line.height / 2))).toBeLessThan(2);
  expect(mark.left).toBeGreaterThanOrEqual(textRight());
}

it("keeps the marks off the text when the column fills the timeline", async () => {
  await using _screen = await render(<Timeline viewportWidth={700} columnWidth="100%" />);
  await using _draft = await draft(
    `${quote("für beide Bots", "beide?")} ${quote("weniger klar dokumentiert", "unklar?")} `,
  );

  await vi.waitFor(() => {
    const [first, second] = marks();
    expectBesideQuote(first, "für beide Bots");
    expectBesideQuote(second, "weniger klar dokumentiert");
    const viewportRight = document
      .querySelector<HTMLElement>('[data-testid="viewport"]')!
      .getBoundingClientRect().right;
    for (const button of [first!, second!]) {
      expect(markRect(button).right).toBeLessThanOrEqual(viewportRight);
    }
  });
});

it("stacks marks for quotes that end on the same line without overlap", async () => {
  await using _screen = await render(<Timeline viewportWidth={1200} columnWidth={900} />);
  await using _draft = await draft(
    `${quote("Google und OpenAI", "eins")} ${quote("direkten Abo-Weg", "zwei")} `,
  );

  await vi.waitFor(() => {
    const [first, second] = marks().map(markRect);
    expect(second).toBeDefined();
    expect(Math.abs(first!.top - second!.top)).toBeGreaterThanOrEqual(first!.height);
  });
});
