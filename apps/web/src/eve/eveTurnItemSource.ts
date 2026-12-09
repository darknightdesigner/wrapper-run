import type { OrchestrationV2ThreadProjection, TurnItemId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import type { TurnItemSource } from "../components/chat/timelineRowContext";

/**
 * An eve thread carries every item in full, so an expanded row reads its detail from the
 * translated thread itself; with no `commandOutput`, a command row shows the output it holds.
 */
export function eveTurnItemSource(projection: OrchestrationV2ThreadProjection): TurnItemSource {
  const itemById = new Map(projection.turnItems.map((item) => [item.id, item]));
  const detail = Atom.family((itemId: TurnItemId) =>
    Atom.make(AsyncResult.success({ item: itemById.get(itemId) ?? null })),
  );
  return { detail: ({ itemId }) => detail(itemId) };
}
