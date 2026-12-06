import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";
import { ReadOnlyThreadTimeline } from "../components/chat/ReadOnlyThreadTimeline";
import { EVE_SCENARIOS, eveFixture } from "./eveFixtures";
import { eveTurnItemSource } from "./eveTurnItemSource";

const NO_ATTACHMENT_URLS = new Map<string, string>();
const noAttachmentUrls = () => NO_ATTACHMENT_URLS;
const ignore = () => {};

/** Each recorded conversation: the rows a person opens, then what they should read. */
const SCENARIOS: Record<
  string,
  { open: ReadonlyArray<string>; reads: ReadonlyArray<string | RegExp> }
> = {
  "plain-text": { open: [], reads: [/^The sky looks blue because air molecules scatter/] },
  reasoning: {
    open: ["Worked for"],
    reads: [/^Divisible by 3: floor\(99\/3\) = 33/, /^By inclusion-exclusion: ⌊99\/3⌋/],
  },
  "sandbox-tool": { open: ["Worked for"], reads: ["Ran 2 commands"] },
  "tool-failure": {
    open: ["Worked for", "Read 1 file and used 1 tool"],
    reads: ["Read /no-such-file-fixture.txt", "List_tasks"],
  },
  tasks: { open: ["Worked for"], reads: ["Tasks 1/2 · Name a fruit", "Teal and mango."] },
  "ask-question": {
    open: [],
    reads: ["Do you want a haiku about cats or about dogs?", "Cats", /^Silent paws at dusk/],
  },
  "approval-approved": {
    open: ["Worked for", "Changed 1 file and used 1 tool"],
    reads: ["Save_file", "Approve Save file?"],
  },
  "approval-declined": {
    open: ["Worked for", "Changed 1 file and used 1 tool"],
    reads: ["Save_file", "Approve Save file?", "I didn't save it, as you chose."],
  },
  "file-tools": { open: ["Worked for", "Used 3 tools"], reads: ["Open_file"] },
  subagent: {
    open: ["Worked for"],
    reads: ["Work out 17 * 23 without using any tools.", "391", "17 × 23 = 391."],
  },
  stopped: {
    open: [],
    reads: [
      "Edda Voss had tended the lighthouse at Marrow Point for th",
      "Run interrupted",
      /Stopped by user/,
    ],
  },
  "turn-error": {
    open: [],
    reads: ["Provider error", /^Cannot select model "anthropic\/no-such-model-fixture"/],
  },
  "two-turns": {
    open: [],
    reads: ["Jupiter", "Now name a moon of that planet. Just the name.", "Europa"],
  },
};

describe("eve conversations in T3's read-only timeline", () => {
  it("covers every recorded conversation", () => {
    expect(Object.keys(SCENARIOS).toSorted()).toEqual(EVE_SCENARIOS);
  });

  it.each(EVE_SCENARIOS)("%s reads as the person saw it", async (scenario) => {
    const { projection } = eveFixture(scenario);
    const { open, reads } = SCENARIOS[scenario]!;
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

    for (const row of open) await userEvent.click(screen.getByText(row, { exact: false }));
    for (const text of reads) {
      await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
    }
  });
});
