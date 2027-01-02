import { describe, expect, it } from "vitest";
import { fmtMoney } from "../../../client/src/lib/format.js";

describe("fmtMoney", () => {
  it("shows nothing spent as $0.00, never -$0.00", () => {
    expect(fmtMoney(-0)).toBe("$0.00");
    expect(fmtMoney(-0.004)).toBe("$0.00");
    expect(fmtMoney(0)).toBe("$0.00");
  });
  it("leaves real amounts alone", () => {
    expect(fmtMoney(-0.01)).toBe("-$0.01");
    expect(fmtMoney(11.96)).toBe("$11.96");
    expect(fmtMoney(-1940)).toBe("-$1,940");
  });
});
