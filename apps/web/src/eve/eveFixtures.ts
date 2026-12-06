import { decodeEveStreamLines, eveEventsAsStreamLines } from "./eveStream";
import { eveThreadProjection } from "./eveThreadProjection";

interface WireFixture {
  readonly lines: ReadonlyArray<unknown>;
  readonly childStreams?: Readonly<Record<string, Parameters<typeof eveEventsAsStreamLines>[0]>>;
}

interface ClientPart {
  readonly type: string;
  readonly text?: string;
  readonly callId?: string;
  readonly kind?: string;
  readonly state?: string;
  readonly hidden?: boolean;
}

interface ClientFixture {
  readonly final: {
    readonly session: { readonly sessionId: string };
    readonly messages: ReadonlyArray<{
      readonly role: string;
      readonly parts: ReadonlyArray<ClientPart>;
    }>;
  };
}

const wires = import.meta.glob<WireFixture>("./fixtures/*.wire.json", {
  eager: true,
  import: "default",
});
const clients = import.meta.glob<ClientFixture>("./fixtures/*.client.json", {
  eager: true,
  import: "default",
});

/** Recorded with eve 1.7.0 from the cloud agent; see docs/upstream-ports/eve-thread-translation.md. */
export const EVE_SCENARIOS = Object.keys(wires)
  .map((path) => path.replace("./fixtures/", "").replace(".wire.json", ""))
  .toSorted();

export function eveFixture(scenario: string) {
  const wire = wires[`./fixtures/${scenario}.wire.json`];
  const client = clients[`./fixtures/${scenario}.client.json`];
  if (wire === undefined || client === undefined) throw new Error(`No eve fixture ${scenario}.`);
  const lines = decodeEveStreamLines(wire.lines);
  const sessionId = client.final.session.sessionId;
  return {
    rawLines: wire.lines,
    lines,
    client: client.final,
    projection: eveThreadProjection({ sessionId, title: scenario, lines }),
    children: Object.entries(wire.childStreams ?? {}).map(([childSessionId, events]) =>
      eveThreadProjection({
        sessionId: childSessionId,
        title: `${scenario} child`,
        lines: decodeEveStreamLines(eveEventsAsStreamLines(events)),
      }),
    ),
  };
}
