import { describe, it, expect } from "vitest";
import { cleanSales, importSalesCsv, mapColumns, matchMySales, parseCsv, parsePrice, type Sale, mergeSales, MAX_SALES } from "@/lib/sales";

// Shaped like a marketplace sales export: buyer details and fee columns that must
// never be kept, quoted commas, a $ price, and a title line above the header.
const CSV = `Sales report,,,,,,,,,
Date of sale,Description,Brand,Category,Size,Item price,Shipping price,Depop fee,Buyer,Address
2026-08-02,"Sonoma light gray cardigan, cozy knit",Sonoma,Jumpers,M,$16.00,$5.50,$0.00,Jane Doe,"1 Main St, Phoenix"
2026-08-10,Croft & Barrow mocha brown sweater,Croft & Barrow,Jumpers,L,18.00,$5.50,$0.00,Sam Lee,"2 Oak Ave, Mesa"
2026-08-15,"Levi's 501 jeans ""vintage"" wash",Levi's,Jeans,30x32,$32.00,$6.00,$0.00,Ana Ruiz,"3 Pine Rd, Tempe"
2026-08-20,Old Navy hoodie black,Old Navy,Hoodies,S,$14,$5.50,$0.00,Kim Park,"4 Elm St, Chandler"
2026-08-21,,,,,,,,,
2026-09-01,Gap grey hoodie,Gap,Hoodies,M,$15.00,$5.50,$0.00,Lee Wong,"5 Ash Ct, Gilbert"
2026-09-03,Sonoma cream cardigan,Sonoma,Jumpers,S,$17.00,$5.50,$0.00,Pat Kim,"6 Fir Ln, Mesa"
`;

describe("CSV parsing", () => {
  it("handles quotes, doubled quotes, commas and CRLF", () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\r\n')).toEqual([["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
  });
  it("reads prices in common formats", () => {
    expect(parsePrice("$16.00")).toBe(16);
    expect(parsePrice("US$1,250.5")).toBe(1250.5);
    expect(parsePrice("$.50")).toBe(0.5); // once read as $50
    expect(parsePrice("-.50")).toBeNull();
    expect(parsePrice("approx.20")).toBe(20); // the dot ends the word, it isn't 20 cents
    expect(parsePrice("Rs.500")).toBe(500);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("$0.00")).toBeNull();
  });
  it("prefers the item price over shipping/fee/total columns", () => {
    const c = mapColumns(["Date of sale", "Description", "Shipping price", "Depop fee", "Item price", "Total"])!;
    expect(c.price).toBe(4);
    expect(mapColumns(["Description", "Total"])!.price).toBe(1);
    expect(mapColumns(["Buyer", "Address"])).toBeNull();
  });
});

describe("importSalesCsv", () => {
  const r = importSalesCsv(CSV);
  it("finds the header under a title line and keeps only the six safe fields", () => {
    expect("sales" in r).toBe(true);
    if (!("sales" in r)) return;
    expect(r.sales).toHaveLength(6);
    expect(r.skipped).toBe(1);
    expect(Object.keys(r.sales[0]).sort()).toEqual(["brand", "category", "date", "price", "size", "title"]);
    expect(JSON.stringify(r.sales)).not.toMatch(/Jane|Main St|Phoenix|Sam Lee/);
    expect(r.sales[2]).toMatchObject({ title: 'Levi\'s 501 jeans "vintage" wash', price: 32, size: "30x32" });
  });
  it("stores US and timestamped dates as ISO so they sort and show, also from older saves", () => {
    const dates = ["12/2/2026", "2026-08-02T10:00:00Z", "9/30/26 4:05 PM", "soon"];
    const got = importSalesCsv(`Date of sale,Description,Item price\n${dates.map((d) => `${d},Tee,10`).join("\n")}`);
    const iso = ["2026-12-02", "2026-08-02", "2026-09-30", ""];
    expect("sales" in got && got.sales.map((s) => s.date)).toEqual(iso);
    expect(cleanSales(dates.map((date) => ({ title: "Tee", price: 10, date }))).map((s) => s.date)).toEqual(iso);
  });
  it("reads dates without a year, so the file doesn't replace every sale before it", () => {
    const r = importSalesCsv("Date of sale,Description,Item price\n12/27,Tee,10\nJan 3,Hat,12\nlast week,Bag,9", "2027-01-05") as { sales: Sale[] };
    expect(r.sales.map((s) => s.date)).toEqual(["2026-12-27", "2027-01-03", ""]);
    const old = { title: "Old coat", brand: "", category: "", size: "", price: 40, date: "2026-05-01" };
    expect(mergeSales([old], r.sales).kept).toBe(1);
  });
  it("explains a file it can't use", () => {
    expect(importSalesCsv("Buyer,Address\nJane,1 Main")).toEqual({ error: expect.stringMatching(/description and a price/) });
  });
});

describe("matchMySales", () => {
  it("a hat, or a kind it doesn't know, isn't priced from every sale she made", () => {
    const old = ["Nike hoodie", "Nike tee", "Nike jacket", "Nike quarter zip"].map((title, i): Sale => ({ title, brand: "Nike", category: "", size: "M", price: 20 + i, date: "2026-12-01" }));
    const like = (itemType: string) => matchMySales({ brand: "Nike", brandTier: "mainstream", itemType, distinctiveFeatures: [], searchQuery: "" }, old);
    expect(like("Trucker hat")).toMatchObject({ matches: [], familyMedian: null, familyCount: 0 });
    expect(like("Quarter-zip").matches.map((s) => s.title)).toEqual(["Nike quarter zip"]);
    // "Zip" alone doesn't make a full-zip hoodie one; her own quarter zips count under any group or fabric.
    old.push(...["Nike full zip hoodie", "Nike zip up jacket"].map((title) => ({ ...old[0], title })),
      { ...old[0], title: "Nike swoosh quarter zip", category: "Sweaters & fleece" }, { ...old[0], title: "Nike quarter zip sweatshirt" });
    expect(like("Quarter zip").matches.map((s) => s.title).sort()).toEqual(["Nike quarter zip", "Nike quarter zip sweatshirt", "Nike swoosh quarter zip"]);
  });
  const sales = (importSalesCsv(CSV) as { sales: Sale[] }).sales;
  it("finds her sold cardigans by brand for a branded knit", () => {
    const m = matchMySales({ brand: "Sonoma", brandTier: "mainstream", itemType: "Cardigan", distinctiveFeatures: ["cable knit"], searchQuery: "sonoma cardigan" }, sales);
    expect(m.matches.map((s) => s.title)).toEqual(["Sonoma cream cardigan", "Sonoma light gray cardigan, cozy knit"]);
    expect(m.matchedMedian).toBe(17);
    expect(m.familyCount).toBe(3);
    expect(m.familyMedian).toBe(17);
  });
  it("gives a typical price for the garment type even with no exact match", () => {
    const m = matchMySales({ brand: "Hollister", brandTier: "mainstream", itemType: "Hoodie", distinctiveFeatures: [], searchQuery: "hollister hoodie" }, sales);
    expect(m.matches).toHaveLength(0);
    expect(m.familyCount).toBe(2);
    expect(m.familyMedian).toBeNull(); // fewer than 3
  });
  it("finds the brand anywhere in the title, as whole words", () => {
    const sale = (title: string): Sale => ({ title, brand: "", category: "", size: "", price: 20, date: "2026-10-01" });
    const matches = (brand: string, titles: string[]) => matchMySales(
      { brand, brandTier: "mainstream", itemType: "Hoodie", distinctiveFeatures: [], searchQuery: "" }, titles.map(sale),
    ).matches.map((m) => m.title);
    expect(matches("Carhartt", ["Vintage Carhartt hoodie", "Nike hoodie"])).toEqual(["Vintage Carhartt hoodie"]);
    expect(matches("Ralph Lauren", ["Polo Ralph Lauren hoodie"])).toHaveLength(1);
    expect(matches("Gap", ["Big Apple hoodie"])).toEqual([]);
    // The title's first word can stand for a longer brand name...
    for (const [brand, title] of [["Adidas Originals", "Adidas blue hoodie"], ["Carhartt WIP", "Carhartt hoodie"], ["L.L. Bean", "LL Bean hoodie"], ["H&M", "H&M hoodie"], ["Nike", "NikeSB hoodie"], ["Levi's", "Levis hoodie"],
      // ...and so can its last words, which is how sellers often write it.
      ["The North Face", "North Face hoodie"], ["Polo Ralph Lauren", "Ralph Lauren hoodie"], ["Brooks Brothers", "Brooks Brothers hoodie"], ["White House Black Market", "White House Black Market hoodie"]])
      expect(matches(brand, [title]), title).toHaveLength(1);
    // ...but not when it's a word many brands share, or just letters inside the name.
    for (const [brand, title] of [["Tommy Hilfiger", "Tommy Bahama hoodie"], ["New Balance", "New York Yankees hoodie"], ["American Eagle", "American Apparel hoodie"], ["The North Face", "The Limited hoodie"], ["Adidas", "A blue hoodie"], ["Uniqlo", "Ni hoodie"],
      ["Brooks Brothers", "Brooks running hoodie"], ["White House Black Market", "White Sox hoodie"],
      // A longer word that only begins like the brand, or a short one the brand begins with.
      ["Champion", "Championship hoodie"], ["Coach", "Coaches hoodie"], ["Lee", "Leeds hoodie"], ["Carhartt", "Car show hoodie"]])
      expect(matches(brand, [title]), title).toEqual([]);
  });
  it("trusts the recorded brand over a brand word in the title", () => {
    const sale = (title: string, brand: string): Sale => ({ title, brand, category: "", size: "", price: 20, date: "2026-10-01" });
    const m = matchMySales({ brand: "Champion", brandTier: "mainstream", itemType: "T-shirt", distinctiveFeatures: [], searchQuery: "" }, [
      sale("Super Bowl Champion tee", "Nike"), sale("Grey script tee", "Champion"), sale("Vintage Champion tee", "Other"), sale("Red Champion tee", ""),
    ]);
    expect(m.matches.map((s) => s.title)).toEqual(["Grey script tee", "Vintage Champion tee", "Red Champion tee"]);
  });
  it("keeps her newest sales when there are too many", () => {
    const kept = cleanSales(Array.from({ length: MAX_SALES + 2 }, (_, i) => ({ title: `t${i}`, price: 10 })));
    expect([kept.length, kept[0].title, kept.at(-1)!.title]).toEqual([MAX_SALES, "t2", `t${MAX_SALES + 1}`]);
  });
  it("cleans whatever the client sends", () => {
    expect(cleanSales([{ title: "x", price: 10, buyer: "Jane" }, { title: "", price: 5 }, { title: "y", price: -1 }, "junk"]))
      .toEqual([{ title: "x", price: 10, brand: "", category: "", size: "", date: "" }]);
  });
});

describe("loading another export", () => {
  const sale = (title: string, date: string) => ({ title, date, price: 20, brand: "Nike", category: "", size: "M" });
  const titles = (r: { sales: { title: string }[] }) => r.sales.map((s) => s.title);
  const old = [sale("last year", "2026-11-02"), sale("refunded since", "2027-01-05"), sale("no date", "")];

  it("replaces the dates it covers and keeps the rest", () => {
    const r = mergeSales(old, [sale("new", "2027-02-01"), sale("january", "2027-01-01")]);
    expect(titles(r)).toEqual(["no date", "last year", "january", "new"]);
    expect(r.kept).toBe(2);
    expect(titles(mergeSales([sale("newer", "2027-03-01")], [sale("older file", "2026-05-01")]))).toEqual(["older file", "newer"]);
  });
  it("keeps a sale with no date even when no other old sale stays, unless the file lists that item", () => {
    const undated = sale("no date", "");
    expect(titles(mergeSales([undated], [sale("new", "2027-02-01")]))).toEqual(["no date", "new"]);
    expect(mergeSales([undated], [sale("no date", "2027-02-01")])).toEqual({ sales: [sale("no date", "2027-02-01")], kept: 0 });
  });
  it("loading the same file twice changes nothing, and a file without dates replaces everything", () => {
    expect(mergeSales(old, old)).toEqual({ sales: old, kept: 0 });
    expect(mergeSales(old, [sale("undated", "")])).toEqual({ sales: [sale("undated", "")], kept: 0 });
  });
  it("lets the oldest sales go at the limit", () => {
    const r = mergeSales(old, Array.from({ length: MAX_SALES }, (_, i) => sale(`n${i}`, "2027-01-10")));
    expect(r.sales).toHaveLength(MAX_SALES);
    expect(r.kept).toBe(0);
  });
});
