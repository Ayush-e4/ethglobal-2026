import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import type { JsonStore } from "../store";
import { Ledger, type StoredLine } from "./ledger";

const agent = privateKeyToAccount(generatePrivateKey());
const JOB = `0x${"ab".repeat(32)}` as const;
const mem = <T>() => {
  const m = new Map<string, T>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: T) => void m.set(k, v),
    all: () => [...m],
  } as unknown as JsonStore<T>;
};

describe("ledger", () => {
  const make = (submit: (m: object) => Promise<{ seq: number; tx: string }>) =>
    new Ledger({
      store: mem<StoredLine>(),
      account: agent,
      topic: { topicId: "0.0.9", submit },
      log: () => {},
    });
  const line = (id: string) => ({
    id,
    kind: "cost" as const,
    category: "agent" as const,
    job: JOB,
    amountUnits: "1000",
    description: id,
    tx: "0.0.5@1.2",
  });

  it("signs, keeps once per id, and writes to the topic in order", async () => {
    const sent: string[] = [];
    const l = make(async (m) => {
      sent.push((m as { record: { id: string } }).record.id);
      return { seq: sent.length, tx: `0.0.9@${sent.length}.0` };
    });
    await l.add(line("line-1"));
    await l.add(line("line-2"));
    await l.add(line("line-1")); // same id: kept once
    await l.publishPending();
    expect(sent).toEqual(["line-1", "line-2"]);
    expect(l.all().map((x) => x.hcs?.seq)).toEqual([1, 2]);
    expect(l.totals().costUnits).toBe("2000");
  });

  it("a line that missed the topic is retried, before any later one", async () => {
    let fail = true;
    const sent: string[] = [];
    const l = make(async (m) => {
      if (fail) throw new Error("down");
      sent.push((m as { record: { id: string } }).record.id);
      return { seq: sent.length, tx: "t" };
    });
    await l.add(line("line-1"));
    await l.add(line("line-2"));
    await l.publishPending();
    expect(l.all().every((x) => !x.hcs)).toBe(true);
    fail = false;
    await l.publishPending();
    expect(sent).toEqual(["line-1", "line-2"]);
  });
});
