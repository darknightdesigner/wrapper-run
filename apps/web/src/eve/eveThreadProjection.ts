import {
  GUEST_MESSAGE_MAX_LENGTH,
  GUEST_NAME_MAX_LENGTH,
  GuestMessageId,
  MessageId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RUN_STOPPED_BY_PROVIDER_REASON,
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

interface EveSession {
  readonly sessionId: string;
  readonly title: string;
  readonly lines: ReadonlyArray<EveStreamLine>;
  /** Pre-resolved `ValueReference.ref` payloads fetched through eve's client. */
  readonly resolvedValues?: Readonly<Record<string, unknown>>;
  /** The signed-in viewer's principal id; messages from other user principals carry sender attribution. */
  readonly viewerPrincipalId?: string;
  /** Display names keyed by principal id, used when another person sent a message. */
  readonly principalNames?: Readonly<Record<string, string>>;
}

type Fact<Type extends string> = Extract<EveFact, { readonly type: Type }>;
type FactData<Type extends string> = Fact<Type>["data"];
type Utc = DateTime.Utc;
type FactScope = Fact<"call.requested">["scope"];
type DeliverySource = NonNullable<FactData<"delivery.admitted">["source"]>;
type DeliveryPrincipal = NonNullable<FactData<"delivery.admitted">["principal"]>;
type ImportedMessage = NonNullable<FactData<"delivery.consumed">["history"]>[number];
type ValueReference = NonNullable<FactData<"content.completed">["valueRef"]>;
type EveError = NonNullable<FactData<"turn.settled">["error"]>;

interface DeliveryMeta {
  readonly source: DeliverySource;
  readonly principal?: DeliveryPrincipal;
}

// eve's own `failure` selector falls back to these codes; its English sentences would need
// translating, so the error row shows the code.
const TURN_FAILED: EveError = { code: "TURN_FAILED", message: "" };
const SESSION_FAILED: EveError = { code: "SESSION_FAILED", message: "" };

interface TurnState {
  readonly turnId: string;
  readonly startedAt: Utc;
  readonly freshContext: boolean;
  status: OrchestrationV2Run["status"];
  settledAt: Utc | null;
  userMessageId: MessageId | null;
  stoppedBy: { readonly at: Utc } | null;
  error: EveError | null;
}

interface CompactionState {
  readonly changeId: string;
  readonly turnId: string | null;
  readonly startedAt: Utc;
  readonly beforeTokenCount?: number;
  settled: {
    readonly outcome: string;
    readonly error?: EveError;
    readonly at: Utc;
  } | null;
}

interface PartState {
  readonly partId: string;
  readonly turnId: string;
  runId: string | null;
  kind: "text" | "reasoning";
  readonly startedAt: Utc;
  text: string;
  isReply: boolean;
  interrupted: boolean;
  completedAt: Utc | null;
  /** eve's client drops a part its model run ended without finishing, or that became a file. */
  dropped: boolean;
}

interface InteractionState {
  readonly interactionId: string;
  readonly turnId: string;
  readonly openedAt: Utc;
  readonly request: FactData<"interaction.opened">["request"];
  readonly call: CallState | null;
  settled: (FactData<"interaction.settled"> & { readonly at: Utc }) | null;
}

interface CallState {
  readonly callId: string;
  readonly turnId: string;
  readonly runId: string | null;
  readonly parentCallId: string | null;
  readonly capability: FactData<"call.requested">["capability"];
  readonly input: unknown;
  readonly inputError: FactData<"call.requested">["inputError"];
  readonly requestedAt: Utc;
  startedAt: Utc | null;
  settled: (FactData<"call.settled"> & { readonly at: Utc; readonly order: number }) | null;
  question: InteractionState | null;
  childSessionId: string | null;
}

type Slot =
  | {
      readonly kind: "imported";
      readonly deliveryId: string;
      readonly index: number;
      readonly message: ImportedMessage;
      readonly at: Utc;
    }
  | {
      readonly kind: "user";
      readonly turnId: string;
      readonly messageId: MessageId;
      readonly text: string;
      readonly at: Utc;
      readonly steer: boolean;
      readonly byAgent: boolean;
      readonly principal?: DeliveryPrincipal;
    }
  | { readonly kind: "part"; readonly part: PartState }
  | { readonly kind: "call"; readonly call: CallState }
  | { readonly kind: "approval"; readonly approval: InteractionState }
  | { readonly kind: "question"; readonly question: InteractionState }
  | { readonly kind: "compaction"; readonly compaction: CompactionState }
  | { readonly kind: "end"; readonly turn: TurnState };

function resolveRef(
  reference: ValueReference | undefined,
  resolvedValues: Readonly<Record<string, unknown>> | undefined,
): unknown {
  if (
    reference?.ref !== undefined &&
    resolvedValues !== undefined &&
    Object.hasOwn(resolvedValues, reference.ref) &&
    resolvedValues[reference.ref] !== undefined
  ) {
    return resolvedValues[reference.ref];
  }
  return reference?.preview;
}

function partText(
  data: FactData<"content.completed">,
  resolvedValues: Readonly<Record<string, unknown>> | undefined,
): string {
  if (typeof data.value === "string") return data.value;
  const resolved =
    data.valueRef?.ref !== undefined &&
    resolvedValues !== undefined &&
    Object.hasOwn(resolvedValues, data.valueRef.ref)
      ? resolvedValues[data.valueRef.ref]
      : undefined;
  if (typeof resolved === "string") return resolved;
  if (resolved !== undefined) return stableJson(resolved);
  return data.fallbackText ?? data.valueRef?.preview ?? "";
}

function readSession(
  lines: ReadonlyArray<EveStreamLine>,
  resolvedValues: Readonly<Record<string, unknown>> | undefined,
) {
  const turns = new Map<string, TurnState>();
  const parts = new Map<string, PartState>();
  const calls = new Map<string, CallState>();
  const interactions = new Map<string, InteractionState>();
  const compactions = new Map<string, CompactionState>();
  const deliveries = new Map<string, DeliveryMeta>();
  const slots: Array<Slot> = [];
  const models = new Map<string, string>();
  const abandonedRuns = new Set<string>();
  const otherKindParts = new Set<string>();
  let sessionError: EveError | null = null;
  let firstAt: Utc | null = null;
  let lastAt: Utc | null = null;
  let currentTurnId: string | null = null;
  let settledOrder = 0;

  const turnOf = (scope: FactScope) => turns.get(scope?.turnId ?? currentTurnId ?? "");

  const openPart = (
    partId: string,
    kind: string,
    runId: string | undefined,
    turn: TurnState | undefined,
    at: Utc,
  ) => {
    const existing = parts.get(partId);
    if (existing !== undefined || turn === undefined || otherKindParts.has(partId)) {
      return existing;
    }
    if (kind !== "text" && kind !== "reasoning") {
      otherKindParts.add(partId);
      return undefined;
    }
    const part: PartState = {
      partId,
      turnId: turn.turnId,
      runId: runId ?? null,
      kind,
      startedAt: at,
      text: "",
      isReply: false,
      interrupted: false,
      completedAt: null,
      dropped: false,
    };
    parts.set(partId, part);
    slots.push({ kind: "part", part });
    return part;
  };

  const applyFact = (fact: EveFact, at: Utc) => {
    if (isUnknownUnionMember(fact)) return;
    switch (fact.type) {
      case "delivery.admitted":
        deliveries.set(fact.data.deliveryId, {
          source: fact.data.source ?? {},
          ...(fact.data.principal === undefined ? {} : { principal: fact.data.principal }),
        });
        return;
      case "turn.started": {
        const turn: TurnState = {
          turnId: fact.data.turnId,
          startedAt: at,
          freshContext: turns.size > 0 && fact.data.follows === null,
          status: "running",
          settledAt: null,
          userMessageId: null,
          stoppedBy: null,
          error: null,
        };
        turns.set(turn.turnId, turn);
        currentTurnId = turn.turnId;
        return;
      }
      case "delivery.consumed": {
        const turn = turns.get(fact.data.turnId);
        if (fact.data.history !== undefined) {
          for (const [index, message] of fact.data.history.entries()) {
            slots.push({
              kind: "imported",
              deliveryId: fact.data.deliveryId,
              index,
              message,
              at,
            });
          }
        }
        const text = fact.data.parts
          .flatMap((part) => ("text" in part ? [part.text] : []))
          .join("\n");
        if (turn === undefined || text.trim() === "") return;
        const messageId = MessageId.make(fact.data.deliveryId);
        const delivery = deliveries.get(fact.data.deliveryId);
        slots.push({
          kind: "user",
          turnId: turn.turnId,
          messageId,
          text,
          at,
          steer: turn.userMessageId !== null,
          byAgent: delivery?.source.channel === "subagent",
          ...(delivery?.principal === undefined ? {} : { principal: delivery.principal }),
        });
        turn.userMessageId ??= messageId;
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
        if (currentTurnId === turn.turnId) currentTurnId = null;
        switch (fact.data.outcome) {
          case "completed":
            turn.status = "completed";
            return;
          case "cancelled": {
            const cause = fact.data.cause?.deliveryId;
            turn.status = "interrupted";
            turn.stoppedBy =
              cause !== undefined && deliveries.get(cause)?.source.control === "cancel"
                ? { at }
                : null;
            slots.push({ kind: "end", turn });
            return;
          }
          default:
            turn.status = "failed";
            turn.error = fact.data.error ?? TURN_FAILED;
            slots.push({ kind: "end", turn });
            return;
        }
      }
      case "session.ended": {
        if (fact.data.outcome !== "failed") return;
        const error = fact.data.error ?? SESSION_FAILED;
        // A failing session ends its turn cancelled; eve's `failure(view, turnId)` reads the
        // session's error for that turn, so it fails here instead of reading as a stop.
        const failedTurn =
          fact.data.cause?.turnId === undefined
            ? [...turns.values()].at(-1)
            : turns.get(fact.data.cause.turnId);
        if (failedTurn?.status === "interrupted" && failedTurn.stoppedBy === null) {
          failedTurn.status = "failed";
          failedTurn.error = error;
        } else {
          sessionError = error;
        }
        return;
      }
      case "model.started": {
        const turn = turnOf(fact.scope);
        if (turn !== undefined && !models.has(turn.turnId)) {
          models.set(turn.turnId, fact.data.modelId);
        }
        return;
      }
      case "model.settled":
        // As eve's client folds it: a run's unfinished parts go when the run ends, and an
        // abandoned run's work is hidden, since a new run tries again.
        for (const part of parts.values()) {
          if (part.runId === fact.data.runId && part.completedAt === null) part.dropped = true;
        }
        if (fact.data.outcome === "abandoned") abandonedRuns.add(fact.data.runId);
        return;
      case "context.started": {
        if (fact.data.kind !== "compaction" || compactions.has(fact.data.changeId)) return;
        const compaction: CompactionState = {
          changeId: fact.data.changeId,
          turnId: fact.data.turnId ?? fact.scope?.turnId ?? currentTurnId,
          startedAt: at,
          ...(fact.data.trigger?.inputTokens === undefined
            ? {}
            : { beforeTokenCount: fact.data.trigger.inputTokens }),
          settled: null,
        };
        compactions.set(compaction.changeId, compaction);
        slots.push({ kind: "compaction", compaction });
        return;
      }
      case "context.settled": {
        if (fact.data.kind !== "compaction") return;
        let compaction = compactions.get(fact.data.changeId);
        if (compaction === undefined) {
          compaction = {
            changeId: fact.data.changeId,
            turnId: fact.scope?.turnId ?? currentTurnId,
            startedAt: at,
            settled: null,
          };
          compactions.set(compaction.changeId, compaction);
          slots.push({ kind: "compaction", compaction });
        }
        compaction.settled = {
          outcome: fact.data.outcome,
          ...(fact.data.error === undefined ? {} : { error: fact.data.error }),
          at,
        };
        return;
      }
      case "content.completed": {
        const { kind } = fact.data;
        const part = openPart(fact.data.partId, kind, fact.data.runId, turnOf(fact.scope), at);
        if (part === undefined) return;
        if (part.runId === null && fact.data.runId !== undefined) part.runId = fact.data.runId;
        // The record that announced the part's kind can be missing; the finished part says it.
        if (kind === "text" || kind === "reasoning") part.kind = kind;
        else part.dropped = true;
        part.text = partText(fact.data, resolvedValues);
        part.isReply = fact.data.phase === "reply";
        part.interrupted = fact.data.interrupted === true;
        part.completedAt = at;
        return;
      }
      case "call.requested": {
        const turn = turnOf(fact.scope);
        if (turn === undefined) return;
        const call: CallState = {
          callId: fact.data.callId,
          turnId: turn.turnId,
          runId: fact.data.owner.runId ?? null,
          parentCallId: fact.data.owner.callId ?? null,
          capability: fact.data.capability,
          input: fact.data.input ?? resolveRef(fact.data.inputRef, resolvedValues) ?? null,
          inputError: fact.data.inputError,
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
        if (call !== undefined) {
          settledOrder += 1;
          call.settled = { ...fact.data, at, order: settledOrder };
        }
        return;
      }
      case "interaction.opened": {
        const { callId } = fact.data.subject;
        const call = callId === undefined ? null : (calls.get(callId) ?? null);
        const turn = call === null ? turnOf(fact.scope) : turns.get(call.turnId);
        const { kind } = fact.data.request;
        if (turn === undefined || (kind !== "approval" && kind !== "question")) return;
        const interaction: InteractionState = {
          interactionId: fact.data.interactionId,
          turnId: turn.turnId,
          openedAt: at,
          request: fact.data.request,
          call,
          settled: null,
        };
        interactions.set(interaction.interactionId, interaction);
        if (kind === "approval") slots.push({ kind: "approval", approval: interaction });
        // A question about a tool call takes the tool's place; one relayed from a subagent's own
        // session, or about no call, stands on its own.
        else if (call !== null && call.capability.kind !== "agent") call.question = interaction;
        else slots.push({ kind: "question", question: interaction });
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
        const call = calls.get(fact.data.owner.callId ?? "");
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
    const turn = turns.get(currentTurnId ?? "");
    const { partId, kind, delta } = progress.data;
    // A continuation chunk omits `kind`; if we missed the opening chunk, ignore it rather than
    // guessing reply text (matches eve's client).
    const part =
      kind === undefined
        ? parts.get(partId)
        : openPart(partId, kind, progress.scope?.runId, turn, lastAt);
    if (part !== undefined && part.completedAt === null) part.text += delta;
  }

  return { turns, calls, slots, models, abandonedRuns, sessionError, firstAt, lastAt };
}

function stringField(input: unknown, key: string): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function rawStringField(input: unknown, key: string): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function stableJson(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

const NAME_SEPARATORS = /[\s_-]+/u;

/** eve's `displayTitle`: what eve's own client calls a tool that has no label. */
function eveDisplayTitle(name: string): string {
  const lastSegment = name.split("__").findLast((segment) => segment !== "") ?? name;
  const words = lastSegment
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .split(NAME_SEPARATORS)
    .filter((word) => word !== "")
    .map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()));
  const display = words.length === 0 ? name : words.join(" ");
  return display.charAt(0).toUpperCase() + display.slice(1);
}

const BashOutput = Schema.Struct({
  exitCode: Schema.Int,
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

/** The list a task tool returned. Failed or unrun calls changed nothing, as in Claude's adapter. */
function taskSteps(
  call: CallState,
  output: unknown,
): ReadonlyArray<OrchestrationV2PlanStep> | null {
  if (!TASK_TOOLS.has(call.capability.name) || call.settled?.outcome !== "completed") return null;
  return Option.match(decodeTaskListOutput(output), {
    onNone: () => null,
    onSome: ({ tasks }) =>
      tasks.map((task) => ({
        id: task.id,
        text: task.subject,
        status: TASK_STEP_STATUS[task.status],
      })),
  });
}

/** Which of T3's item kinds an eve tool becomes; only tools with a recorded sample get their own. */
function eveToolProjectionKind(
  call: CallState,
): "command_execution" | "file_change" | "subagent" | "dynamic_tool" {
  if (call.capability.kind === "agent") return "subagent";
  switch (call.capability.name) {
    case "bash":
      return "command_execution";
    case "write_file":
      return "file_change";
    default:
      return "dynamic_tool";
  }
}

/** The approval kinds OpenCode and ACP give the same tools (`openCodePermissionRequestKind`). */
function eveRequestKind(call: CallState | null): ProviderRequestKind {
  if (call === null) return "command";
  if (eveToolProjectionKind(call) === "file_change" || call.capability.name === "save_file") {
    return "file-change";
  }
  return call.capability.name === "read_file" ? "file-read" : "command";
}

function callStatus(
  call: CallState,
  turn: TurnState | undefined,
  output: unknown,
): OrchestrationV2TurnItemStatus {
  const settled = call.settled;
  if (settled === null) {
    if (turn?.settledAt != null) return "interrupted";
    return call.startedAt === null ? "pending" : "running";
  }
  // eve's own `callState` reads interrupted and abandoned calls as cancelled, anything else as failed.
  switch (settled.outcome) {
    case "completed": {
      const bash =
        eveToolProjectionKind(call) === "command_execution"
          ? decodeBashOutput(output)
          : Option.none();
      // eve's bash completes when the command exits non-zero; T3 shows it failed, as `openCodeCommandFailed` does.
      return Option.isSome(bash) && bash.value.exitCode !== 0 ? "failed" : "completed";
    }
    case "rejected":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    default:
      return "failed";
  }
}

/** As the orchestrator settles a request: accepted completes it, every other ending cancels it. */
function interactionStatus(
  interaction: InteractionState,
  turn: TurnState | undefined,
): OrchestrationV2TurnItemStatus {
  if (interaction.settled === null) {
    return turn?.settledAt != null ? "interrupted" : "waiting";
  }
  return interaction.settled.outcome === "accepted" ? "completed" : "cancelled";
}

function compactionStatus(
  compaction: CompactionState,
  turn: TurnState | undefined,
): OrchestrationV2TurnItemStatus {
  if (compaction.settled === null) {
    return turn?.settledAt != null ? "interrupted" : "running";
  }
  switch (compaction.settled.outcome) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
      return "interrupted";
    default:
      return "cancelled";
  }
}

export function eveThreadProjection(session: EveSession): OrchestrationV2ThreadProjection {
  const { turns, calls, slots, models, abandonedRuns, sessionError, firstAt, lastAt } = readSession(
    session.lines,
    session.resolvedValues,
  );
  const threadId = ThreadId.make(session.sessionId);
  const now = lastAt ?? DateTime.makeUnsafe(0);
  const modelSelectionOf = (turnId: string | null) => ({
    instanceId: EVE_PROVIDER_INSTANCE_ID,
    model: models.get(turnId ?? "") ?? [...models.values()].at(-1) ?? "eve",
  });

  const base = (
    id: string,
    turnId: string | null,
    status: OrchestrationV2TurnItemStatus,
    startedAt: Utc,
    completedAt: Utc | null,
  ) => ({
    id: TurnItemId.make(id),
    threadId,
    runId: turnId === null ? null : RunId.make(turnId),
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

  // eve's `callOutputSource`: a completed call can point at the call that carries its output.
  const outputSource = (call: CallState): CallState | undefined => {
    const seen = new Set<string>();
    let current: CallState | undefined = call;
    while (current !== undefined && !seen.has(current.callId)) {
      seen.add(current.callId);
      const settled = current.settled;
      if (settled?.outcome !== "completed" || settled.outputOf === undefined) return current;
      current = calls.get(settled.outputOf.callId);
    }
    return undefined;
  };

  const outputOf = (call: CallState): unknown => {
    if (call.settled === null) return undefined;
    const source = outputSource(call)?.settled;
    return (
      source?.output ??
      resolveRef(source?.outputRef, session.resolvedValues) ??
      call.settled.error?.message ??
      call.inputError?.message
    );
  };

  // eve's client hides an abandoned call and the work of an abandoned run (including nested calls).
  const hiddenCall = (call: CallState): boolean => {
    const seen = new Set<string>();
    let current: CallState | undefined = call;
    while (current !== undefined && !seen.has(current.callId)) {
      seen.add(current.callId);
      if (
        current.settled?.outcome === "abandoned" ||
        (current.runId !== null && abandonedRuns.has(current.runId))
      ) {
        return true;
      }
      current = current.parentCallId === null ? undefined : calls.get(current.parentCallId);
    }
    return false;
  };

  const renderedCall = (call: CallState): boolean =>
    call.capability.kind !== "control" && call.capability.hidden !== true && !hiddenCall(call);

  const callItem = (call: CallState): OrchestrationV2TurnItem => {
    const settled = call.settled;
    const output = outputOf(call);
    const parent = call.parentCallId === null ? undefined : calls.get(call.parentCallId);
    const parentItemId =
      parent !== undefined && renderedCall(parent)
        ? TurnItemId.make(`call:${parent.callId}`)
        : null;
    const common = {
      ...base(
        `call:${call.callId}`,
        call.turnId,
        callStatus(call, turns.get(call.turnId), output),
        call.startedAt ?? call.requestedAt,
        settled?.at ?? null,
      ),
      parentItemId,
      // eve's own `callLabel`.
      title: settled?.label ?? call.capability.label ?? eveDisplayTitle(call.capability.name),
      ...(settled?.outcome === "rejected" ? { toolNonExecutionKind: "declined" } : {}),
    };
    switch (eveToolProjectionKind(call)) {
      case "command_execution":
        return {
          ...common,
          type: "command_execution",
          input: stringField(call.input, "command") ?? stableJson(call.input),
          ...Option.match(decodeBashOutput(output), {
            onNone: () => (output === undefined ? {} : { output: stableJson(output) }),
            onSome: ({ stdout, stderr, exitCode }) => ({ output: stdout + stderr, exitCode }),
          }),
        };
      case "file_change": {
        const content = rawStringField(call.input, "content");
        return {
          ...common,
          type: "file_change",
          fileName: stringField(call.input, "filePath") ?? call.capability.name,
          ...(content === undefined ? {} : { newStr: content }),
        };
      }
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
            settled?.outcome === "completed" && output !== undefined ? stableJson(output) : null,
        };
      case "dynamic_tool":
        return {
          ...common,
          type: "dynamic_tool",
          toolName: call.capability.name.trim() || null,
          input: call.input,
          ...(output === undefined ? {} : { output }),
        };
    }
  };

  const questionItem = (id: string, question: InteractionState): OrchestrationV2TurnItem => {
    const questionId = question.interactionId;
    const options = question.request.options ?? [];
    const response = question.settled?.response;
    const optionId = stringField(response, "optionId");
    const answer =
      stringField(response, "text") ?? options.find((option) => option.id === optionId)?.label;
    const turn = turns.get(question.turnId);
    return {
      ...base(
        id,
        question.turnId,
        interactionStatus(question, turn),
        question.openedAt,
        question.settled?.at ?? turn?.settledAt ?? null,
      ),
      type: "user_input_request",
      requestId: RuntimeRequestId.make(questionId),
      // eve asks one question per interaction; the fallbacks are OpenCode's.
      questions: [
        {
          id: questionId,
          header: question.request.title?.trim() || "Question 1",
          question: question.request.prompt,
          options: options.map((option) => ({
            label: option.label,
            description: option.description?.trim() || option.label,
          })),
          ...(question.request.allowFreeform === undefined
            ? {}
            : { allowCustomAnswer: question.request.allowFreeform }),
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

  // As Claude's adapter does for TaskCreate, TaskUpdate and TaskList: each call keeps its own row,
  // and one task list per turn shows the latest settled list, placed where the first change landed.
  const taskListByTurn = new Map<
    string,
    {
      readonly firstCallId: string;
      steps: ReadonlyArray<OrchestrationV2PlanStep>;
      at: Utc;
      order: number;
    }
  >();
  for (const slot of slots) {
    if (slot.kind !== "call" || hiddenCall(slot.call)) continue;
    const steps = taskSteps(slot.call, outputOf(slot.call));
    const settled = slot.call.settled;
    if (steps === null || settled === null) continue;
    const existing = taskListByTurn.get(slot.call.turnId);
    if (existing === undefined) {
      taskListByTurn.set(slot.call.turnId, {
        firstCallId: slot.call.callId,
        steps,
        at: settled.at,
        order: settled.order,
      });
    } else if (settled.order > existing.order) {
      existing.steps = steps;
      existing.at = settled.at;
      existing.order = settled.order;
    }
  }

  const importedItems = (
    deliveryId: string,
    index: number,
    message: ImportedMessage,
    at: Utc,
  ): ReadonlyArray<OrchestrationV2TurnItem> => {
    const prefix = `imported:${deliveryId}:${index}`;
    if (message.role === "user") {
      const text =
        message.text.trim() !== ""
          ? message.text
          : (message.parts ?? [])
              .flatMap((part) =>
                !isUnknownUnionMember(part) && part.type === "text" ? [part.text] : [],
              )
              .join("\n");
      if (text.trim() === "") return [];
      return [
        {
          ...base(prefix, null, "completed", at, at),
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make(prefix),
          inputIntent: "turn_start",
          text,
          attachments: [],
        },
      ];
    }
    if (message.role !== "assistant") return [];
    const parts = message.parts;
    if (parts !== undefined && parts.length > 0) {
      const result: Array<OrchestrationV2TurnItem> = [];
      let lastTextIndex = -1;
      for (const [partIndex, part] of parts.entries()) {
        if (!isUnknownUnionMember(part) && part.type === "text" && part.text.trim() !== "") {
          lastTextIndex = partIndex;
        }
      }
      for (const [partIndex, part] of parts.entries()) {
        if (isUnknownUnionMember(part)) continue;
        const partId = `${prefix}:part:${partIndex}`;
        if (part.type === "text") {
          if (part.text.trim() === "") continue;
          result.push({
            ...base(partId, null, "completed", at, at),
            type: "assistant_message",
            ...(partIndex === lastTextIndex ? { phase: "final_answer" as const } : {}),
            messageId: MessageId.make(partId),
            text: part.text,
            streaming: false,
          });
          continue;
        }
        if (part.type === "tool") {
          const input = part.input ?? {};
          const output = part.error ?? part.output;
          const bash = part.name === "bash" ? decodeBashOutput(part.output) : Option.none();
          const status: OrchestrationV2TurnItemStatus =
            part.error !== undefined || (Option.isSome(bash) && bash.value.exitCode !== 0)
              ? "failed"
              : "completed";
          const common = {
            ...base(partId, null, status, at, at),
            title: eveDisplayTitle(part.name),
          };
          if (part.name === "bash") {
            result.push({
              ...common,
              type: "command_execution",
              input: stringField(input, "command") ?? stableJson(input),
              ...Option.match(bash, {
                onNone: () => (output === undefined ? {} : { output: stableJson(output) }),
                onSome: ({ stdout, stderr, exitCode }) => ({ output: stdout + stderr, exitCode }),
              }),
            });
          } else if (part.name === "write_file") {
            const content = rawStringField(input, "content");
            result.push({
              ...common,
              type: "file_change",
              fileName: stringField(input, "filePath") ?? part.name,
              ...(content === undefined ? {} : { newStr: content }),
            });
          } else {
            result.push({
              ...common,
              type: "dynamic_tool",
              toolName: part.name.trim() || null,
              input,
              ...(output === undefined ? {} : { output }),
            });
          }
        }
      }
      if (result.length > 0) return result;
    }
    if (message.text.trim() === "") return [];
    return [
      {
        ...base(prefix, null, "completed", at, at),
        type: "assistant_message",
        phase: "final_answer",
        messageId: MessageId.make(prefix),
        text: message.text,
        streaming: false,
      },
    ];
  };

  const guestContextFor = (
    messageId: MessageId,
    text: string,
    principal: DeliveryPrincipal | undefined,
  ) => {
    if (
      principal === undefined ||
      principal.type !== "user" ||
      session.viewerPrincipalId === undefined ||
      principal.id === session.viewerPrincipalId
    ) {
      return undefined;
    }
    const rawName = session.principalNames?.[principal.id]?.trim() || principal.id.trim();
    const name = rawName.slice(0, GUEST_NAME_MAX_LENGTH).trim();
    if (name === "") return undefined;
    return {
      version: 1 as const,
      guest: {
        guestMessageId: GuestMessageId.make(messageId),
        name,
        text: text.slice(0, GUEST_MESSAGE_MAX_LENGTH),
      },
      records: [],
    };
  };

  const items: Array<OrchestrationV2TurnItem> = [];
  for (const slot of slots) {
    if (slot.kind === "call" && hiddenCall(slot.call)) continue;
    switch (slot.kind) {
      case "imported":
        items.push(...importedItems(slot.deliveryId, slot.index, slot.message, slot.at));
        break;
      case "user": {
        const turn = turns.get(slot.turnId);
        const context = slot.byAgent
          ? undefined
          : guestContextFor(slot.messageId, slot.text, slot.principal);
        items.push({
          ...base(`user:${slot.messageId}`, slot.turnId, "completed", slot.at, slot.at),
          type: "user_message",
          // A subagent's task came from its parent agent (`NATIVE_SUBAGENT_TURN_ORIGIN`).
          ...(slot.byAgent
            ? { createdBy: "agent", creationSource: "provider" }
            : { createdBy: "user", creationSource: "web" }),
          ...(context === undefined ? {} : { context }),
          ...(!slot.steer && turn?.freshContext ? { freshContext: true } : {}),
          messageId: slot.messageId,
          inputIntent: slot.steer ? "steer" : "turn_start",
          text: slot.text,
          attachments: [],
        });
        break;
      }
      case "part": {
        const { part } = slot;
        const turn = turns.get(part.turnId);
        if (part.dropped || (part.runId !== null && abandonedRuns.has(part.runId))) break;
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
                ...(part.isReply ? { phase: "final_answer" as const } : {}),
                messageId: MessageId.make(part.partId),
                text: part.text,
                streaming: part.completedAt === null,
              },
        );
        break;
      }
      case "call": {
        const { call } = slot;
        items.push(
          call.question === null
            ? callItem(call)
            : questionItem(`call:${call.callId}`, call.question),
        );
        const taskList = taskListByTurn.get(call.turnId);
        if (taskList?.firstCallId === call.callId) {
          items.push({
            ...base(`tasks:${call.turnId}`, call.turnId, "completed", taskList.at, taskList.at),
            type: "todo_list",
            planId: PlanId.make(`tasks:${call.turnId}`),
            steps: taskList.steps,
          });
        }
        break;
      }
      case "question":
        if (slot.question.call !== null && hiddenCall(slot.question.call)) break;
        items.push(questionItem(`question:${slot.question.interactionId}`, slot.question));
        break;
      case "approval": {
        const { approval } = slot;
        if (approval.call !== null && hiddenCall(approval.call)) break;
        const turn = turns.get(approval.turnId);
        items.push({
          ...base(
            `approval:${approval.interactionId}`,
            approval.turnId,
            interactionStatus(approval, turn),
            approval.openedAt,
            approval.settled?.at ?? turn?.settledAt ?? null,
          ),
          type: "approval_request",
          requestId: RuntimeRequestId.make(approval.interactionId),
          requestKind: eveRequestKind(approval.call),
          prompt: approval.request.prompt,
        });
        break;
      }
      case "compaction": {
        const { compaction } = slot;
        const turn = compaction.turnId === null ? undefined : turns.get(compaction.turnId);
        const beforeTokenCount =
          compaction.beforeTokenCount !== undefined &&
          Number.isInteger(compaction.beforeTokenCount) &&
          compaction.beforeTokenCount >= 0
            ? compaction.beforeTokenCount
            : undefined;
        const rawSummary = compaction.settled?.error?.message;
        const summary = rawSummary
          ? redactErrorCredentials(rawSummary).trim() || undefined
          : undefined;
        items.push({
          ...base(
            `compaction:${compaction.changeId}`,
            compaction.turnId,
            compactionStatus(compaction, turn),
            compaction.startedAt,
            compaction.settled?.at ?? turn?.settledAt ?? null,
          ),
          type: "compaction",
          driver: EVE_DRIVER,
          ...(beforeTokenCount === undefined ? {} : { beforeTokenCount }),
          ...(summary === undefined ? {} : { summary }),
        });
        break;
      }
      case "end": {
        const { turn } = slot;
        const settledAt = turn.settledAt ?? now;
        if (turn.status === "failed") {
          items.push(
            errorItem(
              base(`error:${turn.turnId}`, turn.turnId, "failed", settledAt, settledAt),
              turn.error ?? TURN_FAILED,
            ),
          );
          break;
        }
        const requestId = `stop-request:${turn.turnId}`;
        if (turn.stoppedBy !== null) {
          items.push({
            ...base(requestId, turn.turnId, "completed", turn.stoppedBy.at, turn.stoppedBy.at),
            type: "run_interrupt_request",
            message: RUN_STOPPED_BY_USER_REASON,
          });
        }
        items.push({
          ...base(`stop-result:${turn.turnId}`, turn.turnId, "interrupted", settledAt, settledAt),
          parentItemId: turn.stoppedBy === null ? null : TurnItemId.make(requestId),
          type: "run_interrupt_result",
          message:
            turn.stoppedBy === null ? RUN_STOPPED_BY_PROVIDER_REASON : RUN_STOPPED_BY_USER_REASON,
        });
        break;
      }
    }
  }
  if (sessionError !== null) {
    const lastTurnId = [...turns.keys()].at(-1) ?? null;
    items.push(errorItem(base("error:session", lastTurnId, "failed", now, now), sessionError));
  }
  const turnItems = items.map((item, ordinal) => ({ ...item, ordinal }));

  const runs = [...turns.values()].map((turn, index): OrchestrationV2Run => ({
    id: RunId.make(turn.turnId),
    threadId,
    ordinal: index + 1,
    providerInstanceId: EVE_PROVIDER_INSTANCE_ID,
    modelSelection: modelSelectionOf(turn.turnId),
    providerThreadId: null,
    userMessageId: turn.userMessageId ?? MessageId.make(turn.turnId),
    rootNodeId: null,
    activeAttemptId: null,
    ...(turn.freshContext ? { freshContext: true } : {}),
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
  // As in Claude's adapter, a newer turn's list supersedes the one before it.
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

  const modelSelection = modelSelectionOf(null);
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
      createdAt: firstAt ?? now,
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

const CREDENTIAL_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu, "$1 <redacted>"],
  [/:\/\/([^/\s:@]*):([^/\s@]+)@/gu, "://$1:<redacted>@"],
  [
    /([?&](?:token|access_token|api_key|apikey|key|secret|password|auth|wsTicket|dpop)=)[^&\s#]+/giu,
    "$1<redacted>",
  ],
  [
    /\b((?:x-)?api[-_]?key|authorization|access[-_]?token|secret|password)(\s*[:=]\s*)(?!<redacted>)(?!(?:Bearer|Basic)\s)[^\s,;'"`]+/giu,
    "$1$2<redacted>",
  ],
  [
    /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/gu,
    "<redacted>",
  ],
];

function redactErrorCredentials(text: string): string {
  let result = text;
  for (const [pattern, replacement] of CREDENTIAL_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function errorItem(
  common: Omit<Extract<OrchestrationV2TurnItem, { type: "error" }>, "type" | "failure">,
  error: { readonly code: string; readonly message: string },
): OrchestrationV2TurnItem {
  const message = redactErrorCredentials(error.message).trim();
  return {
    ...common,
    type: "error",
    failure: {
      class: "provider_error",
      message: (message || error.code).slice(0, 4_096),
      code: error.code.slice(0, 128),
      retryable: null,
    },
  };
}
