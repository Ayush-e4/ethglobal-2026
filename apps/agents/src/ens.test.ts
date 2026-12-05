import { describe, expect, it } from "vitest";
import { ensNameOf } from "./ens";

describe("the ENS name an agent claims", () => {
  it("is its name under the fleet's parent, and nothing without one", () => {
    expect(ensNameOf("StayWise", { ENS_PARENT_NAME: "shikigami.eth" })).toBe(
      "staywise.shikigami.eth",
    );
    expect(ensNameOf("Bank Check", { ENS_PARENT_NAME: " Shikigami.eth " })).toBe(
      "bank-check.shikigami.eth",
    );
    expect(ensNameOf("StayWise", {})).toBeUndefined();
  });
});
