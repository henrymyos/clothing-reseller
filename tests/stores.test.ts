import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEFAULT_FEES } from "@/lib/depop";
import { INVENTORY_KEY, oldSheetDays, readFees, readInventory, saveFees, saveInventory, readShopSettings, saveShopSettings } from "@/lib/inventoryStore";
import { SALES_KEY, readSales, saveSales } from "@/lib/salesStore";
import { rememberSaved } from "@/lib/savedFlag";
import { DEFAULT_SETTINGS } from "@/lib/inventory";

// Her inventory and sales live only in localStorage: a bad read must never throw
// (that would blank the page), and a round trip must keep what she imported.
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("fee rates", () => {
  it("keeps only the ones she changed, and shrugs off a bad save", () => {
    expect(readFees()).toEqual(DEFAULT_FEES);
    saveFees({ ...DEFAULT_FEES, boostPct: 8, processingFixed: 0 });
    expect([...store.values()]).toEqual(['{"processingFixed":0,"boostPct":8}']);
    expect(readFees()).toEqual({ ...DEFAULT_FEES, boostPct: 8, processingFixed: 0 });
    for (const bad of ["{", "[]", '{"boostPct":"8","salesTaxPct":-1,"x":2}']) {
      store.set("snaplist.fees.v1", bad);
      expect(readFees()).toEqual(DEFAULT_FEES);
    }
  });
});

describe("inventory store", () => {
  it("calls a sheet old after a week, and never one without a date", () => {
    const now = Date.parse("2027-01-08T12:00:00Z"), daysAgo = (n: number) => now - n * 86_400_000;
    expect(oldSheetDays(daysAgo(7), now)).toBe(7);
    expect(oldSheetDays(daysAgo(6.9), now)).toBeNull();
    expect(oldSheetDays(0, now)).toBeNull();
    expect(oldSheetDays(now + 1000, now)).toBeNull(); // loaded just now, on a page opened before
  });
  it("round-trips a save and clears on null", () => {
    saveInventory({ items: [{ name: "Gap hoodie", cost: 4 } as never], source: "sheet", sheetUrl: "https://x.test", importedAt: 5 });
    const v = readInventory()!;
    expect(v.items[0]).toMatchObject({ name: "Gap hoodie", cost: 4 });
    expect(v).toMatchObject({ source: "sheet", sheetUrl: "https://x.test", importedAt: 5 });
    saveInventory(null);
    expect(store.has(INVENTORY_KEY)).toBe(false);
    expect(readInventory()).toBeNull();
  });
  it("returns null for corrupt or wrong-shaped data instead of throwing", () => {
    store.set(INVENTORY_KEY, "{not json");
    expect(readInventory()).toBeNull();
    store.set(INVENTORY_KEY, JSON.stringify({ items: "nope" }));
    expect(readInventory()).toBeNull();
  });
  it("cleans stored rows and coerces fields", () => {
    store.set(INVENTORY_KEY, JSON.stringify({ items: [{ name: "Tee" }, { name: "" }, null], sheetUrl: 3, importedAt: "x" }));
    const v = readInventory()!;
    expect(v.items.map((i) => i.name)).toEqual(["Tee"]);
    expect(v).toMatchObject({ source: "", sheetUrl: undefined, importedAt: 0 });
  });
  it("survives storage that throws", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => {} });
    expect(readInventory()).toBeNull();
    // My shop says so instead of "Loaded" when this is false.
    expect(saveInventory({ items: [], source: "", importedAt: 0 })).toBe(false);
    expect(saveSales({ sales: [], fileName: "", importedAt: 0 })).toBe(false);
    expect(saveInventory(null)).toBe(true);
    expect(readShopSettings()).toEqual({ assumeBoosted: DEFAULT_SETTINGS.assumeBoosted, staleDays: DEFAULT_SETTINGS.staleDays });
  });
});

// A wrong record makes the app blame Safari for data it never kept, or miss a real wipe.
describe("rememberSaved", () => {
  const inv = { items: [{ name: "Tee", cost: 1 } as never], source: "sheet", importedAt: 1 };
  const orders = { sales: [{ title: "Tee", price: 9 } as never], fileName: "s.csv", importedAt: 1 };
  const full = () => vi.stubGlobal("localStorage", { ...localStorage, setItem: () => { throw new Error("full"); } });
  const recorded = () => {
    let body = "";
    vi.stubGlobal("fetch", async (_: string, init: { body: string }) => { body = init.body; return new Response(); });
    rememberSaved();
    return JSON.parse(body);
  };
  it("leaves out an import the browser couldn't keep, also after the other one saves", () => {
    const { setItem } = localStorage;
    full();
    expect(saveInventory(inv)).toBe(false);
    vi.stubGlobal("localStorage", { ...localStorage, setItem });
    expect(saveSales(orders)).toBe(true);
    expect(recorded()).toEqual({ inventory: false, sales: true });
  });
  it("still counts the older copy when an update doesn't fit", () => {
    saveInventory(inv); saveSales(orders);
    full();
    expect(saveInventory({ ...inv, importedAt: 2 })).toBe(false);
    expect(saveSales({ ...orders, importedAt: 2 })).toBe(false);
    expect(recorded()).toEqual({ inventory: true, sales: true });
    saveInventory(null);
    expect(recorded()).toEqual({ inventory: false, sales: true });
  });
});

describe("shop settings", () => {
  it("defaults, round-trips, and rejects bad values", () => {
    expect(readShopSettings()).toEqual({ assumeBoosted: DEFAULT_SETTINGS.assumeBoosted, staleDays: DEFAULT_SETTINGS.staleDays });
    saveShopSettings({ assumeBoosted: false, staleDays: 14 });
    expect(readShopSettings()).toEqual({ assumeBoosted: false, staleDays: 14 });
    saveShopSettings({ assumeBoosted: "yes" as never, staleDays: -3 });
    expect(readShopSettings()).toEqual({ assumeBoosted: DEFAULT_SETTINGS.assumeBoosted, staleDays: DEFAULT_SETTINGS.staleDays });
  });
});

describe("sales store", () => {
  it("round-trips, drops invalid rows, and clears on null", () => {
    saveSales({ sales: [{ title: "Levi's 501", price: 32, brand: "Levi's", category: "", size: "", date: "" }, { title: "free", price: 0 } as never], fileName: "s.csv", importedAt: 9 });
    const v = readSales()!;
    expect(v.sales.map((s) => s.title)).toEqual(["Levi's 501"]);
    expect(v).toMatchObject({ fileName: "s.csv", importedAt: 9 });
    saveSales(null);
    expect(store.has(SALES_KEY)).toBe(false);
    expect(readSales()).toBeNull();
  });
  it("returns null for corrupt data", () => {
    store.set(SALES_KEY, "]");
    expect(readSales()).toBeNull();
    store.set(SALES_KEY, JSON.stringify({ sales: {} }));
    expect(readSales()).toBeNull();
  });
});
