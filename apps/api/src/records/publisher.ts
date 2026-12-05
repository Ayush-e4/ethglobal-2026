import { type MarketTopic, type OnTopic, recordLinks } from "./topic";

/** One entry on the market's public topic: compact JSON, its `type` saying what it records. */
export type TopicMessage = { type: string } & Record<string, unknown>;

/**
 * Puts records on the market's public topic, best effort: Postgres already has them (that's what
 * the app reads), so a slow or failed write to Hedera never holds anyone up or loses anything.
 * `saved` stores where it landed (its sequence number and transaction) once Hedera has it.
 */
export function recordPublisher(
  topic: MarketTopic,
  log: (line: string) => void = (l) => console.error(l),
) {
  const inFlight = new Set<Promise<OnTopic | null>>();
  return {
    topic,

    /** Writes in the background; resolves to where it landed, or null. Never rejects. */
    publish(message: TopicMessage, saved: (at: OnTopic) => Promise<unknown>) {
      if (!topic.topicId) return Promise.resolve(null);
      const p: Promise<OnTopic | null> = topic
        .submit({ v: 1, ...message })
        .then(async (at) => {
          await saved(at);
          return at;
        })
        .catch((err) => {
          log(`market records: ${message.type} not on Hedera: ${String(err).slice(0, 160)}`);
          return null;
        })
        .finally(() => inFlight.delete(p));
      inFlight.add(p);
      return p;
    },

    /** A stored record's public links, once it's on the topic. */
    link: (seq: number | null | undefined, tx: string | null | undefined) =>
      seq && tx ? recordLinks(topic, { seq, tx }) : null,

    /** Waits for the writes in flight (tests; a clean shutdown). */
    settled: () => Promise.all([...inFlight]),
  };
}

export type RecordPublisher = ReturnType<typeof recordPublisher>;
