import { Effect } from "effect";
import type { MailboxStore } from "../mailbox-store";

const REASON = "O TunaBot reiniciou e este agente espera o trabalho ser retomado.";

export const endDeliveriesOf = Effect.fn("endDeliveriesOf")(function* (
  mailbox: Pick<MailboxStore, "unresolvedDeliveries" | "markTerminal" | "queuedDeliveryIds" | "cancel">,
  agentIds: ReadonlySet<string>,
) {
  for (const { delivery } of mailbox.unresolvedDeliveries())
    if (agentIds.has(delivery.recipientAgentId)) yield* mailbox.markTerminal(delivery.id, "interrupted", REASON);
  for (const agentId of agentIds)
    for (const deliveryId of mailbox.queuedDeliveryIds(agentId)) yield* mailbox.cancel(agentId, deliveryId);
});
