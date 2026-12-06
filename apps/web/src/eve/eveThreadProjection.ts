import {
  MessageId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RUN_STOPPED_BY_USER_REASON,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  isUnknownUnionMember,
  type OrchestrationV2PlanArtifact,
  type OrchestrationV2PlanStep,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type OrchestrationV2TurnItemStatus,
  type ProviderRequestKind,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { EveFact, EveStreamLine } from "./eveStream";

const EVE_PROVIDER_INSTANCE_ID = ProviderInstanceId.make("eve");
const EVE_DRIVER = ProviderDriverKind.make("eve");
const EVE_PROJECT_ID = ProjectId.make("eve");

/** One eve conversation as its client holds it: the session it opened and every line it read. */
export interface EveSession {
  readonly sessionId: string;
  readonly title: string;
  readonly lines: ReadonlyArray<EveStreamLine>;
}

type Fact<Type extends string> = Extract<EveFact, { readonly type: Type }>;
type FactData<Type extends string> = Fact<Type>["data"];
type Utc = DateTime.Utc;

interface TurnState {
  readonly turnId: string;
  readonly startedAt: Utc;
  status: OrchestrationV2Run["status"];
  settledAt: Utc | null;
  userMessageId: MessageId | null;
  hasUserMessage: boolean;
  stopRequestedAt: Utc | null;
  error: FactData<"turn.settled"> | null;
}

interface PartState {
  readonly partId: string;
  readonly turnId: string;
  readonly kind: "text" | "reasoning";
  readonly startedAt: Utc;
  text: string;
  phase: "reply" | "narration" | null;
  interrupted: boolean;
  completedAt: Utc | null;
}

interface InteractionState {
  readonly interactionId: string;
  readonly turnId: string;
  readonly openedAt: Utc;
  readonly request: FactData<"interaction.opened">["request"];
  readonly callId: string;
  settled: (FactData<"interaction.settled"> & { readonly at: Utc }) | null;
}

interface CallState {
  readonly callId: string;
  readonly turnId: string;
  readonly capability: FactData<"call.requested">["capability"];
  readonly input: unknown;
  readonly requestedAt: Utc;
  startedAt: Utc | null;
  settled: (FactData<"call.settled"> & { readonly at: Utc }) | null;
  question: InteractionState | null;
  childSessionId: string | null;
}

type Slot =
  | {
      readonly kind: "user";
      readonly turnId: string;
      readonly messageId: MessageId;
      readonly text: string;
      readonly at: Utc;
      readonly steer: boolean;
    }
  | { readonly kind: "part"; readonly part: PartState }
  | { readonly kind: "call"; readonly call: CallState }
  | { readonly kind: "approval"; readonly approval: InteractionState }
  | { readonly kind: "stop"; readonly turn: TurnState }
  | { readonly kind: "error"; readonly turn: TurnState };

/** Facts eve sent, in order, with the time of the line that carried them. */
function readSession(lines: ReadonlyArray<EveStreamLine>) {
  const turns = new Map<string, TurnState>();
  const parts = new Map<string, PartState>();
  const calls = new Map<string, CallState>();
  const interactions = new Map<string, InteractionState>();
  const slots: Array<Slot> = [];
  let modelId: string | null = null;
  let firstAt: Utc | null = null;
  let lastAt: Utc | null = null;
  let currentTurn: TurnState | null = null;
  let stopRequestedAt: Utc | null = null;

  const openPart = (partId: string, kind: PartState["kind"], at: Utc) => {
    const existing = parts.get(partId);
    if (existing !== undefined || currentTurn === null) return existing;
    const part: PartState = {
      partId,
      turnId: currentTurn.turnId,
      kind,
      startedAt: at,
      text: "",
      phase: null,
      interrupted: false,
      completedAt: null,
    };
    parts.set(partId, part);
    slots.push({ kind: "part", part });
    return part;
  };

  const applyFact = (fact: EveFact, at: Utc) => {
    if (isUnknownUnionMember(fact)) return;
    switch (fact.type) {
      case "delivery.admitted":
        if ("control" in fact.data.source && fact.data.source.control === "cancel") {
          stopRequestedAt = at;
        }
        return;
      case "turn.started": {
        const turn: TurnState = {
          turnId: fact.data.turnId,
          startedAt: at,
          status: "running",
          settledAt: null,
          userMessageId: null,
          hasUserMessage: false,
          stopRequestedAt: null,
          error: null,
        };
        turns.set(turn.turnId, turn);
        currentTurn = turn;
        return;
      }
      case "delivery.consumed": {
        const turn = turns.get(fact.data.turnId);
        const text = fact.data.parts.map((part) => part.text).join("\n");
        if (turn === undefined || text.trim() === "") return;
        const messageId = MessageId.make(fact.data.deliveryId);
        slots.push({
          kind: "user",
          turnId: turn.turnId,
          messageId,
          text,
          at,
          steer: turn.hasUserMessage,
        });
        turn.userMessageId ??= messageId;
        turn.hasUserMessage = true;
        return;
      }
      case "turn.paused": {
        const turn = turns.get(fact.data.turnId);
        if (turn !== undefined) turn.status = "waiting";
        return;
      }
      case "turn.settled": {
        const turn = turns.get(fact.data.turnId);
        if (turn === undefined) return;
        turn.settledAt = at;
        if (fact.data.outcome === "completed") turn.status = "completed";
        if (fact.data.outcome === "cancelled") {
          turn.status = "interrupted";
          turn.stopRequestedAt = stopRequestedAt ?? at;
          slots.push({ kind: "stop", turn });
        }
        if (fact.data.outcome === "failed") {
          turn.status = "failed";
          turn.error = fact.data;
          slots.push({ kind: "error", turn });
        }
        stopRequestedAt = null;
        if (currentTurn === turn) currentTurn = null;
        return;
      }
      case "model.started":
        modelId ??= fact.data.modelId;
        return;
      case "content.completed": {
        const part = openPart(fact.data.partId, fact.data.kind, at);
        if (part === undefined) return;
        part.text = fact.data.value;
        part.phase = fact.data.phase;
        part.interrupted = fact.data.interrupted === true;
        part.completedAt = at;
        return;
      }
      case "call.requested": {
        if (currentTurn === null) return;
        const call: CallState = {
          callId: fact.data.callId,
          turnId: currentTurn.turnId,
          capability: fact.data.capability,
          input: fact.data.input,
          requestedAt: at,
          startedAt: null,
          settled: null,
          question: null,
          childSessionId: null,
        };
        calls.set(call.callId, call);
        // eve's own renderers hide these too (`showsActivity` in eve/events).
        if (call.capability.kind !== "control" && call.capability.hidden !== true) {
          slots.push({ kind: "call", call });
        }
        return;
      }
      case "call.started": {
        const call = calls.get(fact.data.callId);
        if (call !== undefined) call.startedAt ??= at;
        return;
      }
      case "call.settled": {
        const call = calls.get(fact.data.callId);
        if (call !== undefined) call.settled = { ...fact.data, at };
        return;
      }
      case "interaction.opened": {
        const call = calls.get(fact.data.subject.callId);
        if (call === undefined) return;
        const interaction: InteractionState = {
          interactionId: fact.data.interactionId,
          turnId: call.turnId,
          openedAt: at,
          request: fact.data.request,
          callId: call.callId,
          settled: null,
        };
        interactions.set(interaction.interactionId, interaction);
        if (interaction.request.kind === "question") call.question = interaction;
        else slots.push({ kind: "approval", approval: interaction });
        return;
      }
      case "interaction.settled": {
        const interaction = interactions.get(fact.data.interactionId);
        if (interaction === undefined) return;
        interaction.settled = { ...fact.data, at };
        const turn = turns.get(interaction.turnId);
        if (turn?.status === "waiting") turn.status = "running";
        return;
      }
      case "child.opened": {
        const call = calls.get(fact.data.owner.callId);
        if (call !== undefined) call.childSessionId = fact.data.sessionId;
        return;
      }
    }
  };

  for (const line of lines) {
    if ("facts" in line) {
      firstAt ??= line.at;
      lastAt = line.at;
      for (const fact of line.facts) applyFact(fact, line.at);
      continue;
    }
    if (!("progress" in line) || lastAt === null) continue;
    const progress = line.progress;
    if (isUnknownUnionMember(progress) || progress.type !== "content.delta") continue;
    const part = openPart(progress.data.partId, progress.data.kind ?? "text", lastAt);
    if (part !== undefined && part.completedAt === null) part.text += progress.data.delta;
  }

  return { turns, calls, slots, modelId, firstAt, lastAt };
}

function stringField(input: unknown, key: string): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function stableJson(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

const BashOutput = Schema.Struct({
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
});
const decodeBashOutput = Schema.decodeUnknownOption(BashOutput);

const TaskListOutput = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      subject: Schema.String,
      status: Schema.Literals(["pending", "in_progress", "completed"]),
    }),
  ),
});
const decodeTaskListOutput = Schema.decodeUnknownOption(TaskListOutput);
const TASK_TOOLS = new Set(["add_task", "update_task", "list_tasks"]);
const TASK_STEP_STATUS = {
  pending: "pending",
  in_progress: "running",
  completed: "completed",
} as const satisfies Record<string, OrchestrationV2PlanStep["status"]>;

/** Which of T3's item kinds an eve tool becomes, as `openCodeToolProjectionKind` decides it. */
function eveToolProjectionKind(
  call: CallState,
): "command_execution" | "file_change" | "todo_list" | "subagent" | "dynamic_tool" {
  if (call.capability.kind === "agent") return "subagent";
  switch (call.capability.name) {
    case "bash":
      return "command_execution";
    case "write_file":
      return "file_change";
    default:
      return TASK_TOOLS.has(call.capability.name) &&
        Option.isSome(decodeTaskListOutput(call.settled?.output))
        ? "todo_list"
        : "dynamic_tool";
  }
}

/** The approval kinds OpenCode and ACP give the same tools (`openCodePermissionRequestKind`). */
function eveRequestKind(call: CallState): ProviderRequestKind {
  switch (eveToolProjectionKind(call)) {
    case "file_change":
      return "file-change";
    default:
      return call.capability.name === "read_file" ? "file-read" : "command";
  }
}

function callStatus(call: CallState, turn: TurnState): OrchestrationV2TurnItemStatus {
  const settled = call.settled;
  if (settled === null) {
    if (turn.status === "interrupted") return "interrupted";
    return call.startedAt === null ? "pending" : "running";
  }
  switch (settled.outcome) {
    case "completed": {
      const bash = decodeBashOutput(settled.output);
      // eve's bash completes when the command exits non-zero; T3 shows it failed, as `openCodeCommandFailed` does.
      return Option.isSome(bash) && bash.value.exitCode !== 0 ? "failed" : "completed";
    }
    case "failed":
      return "failed";
    case "rejected":
      return "cancelled";
  }
}

function interactionStatus(interaction: InteractionState): OrchestrationV2TurnItemStatus {
  if (interaction.settled === null) return "waiting";
  return interaction.settled.outcome === "accepted" ? "completed" : "cancelled";
}

export function eveThreadProjection(session: EveSession): OrchestrationV2ThreadProjection {
  const { turns, calls, slots, modelId, firstAt, lastAt } = readSession(session.lines);
  const threadId = ThreadId.make(session.sessionId);
  const now = lastAt ?? DateTime.makeUnsafe(0);
  const modelSelection = { instanceId: EVE_PROVIDER_INSTANCE_ID, model: modelId ?? "eve" };

  const base = (
    id: string,
    turnId: string,
    status: OrchestrationV2TurnItemStatus,
    startedAt: Utc,
    completedAt: Utc | null,
  ) => ({
    id: TurnItemId.make(id),
    threadId,
    runId: RunId.make(turnId),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status,
    title: null,
    startedAt,
    completedAt,
    updatedAt: completedAt ?? startedAt,
  });

  const callItem = (call: CallState, turn: TurnState): OrchestrationV2TurnItem => {
    const settled = call.settled;
    const status = callStatus(call, turn);
    const common = {
      ...base(
        `call:${call.callId}`,
        call.turnId,
        status,
        call.startedAt ?? call.requestedAt,
        settled?.at ?? null,
      ),
      title: call.capability.label ?? null,
      ...(settled?.outcome === "rejected" ? { toolNonExecutionKind: "declined" } : {}),
    };
    switch (eveToolProjectionKind(call)) {
      case "command_execution": {
        const bash = decodeBashOutput(settled?.output);
        return {
          ...common,
          type: "command_execution",
          input: stringField(call.input, "command") ?? stableJson(call.input),
          ...Option.match(bash, {
            onNone: () =>
              settled?.output === undefined ? {} : { output: stableJson(settled.output) },
            onSome: ({ stdout, stderr, exitCode }) => ({ output: stdout + stderr, exitCode }),
          }),
        };
      }
      case "file_change": {
        const content = stringField(call.input, "content");
        return {
          ...common,
          type: "file_change",
          fileName: stringField(call.input, "filePath") ?? call.capability.name,
          ...(content === undefined ? {} : { newStr: content }),
        };
      }
      case "todo_list":
        return {
          ...common,
          type: "todo_list",
          planId: PlanId.make(call.callId),
          steps: taskSteps(settled?.output),
        };
      case "subagent":
        return {
          ...common,
          type: "subagent",
          subagentId: NodeId.make(call.callId),
          origin: "provider_native",
          driver: EVE_DRIVER,
          providerInstanceId: EVE_PROVIDER_INSTANCE_ID,
          childThreadId: call.childSessionId === null ? null : ThreadId.make(call.childSessionId),
          prompt: stringField(call.input, "message") ?? stableJson(call.input),
          result:
            settled?.outcome === "completed" && settled.output !== undefined
              ? stableJson(settled.output)
              : null,
        };
      case "dynamic_tool":
        return {
          ...common,
          type: "dynamic_tool",
          toolName: call.capability.name,
          input: call.input,
          ...(settled?.output === undefined ? {} : { output: settled.output }),
        };
    }
  };

  const questionItem = (call: CallState, question: InteractionState): OrchestrationV2TurnItem => {
    const questionId = question.interactionId;
    const optionLabel = (optionId: string | undefined) =>
      question.request.options.find((option) => option.id === optionId)?.label;
    const answer =
      question.settled?.response.text ?? optionLabel(question.settled?.response.optionId);
    return {
      ...base(
        `call:${call.callId}`,
        call.turnId,
        interactionStatus(question),
        question.openedAt,
        question.settled?.at ?? null,
      ),
      type: "user_input_request",
      requestId: RuntimeRequestId.make(questionId),
      // eve asks one question per interaction; headers and descriptions fall back as OpenCode's do.
      questions: [
        {
          id: questionId,
          header: "Question 1",
          question: question.request.prompt,
          options: question.request.options.map((option) => ({
            label: option.label,
            description: option.label,
          })),
          allowCustomAnswer: question.request.allowFreeform,
        },
      ],
      ...(question.settled?.outcome === "accepted" && answer !== undefined
        ? {
            questionAnswer: {
              requestId: questionId,
              answers: { [questionId]: answer },
              attachmentsByQuestionId: {},
              questionTextById: { [questionId]: question.request.prompt },
            },
          }
        : {}),
    };
  };

  const items: Array<OrchestrationV2TurnItem> = [];
  for (const slot of slots) {
    switch (slot.kind) {
      case "user":
        items.push({
          ...base(`user:${slot.messageId}`, slot.turnId, "completed", slot.at, slot.at),
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: slot.messageId,
          inputIntent: slot.steer ? "steer" : "turn_start",
          text: slot.text,
          attachments: [],
        });
        break;
      case "part": {
        const { part } = slot;
        const turn = turns.get(part.turnId);
        // A part that never completed is dropped once its turn ends, as eve's client drops it.
        if (part.completedAt === null && (turn?.settledAt !== null || part.text === "")) break;
        const status = part.interrupted
          ? "interrupted"
          : part.completedAt === null
            ? "running"
            : "completed";
        const common = base(
          `part:${part.partId}`,
          part.turnId,
          status,
          part.startedAt,
          part.completedAt,
        );
        items.push(
          part.kind === "reasoning"
            ? {
                ...common,
                type: "reasoning",
                text: part.text,
                streaming: part.completedAt === null,
              }
            : {
                ...common,
                type: "assistant_message",
                // Only the turn's reply is an answer, as Claude's and ACP's adapters mark it.
                ...(part.phase === "reply" ? { phase: "final_answer" as const } : {}),
                messageId: MessageId.make(part.partId),
                text: part.text,
                streaming: part.completedAt === null,
              },
        );
        break;
      }
      case "call": {
        const turn = turns.get(slot.call.turnId);
        if (turn === undefined) break;
        items.push(
          slot.call.question === null
            ? callItem(slot.call, turn)
            : questionItem(slot.call, slot.call.question),
        );
        break;
      }
      case "approval": {
        const { approval } = slot;
        const call = calls.get(approval.callId);
        items.push({
          ...base(
            `approval:${approval.interactionId}`,
            approval.turnId,
            interactionStatus(approval),
            approval.openedAt,
            approval.settled?.at ?? null,
          ),
          type: "approval_request",
          requestId: RuntimeRequestId.make(approval.interactionId),
          requestKind: call === undefined ? "command" : eveRequestKind(call),
          prompt: approval.request.prompt,
        });
        break;
      }
      case "stop": {
        const { turn } = slot;
        const requestId = `stop-request:${turn.turnId}`;
        const settledAt = turn.settledAt ?? now;
        items.push(
          {
            ...base(
              requestId,
              turn.turnId,
              "completed",
              turn.stopRequestedAt ?? settledAt,
              turn.stopRequestedAt ?? settledAt,
            ),
            type: "run_interrupt_request",
            message: RUN_STOPPED_BY_USER_REASON,
          },
          {
            ...base(`stop-result:${turn.turnId}`, turn.turnId, "interrupted", settledAt, settledAt),
            parentItemId: TurnItemId.make(requestId),
            type: "run_interrupt_result",
            message: RUN_STOPPED_BY_USER_REASON,
          },
        );
        break;
      }
      case "error": {
        const { turn } = slot;
        const error = turn.error;
        if (error?.outcome !== "failed") break;
        const settledAt = turn.settledAt ?? now;
        items.push({
          ...base(`error:${turn.turnId}`, turn.turnId, "failed", settledAt, settledAt),
          type: "error",
          failure: {
            class: "unknown",
            message: (error.error.message.trim() || error.error.code).slice(0, 4_096),
            code: error.error.code.slice(0, 128),
            retryable: null,
          },
        });
        break;
      }
    }
  }
  const turnItems = items.map((item, ordinal) => ({ ...item, ordinal }));

  const runs = [...turns.values()].map((turn, index): OrchestrationV2Run => ({
    id: RunId.make(turn.turnId),
    threadId,
    ordinal: index + 1,
    providerInstanceId: EVE_PROVIDER_INSTANCE_ID,
    modelSelection,
    providerThreadId: null,
    userMessageId: turn.userMessageId ?? MessageId.make(turn.turnId),
    rootNodeId: null,
    activeAttemptId: null,
    status: turn.status,
    requestedAt: turn.startedAt,
    startedAt: turn.startedAt,
    completedAt: turn.settledAt,
    checkpointId: null,
    contextHandoffId: null,
  }));

  const taskLists = turnItems.filter(
    (item): item is Extract<OrchestrationV2TurnItem, { type: "todo_list" }> =>
      item.type === "todo_list",
  );
  // As Claude's adapter does, each new list supersedes the one before it.
  const plans = taskLists.map((item, index): OrchestrationV2PlanArtifact => ({
    id: item.planId,
    threadId,
    runId: item.runId,
    nodeId: NodeId.make(item.planId),
    status:
      index < taskLists.length - 1
        ? "superseded"
        : item.steps.every((step) => step.status === "completed")
          ? "completed"
          : "active",
    kind: "todo_list",
    steps: item.steps,
  }));

  const createdAt = firstAt ?? now;
  return {
    thread: {
      id: threadId,
      projectId: EVE_PROJECT_ID,
      title: session.title,
      providerInstanceId: EVE_PROVIDER_INSTANCE_ID,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    runs,
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans,
    turnItems,
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: turnItems.map((item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    })),
    updatedAt: now,
  };
}

function taskSteps(output: unknown): ReadonlyArray<OrchestrationV2PlanStep> {
  return Option.match(decodeTaskListOutput(output), {
    onNone: () => [],
    onSome: ({ tasks }) =>
      tasks.map((task) => ({
        id: task.id,
        text: task.subject,
        status: TASK_STEP_STATUS[task.status],
      })),
  });
}
