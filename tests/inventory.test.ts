import { describe, it, expect } from "vitest";
import {
  analyzeInventory, breakEvenPrice, cleanInventory, importInventory, inventoryToSales, itemGroup,
  mapInventoryColumns, matchesSearch, nextSku, reportCsv, sheetRow, yearSalesCsv, type InvItem,
} from "@/lib/inventory";
import { MAX_SALES, importSalesCsv, matchMySales, parseDate } from "@/lib/sales";
import { DEFAULT_FEES, profit } from "@/lib/depop";

// Shaped like a reseller's tracking sheet (made-up items) pasted from Google Sheets (tab-separated),
// with a derived PROFIT column that's ignored in favour of our own maths.
const SHEET = [
  "SOLD?\tSKU\tNAME\tCOST\tPURCHASE DATE\tLISTING DATE\tLISTING PRICE\tSELLING DATE\tSELLING PRICE\tREVENUE\tPROFIT\tTURNOVER\tOFFER DISCOUNT",
  "TRUE\t0001\tBlue waffle knit thermal\t$2.50\t9/10/2026\t9/12/2026\t$12.00\t9/13/2026\t$12.00\t$8.54\t$5.90\t1\t$0.00",
  "TRUE\t0002\tGray graphic hoodie\t$2.00\t7/26/2026\t9/5/2026\t$26.00\t9/9/2026\t$26.00\t$21.38\t$19.67\t4\t$0.00",
  "TRUE\t0003\tFaded carpenter jeans\t$5.40\t7/20/2026\t7/22/2026\t$14.00\t9/22/2026\t$8.00\t$7.15\t$1.72\t62\t$6.00",
  "TRUE\t0004\tBlack thermal\t$4.00\t9/24/2026\t9/28/2026\t$16.00\t9/29/2026\t$13.50\t\t\t1\t$2.50",
  "FALSE\t0005\tGrey cargo shorts\t$6.40\t7/20/2026\t7/21/2026\t$14.00\t\t\t\t-$6.40\t\t$14.00",
  "FALSE\t0006\tNavy thermal\t$4.00\t9/24/2026\t9/27/2026\t$16.00\t\t\t\t-$4.00\t\t$16.00",
  "FALSE\t0006\tZip up hoodie\t$3.20\t9/26/2026\t\t\t\t\t\t-$3.20\t\t$0.00",
  "FALSE\t\t\t\t\t\t\t\t\t\t\t\t",
].join("\n");

describe("the fees card", () => {
  it("calls boosting the biggest fee only when it is", () => {
    // $20 sales: unboosted keeps ~$18.7, boosted ~$16.3.
    const sale = (revenue: number): InvItem =>
      ({ sku: "", name: "Tee", cost: 1, purchased: "", listed: "", listPrice: null, sold: true, soldDate: "2026-06-01", soldPrice: 20, revenue });
    const totals = (...paid: number[]) => analyzeInventory(paid.map(sale), "2026-12-26").totals;
    expect(totals(16.3, 16.3)).toMatchObject({ boostedShare: 1, boostTopFee: true });
    expect(totals(16.3, 18.7, 18.7, 18.7)).toMatchObject({ boostedShare: 0.25, boostTopFee: false });
    expect(totals(18.7)).toMatchObject({ boostedShare: 0, boostFees: 0, boostTopFee: false });
    // An unboosted $20 sale pays $18.71, so these paid 8%, 12% and 12% plus a label.
    expect([17.11, 16.31, 11.31].map((paid) => totals(paid).boostFees)).toEqual([1.6, 2.4, 2.4]);
  });
});

describe("the year turning", () => {
  it("adds up each year an item sold in, whenever it was bought", () => {
    const sold = (soldDate: string, soldPrice: number, revenue: number, cost: number): InvItem =>
      ({ sku: "", name: "Tee", cost, purchased: "2025-11-02", listed: "2025-11-03", listPrice: soldPrice, sold: true, soldDate, soldPrice, revenue });
    const r = analyzeInventory([sold("2025-12-31", 20, 18, 4), sold("2026-01-01", 30, 27, 5), sold("2026-06-01", 10, 9, 1), sold("", 50, 45, 1)], "2026-12-24");
    expect(r.years).toEqual([
      { year: "2026", sold: 2, sales: 40, fees: 4, cost: 6, profit: 30 },
      { year: "2025", sold: 1, sales: 20, fees: 2, cost: 4, profit: 14 },
      { year: "", sold: 1, sales: 50, fees: 5, cost: 1, profit: 44 },
    ]);
    expect(r.years.reduce((s, y) => s + y.profit, 0)).toBe(r.totals.profit);
  });
  it("keeps the newest sales when an export is over the limit, whichever way it's sorted", () => {
    const row = (_: unknown, i: number) => `Tee ${i},10,${new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10)}`;
    const rows = Array.from({ length: MAX_SALES + 5 }, row);
    for (const lines of [rows, [...rows].reverse()]) {
      const r = importSalesCsv(["Item,Price,Date", ...lines].join("\n"));
      if (!("sales" in r)) throw new Error(r.error);
      expect(r.sales).toHaveLength(MAX_SALES);
      expect(r.sales.at(-1)!.title).toBe(`Tee ${MAX_SALES + 4}`);
      expect(r.sales[0].title).toBe("Tee 5");
    }
  });
});

describe("importing her sheet", () => {
  it("leaves out an item whose cost isn't known yet instead of calling it free", () => {
    const r = importInventory("Name,Cost\nA,?\nB,TBD\nC,#N/A\nD,0\nE,$0.00\nF,free\nG,$ -\nH,$1.05");
    if (!("items" in r)) throw new Error(r.error);
    expect(r.noCost).toEqual(["A", "B", "C"]);
    expect(r.items.map((i) => i.cost)).toEqual([0, 0, 0, 0, 1.05]);
  });
  it("maps her column names", () => {
    const c = mapInventoryColumns(SHEET.split("\n")[0].split("\t"))!;
    expect(c).toMatchObject({ sold: 0, sku: 1, name: 2, cost: 3, purchased: 4, listed: 5, listPrice: 6, soldDate: 7, soldPrice: 8, revenue: 9 });
  });
  it("reads pasted rows, sold and unsold", () => {
    const r = importInventory(SHEET);
    if (!("items" in r)) throw new Error(r.error);
    expect(r.items).toHaveLength(7);
    expect(r.skipped).toBe(1); // the blank checkbox row
    expect(r.items[0]).toEqual({
      sku: "0001", name: "Blue waffle knit thermal", cost: 2.5, purchased: "2026-09-10", listed: "2026-09-12",
      listPrice: 12, sold: true, soldDate: "2026-09-13", soldPrice: 12, revenue: 8.54,
    });
    expect(r.items[4]).toMatchObject({ sold: false, soldPrice: null, revenue: null, listPrice: 14 });
  });
  it("also reads a CSV download", () => {
    const csv = 'Name,Cost,Sold price,Sold date\n"Levi\'s jeans, 501",4,20,2026-09-01\nPlain tee,1,,\n';
    const r = importInventory(csv);
    if (!("items" in r)) throw new Error(r.error);
    expect(r.items.map((i) => [i.name, i.sold])).toEqual([["Levi's jeans, 501", true], ["Plain tee", false]]);
  });
  it("names items left out for a missing cost, and takes 0 as a cost", () => {
    const r = importInventory("SKU,Name,Cost\n0001,Gap tee,4\n0002,Gifted hoodie,\n,Closet jeans,\n0003,Free polo,$0.00\n,,\n0004,,\n");
    if (!("items" in r)) throw new Error(r.error);
    expect(r.items.map((i) => [i.sku, i.cost])).toEqual([["0001", 4], ["0003", 0]]);
    expect(r.noCost).toEqual(["0002", "Closet jeans"]);
    expect(r.skipped).toBe(1);
  });
  it("reads a pasted cell with a line break in it, and leaves inch marks alone", () => {
    const r = importInventory('SKU\t"Item\nname"\tCost\tDate listed\n0001\t"Nike tee\nsmall ""hole"""\t4.00\tJul 18, 2026\r\n0002\tDickies 32" jeans\t5.00\t7-9-2026\n0003\t"Vintage" tee\t6.00\t');
    expect("items" in r && r.items.map((i) => [i.name, i.cost, i.listed])).toEqual([['Nike tee small "hole"', 4, "2026-07-18"], ['Dickies 32" jeans', 5, "2026-07-09"], ['"Vintage" tee', 6, ""]]);
  });

  it("keeps rows apart when a cell is only a ditto mark", () => {
    const r = importInventory('SKU\tItem name\tBrand\tCost\n1\tGap tee\tGap\t3\n2\tGap hoodie\t"\t4\n3\tGap polo\t"\t5\n4\tGap jeans\tGap 32"\t6');
    expect("items" in r && r.items.map((i) => [i.name, i.cost])).toEqual([["Gap tee", 3], ["Gap hoodie", 4], ["Gap polo", 5], ["Gap jeans", 6]]);
  });
  it("reads a paste whose very first cell has a line break", () => {
    const r = importInventory('"Item\nname"\tCost\nGap tee, blue\t3\n');
    expect("items" in r && r.items.map((i) => [i.name, i.cost])).toEqual([["Gap tee, blue", 3]]);
  });

  it("explains a sheet it can't use", () => {
    expect(importInventory("Buyer\tAddress\nJane\t1 Main")).toEqual({ error: expect.stringMatching(/name and a cost/) });
  });
  it("parses common date formats", () => {
    expect(parseDate("7/18/2026")).toBe("2026-07-18");
    expect(parseDate("2026-7-8")).toBe("2026-07-08");
    expect(parseDate("10/1/26")).toBe("2026-10-01");
    expect(parseDate("")).toBe("");
    expect(parseDate("2/29/2028")).toBe("2028-02-29");
  });
  it("leaves a sale dated before its listing out of days to sell, and says so", () => {
    const r = importInventory("Name\tSKU\tCost\tListed date\tSold date\tSold price\nTee\t1\t3\t9/1/2026\t7/20/2026\t12\nTee\t2\t3\t7/1/2026\t7/5/2026\t12");
    if (!("items" in r)) throw new Error(r.error);
    const a = analyzeInventory(r.items, "2026-12-21");
    expect(a.items.map((i) => i.daysToSell)).toEqual([null, 4]);
    expect(a.totals.medianDaysToSell).toBe(4);
    expect(a.issues.join(" ")).toMatch(/^1 sold before the listing date|\s1 sold before the listing date/);
  });
  it("gives a date typed without a year its year from the other dates in the row", () => {
    const rows = [
      "A\t3\t11/20/2026\t11/28/2026\t12/27\t12",  // sold yesterday, sheet loaded in January
      "B\t3\t6/1/2025\t6/3/2025\t7/18\t12",       // sold right after it was listed, not a year later
      "C\t3\t11/20\tNov 28\t5-Jan\t12",            // all three bare, across New Year
      "D\t3\t12/30\t1/2\t\t",                      // unsold
      "E\t3\t13/40\t2/30\t\t",                     // not dates
      "F\t3\t6/1/2025\t8/1\t7/18\t12",           // sold almost a year after it was listed
      "G\t3\t6/1/2025\t8/1\t9/18/2026\t12",      // only the listing is bare
    ];
    const r = importInventory(["Name\tCost\tPurchase date\tListed date\tSold date\tSold price", ...rows].join("\n"), "2027-01-10");
    if ("error" in r) throw new Error(r.error);
    expect(r.items.map((i) => [i.purchased, i.listed, i.soldDate])).toEqual([
      ["2026-11-20", "2026-11-28", "2026-12-27"],
      ["2025-06-01", "2025-06-03", "2025-07-18"],
      ["2026-11-20", "2026-11-28", "2027-01-05"],
      ["2026-12-30", "2027-01-02", ""],
      ["", "", ""],
      ["2025-06-01", "2025-08-01", "2026-07-18"],
      ["2025-06-01", "2025-08-01", "2026-09-18"],
    ]);
  });

  it("reads a date that doesn't exist as blank, so no average turns into NaN", () => {
    for (const d of ["18/7/2026", "2/30/2026", "2026-13-01", "0/5/2026"]) expect(parseDate(d)).toBe("");
    const r = importInventory("Name\tCost\tListed date\tSold date\tSold price\tSold\nTee\t3\t18/7/2026\t7/20/2026\t12\tTRUE\nTee\t3\t7/1/2026\t7/5/2026\t12\tTRUE");
    if (!("items" in r)) throw new Error(r.error);
    expect(analyzeInventory(r.items, "2026-12-21").totals.medianDaysToSell).toBe(4);
    expect(cleanInventory([{ name: "x", cost: 2, listed: "2026-18-07" }])[0].listed).toBe("");
  });
  it("cleans what comes back from storage", () => {
    expect(cleanInventory([{ name: "x", cost: 2, sold: "yes" }, { cost: 1 }, null])).toEqual([
      { sku: "", name: "x", cost: 2, purchased: "", listed: "", listPrice: null, sold: false, soldDate: "", soldPrice: null, revenue: null },
    ]);
  });
});

describe("profit report", () => {
  const items = (importInventory(SHEET) as { items: InvItem[] }).items;
  const r = analyzeInventory(items, "2026-10-04");

  it("uses her real payout when the sheet has it", () => {
    const thermal = r.sold.find((i) => i.sku === "0001")!;
    expect(thermal).toMatchObject({ payout: 8.54, payoutEstimated: false, profit: 6.04, daysToSell: 1, offerOff: 0 });
    expect(thermal.roi).toBeCloseTo(2.42, 2);
  });
  it("estimates the payout with Depop fees when it's missing", () => {
    const est = r.sold.find((i) => i.sku === "0004")!;
    const expected = profit({ price: 13.5, cost: 0, boosted: true, sellerPaysShipping: false, shippingCost: 0 }).payout;
    expect(est.payoutEstimated).toBe(true);
    expect(est.payout).toBeCloseTo(expected, 2);
    expect(est.profit).toBeCloseTo(expected - 4, 2);
  });
  it("infers boosted sales from the fee Depop took", () => {
    expect(r.sold.find((i) => i.sku === "0001")!.boosted).toBe(true);   // $3.46 on $12
    expect(r.sold.find((i) => i.sku === "0003")!.boosted).toBe(false);  // $0.85 on $8
  });
  it("totals match the items", () => {
    const t = r.totals;
    expect(t.sold).toBe(4);
    expect(t.unsold).toBe(3);
    expect(t.grossSales).toBe(59.5);
    expect(t.profit).toBeCloseTo(t.payout - t.costOfSold, 2);
    expect(t.cashBack).toBeCloseTo(t.payout - t.totalSpent, 2);
    expect(t.medianDaysToSell).toBe(2.5);
    expect(t.offerShare).toBe(0.5);
  });
  it("groups by kind of item and by sourcing trip", () => {
    const thermals = r.groups.find((g) => g.key === "Thermals & henleys")!;
    expect(thermals).toMatchObject({ sold: 2, unsold: 1 });
    const trip = r.hauls.find((h) => h.date === "2026-07-26")!;
    expect(trip).toMatchObject({ spent: 2, returned: 21.38, paidBack: true });
  });
  it("marks down in steps of 15% to 30% toward what she usually sells for", () => {
    const tee = (over: object) => ({ sku: "", name: "Red tee", cost: 1, purchased: "", listed: "2026-01-01", listPrice: 20, sold: false, soldDate: "", soldPrice: null, revenue: null, ...over });
    const sold = Array.from({ length: 3 }, () => tee({ sold: true, soldDate: "2026-01-05", soldPrice: 20 }));
    const at = (listPrice: number) => analyzeInventory([...sold, tee({ listPrice })], "2026-03-01").stale[0];
    expect([60, 25, 21, 15].map((p) => at(p).price)).toEqual([42, 20, 18, 13]);
    expect(at(60).reason).toMatch(/usually sell for ~\$20, so go down in steps$/);
    expect(at(25).reason).toMatch(/usually sell for ~\$20$/);
    expect(at(21).reason).toMatch(/15% drop/);
  });

  it("suggests markdowns for stale stock, never below break-even", () => {
    expect(r.stale.map((s) => s.item.sku)).toEqual(["0005"]); // the only one listed 30+ days
    const s = r.stale[0];
    expect(s.price).toBeLessThan(14);
    expect(s.price).toBeGreaterThanOrEqual(s.item.breakEven!);
  });
  it("flags sheet problems", () => {
    expect(r.issues.join(" ")).toMatch(/SKU 0006 is used for more than one item/);
    expect(r.issues.join(" ")).toMatch(/no listing date or price/);
    expect(r.issues.join(" ")).toMatch(/1 sold item has no payout/);
  });
  it("exports every computed column", () => {
    const csv = reportCsv(r).split("\n");
    expect(csv[0]).toMatch(/^SKU,Name,Group,Sold,Cost/);
    expect(csv).toHaveLength(r.items.length + 2);
  });
  it("loads its own export back with nothing lost", () => {
    const back = importInventory(reportCsv(r));
    if ("error" in back) throw new Error(back.error);
    expect(back.noCost).toEqual([]);
    const again = analyzeInventory(back.items, "2026-10-04");
    expect(again.totals).toEqual(r.totals); // an estimated payout stays an estimate
    expect(again.hauls).toEqual(r.hauls);
    expect(again.stale).toEqual(r.stale);
  });
  it("saves one year's sales with a total that matches the By year table", () => {
    const sale = (name: string, soldDate: string, revenue: number | null): InvItem =>
      ({ sku: "", name, cost: 2.5, purchased: "", listed: "", listPrice: null, sold: true, soldDate, soldPrice: 20, revenue });
    const all = analyzeInventory([sale('Tee, "red"', "2026-12-30", 16.3), sale("Cap", "2026-01-02", 17), sale("Old", "2025-12-31", 17), sale("When?", "", 17), sale("Guess", "2025-06-01", null)], "2026-12-31");
    const csv = yearSalesCsv(all, "2026");
    expect(csv).toBe("Date sold,SKU,Item,Sold for,Depop fees,Fees estimated,Bought for,Profit\n"
      + "2026-01-02,,Cap,20.00,3.00,no,2.50,14.50\n"
      + '2026-12-30,,"Tee, ""red""",20.00,3.70,no,2.50,13.80\n'
      + "Total,,2 sold,40.00,6.70,,5.00,28.30\n");
    expect(yearSalesCsv(all, "2025")).toMatch(/2025-06-01,,Guess,20\.00,[\d.]+,yes,/);
    // Loaded by mistake, it must never replace her stock or her Depop orders.
    expect(importInventory(csv)).toHaveProperty("error");
    expect(importSalesCsv(csv)).toHaveProperty("error");
  });
  it("loads an item ticked sold with no price back as sold, not as stock to mark down", () => {
    const got = importInventory("Sold?,Name,Cost,Listing date,Listing price,Selling price\nTRUE,Black tee,2,7/20/2026,20,\nFALSE,Red tee,2,7/20/2026,20,\n");
    if ("error" in got) throw new Error(got.error);
    const before = analyzeInventory(got.items, "2026-10-04");
    const back = importInventory(reportCsv(before));
    if ("error" in back) throw new Error(back.error);
    expect(back.items).toEqual(got.items);
    const after = analyzeInventory(back.items, "2026-10-04");
    expect(after.issues.join(" ")).toMatch(/marked sold with no selling price.*Black tee/);
    expect(after.stale.map((x) => x.item.name)).toEqual(["Red tee"]);
  });
});

describe("helpers", () => {
  it("break-even covers cost after fees", () => {
    const p = breakEvenPrice(5, true, DEFAULT_FEES);
    expect(profit({ price: p, cost: 5, boosted: true, sellerPaysShipping: false, shippingCost: 0 }).net).toBeGreaterThanOrEqual(0);
    expect(profit({ price: p - 0.05, cost: 5, boosted: true, sellerPaysShipping: false, shippingCost: 0 }).net).toBeLessThan(0);
    // She pays the $4.50 label herself.
    const own = breakEvenPrice(5, false, DEFAULT_FEES, 4.5);
    const net = (price: number) => profit({ price, cost: 5, boosted: false, sellerPaysShipping: true, shippingCost: 4.5 }).net;
    expect(net(own)).toBeGreaterThanOrEqual(0);
    expect(net(own - 0.05)).toBeLessThan(0);
  });
  it("groups her kinds of items", () => {
    expect(itemGroup("Shouthouse dark gray Henley waffle knit thermal")).toBe("Thermals & henleys");
    expect(itemGroup("Faded Glory Jean Shorts")).toBe("Shorts");
    expect(itemGroup("Nautica red quarter zip")).toBe("Sweaters & fleece");
    expect(itemGroup("Gap blue crewneck")).toBe("Hoodies & crewnecks");
    expect(itemGroup("Gap tan sweater vest")).toBe("Sweaters & fleece");
    expect(itemGroup("Nike red tee")).toBe("Shirts & tees");
    expect(itemGroup("Wrangler red flannel")).toBe("Shirts & tees");
    expect(itemGroup("Carhartt knit beanie")).toBe("Other");
    expect(itemGroup("Pittsburgh Steelers jacket")).toBe("Jackets & coats");
    expect(itemGroup("Levi's jean jacket")).toBe("Jackets & coats");
    expect(itemGroup("Patagonia puffer vest")).toBe("Jackets & coats");
    expect(itemGroup("Zara black knit dress")).toBe("Dresses & skirts");
    expect(itemGroup("Van Heusen dress shirt")).toBe("Shirts & tees");
    expect(itemGroup("Free People denim skirt")).toBe("Dresses & skirts");
    expect(itemGroup("Doc Martens boots")).toBe("Shoes");
    expect(itemGroup("Harvest festival hat")).toBe("Other");
    expect(itemGroup("Champion gray fleece joggers")).toBe("Jeans & pants");
    expect(itemGroup("Old Navy knit shorts")).toBe("Shorts");
    expect(itemGroup("Hanes black crewneck tee")).toBe("Shirts & tees");
    expect(itemGroup("Columbia fleece jacket")).toBe("Sweaters & fleece");
    // Names that once all landed in Other, where no advice is given.
    for (const [name, group] of [
      ["J.Crew navy wool peacoat", "Jackets & coats"], ["Floral sundress", "Dresses & skirts"], ["Denim miniskirt", "Dresses & skirts"],
      ["Gap black turtleneck", "Sweaters & fleece"], ["Nike half-zip", "Sweaters & fleece"], ["Columbia pullover", "Sweaters & fleece"],
      ["J.Crew crewneck sweater", "Sweaters & fleece"], ["Dockers khakis", "Jeans & pants"], ["White button up", "Shirts & tees"], ["Lot of 2 button-ups", "Shirts & tees"], ["Ralph Lauren button downs", "Shirts & tees"], ["Lace camisole", "Shirts & tees"],
    ]) expect(itemGroup(name), name).toBe(group);
  });
  it("continues her SKU numbering and builds a pasteable row", () => {
    expect(nextSku([{ sku: "0188" }, { sku: "0189" }, { sku: "" }] as InvItem[])).toBe("0190");
    // Listed since the last import: count on from the row she copied, never backwards.
    expect(nextSku([{ sku: "0189" }] as InvItem[], "0190")).toBe("0191");
    expect(nextSku([{ sku: "0195" }] as InvItem[], "0190")).toBe("0196");
    // Two listings written before either row was copied, then an old row copied again.
    expect(nextSku([{ sku: "0189" }] as InvItem[], "0185", "0191", "0190 ", "")).toBe("0192");
    expect(sheetRow({ sku: "0190", name: "Gap henley", cost: "3.2", listPrice: "16", date: new Date(2026, 9, 4) }))
      .toBe("FALSE\t0190\tGap henley\t3.20\t\t10/4/2026\t16.00");
  });
  it("puts a cost typed as $5 in the row, and leaves an empty one blank", () => {
    const row = (cost: string, listPrice: string) => sheetRow({ sku: "1", name: "Coat", cost, listPrice, date: new Date(2026, 9, 4) });
    expect(row("$5", "$1,200")).toBe("FALSE\t1\tCoat\t5.00\t\t10/4/2026\t1200.00");
    expect(row("0", "")).toBe("FALSE\t1\tCoat\t0.00\t\t10/4/2026\t");
    expect(row("", "?")).toBe("FALSE\t1\tCoat\t\t\t10/4/2026\t");
  });
  it("turns sold items into sales history for pricing", () => {
    const items = (importInventory(SHEET) as { items: InvItem[] }).items;
    const s = inventoryToSales(items);
    expect(s).toHaveLength(4);
    expect(s[0]).toMatchObject({ title: "Blue waffle knit thermal", price: 12, date: "2026-09-13" });
  });
});

describe("her sheet as pricing evidence", () => {
  const sold = (name: string) => ({ name, sold: true, soldPrice: 20, soldDate: "2026-10-01" }) as InvItem;
  const like = (itemType: string, names: string[]) => matchMySales(
    { brand: "Dickies", brandTier: "mainstream", itemType, distinctiveFeatures: [], searchQuery: itemType }, inventoryToSales(names.map(sold)),
  ).familyCount;
  it("counts her pants for pants, and jackets with team names as jackets", () => {
    expect(like("Work pants", ["Dickies carpenter pants", "Dickies khaki pants", "Levi's 501 jeans"])).toBe(2);
    expect(like("Jacket", ["Pittsburgh Steelers jacket", "Gap tee"])).toBe(1);
  });
  it("still uses the group when the name has no garment word", () => {
    expect(like("Long sleeve tee", ["Gap blue long sleeve"])).toBe(1);
  });
});

describe("Google Sheets links", () => {
  it("turns a share link into its CSV export", async () => {
    const { sheetExportUrl } = await import("@/lib/sheets");
    expect(sheetExportUrl("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456AbCdEfGhI/edit?gid=0#gid=42"))
      .toBe("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456AbCdEfGhI/export?format=csv&gid=42");
    expect(sheetExportUrl("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456AbCdEfGhI/edit"))
      .toMatch(/export\?format=csv$/);
    // A second Google account puts /u/1/ in the link.
    expect(sheetExportUrl("https://docs.google.com/spreadsheets/u/1/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456AbCdEfGhI/edit#gid=7"))
      .toBe("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456AbCdEfGhI/export?format=csv&gid=7");
  });
  it("refuses anything else", async () => {
    const { sheetExportUrl } = await import("@/lib/sheets");
    expect(sheetExportUrl("https://evil.example.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/edit")).toBeNull();
    expect(sheetExportUrl("http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/edit")).toBeNull();
    expect(sheetExportUrl("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/edit")).toBeNull();
    expect(sheetExportUrl("not a url")).toBeNull();
  });
});

describe("sold rows with something missing", () => {
  const sheet = "Sold\tSKU\tName\tCost\tListed date\tListed price\tSold date\tSold price\n" +
    "TRUE\t1\tGap tee\t3\t6/1/2026\t20\t6/9/2026\t\n" +
    "TRUE\t2\tGap tee\t3\t6/1/2026\t20\t\t15\n" +
    "FALSE\t3\tGap tee\t3\t6/1/2026\t20\t\t";
  it("says so, and doesn't suggest marking down what is already sold", () => {
    const got = importInventory(sheet);
    if ("error" in got) throw new Error(got.error);
    // Kept through a save and reload.
    const r = analyzeInventory(cleanInventory(JSON.parse(JSON.stringify(got.items))), "2026-10-01");
    expect(r.issues).toContain("1 item is marked sold with no selling price, so it counts as unsold (1).");
    expect(r.issues).toContain("1 sold item has no selling date, so it's missing from the monthly totals and under \"No date\" in the yearly ones (2).");
    expect(r.stale.map((x) => x.item.sku)).toEqual(["3"]);
  });
});

describe("matchesSearch", () => {
  const item = { sku: "0189", name: "Levi's 501 grey T-shirt" };
  it("finds words in any order, whatever the punctuation", () => {
    for (const q of ["", "  ", "shirt grey", "levis", "Levi\u2019s 501", "tshirt", "t shirt", "t-shirt", "0189", "018 levi"]) expect(matchesSearch(item, q), q).toBe(true);
    for (const q of ["levis blue", "0190", "hoodie"]) expect(matchesSearch(item, q), q).toBe(false);
  });
});
