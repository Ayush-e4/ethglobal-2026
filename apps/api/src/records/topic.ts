import { createClient, type HederaConfig, loadConfig, NETWORKS, submitMessage } from "@app/hedera";

/** Where a record landed on the market's public topic: its number there, and the transaction. */
export interface OnTopic {
  seq: number;
  tx: string;
}

/**
 * The market's public records on Hedera Consensus Service: one topic nobody can edit or delete
 * (no admin key), that only our log writer can write to, and anyone can read from the mirror
 * node or HashScan. Null `topicId`: not set up here, and nothing is written.
 */
export interface MarketTopic {
  topicId: string | null;
  network: "testnet" | "mainnet";
  submit(message: object): Promise<OnTopic>;
}

/** No topic: records stay in Postgres only (development, tests). */
export const noTopic: MarketTopic = {
  topicId: null,
  network: "testnet",
  submit: async () => {
    throw new Error("no market topic on this server");
  },
};

/** The topic from MARKET_TOPIC_ID, written by the log writer (pnpm setup:testnet makes both). */
export function hederaTopic(
  config: HederaConfig | null = loadHederaOrNull(),
  log: (line: string) => void = (l) => console.error(l),
): MarketTopic {
  const writer = config?.roles.logWriter;
  const topicId = config?.marketTopicId;
  if (!config || !writer || !topicId) {
    log("market records: no MARKET_TOPIC_ID or log writer, so nothing goes to Hedera");
    return noTopic;
  }
  return {
    topicId,
    network: config.network,
    async submit(message) {
      const client = createClient(config.network, writer);
      try {
        const r = await submitMessage(client, { topicId, message, writerKey: writer.key });
        return { seq: r.sequence, tx: r.transactionId };
      } finally {
        client.close();
      }
    },
  };
}

function loadHederaOrNull() {
  try {
    return loadConfig();
  } catch {
    return null;
  }
}

/** Public links to one record: HashScan's page for its transaction, and the raw message. */
export function recordLinks(topic: Pick<MarketTopic, "topicId" | "network">, at: OnTopic) {
  const net = NETWORKS[topic.network];
  return {
    seq: at.seq,
    hashscan: `${net.hashscanUrl}/transaction/${at.tx}`,
    mirror: topic.topicId
      ? `${net.mirrorUrl}/api/v1/topics/${topic.topicId}/messages/${at.seq}`
      : null,
  };
}

/** The topic itself on HashScan, and its messages from the mirror node. */
export function topicLinks(topic: Pick<MarketTopic, "topicId" | "network">) {
  if (!topic.topicId) return null;
  const net = NETWORKS[topic.network];
  return {
    topicId: topic.topicId,
    hashscan: `${net.hashscanUrl}/topic/${topic.topicId}`,
    mirror: `${net.mirrorUrl}/api/v1/topics/${topic.topicId}/messages`,
  };
}
