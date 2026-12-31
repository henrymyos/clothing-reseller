import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RECENT, draftFrom, readListing, readRecent, runningAnalysis, saveListing, savePhotos, startAnalysis, swapKept, withCondition, type Analyzed } from "@/lib/listing";
import type { AnalyzeResponse } from "@/lib/schema";

const result = {
  headline: "Gap gray hoodie", brand: "Gap", size: "M", condition: "Good", material: "cotton", visibleFlaws: [], hashtags: [],
  measurementKind: "top", department: "Women", category: "Tops", subcategory: "Hoodies", colors: ["Grey"], styles: [],
  age: "Modern", source: "Preloved", suggestedPrice: 24, estimatedWeightOz: 15.6, itemType: "Hoodie",
} as unknown as AnalyzeResponse;
const front = "data:image/jpeg;base64,FRONT", tag = "data:image/jpeg;base64,TAG", other = "data:image/jpeg;base64,OTHER";

describe("draftFrom", () => {
  const first = draftFrom(result, [front], null, () => "41");
  const edited = { ...first, measurements: { pit: "22" }, cost: "4", boosted: false, headline: "edited", price: "99" };

  it("starts a new item from the analysis", () => {
    expect(first).toMatchObject({ sku: "41", price: "24", weightOz: "16", measurements: {}, cost: "", boosted: true, sheetName: "Gap grey hoodie" });
  });
  it("keeps the SKU, measurements and cost when the same item is analyzed again with one more photo", () => {
    const again = draftFrom({ ...result, measurementKind: "bottoms" } as unknown as AnalyzeResponse, [front, tag], { result, draft: edited }, () => "42");
    expect(again).toMatchObject({ sku: "41", measurements: { pit: "22" }, measurementKind: "top", cost: "4", boosted: false });
    expect(again).toMatchObject({ headline: "Gap gray hoodie", price: "24" }); // what the AI writes is fresh
  });
  it("keeps the facts she corrected and takes the new reading for the rest", () => {
    const draft = { ...first, brand: "Old Navy", condition: "Used - Good" as const, flaws: ["small stain"] };
    const tagRead = { ...result, brand: "GAP Inc", size: "L", material: "wool", visibleFlaws: [] } as unknown as AnalyzeResponse;
    expect(draftFrom(tagRead, [front, tag], { result, draft }, () => "42"))
      .toMatchObject({ brand: "Old Navy", condition: "Used - Good", flaws: ["small stain"], size: "L", material: "wool" });
  });
  it("names the sheet row from the facts she corrected, unless she named it herself", () => {
    const draft = { ...first, brand: "Old Navy", colors: ["Navy"] };
    const again = draftFrom(result, [front], { result, draft }, () => "42");
    expect(again.sheetName).toBe("Old Navy navy hoodie");
    const sweater = { ...result, itemType: "Sweater" } as unknown as AnalyzeResponse;
    expect(draftFrom(sweater, [front], { result, draft: again }, () => "42").sheetName).toBe("Old Navy navy sweater");
    expect(draftFrom(sweater, [front], { result, draft: { ...draft, sheetName: "blue one" } }, () => "42").sheetName).toBe("blue one");
  });
  it("keeps the category and subcategory together when she corrected either", () => {
    const jacket = { ...result, department: "Men", category: "Coats & jackets", subcategory: "Jackets" } as unknown as AnalyzeResponse;
    const again = (fix: object) => draftFrom(jacket, [front], { result, draft: { ...first, ...fix } }, () => "42");
    expect(again({ subcategory: "Jumpers" })).toMatchObject({ department: "Men", category: "Tops", subcategory: "Jumpers" });
    expect(again({ category: "Dresses" })).toMatchObject({ category: "Dresses", subcategory: "Hoodies" });
    expect(again({ department: "Kids" })).toMatchObject({ department: "Kids", category: "Coats & jackets", subcategory: "Jackets" });
  });
  it("prices from the Depop prices she looked up, and keeps them", () => {
    const r = { ...result, mySales: null, comps: null, modelPrice: { suggested: 10, low: 8, high: 12 } } as unknown as AnalyzeResponse;
    expect(draftFrom(r, [front], { result, draft: { ...first, manual: [30, 30] } }, () => "42")).toMatchObject({ manual: [30, 30], price: "21" });
  });
  it("never carries one item's measurements into another", () => {
    expect(draftFrom(result, [other], { result, draft: { ...edited, brand: "Old Navy", manual: [30, 30] } }, () => "42")).toMatchObject({ sku: "42", measurements: {}, cost: "", brand: "Gap", manual: [] });
  });
});

describe("swapKept", () => {
  const listing = (headline: string): Analyzed => ({ result, draft: { ...draftFrom(result, [front], null, () => "41"), headline } });
  const before = listing("before"), after = listing("after, edited");

  it("keeps the edits an undo replaces, and the photos added since the re-analysis", () => {
    const undone = swapKept({ photos: [front], notes: "", done: before, sameItem: true }, { photos: [front, tag], notes: "tag added", done: after });
    expect(undone.show).toMatchObject({ photos: [front, tag], notes: "tag added", done: before });
    expect(swapKept(undone.kept!, undone.show).show).toMatchObject({ photos: [front, tag], notes: "tag added", done: after });
  });
  it("brings back the last item with its photos after a recent listing was opened, and that one after it", () => {
    const undone = swapKept({ photos: [front, tag], notes: "mine", done: before, sameItem: false }, { photos: [], notes: "old", done: after });
    expect(undone.show).toMatchObject({ photos: [front, tag], notes: "mine", done: before });
    expect(swapKept(undone.kept!, undone.show).show).toMatchObject({ photos: [], notes: "old", done: after });
  });
  it("keeps nothing when it replaces the empty form", () => {
    expect(swapKept({ photos: [front], notes: "", done: before, sameItem: false }, { photos: [], notes: "", done: null }).kept).toBeNull();
  });
});

describe("withCondition", () => {
  const r = { ...result, mySales: null, comps: null, modelPrice: { suggested: 10, low: 8, high: 12 } } as unknown as AnalyzeResponse;
  const draft = { ...draftFrom(r, [front], null, () => "41"), condition: "Used - Good" as const, manual: [30, 30], price: "21" };

  it("moves a price that came from her Depop prices, and back again", () => {
    const fair = withCondition(r, draft, "Used - Fair");
    expect(fair).toMatchObject({ condition: "Used - Fair", price: "10" });
    expect(withCondition(r, fair, "Used - Good").price).toBe("21");
  });
  it("keeps a price she typed, and one with no Depop prices behind it", () => {
    expect(withCondition(r, { ...draft, price: "25" }, "Used - Fair")).toMatchObject({ condition: "Used - Fair", price: "25" });
    expect(withCondition(r, { ...draft, manual: [] }, "Used - Fair").price).toBe("21");
  });
});

describe("the listing kept in this tab", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { if (v.length > 5000) throw new Error("full"); store.set(k, v); },
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const empty = { notes: "", result: null, draft: null, photos: [] };

  it("round-trips", () => {
    const draft = draftFrom(result, [front], null, () => "41");
    saveListing({ notes: "small stain", result, draft }); savePhotos([front]);
    expect(readListing()).toEqual({ notes: "small stain", result, draft, photos: [front] });
  });
  it("drops the old photos when the new ones don't fit", () => {
    savePhotos([front]); savePhotos(["x".repeat(6000)]);
    expect(readListing().photos).toEqual([]);
  });
  it("lets a page opened mid-analysis wait for the same result, and keeps notes typed meanwhile", async () => {
    const draft = draftFrom(result, [front], null, () => "41");
    let finish!: (v: Analyzed) => void;
    const run = startAnalysis(() => new Promise((resolve) => { finish = resolve; }));
    expect(runningAnalysis()).toBe(run);
    saveListing({ notes: "small stain", result: null, draft: null });
    finish({ result, draft });
    expect(await run).toEqual({ result, draft });
    expect(readListing()).toMatchObject({ notes: "small stain", result, draft });
    expect(runningAnalysis()).toBeNull();
  });
  it("leaves the saved listing alone when an analysis fails", async () => {
    const draft = draftFrom(result, [front], null, () => "41");
    saveListing({ notes: "", result, draft });
    await expect(startAnalysis(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(readListing()).toMatchObject({ result, draft });
    expect(runningAnalysis()).toBeNull();
  });
  it("reads nothing, a corrupt copy or blocked storage as an empty form", () => {
    expect(readListing()).toEqual(empty);
    store.set("snaplist.listing.v1", "{oops"); store.set("snaplist.listing.photos.v1", '"no"');
    expect(readListing()).toEqual(empty);
    vi.stubGlobal("sessionStorage", undefined);
    expect(readListing()).toEqual(empty);
    expect(() => savePhotos([front])).not.toThrow();
  });
});

describe("recent listings", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    vi.stubGlobal("sessionStorage", fake);
    vi.stubGlobal("localStorage", fake);
  });
  afterEach(() => vi.unstubAllGlobals());
  const item = (photo: string, sku: string) => draftFrom(result, [photo], null, () => sku);

  it("keeps the newest first with her last edits, one entry per item", () => {
    saveListing({ notes: "", result, draft: item(front, "41") });
    saveListing({ notes: "", result, draft: item(other, "42") });
    saveListing({ notes: "stain", result, draft: { ...item(front, "41"), price: "30" } });
    expect(readRecent().map((r) => [r.draft.sku, r.draft.price, r.notes])).toEqual([["41", "30", "stain"], ["42", "24", ""]]);
    saveListing({ notes: "", result: null, draft: null }); // "New item" empties the form, not the list
    expect(readRecent()).toHaveLength(2);
  });
  it("keeps the date and place of a listing that is only opened, until she edits it", () => {
    vi.useFakeTimers({ now: 1000 });
    const old = item(front, "41");
    saveListing({ notes: "", result, draft: old });
    vi.setSystemTime(2000);
    saveListing({ notes: "", result, draft: item(other, "42") });
    vi.setSystemTime(3000);
    saveListing({ notes: "", result, draft: old });
    expect(readRecent().map((r) => [r.draft.sku, r.at])).toEqual([["42", 2000], ["41", 1000]]);
    saveListing({ notes: "", result, draft: { ...old, price: "20" } });
    expect(readRecent().map((r) => [r.draft.sku, r.at])).toEqual([["41", 3000], ["42", 2000]]);
    vi.useRealTimers();
  });
  it("stops at the limit and never holds a photo", () => {
    const photo = (i: number) => `data:image/jpeg;base64,${"x".repeat(500)}${i}`;
    for (let i = 0; i < MAX_RECENT + 3; i++) saveListing({ notes: "", result, draft: item(photo(i), String(i)) });
    expect(readRecent()).toHaveLength(MAX_RECENT);
    expect(readRecent()[0].draft.sku).toBe(String(MAX_RECENT + 2));
    expect(store.get("snaplist.recent.v1")).not.toContain("data:image");
  });
  it("reads a corrupt or blocked store as none, and a full one doesn't stop the listing", () => {
    store.set("snaplist.recent.v1", '[null, {"result":{}}, 3]');
    expect(readRecent()).toEqual([]);
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
    saveListing({ notes: "", result, draft: item(front, "41") });
    expect(readListing().draft?.sku).toBe("41");
    vi.stubGlobal("localStorage", undefined);
    expect(readRecent()).toEqual([]);
  });
});
