import {
  isUnknownUnionMember,
  OrchestrationV2ThreadProjection,
  RUN_STOPPED_BY_PROVIDER_REASON,
  RUN_STOPPED_BY_USER_REASON,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { EVE_SCENARIOS, eveFixture } from "./eveFixtures";
import { decodeEveStreamLines, unknownEveTypes } from "./eveStream";
import { eveThreadProjection } from "./eveThreadProjection";

const encodeProjection = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadProjection));

type ItemOf<Type extends OrchestrationV2TurnItem["type"]> = Extract<
  OrchestrationV2TurnItem,
  { type: Type }
>;

function itemsOf<Type extends OrchestrationV2TurnItem["type"]>(scenario: string, type: Type) {
  return eveFixture(scenario).projection.turnItems.filter(
    (item): item is ItemOf<Type> => item.type === type,
  );
}

const toolNamed = (scenario: string, name: string) =>
  itemsOf(scenario, "dynamic_tool").filter((item) => item.toolName === name);

describe("eveThreadProjection", () => {
  it.each(EVE_SCENARIOS)(
    "%s: every fact is known and the thread is one T3 accepts on the wire",
    (scenario) => {
      const { lines, projection } = eveFixture(scenario);
      expect(unknownEveTypes(lines)).toEqual([]);
      expect(() => encodeProjection(projection)).not.toThrow();
    },
  );

  it.each(EVE_SCENARIOS)("%s: shows every text and tool eve's own client shows", (scenario) => {
    const { client, projection } = eveFixture(scenario);
    const texts = projection.turnItems.flatMap((item) =>
      item.type === "user_message" || item.type === "assistant_message" || item.type === "reasoning"
        ? [item.text]
        : [],
    );
    const items = new Map(projection.turnItems.map((item) => [item.id, item]));
    for (const part of client.messages.flatMap((message) => message.parts)) {
      if (part.type === "text" || part.type === "reasoning") expect(texts).toContain(part.text);
      if (part.type !== "tool" || part.kind === "control" || part.hidden === true) continue;
      const item = items.get(TurnItemId.make(`call:${part.callId}`));
      expect(item).toBeDefined();
      // A command that exits non-zero completes in eve; T3's adapters show it failed.
      const exitedNonZero = item?.type === "command_execution" && (item.exitCode ?? 0) !== 0;
      expect(item?.status === "failed").toBe(part.state === "failed" || exitedNonZero);
      expect(item?.toolNonExecutionKind === "declined").toBe(part.state === "rejected");
    }
  });

  it("puts the reply after the message that asked for it, one run per turn", () => {
    const { projection } = eveFixture("two-turns");
    expect(
      projection.turnItems.map((item) =>
        item.type === "user_message" || item.type === "assistant_message"
          ? [item.type, item.text, item.runId]
          : null,
      ),
    ).toEqual([
      ["user_message", "Name one planet. Just the name.", "turn_0"],
      ["assistant_message", "Jupiter", "turn_0"],
      ["user_message", "Now name a moon of that planet. Just the name.", "turn_1"],
      ["assistant_message", "Europa", "turn_1"],
    ]);
    expect(projection.runs.map((run) => [run.ordinal, run.status])).toEqual([
      [1, "completed"],
      [2, "completed"],
    ]);
    expect(
      itemsOf("two-turns", "assistant_message").every((item) => item.phase === "final_answer"),
    ).toBe(true);
  });

  it("shows reasoning before the reply it led to", () => {
    expect(eveFixture("reasoning").projection.turnItems.map((item) => item.type)).toEqual([
      "user_message",
      "reasoning",
      "assistant_message",
    ]);
  });

  it("gives commands their input, output, exit code and failure", () => {
    expect(
      itemsOf("sandbox-tool", "command_execution").map((item) => [
        item.input,
        item.output,
        item.exitCode,
        item.status,
      ]),
    ).toEqual([
      ["echo hello-fixture", "hello-fixture\n", 0, "completed"],
      [
        "ls /no-such-dir-fixture",
        "ls: cannot access '/no-such-dir-fixture': No such file or directory\n",
        2,
        "failed",
      ],
    ]);
  });

  it("marks failed tools failed with the tool's message", () => {
    const [read] = toolNamed("tool-failure", "read_file");
    const [tasks] = toolNamed("tool-failure", "list_tasks");
    expect([read?.status, read?.input, read?.output]).toEqual([
      "failed",
      { filePath: "/no-such-file-fixture.txt" },
      "File not found: /no-such-file-fixture.txt. Verify the path exists and is accessible in the sandbox.",
    ]);
    expect([tasks?.status, tasks?.output]).toEqual([
      "failed",
      "Task service is unavailable (fixture)",
    ]);
  });

  it("keeps each task tool as a row and shows the turn's latest task list once", () => {
    const { projection } = eveFixture("tasks");
    expect(itemsOf("tasks", "dynamic_tool").map((item) => item.title)).toEqual([
      "Add task",
      "Add task",
      "Update task",
      "Update task",
      "List tasks",
    ]);
    expect(
      itemsOf("tasks", "todo_list").map((list) =>
        list.steps.map((step) => [step.text, step.status]),
      ),
    ).toEqual([
      [
        ["Pick a color", "completed"],
        ["Name a fruit", "completed"],
      ],
    ]);
    expect(projection.plans.map((plan) => plan.status)).toEqual(["completed"]);
  });

  it("shows a question as a question, with the person's answer", () => {
    const [question] = itemsOf("ask-question", "user_input_request");
    expect(
      question?.questions.map((entry) => [entry.question, entry.options.map((o) => o.label)]),
    ).toEqual([["Do you want a haiku about cats or about dogs?", ["Cats", "Dogs"]]]);
    expect(question?.status).toBe("completed");
    expect(Object.values(question?.questionAnswer?.answers ?? {})).toEqual(["Cats"]);
    expect(toolNamed("ask-question", "ask_question")).toEqual([]);
  });

  it("reads an approved approval as approved and the tool as run", () => {
    const [approval] = itemsOf("approval-approved", "approval_request");
    expect([approval?.status, approval?.prompt]).toEqual(["completed", "Approve Save file?"]);
    expect(toolNamed("approval-approved", "save_file").map((item) => item.status)).toEqual([
      "completed",
    ]);
    expect(
      itemsOf("approval-approved", "file_change").map((item) => [item.fileName, item.newStr]),
    ).toEqual([["project/greeting.txt", "hello there"]]);
  });

  it("reads a declined approval as declined and the tool as never run", () => {
    const [approval] = itemsOf("approval-declined", "approval_request");
    expect(approval?.status).toBe("cancelled");
    expect(
      toolNamed("approval-declined", "save_file").map((item) => [
        item.status,
        item.toolNonExecutionKind,
      ]),
    ).toEqual([["cancelled", "declined"]]);
  });

  it("drops reasoning that never got words, and names unlabeled tools as eve's client does", () => {
    expect(itemsOf("file-tools", "reasoning")).toEqual([]);
    expect(itemsOf("file-tools", "dynamic_tool").map((item) => item.title)).toEqual([
      "List files",
      "List files",
      "Open file",
    ]);
  });

  it("shows a subagent with its task and result, and its own conversation as a child thread", () => {
    const { children } = eveFixture("subagent");
    const [subagent] = itemsOf("subagent", "subagent");
    expect([subagent?.prompt, subagent?.result]).toEqual([
      "Work out 17 * 23 without using any tools. Reply with just the result.",
      "391",
    ]);
    expect(toolNamed("subagent", "eve__task_wait")).toEqual([]);
    expect(subagent?.childThreadId).toBe(children[0]?.thread.id);
    expect(
      children[0]?.turnItems.flatMap((item) =>
        item.type === "assistant_message" ? [item.text] : [],
      ),
    ).toEqual(["391"]);
  });

  it("marks a stopped reply interrupted, which only eve's wire records", () => {
    const { projection } = eveFixture("stopped");
    const [reply] = itemsOf("stopped", "assistant_message");
    expect(reply?.status).toBe("interrupted");
    expect(reply?.text.startsWith("**The Last Light of Marrow Point**")).toBe(true);
    expect(projection.runs.map((run) => run.status)).toEqual(["interrupted"]);
    expect(itemsOf("stopped", "run_interrupt_result").map((item) => item.message)).toEqual([
      RUN_STOPPED_BY_USER_REASON,
    ]);
  });

  // Not recorded yet: the endings eve 1.7 declares for a turn cancelled while an approval is open.
  const sessionFailed = {
    type: "session.ended",
    data: { outcome: "failed", error: { code: "SESSION_BROKE", message: "The sandbox died." } },
  };
  it.each([
    {
      when: "the person stopped it",
      cause: { deliveryId: "cancel-1" },
      after: [],
      run: "interrupted",
      rows: [
        ["run_interrupt_request", RUN_STOPPED_BY_USER_REASON],
        ["run_interrupt_result", RUN_STOPPED_BY_USER_REASON],
      ],
    },
    {
      when: "eve ended it",
      cause: { turnId: "turn_0" },
      after: [],
      run: "interrupted",
      rows: [["run_interrupt_result", RUN_STOPPED_BY_PROVIDER_REASON]],
    },
    {
      when: "the session failed",
      cause: { turnId: "turn_0" },
      after: [sessionFailed],
      run: "failed",
      rows: [["error", "The sandbox died."]],
    },
  ])("a turn cancelled while an approval waits, when $when", ({ cause, after, run, rows }) => {
    const { rawLines } = eveFixture("approval-declined");
    const paused = rawLines.findIndex((line) => JSON.stringify(line).includes('"turn.paused"'));
    const at = "2026-12-06T06:28:30.000Z";
    const projection = eveThreadProjection({
      sessionId: "stopped-during-approval",
      title: "stopped",
      lines: decodeEveStreamLines([
        ...rawLines.slice(0, paused + 1),
        {
          at,
          facts: [
            {
              type: "delivery.admitted",
              data: { deliveryId: "cancel-1", source: { control: "cancel" } },
            },
            {
              type: "interaction.settled",
              data: { interactionId: "Q3Q84Yk3HCCElGO9", outcome: "interrupted" },
            },
            {
              type: "call.settled",
              data: { callId: "toolu_fixture_2", outcome: "interrupted", reason: "turn-cancelled" },
            },
            { type: "turn.settled", data: { turnId: "turn_0", outcome: "cancelled", cause } },
            ...after,
          ],
        },
      ]),
    });
    const statusOf = (type: OrchestrationV2TurnItem["type"]) =>
      projection.turnItems.filter((item) => item.type === type).map((item) => item.status);
    expect(statusOf("approval_request")).toEqual(["cancelled"]);
    expect(statusOf("dynamic_tool")).toEqual(["interrupted"]);
    expect(projection.runs.map((entry) => entry.status)).toEqual([run]);
    expect(
      projection.turnItems.flatMap((item) =>
        item.type === "run_interrupt_request" || item.type === "run_interrupt_result"
          ? [[item.type, item.message]]
          : item.type === "error"
            ? [[item.type, item.failure.message]]
            : [],
      ),
    ).toEqual(rows);
  });

  it("shows only the retry of a model run eve abandoned after it started writing", () => {
    const { rawLines } = eveFixture("plain-text");
    const started = rawLines.findIndex((line) => JSON.stringify(line).includes('"model.started"'));
    const scope = { turnId: "turn_0" };
    const at = "2026-12-06T06:26:09.000Z";
    const projection = eveThreadProjection({
      sessionId: "retried",
      title: "retried",
      lines: decodeEveStreamLines([
        ...rawLines.slice(0, started + 1),
        {
          at,
          facts: [
            {
              type: "content.completed",
              data: {
                partId: "run_0.0",
                runId: "run_0",
                kind: "text",
                phase: "narration",
                value: "Let me check",
              },
              scope,
            },
            { type: "model.settled", data: { runId: "run_0", outcome: "abandoned" }, scope },
            {
              type: "content.completed",
              data: {
                partId: "run_1.0",
                runId: "run_1",
                kind: "text",
                phase: "reply",
                value: "Done.",
              },
              scope,
            },
            { type: "turn.settled", data: { turnId: "turn_0", outcome: "completed" }, scope },
          ],
        },
      ]),
    });
    expect(
      projection.turnItems.flatMap((item) =>
        item.type === "assistant_message" ? [item.text] : [],
      ),
    ).toEqual(["Done."]);
  });

  it("shows a failed turn's error where the reply would be", () => {
    const { projection } = eveFixture("turn-error");
    expect(itemsOf("turn-error", "assistant_message")).toEqual([]);
    expect(itemsOf("turn-error", "error").map((item) => item.failure.code)).toEqual([
      "REACTION_FAILED",
    ]);
    expect(itemsOf("turn-error", "error")[0]?.failure.message).toContain(
      'Cannot select model "anthropic/no-such-model-fixture"',
    );
    expect(projection.runs.map((run) => run.status)).toEqual(["failed"]);
  });

  it("shows a reply still streaming as streaming", () => {
    const { lines } = eveFixture("plain-text");
    const beforeCompletion = lines.findIndex(
      (line) =>
        "facts" in line &&
        line.facts.some((fact) => !isUnknownUnionMember(fact) && fact.type === "content.completed"),
    );
    const projection = eveThreadProjection({
      sessionId: "live",
      title: "live",
      lines: lines.slice(0, beforeCompletion),
    });
    const reply = projection.turnItems.find((item) => item.type === "assistant_message");
    expect(reply?.type === "assistant_message" && [reply.streaming, reply.text]).toEqual([
      true,
      "The sky looks blue because air molecules scatter short-wavelength blue light from the sun much more strongly than longer-wavelength red light, so blue reaches your eyes from every direction.",
    ]);
    expect(projection.runs.map((run) => run.status)).toEqual(["running"]);
  });
});
