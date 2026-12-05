import { describe, expect, it } from "vitest";
import { type EscrowLike, erc8183Status, toErc8183Job } from "./erc8183";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const ID = `0x${"00".repeat(31)}2a` as const;
const mandate = { owner: A(1), agent: A(2), token: A(3) };
const escrow = (o: Partial<EscrowLike> = {}): EscrowLike => ({
  payee: A(4),
  deliverBy: 1_000n,
  amount: 10_000n,
  deliveredAt: 0n,
  state: "held",
  resultHash: `0x${"00".repeat(32)}`,
  ...o,
});

describe("toErc8183Job", () => {
  it("shapes a held escrow as a Funded job", () => {
    expect(toErc8183Job(ID, escrow(), mandate, 500)).toMatchObject({
      id: "42",
      client: A(2),
      provider: A(4),
      evaluator: A(2),
      budget: "10000",
      expiredAt: "1000",
      status: "Funded",
      extensions: { deliverable: null, paymentToken: A(3), fundsOwner: A(1), disputed: false },
    });
  });

  it("maps every escrow state", () => {
    const at = (o: Partial<EscrowLike>, now = 500) => erc8183Status(escrow(o), now);
    expect(at({ state: "held" })).toBe("Funded");
    expect(at({ state: "delivered", deliveredAt: 400n })).toBe("Submitted");
    expect(at({ state: "disputed", deliveredAt: 400n })).toBe("Submitted");
    expect(at({ state: "released", deliveredAt: 400n })).toBe("Completed");
    expect(at({ state: "refunded" })).toBe("Rejected"); // cancelled or refunded in time
    expect(at({ state: "refunded" }, 1_001)).toBe("Expired"); // never delivered, deadline passed
    expect(at({ state: "refunded", deliveredAt: 400n }, 1_001)).toBe("Rejected");
  });

  it("carries the deliverable and the dispute flag", () => {
    const hash = `0x${"ab".repeat(32)}` as const;
    const j = toErc8183Job(
      ID,
      escrow({ state: "disputed", deliveredAt: 400n, resultHash: hash }),
      mandate,
      500,
    );
    expect(j?.extensions).toMatchObject({ deliverable: hash, disputed: true });
  });

  it("is null for no escrow", () => {
    expect(toErc8183Job(ID, escrow({ state: "none" }), mandate)).toBeNull();
  });
});
