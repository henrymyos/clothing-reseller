// The listing she is working on: her edits on top of the analysis, and a copy in
// this tab so opening My shop, or a phone reloading the tab, doesn't throw it away.
import type { AnalyzeResponse } from "@/lib/schema";
import type { Condition, MeasurementKind } from "@/lib/depop";
import { repriceWithManual } from "@/lib/pricing";

// Everything the seller can edit after the analysis. The Depop description is
// rebuilt from these on every change, so the copied text always matches.
export type Draft = {
  headline: string; sku: string; brand: string; size: string; condition: Condition; material: string;
  flaws: string[]; measurementKind: MeasurementKind; measurements: Record<string, string>; hashtags: string[];
  department: string; category: string; subcategory: string; colors: string[]; styles: string[];
  age: string; source: string; price: string; weightOz: string;
  sheetName: string; cost: string; boosted: boolean; sellerPaysShipping: boolean; shippingCost: string;
  manual: number[];     // Depop prices she looked up herself; once applied they re-price like her own sales
  photoMarks: string[]; // which photos were analyzed, to tell a re-analysis from a new item
};

const photoMark = (p: string) => `${p.length}:${p.slice(-32)}`;

/** What the photos say about the item: facts she can correct, unlike the wording, tags and price. */
function factsFrom(r: AnalyzeResponse) {
  return {
    brand: r.brand, size: r.size, condition: r.condition, material: r.material, flaws: r.visibleFlaws,
    department: r.department, category: r.category, subcategory: r.subcategory, colors: r.colors,
    age: r.age, source: r.source, weightOz: String(Math.round(r.estimatedWeightOz)),
  };
}

function sheetNameFrom(itemType: string, { brand, colors }: Pick<Draft, "brand" | "colors">) {
  const label = brand && !/unbranded|unknown/i.test(brand) ? brand : "";
  return `${label} ${colors[0]?.toLowerCase() ?? ""} ${itemType.toLowerCase()}`.replace(/\s+/g, " ").trim();
}

/**
 * The editable fields for a fresh analysis. Analyzing again with at least one of the
 * same photos is the same item: it keeps its SKU, what only she knows (measurements,
 * cost, shipping, Depop prices she looked up) and every fact she corrected. All-new
 * photos are a new item and keep nothing, so one item's measurements never land in
 * another's description.
 */
export function draftFrom(r: AnalyzeResponse, photos: string[], prev: Analyzed | null, newSku: () => string): Draft {
  const photoMarks = photos.map(photoMark);
  const same = prev?.draft.photoMarks.some((m) => photoMarks.includes(m)) ? prev.draft : null;
  const measured = same && Object.values(same.measurements).some((v) => v.trim()) ? same : null;
  const read = same && prev ? factsFrom(prev.result) : null;
  const edited = (k: keyof ReturnType<typeof factsFrom>) => !!same && !!read && JSON.stringify(same[k]) !== JSON.stringify(read[k]);
  const facts = factsFrom(r);
  // A subcategory only makes sense under its own category, so correcting one keeps both.
  const kept = (Object.keys(facts) as (keyof typeof facts)[]).filter((k) => edited(k) || (/category/.test(k) && (edited("category") || edited("subcategory"))));
  if (same) Object.assign(facts, Object.fromEntries(kept.map((k) => [k, same[k]])));
  // A name we made, from the last reading or from her corrections to it, isn't one she typed.
  const named = same && prev && ![prev.result, same].some((f) => sheetNameFrom(prev.result.itemType, f) === same.sheetName);
  const manual = same?.manual ?? [];
  const price = manual.length ? repriceWithManual({ ...r, condition: facts.condition }, manual).suggested : r.suggestedPrice;
  return {
    ...facts, sheetName: named ? same.sheetName : sheetNameFrom(r.itemType, facts),
    headline: r.headline, sku: same?.sku ?? newSku(), hashtags: r.hashtags, styles: r.styles, price: String(price),
    measurementKind: measured?.measurementKind ?? r.measurementKind, measurements: measured?.measurements ?? {},
    cost: same?.cost ?? "", boosted: same?.boosted ?? true, // she boosts most listings
    sellerPaysShipping: same?.sellerPaysShipping ?? false, shippingCost: same?.shippingCost ?? "",
    manual, photoMarks,
  };
}

/** Her new condition. It moves a price based on her Depop prices, unless she typed her own. */
export function withCondition(r: AnalyzeResponse, d: Draft, condition: Condition): Draft {
  const suggested = (c: Condition) => String(repriceWithManual({ ...r, condition: c }, d.manual).suggested);
  const follows = d.manual.length > 0 && d.price === suggested(d.condition);
  return { ...d, condition, price: follows ? suggested(condition) : d.price };
}

// sessionStorage, not localStorage: photos are ~1 MB and must not crowd out her saved
// inventory. Bump the version when Draft or AnalyzeResponse changes shape.
const LISTING_KEY = "snaplist.listing.v1";
const PHOTOS_KEY = "snaplist.listing.photos.v1"; // apart, so typing doesn't rewrite the photos

export type Listing = { notes: string; result: AnalyzeResponse | null; draft: Draft | null };

function put(key: string, v: unknown) {
  try { sessionStorage.setItem(key, JSON.stringify(v)); }
  catch { try { sessionStorage.removeItem(key); } catch { /* storage blocked */ } } // full: no copy beats a stale one
}
export function saveListing(v: Listing) {
  put(LISTING_KEY, v);
  if (v.result && v.draft) remember({ notes: v.notes, result: v.result, draft: v.draft, at: Date.now() });
}
export const savePhotos = (photos: string[]) => put(PHOTOS_KEY, photos);

function get(key: string) {
  try { return JSON.parse(sessionStorage.getItem(key) || "null"); } catch { return null; }
}
export function readListing(): Listing & { photos: string[] } {
  const v = get(LISTING_KEY), photos = get(PHOTOS_KEY);
  const whole = !!v?.result && !!v?.draft;
  return {
    notes: typeof v?.notes === "string" ? v.notes : "",
    result: whole ? v.result : null, draft: whole ? v.draft : null,
    photos: Array.isArray(photos) ? photos.filter((p) => typeof p === "string") : [],
  };
}

// Her last listings, so one she has moved on from can be fixed without paying for a new
// analysis. In localStorage: they outlive the tab. No photos: a few would fill it.
const RECENT_KEY = "snaplist.recent.v1"; // same version rule as above
export const MAX_RECENT = 10;
export type RecentListing = { notes: string; result: AnalyzeResponse; draft: Draft; at: number };

export function readRecent(): RecentListing[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "null");
    return Array.isArray(v) ? v.filter((x) => x?.result && Array.isArray(x.draft?.photoMarks)) : [];
  } catch { return []; }
}
function remember(v: RecentListing) {
  const all = readRecent();
  // Only opened, not changed: it keeps its date and its place in the list.
  if (all.some((x) => JSON.stringify({ ...x, at: v.at }) === JSON.stringify(v))) return;
  const others = all.filter((x) => !x.draft.photoMarks.some((m) => v.draft.photoMarks.includes(m)));
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([v, ...others].slice(0, MAX_RECENT))); } catch { /* storage full or blocked */ }
}

// The analysis in flight. Kept here, not in the page: opening My shop unmounts the page, and
// the one she comes back to has to wait for this same result instead of editing the old copy.
let running: Promise<Analyzed> | null = null;
export type Analyzed = { result: AnalyzeResponse; draft: Draft };
export const runningAnalysis = () => running;

/** The listing the page showed before, for Undo. After a re-analysis it is the same item. */
export type Kept = { photos: string[]; notes: string; done: Analyzed; sameItem: boolean };

/** Undo swaps: what it replaces is kept in turn, so edits made since are one more tap away, not gone. */
export function swapKept(kept: Kept, now: { photos: string[]; notes: string; done: Analyzed | null }): { show: Kept; kept: Kept | null } {
  return {
    show: kept.sameItem ? { ...kept, photos: now.photos, notes: now.notes } : kept, // photos she added since stay
    kept: now.done && { ...now, done: now.done, sameItem: kept.sameItem },
  };
}

/** Runs an analysis and saves its listing even if the page that started it is gone. */
export function startAnalysis(work: () => Promise<Analyzed>): Promise<Analyzed> {
  running = work().then((done) => {
    saveListing({ notes: readListing().notes, ...done }); // she may have typed more notes meanwhile
    return done;
  }).finally(() => { running = null; });
  return running;
}
