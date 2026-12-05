import { createClient, type HederaNetwork, NETWORKS, submitMessage } from "@app/hedera";

/** Where a line landed on Scout's topic: its number there, and the transaction. */
export interface OnTopic {
  seq: number;
  tx: string;
}

/** Scout's own books topic: only Scout's key may write to it, and it has no admin key. */
export interface BooksTopic {
  topicId: string;
  submit(message: object): Promise<OnTopic>;
}

/** Writes to the topic with Scout's own Hedera account (it pays the HCS fee, like any cost of business). */
export function hederaBooksTopic(d: {
  network: HederaNetwork;
  topicId: string;
  account: { id: string; key: `0x${string}` };
}): BooksTopic {
  const raw = d.account.key.slice(2);
  return {
    topicId: d.topicId,
    async submit(message) {
      const client = createClient(d.network, { id: d.account.id, key: raw });
      try {
        const r = await submitMessage(client, {
          topicId: d.topicId,
          message,
          writerKey: raw,
        });
        return { seq: r.sequence, tx: r.transactionId };
      } finally {
        client.close();
      }
    },
  };
}

export const topicUrl = (network: HederaNetwork, topicId: string) =>
  `${NETWORKS[network].hashscanUrl}/topic/${topicId}`;
