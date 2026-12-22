import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { runCauseEffect } from "../effect-boundary";
import { MailboxStore } from "../mailbox-store";
import { OpenBotDatabase } from "../openbot-database";
import { endDeliveriesOf } from "./stopped-agents";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it("ends what a stopped agent was doing and leaves the other agents alone", async () => {
  const root = await mkdtemp(join(tmpdir(), "tunabot-stopped-"));
  cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const database = new OpenBotDatabase(join(root, "openbot.db"));
  cleanups.push(() => database.close());
  const mailbox = new MailboxStore(root, join(root, "shared"), database);
  await runCauseEffect(mailbox.initialize());
  const send = async (agentId: string) => {
    const receipt = await runCauseEffect(
      mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agentId], text: "Faça a etapa", draftIds: [] }),
    );
    return receipt.deliveries[0]?.id ?? "";
  };
  const running = [await send("work"), await send("friend")];
  for (const id of running) {
    await runCauseEffect(mailbox.markStarting(id));
    await runCauseEffect(mailbox.markRunning(id, `turn-${id}`));
  }
  const waiting = await send("work");

  await runCauseEffect(endDeliveriesOf(mailbox, new Set(["work"])));

  expect(running.map((id) => mailbox.getDelivery(id)?.delivery.status)).toEqual(["interrupted", "running"]);
  expect(mailbox.getDelivery(waiting)?.delivery.status).toBe("cancelled");
  expect(mailbox.unresolvedDeliveries().map(({ delivery }) => delivery.recipientAgentId)).toEqual(["friend"]);
});
