import { runStopReasonLabel } from "@t3tools/client-runtime/contract-labels";
import { RUN_STOPPED_BY_USER_REASON } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render, type Screen } from "../../test/render";
import { ReadOnlyThreadTimeline } from "../components/chat/ReadOnlyThreadTimeline";
import { EVE_SCENARIOS, eveFixture } from "./eveFixtures";
import { eveTurnItemSource } from "./eveTurnItemSource";

const NO_ATTACHMENT_URLS = new Map<string, string>();
const noAttachmentUrls = () => NO_ATTACHMENT_URLS;
const ignore = () => {};

/**
 * What a person reads in each recorded conversation once its work is open: eve's own words (the
 * messages, tool labels, prompts and errors it sent), T3's own label for a stop, and the second
 * copy of a command that also appears in the person's message.
 */
const READS: Record<string, ReadonlyArray<string | RegExp | readonly [string, number]>> = {
  "plain-text": [/^The sky looks blue because air molecules scatter/],
  reasoning: [/^Divisible by 3: floor\(99\/3\) = 33/, /^By inclusion-exclusion: ⌊99\/3⌋/],
  "sandbox-tool": [
    ["echo hello-fixture", 1],
    ["ls /no-such-dir-fixture", 1],
  ],
  "tool-failure": ["Read /no-such-file-fixture.txt", "List tasks"],
  tasks: ["Add task", "Update task", "List tasks", "Teal and mango."],
  "ask-question": ["Do you want a haiku about cats or about dogs?", "Cats", /^Silent paws at dusk/],
  "approval-approved": ["project/greeting.txt", "Save file", "Approve Save file?"],
  "approval-declined": ["Save file", "Approve Save file?", "I didn't save it, as you chose."],
  "file-tools": ["List files", "Open file"],
  subagent: ["Work out 17 * 23 without using any tools.", "391", "17 × 23 = 391."],
  stopped: [
    "Edda Voss had tended the lighthouse at Marrow Point for th",
    new RegExp(runStopReasonLabel(RUN_STOPPED_BY_USER_REASON)),
  ],
  "turn-error": [/^Cannot select model "anthropic\/no-such-model-fixture"/],
  "two-turns": ["Jupiter", "Now name a moon of that planet. Just the name.", "Europa"],
};

/** Opens a finished turn's folded work, then every group inside it. */
async function openWork(screen: Screen) {
  for (let pass = 0; pass < 3; pass += 1) {
    const folded = screen.container.querySelectorAll<HTMLElement>('button[aria-expanded="false"]');
    if (folded.length === 0) return;
    for (const button of folded) await userEvent.click(button);
  }
}

const startsWith = (text: string) =>
  new RegExp(`^${text.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

describe("eve conversations in T3's read-only timeline", () => {
  it("covers every recorded conversation", () => {
    expect(Object.keys(READS).toSorted()).toEqual(EVE_SCENARIOS);
  });

  it.each(EVE_SCENARIOS)("%s reads as the person saw it", async (scenario) => {
    const { projection } = eveFixture(scenario);
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 900px; display: flex; flex-direction: column;";
    await using screen = await render(
      <ReadOnlyThreadTimeline
        threadKey={`eve-${scenario}`}
        projection={projection}
        historyControls={undefined}
        turnItemSource={eveTurnItemSource(projection)}
        attachmentUrls={noAttachmentUrls}
        onImageExpand={ignore}
        onFileOpen={ignore}
        renderHtmlRender={() => null}
      >
        {() => null}
      </ReadOnlyThreadTimeline>,
      { container },
    );
    const firstMessage = projection.turnItems.find((item) => item.type === "user_message");
    await expect.element(screen.getByText(startsWith(firstMessage?.text ?? ""))).toBeVisible();
    await openWork(screen);
    for (const read of READS[scenario] ?? []) {
      const [text, occurrence] =
        typeof read === "string" || read instanceof RegExp ? [read, 0] : read;
      await expect.element(screen.getByText(text, { exact: true }).nth(occurrence)).toBeVisible();
    }
  });
});
