import { ForwardCompatibleUnion, isUnknownUnionMember } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

// The fields below mirror eve 1.7's declared event types (`eve/dist/src/protocol/session-events`):
// what eve marks optional stays optional, and its open sets (outcomes, kinds, phases) stay strings.
// Every 1.7 type is listed and must decode in full; a type a later eve adds decodes as unknown.

const Scope = Schema.optional(Schema.Struct({ turnId: Schema.optional(Schema.String) }));

const fact = <const Type extends string, const Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data, scope: Scope });

const ignored = <const Type extends string>(type: Type) => fact(type, Schema.Unknown);

const ErrorInfo = Schema.Struct({ code: Schema.String, message: Schema.String });

/** A value too large for the stream, published separately. */
const ValueReference = Schema.Struct({
  ref: Schema.optional(Schema.String),
  mediaType: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Number),
  preview: Schema.optional(Schema.String),
  withheld: Schema.optional(Schema.Boolean),
});

const Principal = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  issuer: Schema.optional(Schema.String),
});

const ImportedPart = ForwardCompatibleUnion(
  [
    Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
    Schema.Struct({
      type: Schema.Literal("tool"),
      name: Schema.String,
      input: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      output: Schema.optional(Schema.Unknown),
      error: Schema.optional(Schema.String),
    }),
    Schema.Struct({
      type: Schema.Literal("file"),
      mediaType: Schema.String,
      filename: Schema.optional(Schema.String),
      size: Schema.optional(Schema.Number),
      url: Schema.optional(Schema.String),
      unavailable: Schema.optional(Schema.Boolean),
    }),
  ],
  "type",
);

const ImportedMessage = Schema.Struct({
  id: Schema.optional(Schema.String),
  role: Schema.String,
  text: Schema.String,
  parts: Schema.optional(Schema.Array(ImportedPart)),
});

const EveFact = ForwardCompatibleUnion(
  [
    ignored("session.started"),
    fact(
      "session.ended",
      Schema.Struct({
        outcome: Schema.String,
        cause: Schema.optional(Schema.Struct({ turnId: Schema.optional(Schema.String) })),
        error: Schema.optional(ErrorInfo),
      }),
    ),
    fact(
      "delivery.admitted",
      Schema.Struct({
        deliveryId: Schema.String,
        principal: Schema.optional(Principal),
        source: Schema.optional(
          Schema.Struct({
            channel: Schema.optional(Schema.String),
            control: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
    fact(
      "delivery.consumed",
      Schema.Struct({
        deliveryId: Schema.String,
        turnId: Schema.String,
        parts: Schema.Array(
          Schema.Union([
            Schema.Struct({ kind: Schema.Literal("text"), text: Schema.String }),
            Schema.Struct({
              kind: Schema.String.check(Schema.makeFilter((kind) => kind !== "text")),
            }),
          ]),
        ),
        history: Schema.optional(Schema.Array(ImportedMessage)),
      }),
    ),
    ignored("delivery.settled"),
    fact(
      "turn.started",
      Schema.Struct({ turnId: Schema.String, follows: Schema.NullOr(Schema.String) }),
    ),
    fact(
      "turn.paused",
      Schema.Struct({
        turnId: Schema.String,
        awaiting: Schema.Array(Schema.Struct({ interactionId: Schema.String })),
      }),
    ),
    fact(
      "turn.settled",
      Schema.Struct({
        turnId: Schema.String,
        outcome: Schema.String,
        cause: Schema.optional(Schema.Struct({ deliveryId: Schema.optional(Schema.String) })),
        error: Schema.optional(ErrorInfo),
      }),
    ),
    ignored("model.requested"),
    fact("model.started", Schema.Struct({ runId: Schema.String, modelId: Schema.String })),
    ignored("model.retried"),
    fact("model.settled", Schema.Struct({ runId: Schema.String, outcome: Schema.String })),
    fact(
      "context.started",
      Schema.Struct({
        changeId: Schema.String,
        kind: Schema.String,
        turnId: Schema.optional(Schema.String),
        trigger: Schema.optional(Schema.Struct({ inputTokens: Schema.Number })),
      }),
    ),
    fact(
      "context.settled",
      Schema.Struct({
        changeId: Schema.String,
        kind: Schema.String,
        outcome: Schema.String,
        error: Schema.optional(ErrorInfo),
      }),
    ),
    fact(
      "content.completed",
      Schema.Struct({
        partId: Schema.String,
        runId: Schema.optional(Schema.String),
        kind: Schema.String,
        phase: Schema.String,
        value: Schema.optional(Schema.Unknown),
        valueRef: Schema.optional(ValueReference),
        fallbackText: Schema.optional(Schema.String),
        interrupted: Schema.optional(Schema.Boolean),
      }),
    ),
    fact(
      "call.requested",
      Schema.Struct({
        callId: Schema.String,
        owner: Schema.Struct({
          runId: Schema.optional(Schema.String),
          callId: Schema.optional(Schema.String),
        }),
        capability: Schema.Struct({
          kind: Schema.String,
          name: Schema.String,
          label: Schema.optional(Schema.String),
          hidden: Schema.optional(Schema.Boolean),
        }),
        input: Schema.optional(Schema.Unknown),
        inputRef: Schema.optional(ValueReference),
        inputError: Schema.optional(ErrorInfo),
      }),
    ),
    fact("call.started", Schema.Struct({ callId: Schema.String })),
    fact(
      "call.settled",
      Schema.Struct({
        callId: Schema.String,
        outcome: Schema.String,
        output: Schema.optional(Schema.Unknown),
        outputRef: Schema.optional(ValueReference),
        outputOf: Schema.optional(Schema.Struct({ callId: Schema.String })),
        error: Schema.optional(ErrorInfo),
        label: Schema.optional(Schema.String),
      }),
    ),
    fact(
      "interaction.opened",
      Schema.Struct({
        interactionId: Schema.String,
        subject: Schema.Struct({ callId: Schema.optional(Schema.String) }),
        request: Schema.Struct({
          kind: Schema.String,
          prompt: Schema.String,
          title: Schema.optional(Schema.String),
          options: Schema.optional(
            Schema.Array(
              Schema.Struct({
                id: Schema.String,
                label: Schema.String,
                description: Schema.optional(Schema.String),
              }),
            ),
          ),
          allowFreeform: Schema.optional(Schema.Boolean),
        }),
      }),
    ),
    fact(
      "interaction.settled",
      Schema.Struct({
        interactionId: Schema.String,
        outcome: Schema.String,
        response: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    ),
    ignored("response.submitted"),
    ignored("response.admitted"),
    ignored("response.settled"),
    ignored("task.started"),
    ignored("task.ended"),
    fact(
      "child.opened",
      Schema.Struct({
        sessionId: Schema.String,
        owner: Schema.Struct({ callId: Schema.optional(Schema.String) }),
      }),
    ),
    ignored("child.sent"),
    ignored("usage.recorded"),
  ],
  "type",
);
export type EveFact = typeof EveFact.Type;

const EveProgress = ForwardCompatibleUnion(
  [
    Schema.Struct({
      type: Schema.Literal("content.delta"),
      data: Schema.Struct({
        partId: Schema.String,
        delta: Schema.String,
        kind: Schema.optional(Schema.String),
      }),
      scope: Schema.optional(Schema.Struct({ runId: Schema.optional(Schema.String) })),
    }),
    ignored("call.input"),
    ignored("call.progress"),
  ],
  "type",
);

const EveStreamLine = Schema.Union([
  Schema.Struct({ at: Schema.DateTimeUtcFromString, facts: Schema.Array(EveFact) }),
  Schema.Struct({ progress: EveProgress }),
  Schema.Struct({ $eve: Schema.String }),
]);
export type EveStreamLine = typeof EveStreamLine.Type;

export const decodeEveStreamLines = Schema.decodeUnknownSync(Schema.Array(EveStreamLine));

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
