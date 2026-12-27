import { describe, it, expect } from "vitest";
import { analyzeInventory, type InvItem } from "@/lib/inventory";
import { normSize, recommend } from "@/lib/recommend";
import type { Sale } from "@/lib/sales";

// A made-up shop: thermals sell fast and well, jeans sit for weeks.
const item = (o: Partial<InvItem>): InvItem => ({
  sku: "", name: "Item", cost: 3, purchased: "2026-09-01", listed: "2026-09-02", listPrice: 16,
  sold: false, soldDate: "", soldPrice: null, revenue: null, ...o,
});
const items: InvItem[] = [
  ...Array.from({ length: 10 }, (_, i) => item({ sku: `T${i}`, name: "Gray waffle knit thermal", cost: i < 5 ? 2 : 6, sold: true, soldDate: "2026-09-25", soldPrice: 14, revenue: 11.5, listPrice: 16 })),
  ...Array.from({ length: 2 }, (_, i) => item({ sku: `U${i}`, name: "Navy thermal" })),
  ...Array.from({ length: 4 }, (_, i) => item({ sku: `J${i}`, name: "Carpenter jeans", cost: 5, listed: "2026-07-01", sold: true, soldDate: "2026-08-20", soldPrice: 15, revenue: 13.6, listPrice: 15 })),
  ...Array.from({ length: 3 }, (_, i) => item({ sku: `K${i}`, name: "Bootcut jeans", cost: 5, listed: "2026-07-01", listPrice: 15 })),
];
const sales: Sale[] = [
  ...Array.from({ length: 8 }, () => ({ title: "Thermal", brand: "Eddie Bauer", category: "", size: "L", price: 16, date: "2026-09-20" })),
  ...Array.from({ length: 4 }, () => ({ title: "Henley", brand: "Old Navy", category: "", size: "Men's M", price: 13, date: "2026-09-21" })),
  { title: "Jeans", brand: "Lee", category: "", size: '36"', price: 8, date: "2026-09-22" },
  { title: "Tee", brand: "Gap", category: "", size: "XXS", price: 6, date: "2026-09-22" },
];

describe("recommendations", () => {
  const r = analyzeInventory(items, "2026-10-04");
  const recs = recommend(r, sales, "2026-10-04");
  const of = (k: string) => recs.filter((x) => x.kind === k);

  it("doesn't count items ticked sold without a price as stock left to sell", () => {
    const gone = Array.from({ length: 8 }, (_, i) => item({ sku: `G${i}`, name: "Tote bag", noSoldPrice: true }));
    const stock = (xs: InvItem[]) => recommend(analyzeInventory(xs, "2026-10-04"), sales, "2026-10-04").find((x) => x.kind === "stock");
    expect(stock([...items, ...gone])).toEqual(stock(items));
  });

  it("says what to buy more of, with a max price that keeps her usual profit", () => {
    expect(of("buy")[0].title).toBe("Buy more thermals & henleys");
    expect(of("buy")[0].detail).toMatch(/pay up to \$\d/);
  });
  it("warns about slow sellers", () => {
    expect(of("skip").map((x) => x.title)).toContain("Be picky with jeans & pants");
  });
  it("gives no advice or price from the leftover mix of hats, bags and the rest", () => {
    const hats = [
      ...Array.from({ length: 8 }, () => item({ name: "Trucker hat", sold: true, soldDate: "2026-09-25", soldPrice: 30, revenue: 27 })),
      item({ name: "Leather bag", listed: "2026-08-01", listPrice: 80 }),
    ];
    const r = analyzeInventory(hats, "2026-10-04");
    expect(recommend(r, [], "2026-10-04").map((x) => x.title).join()).not.toMatch(/other/i);
    expect(r.stale[0].price).toBe(68); // 15% off, not what her hats sell for
  });
  it("reads sizes and brands from her Depop orders", () => {
    expect(of("size")[0].title).toBe("Look for L and M");
    expect(of("brand")[0].detail).toMatch(/Eddie Bauer \(8 sold, ~\$16\)/);
  });
  it("covers boosting, stock pace and stale stock", () => {
    expect(of("boost")).toHaveLength(1);
    expect(of("stock")[0].detail).toMatch(/sold ~5 a week/);
    expect(of("markdown")[0].title).toBe("Mark down 5 slow items"); // 3 jeans + 2 thermals listed 30+ days
  });
  it("doesn't count slow items already near break-even as ones to mark down", () => {
    const slow = item({ name: "Tote bag", cost: 12, listed: "2026-07-01", listPrice: 15 });
    const markdown = (xs: InvItem[]) => recommend(analyzeInventory(xs, "2026-10-04"), [], "2026-10-04").find((x) => x.kind === "markdown")!;
    const some = markdown([...items, slow]);
    expect(some.title).toBe("Mark down 5 slow items");
    expect(some.detail).toMatch(/1 more is already near break-even: re-list or bundle it instead/);
    const none = markdown([...items.filter((i) => i.sold), slow]);
    expect(none.title).toBe("Re-list or bundle 1 slow item");
    expect(none.detail).toMatch(/^It's been listed 30\+ days with \$12 paid in/);
  });
  it("stays quiet with too little history", () => {
    expect(recommend(analyzeInventory(items.slice(0, 3), "2026-10-04"), [], "2026-10-04")).toEqual([]);
  });
  it("never says to buy more of something that loses money", () => {
    const losers = Array.from({ length: 6 }, (_, i) => item({ sku: `P${i}`, name: "Polo shirt", cost: 9, sold: true, soldDate: "2026-09-10", soldPrice: 8, revenue: 6.5 }));
    const out = recommend(analyzeInventory([...items, ...losers], "2026-10-04"), sales, "2026-10-04");
    expect(out.filter((x) => x.kind === "buy").map((x) => x.title)).toEqual(["Buy more thermals & henleys"]);
  });
  it("doesn't call a size it recommends a rare one", () => {
    const two = [...sales.slice(0, 8), ...sales.slice(8, 10)]; // 8 L, 2 M
    expect(recommend(r, two, "2026-10-04").find((x) => x.kind === "size")!.detail).not.toMatch(/once or twice/);
    expect(of("size")[0].detail).toMatch(/XXS has only sold once or twice/);
  });
  it("normalises sizes", () => {
    expect(normSize("Men's M")).toBe("M");
    expect(normSize("xl")).toBe("XL");
    expect(normSize("Large")).toBe("L");
    expect(normSize('36"')).toBe('36"');
    expect(normSize("Women's S")).toBe("S");
    expect(normSize("US 8")).toBe("8");
    expect(normSize("Men's Medium")).toBe("M");
    expect(normSize("Women's Small")).toBe("S");
    expect(normSize("X-Large")).toBe("XL");
    expect(normSize("Men's Extra Large")).toBe("XL");
    expect(normSize("xx-large")).toBe("XXL");
    expect(normSize("2XL")).toBe("XXL");
    expect(normSize("Men's 3XL")).toBe("XXXL");
    expect(normSize("4XL")).toBe("4XL");
    expect(normSize("XXX-Large")).toBe("XXXL");
    expect(normSize("Extra Extra Large")).toBe("XXL");
    expect(normSize("Women's Extra-Extra-Small")).toBe("XXS");
    // XXXXL and 4XL used to land in two buckets
    expect(normSize("Men's XXXXL")).toBe("4XL");
    expect(normSize("XXXX-Large")).toBe("4XL");
    expect(normSize("XXXXXL")).toBe("5XL");
    // Plus-size tags used to make their own buckets
    expect(normSize("Women's 2X")).toBe("XXL");
    expect(normSize("3x")).toBe("XXXL");
    expect(normSize("XXX")).toBe("XXXL");
    expect(normSize("2XS")).toBe("XXS");
    expect(normSize("1X")).toBe("1X");
    expect(normSize("xx-small")).toBe("XXS");
    expect(normSize("Med")).toBe("M");
    expect(normSize("Women's SM")).toBe("S");
    expect(normSize("LG")).toBe("L");
  });
});
