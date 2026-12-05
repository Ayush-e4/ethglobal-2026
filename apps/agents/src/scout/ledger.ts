import { type BooksRecord, booksMessage, signBooksLine, summarize } from "@app/records";
import type { Hex, LocalAccount } from "viem";
import type { JsonStore } from "../store";
import type { BooksTopic, OnTopic } from "./topic";

/** One line of Scout's books as it keeps it: the signed record, and where it landed on HCS. */
export interface StoredLine {
  record: BooksRecord;
  signature: Hex;
  hcs?: OnTopic;
}

export type NewLine = Omit<BooksRecord, "agent" | "at"> & { at?: number };

/**
 * Scout's books. Every revenue and cost line is signed with Scout's key, kept on disk, and
 * written to its own HCS topic (in the background, in order, retried until it lands). A line's id
 * is how it's remembered: adding the same id twice keeps the first, so a retried job never
 * counts twice.
 */
export class Ledger {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly d: {
      store: JsonStore<StoredLine>;
      account: LocalAccount;
      topic: BooksTopic | null;
      log?: (line: string) => void;
    },
  ) {}

  async add(line: NewLine): Promise<StoredLine> {
    const have = this.d.store.get(line.id);
    if (have) return have;
    const { record, signature } = await signBooksLine(this.d.account, {
      ...line,
      at: line.at ?? Math.floor(Date.now() / 1000),
    });
    const stored: StoredLine = { record, signature };
    this.d.store.set(record.id, stored);
    void this.publishPending();
    return stored;
  }

  all(): StoredLine[] {
    return this.d.store
      .all()
      .map(([, l]) => l)
      .sort((a, b) => a.record.at - b.record.at || (a.record.id < b.record.id ? -1 : 1));
  }

  forJob(job: string): StoredLine[] {
    return this.all().filter((l) => l.record.job?.toLowerCase() === job.toLowerCase());
  }

  has(id: string) {
    return this.d.store.get(id) !== undefined;
  }

  totals() {
    return summarize(this.all().map((l) => l.record));
  }

  /** Writes every line not yet on the topic, oldest first. Never rejects; call again to retry. */
  publishPending(): Promise<void> {
    const topic = this.d.topic;
    if (!topic) return Promise.resolve();
    const next = this.chain.then(async () => {
      for (const l of this.all()) {
        if (l.hcs) continue;
        try {
          const at = await topic.submit(booksMessage(l.record, l.signature));
          this.d.store.set(l.record.id, { ...l, hcs: at });
        } catch (e) {
          (this.d.log ?? console.error)(
            `scout books: ${l.record.id} not on Hedera yet: ${String(e).slice(0, 120)}`,
          );
          return; // keep the order: try this line again before any later one
        }
      }
    });
    this.chain = next;
    return next as Promise<void>;
  }
}
