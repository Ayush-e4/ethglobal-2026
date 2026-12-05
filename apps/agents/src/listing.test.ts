import { describe, expect, it, vi } from "vitest";
import { keepListed } from "./listing";

const listing = {
  name: "Bank Check",
  skill: "bank-check",
  title: "Check an IFSC",
  description: "IFSC",
  endpoint: "https://heyshikigami.example/a/bankcheck",
  hederaAccount: "0.0.4242",
  feeUnits: "1000",
};

describe("keeping an agent on the market", () => {
  it("sends its signed listing, and says whether the market kept it as it was", async () => {
    const lines: string[] = [];
    const market = { listing: vi.fn(async () => ({ status: "unchanged" as const })) };
    expect(await keepListed(market as never, listing, (l) => lines.push(l))).toBe(true);
    expect(market.listing).toHaveBeenCalledWith(listing);
    expect(lines).toEqual(["Bank Check: listing unchanged on the market"]);
  });

  it("a refusal is logged, never thrown: the agent keeps running", async () => {
    const lines: string[] = [];
    const market = {
      listing: vi.fn(async () => {
        throw new Error("market: 403 bad signature");
      }),
    };
    expect(await keepListed(market as never, listing, (l) => lines.push(l))).toBe(false);
    expect(lines[0]).toMatch(/not listed: .*403 bad signature/);
  });
});
