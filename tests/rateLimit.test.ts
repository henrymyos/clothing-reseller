import { describe, it, expect } from "vitest";
import { rateLimited, clientIp } from "@/lib/rateLimit";
import { clearedMessage } from "@/lib/savedFlag";

describe("rateLimited", () => {
  it("allows up to the limit inside the window, then blocks", () => {
    const t = 1_000_000;
    expect([0, 1, 2].map((i) => rateLimited("1.1.1.1", 3, 60_000, t + i))).toEqual([false, false, false]);
    expect(rateLimited("1.1.1.1", 3, 60_000, t + 3)).toBe(true);
  });

  it("lets the IP back in once old hits leave the window", () => {
    const t = 2_000_000;
    rateLimited("2.2.2.2", 1, 1_000, t);
    expect(rateLimited("2.2.2.2", 1, 1_000, t + 500)).toBe(true);
    expect(rateLimited("2.2.2.2", 1, 1_000, t + 1_000)).toBe(false);
  });

  it("counts each IP separately", () => {
    const t = 3_000_000;
    rateLimited("3.3.3.3", 1, 60_000, t);
    expect(rateLimited("4.4.4.4", 1, 60_000, t)).toBe(false);
  });
});

describe("clientIp", () => {
  it("takes the first x-forwarded-for hop, then x-real-ip, then unknown", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": " 5.5.5.5 , 10.0.0.1" }))).toBe("5.5.5.5");
    expect(clientIp(new Headers({ "x-real-ip": "6.6.6.6" }))).toBe("6.6.6.6");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("clearedMessage", () => {
  it("is null when nothing was cleared and names what was", () => {
    expect(clearedMessage({ inventory: false, sales: false })).toBeNull();
    expect(clearedMessage({ inventory: true, sales: false })).toMatch(/^Your inventory sheet was cleared.*Load it again/);
    expect(clearedMessage({ inventory: false, sales: true })).toMatch(/^Your Depop sales were cleared.*Load it again/);
    expect(clearedMessage({ inventory: true, sales: true })).toMatch(/^Your inventory sheet and Depop sales were cleared.*Load them again/);
  });
});
