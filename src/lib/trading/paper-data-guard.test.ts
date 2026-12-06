import { describe, expect, it } from "vitest";
import { getPaperBotStartBlockReason } from "./paper-data-guard";

describe("paper bot market-data guard", () => {
  it("blocks automated signals when the dashboard feed is synthetic", () => {
    expect(getPaperBotStartBlockReason("synthetic")).toMatch(/not TheTrueTrade market data/);
  });

  it("allows the guard to pass only for a verified TheTrueTrade source", () => {
    expect(getPaperBotStartBlockReason("thetruetrade")).toBeNull();
  });
});
