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
      const { childLines, children, lines, projection } = eveFixture(scenario);
      expect(unknownEveTypes(lines)).toEqual([]);
      expect(() => encodeProjection(projection)).not.toThrow();
      for (const childStream of childLines) expect(unknownEveTypes(childStream)).toEqual([]);
      for (const child of children) expect(() => encodeProjection(child)).not.toThrow();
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
    const { rawLines } = eveFixture("two-turns");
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
    const { lines } = eveFixture("two-turns");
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
      "Jupiter",
    ]);
    expect(projection.runs.map((run) => run.status)).toEqual(["running"]);
  });

  it("draws imported history messages and tool parts before the turn's prompt", () => {
    const at = "2026-12-06T06:26:00.000Z";
    const projection = eveThreadProjection({
      sessionId: "imported-history",
      title: "branched",
      lines: decodeEveStreamLines([
        {
          at,
          facts: [
            { type: "turn.started", data: { turnId: "turn_0", follows: null } },
            {
              type: "delivery.consumed",
              data: {
                deliveryId: "d1",
                turnId: "turn_0",
                parts: [{ kind: "text", text: "Continue from there" }],
                history: [
                  { id: "branch-0", role: "user", text: "Check today's date" },
                  {
                    id: "branch-1",
                    role: "assistant",
                    text: "It is Dec 6.",
                    parts: [
                      {
                        type: "tool",
                        name: "bash",
                        input: { command: "date -u +%Y-%m-%d" },
                        output: { exitCode: 0, stdout: "2026-12-06\n", stderr: "" },
                      },
                      {
                        type: "tool",
                        name: "read_file",
                        input: { path: "missing.txt" },
                        error: "File not found",
                      },
                      { type: "text", text: "It is Dec 6." },
                    ],
                  },
                ],
              },
            },
            { type: "turn.settled", data: { turnId: "turn_0", outcome: "completed" } },
          ],
        },
      ]),
    });

    expect(() => encodeProjection(projection)).not.toThrow();
    expect(projection.turnItems.map((item) => [item.type, item.status])).toEqual([
      ["user_message", "completed"],
      ["command_execution", "completed"],
      ["dynamic_tool", "failed"],
      ["assistant_message", "completed"],
      ["user_message", "completed"],
    ]);
    expect(projection.turnItems[0]?.runId).toBeNull();
    expect(projection.turnItems[4]?.type === "user_message" && projection.turnItems[4].text).toBe(
      "Continue from there",
    );
  });

  it("maps context compaction and freshContext after a clear", () => {
    const at = "2026-12-06T06:26:00.000Z";
    const projection = eveThreadProjection({
      sessionId: "context-changes",
      title: "context",
      lines: decodeEveStreamLines([
        {
          at,
          facts: [
            { type: "turn.started", data: { turnId: "turn_0", follows: null } },
            {
              type: "delivery.consumed",
              data: {
                deliveryId: "d0",
                turnId: "turn_0",
                parts: [{ kind: "text", text: "First" }],
              },
            },
            {
              type: "context.started",
              data: {
                changeId: "change_0",
                kind: "compaction",
                turnId: "turn_0",
                trigger: { inputTokens: 92_000 },
              },
            },
            {
              type: "context.settled",
              data: { changeId: "change_0", kind: "compaction", outcome: "completed" },
            },
            { type: "turn.settled", data: { turnId: "turn_0", outcome: "completed" } },
            { type: "turn.started", data: { turnId: "turn_1", follows: null } },
            {
              type: "delivery.consumed",
              data: {
                deliveryId: "d1",
                turnId: "turn_1",
                parts: [{ kind: "text", text: "After clear" }],
              },
            },
            { type: "turn.settled", data: { turnId: "turn_1", outcome: "completed" } },
          ],
        },
      ]),
    });

    expect(() => encodeProjection(projection)).not.toThrow();
    const compaction = projection.turnItems.find((item) => item.type === "compaction");
    expect(compaction).toMatchObject({
      type: "compaction",
      status: "completed",
      beforeTokenCount: 92_000,
    });
    expect(projection.runs.map((run) => run.freshContext)).toEqual([undefined, true]);
    const userMessages = projection.turnItems.filter((item) => item.type === "user_message");
    expect(userMessages.map((item) => item.freshContext)).toEqual([undefined, true]);
  });

  it("attributes messages from another principal, resolves value refs, and nests child calls", () => {
    const at = "2026-12-06T06:26:00.000Z";
    const projection = eveThreadProjection({
      sessionId: "multi-user-and-refs",
      title: "shared",
      viewerPrincipalId: "user_me",
      principalNames: { user_teammate: "Alex" },
      resolvedValues: {
        "ref:input": { query: "full input" },
        "ref:output": { rows: [1, 2, 3] },
        "ref:reply": "Full resolved reply text.",
      },
      lines: decodeEveStreamLines([
        {
          at,
          facts: [
            {
              type: "delivery.admitted",
              data: { deliveryId: "d_me", principal: { id: "user_me", type: "user" } },
            },
            {
              type: "delivery.admitted",
              data: { deliveryId: "d_alex", principal: { id: "user_teammate", type: "user" } },
            },
            { type: "turn.started", data: { turnId: "turn_0", follows: null } },
            {
              type: "delivery.consumed",
              data: { deliveryId: "d_me", turnId: "turn_0", parts: [{ kind: "text", text: "Hi" }] },
            },
            {
              type: "delivery.consumed",
              data: {
                deliveryId: "d_alex",
                turnId: "turn_0",
                parts: [{ kind: "text", text: "Check this too" }],
              },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_parent",
                owner: { runId: "run_0" },
                capability: { kind: "tool", name: "outer_tool" },
                inputRef: { ref: "ref:input", preview: "short" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_nested",
                owner: { callId: "c_parent" },
                capability: { kind: "tool", name: "inner_tool" },
                input: { ok: true },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.settled",
              data: {
                callId: "c_parent",
                outcome: "completed",
                outputRef: { ref: "ref:output", preview: "short out" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "content.completed",
              data: {
                partId: "p1",
                runId: "run_0",
                kind: "text",
                phase: "reply",
                valueRef: { ref: "ref:reply", preview: "short reply" },
              },
              scope: { turnId: "turn_0" },
            },
            { type: "turn.settled", data: { turnId: "turn_0", outcome: "completed" } },
          ],
        },
      ]),
    });

    expect(() => encodeProjection(projection)).not.toThrow();
    const users = projection.turnItems.filter((item) => item.type === "user_message");
    expect(users[0]?.context).toBeUndefined();
    expect(users[1]?.context?.guest).toMatchObject({ name: "Alex", text: "Check this too" });

    const tools = projection.turnItems.filter((item) => item.type === "dynamic_tool");
    expect(tools[0]).toMatchObject({
      input: { query: "full input" },
      output: { rows: [1, 2, 3] },
      parentItemId: null,
    });
    expect(tools[1]?.parentItemId).toBe("call:c_parent");

    const reply = projection.turnItems.find((item) => item.type === "assistant_message");
    expect(reply?.text).toBe("Full resolved reply text.");
  });

  it("handles kindless deltas, abandoned approvals/nested calls, save_file approval kind, and turn-ended open items", () => {
    const at = "2026-12-06T06:26:00.000Z";
    const streaming = eveThreadProjection({
      sessionId: "edge-cases-streaming",
      title: "edges",
      lines: decodeEveStreamLines([
        {
          at,
          facts: [
            { type: "turn.started", data: { turnId: "turn_0", follows: null } },
            {
              type: "delivery.consumed",
              data: {
                deliveryId: "d0",
                turnId: "turn_0",
                parts: [{ kind: "text", text: "Save it" }],
              },
            },
          ],
        },
        { progress: { type: "content.delta", data: { partId: "orphan", delta: "ignored" } } },
        {
          progress: {
            type: "content.delta",
            data: { partId: "r1", kind: "reasoning", delta: "First " },
          },
        },
        { progress: { type: "content.delta", data: { partId: "r1", delta: "second" } } },
      ]),
    });

    expect(() => encodeProjection(streaming)).not.toThrow();
    expect(streaming.turnItems.filter((item) => item.type === "assistant_message")).toEqual([]);
    expect(streaming.turnItems.filter((item) => item.type === "reasoning")).toMatchObject([
      { text: "First second", streaming: true },
    ]);

    const projection = eveThreadProjection({
      sessionId: "edge-cases",
      title: "edges",
      lines: decodeEveStreamLines([
        {
          at,
          facts: [
            { type: "turn.started", data: { turnId: "turn_0", follows: null } },
            {
              type: "delivery.consumed",
              data: {
                deliveryId: "d0",
                turnId: "turn_0",
                parts: [{ kind: "text", text: "Save it" }],
              },
            },
            {
              type: "context.started",
              data: { changeId: "change_open", kind: "compaction", turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_abandoned",
                owner: { runId: "run_abandoned" },
                capability: { kind: "tool", name: "save_file" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_abandoned_child",
                owner: { callId: "c_abandoned" },
                capability: { kind: "tool", name: "inner_tool" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "interaction.opened",
              data: {
                interactionId: "i_abandoned",
                subject: { callId: "c_abandoned" },
                request: { kind: "approval", prompt: "Approve abandoned?" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "model.settled",
              data: { runId: "run_abandoned", outcome: "abandoned" },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_save",
                owner: { runId: "run_ok" },
                capability: { kind: "tool", name: "save_file" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "interaction.opened",
              data: {
                interactionId: "i_save",
                subject: { callId: "c_save" },
                request: { kind: "approval", prompt: "Approve Save file?" },
              },
              scope: { turnId: "turn_0" },
            },
            { type: "turn.settled", data: { turnId: "turn_0", outcome: "cancelled" } },
          ],
        },
      ]),
    });

    expect(() => encodeProjection(projection)).not.toThrow();
    expect(projection.turnItems.filter((item) => item.type === "dynamic_tool")).toHaveLength(1);
    expect(projection.turnItems.find((item) => item.type === "compaction")?.status).toBe(
      "interrupted",
    );
    const approvals = projection.turnItems.filter((item) => item.type === "approval_request");
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      requestId: "i_save",
      requestKind: "file-change",
      status: "interrupted",
    });
  });

  it("picks task list by settlement order, keeps empty write_file content, adopts completion runId, and redacts error credentials", () => {
    const at = "2026-12-06T06:26:00.000Z";
    const projection = eveThreadProjection({
      sessionId: "review-fixes",
      title: "review",
      lines: decodeEveStreamLines([
        {
          at,
          facts: [
            { type: "turn.started", data: { turnId: "turn_0", follows: null } },
            {
              type: "delivery.consumed",
              data: { deliveryId: "d0", turnId: "turn_0", parts: [{ kind: "text", text: "Go" }] },
            },
          ],
        },
        {
          progress: {
            type: "content.delta",
            data: { partId: "p_abandoned", kind: "text", delta: "Stale " },
          },
        },
        {
          at,
          facts: [
            {
              type: "content.completed",
              data: {
                partId: "p_abandoned",
                runId: "run_abandoned",
                kind: "text",
                phase: "reply",
                value: "Stale text",
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "model.settled",
              data: { runId: "run_abandoned", outcome: "abandoned" },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_task_1",
                owner: { runId: "run_ok" },
                capability: { kind: "tool", name: "add_task" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_task_2",
                owner: { runId: "run_ok" },
                capability: { kind: "tool", name: "add_task" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.settled",
              data: {
                callId: "c_task_2",
                outcome: "completed",
                output: { tasks: [{ id: "2", subject: "Second", status: "pending" }] },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.settled",
              data: {
                callId: "c_task_1",
                outcome: "completed",
                output: {
                  tasks: [
                    { id: "1", subject: "First", status: "pending" },
                    { id: "2", subject: "Second", status: "pending" },
                  ],
                },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.requested",
              data: {
                callId: "c_clear_file",
                owner: { runId: "run_ok" },
                capability: { kind: "tool", name: "write_file" },
                input: { filePath: "empty.txt", content: "" },
              },
              scope: { turnId: "turn_0" },
            },
            {
              type: "call.settled",
              data: { callId: "c_clear_file", outcome: "completed" },
              scope: { turnId: "turn_0" },
            },
            {
              type: "context.started",
              data: { changeId: "change_fail", kind: "compaction", turnId: "turn_0" },
            },
            {
              type: "context.settled",
              data: {
                changeId: "change_fail",
                kind: "compaction",
                outcome: "failed",
                error: {
                  code: "COMPACT_ERR",
                  message: "Compact failed: Bearer secret_token_99999",
                },
              },
            },
            {
              type: "turn.settled",
              data: {
                turnId: "turn_0",
                outcome: "failed",
                error: {
                  code: "AUTH_ERR",
                  message:
                    "Failed with Bearer secret_token_12345, api-key: secret123456, sk-abcdefghijklmnop, https://:hunter2@example.com, https://user:pass@example.com?api_key=xyz",
                },
              },
            },
          ],
        },
      ]),
    });

    expect(() => encodeProjection(projection)).not.toThrow();
    expect(projection.turnItems.filter((item) => item.type === "assistant_message")).toEqual([]);
    const todo = projection.turnItems.find((item) => item.type === "todo_list");
    expect(todo?.type === "todo_list" && todo.steps.map((step) => step.text)).toEqual([
      "First",
      "Second",
    ]);
    const fileChange = projection.turnItems.find((item) => item.type === "file_change");
    expect(fileChange?.type === "file_change" && fileChange.newStr).toBe("");
    const compaction = projection.turnItems.find((item) => item.type === "compaction");
    expect(compaction?.type === "compaction" && compaction.summary).toBe(
      "Compact failed: Bearer <redacted>",
    );
    const err = projection.turnItems.find((item) => item.type === "error");
    expect(err?.type === "error" && err.failure.message).toBe(
      "Failed with Bearer <redacted>, api-key: <redacted>, <redacted>, https://:<redacted>@example.com, https://user:<redacted>@example.com?api_key=<redacted>",
    );
    expect(() =>
      decodeEveStreamLines([
        {
          at,
          facts: [
            {
              type: "delivery.consumed",
              data: { deliveryId: "d1", turnId: "turn_0", parts: [{ kind: "text" }] },
            },
          ],
        },
      ]),
    ).toThrow();
  });
});
