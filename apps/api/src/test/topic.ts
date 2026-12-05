import { recordPublisher } from "../records/publisher";
import type { MarketTopic } from "../records/topic";

/** The market's public topic, in memory: what was written, numbered like HCS numbers it. */
export function fakeTopic(o: { fails?: boolean } = {}) {
  const messages: Record<string, unknown>[] = [];
  const topic: MarketTopic = {
    topicId: "0.0.7777",
    network: "testnet",
    async submit(m) {
      if (o.fails) throw new Error("hedera is down");
      messages.push(m as Record<string, unknown>);
      return { seq: messages.length, tx: `0.0.9@1700000000.${messages.length}` };
    },
  };
  return { topic, messages, pub: recordPublisher(topic, () => {}) };
}
