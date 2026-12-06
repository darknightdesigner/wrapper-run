import { ForwardCompatibleUnion, isUnknownUnionMember } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/**
 * The part of eve's session stream (`GET /eve/v1/session/:id/stream`, stream version 27) that the
 * thread translation reads. A fact type listed here must decode in full; a type eve adds later
 * decodes as unknown and is skipped, so a renamed field fails loudly while a new fact does not.
 */

const ignored = <const Type extends string>(type: Type) =>
  Schema.Struct({ type: Schema.Literal(type), data: Schema.Unknown });

const EveTurnSettled = Schema.Struct({
  type: Schema.Literal("turn.settled"),
  data: Schema.Union([
    Schema.Struct({
      turnId: Schema.String,
      outcome: Schema.Literal("completed"),
      reply: Schema.Array(Schema.String),
    }),
    Schema.Struct({ turnId: Schema.String, outcome: Schema.Literal("cancelled") }),
    Schema.Struct({
      turnId: Schema.String,
      outcome: Schema.Literal("failed"),
      error: Schema.Struct({ code: Schema.String, message: Schema.String }),
    }),
  ]),
});

const EveCallCapability = Schema.Struct({
  kind: Schema.Literals(["tool", "agent", "control"]),
  name: Schema.String,
  label: Schema.optional(Schema.String),
  hidden: Schema.optional(Schema.Boolean),
});

const EveInteractionRequest = Schema.Struct({
  kind: Schema.Literals(["approval", "question"]),
  prompt: Schema.String,
  options: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
  allowFreeform: Schema.Boolean,
});

export const EveFact = ForwardCompatibleUnion(
  [
    ignored("session.started"),
    Schema.Struct({
      type: Schema.Literal("delivery.admitted"),
      data: Schema.Struct({
        deliveryId: Schema.String,
        source: Schema.Union([
          Schema.Struct({ channel: Schema.String }),
          Schema.Struct({ control: Schema.String }),
        ]),
      }),
    }),
    Schema.Struct({
      type: Schema.Literal("delivery.consumed"),
      data: Schema.Struct({
        deliveryId: Schema.String,
        turnId: Schema.String,
        parts: Schema.Array(Schema.Struct({ kind: Schema.Literal("text"), text: Schema.String })),
      }),
    }),
    ignored("delivery.settled"),
    Schema.Struct({
      type: Schema.Literal("turn.started"),
      data: Schema.Struct({ turnId: Schema.String, follows: Schema.NullOr(Schema.String) }),
    }),
    Schema.Struct({
      type: Schema.Literal("turn.paused"),
      data: Schema.Struct({
        turnId: Schema.String,
        awaiting: Schema.Array(Schema.Struct({ interactionId: Schema.String })),
      }),
    }),
    EveTurnSettled,
    ignored("model.requested"),
    Schema.Struct({
      type: Schema.Literal("model.started"),
      data: Schema.Struct({ runId: Schema.String, modelId: Schema.String }),
    }),
    ignored("model.settled"),
    Schema.Struct({
      type: Schema.Literal("content.completed"),
      data: Schema.Struct({
        partId: Schema.String,
        kind: Schema.Literals(["text", "reasoning"]),
        phase: Schema.Literals(["reply", "narration"]),
        value: Schema.String,
        interrupted: Schema.optional(Schema.Boolean),
      }),
    }),
    Schema.Struct({
      type: Schema.Literal("call.requested"),
      data: Schema.Struct({
        callId: Schema.String,
        capability: EveCallCapability,
        input: Schema.Unknown,
      }),
    }),
    Schema.Struct({
      type: Schema.Literal("call.started"),
      data: Schema.Struct({ callId: Schema.String }),
    }),
    Schema.Struct({
      type: Schema.Literal("call.settled"),
      data: Schema.Struct({
        callId: Schema.String,
        outcome: Schema.Literals(["completed", "failed", "rejected"]),
        output: Schema.optional(Schema.Unknown),
        error: Schema.optional(Schema.Struct({ code: Schema.String, message: Schema.String })),
      }),
    }),
    Schema.Struct({
      type: Schema.Literal("interaction.opened"),
      data: Schema.Struct({
        interactionId: Schema.String,
        request: EveInteractionRequest,
        subject: Schema.Struct({ callId: Schema.String }),
      }),
    }),
    Schema.Struct({
      type: Schema.Literal("interaction.settled"),
      data: Schema.Struct({
        interactionId: Schema.String,
        outcome: Schema.Literals(["accepted", "declined"]),
        response: Schema.Struct({
          optionId: Schema.optional(Schema.String),
          text: Schema.optional(Schema.String),
        }),
      }),
    }),
    ignored("response.submitted"),
    ignored("response.admitted"),
    ignored("response.settled"),
    ignored("task.started"),
    Schema.Struct({
      type: Schema.Literal("child.opened"),
      data: Schema.Struct({
        sessionId: Schema.String,
        owner: Schema.Struct({ callId: Schema.String }),
      }),
    }),
    ignored("child.sent"),
    ignored("usage.recorded"),
  ],
  "type",
);
export type EveFact = typeof EveFact.Type;

export const EveProgress = ForwardCompatibleUnion(
  [
    Schema.Struct({
      type: Schema.Literal("content.delta"),
      data: Schema.Struct({
        partId: Schema.String,
        delta: Schema.String,
        kind: Schema.optional(Schema.Literals(["text", "reasoning"])),
      }),
    }),
    ignored("call.input"),
    ignored("call.progress"),
  ],
  "type",
);
export type EveProgress = typeof EveProgress.Type;

export const EveStreamLine = Schema.Union([
  Schema.Struct({ at: Schema.DateTimeUtcFromString, facts: Schema.Array(EveFact) }),
  Schema.Struct({ progress: EveProgress }),
  Schema.Struct({ $eve: Schema.String }),
]);
export type EveStreamLine = typeof EveStreamLine.Type;

export const decodeEveStreamLines = Schema.decodeUnknownSync(Schema.Array(EveStreamLine));

/** Types eve sent that this translation does not know, which an eve upgrade should look at. */
export const unknownEveTypes = (lines: ReadonlyArray<EveStreamLine>): ReadonlyArray<string> =>
  lines.flatMap((line) => {
    const entries = "facts" in line ? line.facts : "progress" in line ? [line.progress] : [];
    return entries.flatMap((entry) => (isUnknownUnionMember(entry) ? [entry.value] : []));
  });

const PROGRESS_TYPES = new Set(["content.delta", "call.input", "call.progress"]);

/**
 * A child session read through its parent (`session.agent(child).stream()`) arrives as eve's parsed
 * events, each with `meta.at` and `meta.position.line`, instead of raw lines. This regroups them
 * into the raw line shape so one translation reads both.
 */
export function eveEventsAsStreamLines(
  events: ReadonlyArray<{
    readonly type: string;
    readonly meta: { readonly at: string; readonly position: { readonly line: number } };
  }>,
): ReadonlyArray<unknown> {
  const lines: Array<{ at: string; facts: Array<unknown> } | { progress: unknown }> = [];
  let openFacts: Array<unknown> = [];
  let openLine: number | null = null;
  for (const { meta, ...event } of events) {
    if (PROGRESS_TYPES.has(event.type)) {
      openLine = null;
      lines.push({ progress: event });
      continue;
    }
    if (openLine !== meta.position.line) {
      openLine = meta.position.line;
      openFacts = [];
      lines.push({ at: meta.at, facts: openFacts });
    }
    openFacts.push(event);
  }
  return lines;
}
