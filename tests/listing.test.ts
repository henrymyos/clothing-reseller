import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftFrom, readListing, runningAnalysis, saveListing, savePhotos, startAnalysis, type Analyzed } from "@/lib/listing";
import type { AnalyzeResponse } from "@/lib/schema";

const result = {
  headline: "Gap gray hoodie", brand: "Gap", size: "M", condition: "Good", material: "cotton", visibleFlaws: [], hashtags: [],
  measurementKind: "top", department: "Women", category: "Tops", subcategory: "Hoodies", colors: ["Grey"], styles: [],
  age: "Modern", source: "Preloved", suggestedPrice: 24, estimatedWeightOz: 15.6, itemType: "Hoodie",
} as unknown as AnalyzeResponse;
const front = "data:image/jpeg;base64,FRONT", tag = "data:image/jpeg;base64,TAG", other = "data:image/jpeg;base64,OTHER";

describe("draftFrom", () => {
  const first = draftFrom(result, [front], null, () => "41");
  const edited = { ...first, measurements: { pit: "22" }, cost: "4", boosted: false, headline: "edited", manual: [30] };

  it("starts a new item from the analysis", () => {
    expect(first).toMatchObject({ sku: "41", price: "24", weightOz: "16", measurements: {}, cost: "", boosted: true, sheetName: "Gap grey hoodie" });
  });
  it("keeps the SKU, measurements and cost when the same item is analyzed again with one more photo", () => {
    const again = draftFrom({ ...result, measurementKind: "bottoms" } as unknown as AnalyzeResponse, [front, tag], edited, () => "42");
    expect(again).toMatchObject({ sku: "41", measurements: { pit: "22" }, measurementKind: "top", cost: "4", boosted: false });
    expect(again).toMatchObject({ headline: "Gap gray hoodie", price: "24", manual: [] }); // what the AI writes is fresh
  });
  it("never carries one item's measurements into another", () => {
    expect(draftFrom(result, [other], edited, () => "42")).toMatchObject({ sku: "42", measurements: {}, cost: "" });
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
