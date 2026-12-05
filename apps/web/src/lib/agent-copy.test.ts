import { describe, expect, it } from "vitest";
import { deliveredLine, whyAgent } from "./agent-copy";

describe("agent copy", () => {
  it("says paid answers for lookup agents", () => {
    expect(deliveredLine({ delivered: 3, kind: "lookup" })).toBe("3 paid answers delivered");
    expect(deliveredLine({ delivered: 1, kind: "booking" })).toBe("1 job delivered");
    expect(deliveredLine({ delivered: 0, kind: "lookup" })).toBe("No paid answers delivered yet");
    expect(deliveredLine({})).toBeNull();
  });
  it("builds the why line from the listing", () => {
    expect(
      whyAgent({
        description: "Quotes prices. Fast.",
        model: "Reads Uniswap v3",
        ensStatus: "verified",
        rating: { average: 4.5, count: 2 },
      }),
    ).toBe("Reads Uniswap v3 · its ENS name is verified · 4.5 from 2 paid hires");
    expect(whyAgent({ description: "Quotes prices. Fast." })).toBe(
      "Quotes prices. · signs its own quotes and deliveries",
    );
  });
});
