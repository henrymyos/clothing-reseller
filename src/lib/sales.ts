// The seller's own sales history — her real SOLD prices, the best price signal
// there is. Imported from the CSV Depop lets a seller download (or any
// spreadsheet with an item + price column). Parsing happens in the browser and
// only six fields are kept; buyer names, addresses and every other column are
// dropped before anything is stored or sent. Stored on her device only.

import type { Analysis } from "@/lib/schema";
import { COLOR_WORDS, brandMatches, designMatch, designWords, garmentFamily, median, needsBrandMatch, normWords, titleHasBrand } from "@/lib/comps";

export type Sale = { title: string; brand: string; category: string; size: string; price: number; date: string };

export const MAX_SALES = 1000;

// What Depop's brand column says when it names no real brand.
export const NO_BRAND = /^(other|american vintage|unbranded|unknown)?$/i;

// RFC-4180-ish CSV: quoted fields, doubled quotes, commas/newlines inside quotes.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", inQ = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

export function parsePrice(v: string): number | null {
  const m = (v || "").replace(/,/g, "").match(/-?(\d+(\.\d+)?|(?<![a-z])\.\d+)/i); // ".50" is 50 cents, not $50; "approx.20" is $20
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// "7/18/2026", "2026-07-18", "7/18/26", "7-18-2026", "18-Jul-26", "Jul 18, 2026", "Sat, 18 July 2026" → "2026-07-18"
// (a sheet is exported the way its dates are displayed). A date that doesn't exist
// ("18/7/2026", "2/30/2026") reads as blank: one NaN would spoil every average.
export function parseDate(v: string): string {
  const s = (v || "").trim();
  let m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (m) return realDate(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return realDate(y, m[1], m[2]);
  }
  m = s.match(/^(\d{1,2})-([a-z]{3})-(\d{2})$/i); // Excel's short form
  if (m) return realDate(`20${m[3]}`, String(MONTHS.indexOf(m[2].toLowerCase()) + 1), m[1]);
  m = s.match(/^(?:[a-z]+,? )?(\d{1,2})?[ -]?([a-z]{3})[a-z]*\.?[ -](\d{1,2})?(?:,? |-)?(\d{4})(?!\d)/i);
  if (m && !m[1] !== !m[3]) return realDate(m[4], String(MONTHS.indexOf(m[2].toLowerCase()) + 1), m[1] ?? m[3]);
  return "";
}

// "12/27", "Dec 27", "27-Dec": Google Sheets shows a date the way it was typed, often without
// its year. Gives the first such day from `from` on, else the last one up to `to`.
export function parseBareDate(v: string, to: string, from = ""): string {
  const s = (v || "").trim();
  const n = s.match(/^(\d{1,2})[/-](\d{1,2})$/);
  const w = s.match(/^([a-z]{3})[a-z]*\.? (\d{1,2})$/i) ?? s.match(/^(\d{1,2})[ -]([a-z]{3})[a-z]*\.?$/i);
  if (!n && !w) return "";
  const named = w && (/\d/.test(w[1]) ? [w[2], w[1]] : [w[1], w[2]]);
  const [m, d] = named ? [String(MONTHS.indexOf(named[0].toLowerCase()) + 1), named[1]] : [n![1], n![2]];
  // Eight years back always reaches a leap day.
  const days = Array.from({ length: 9 }, (_, i) => realDate(String(Number(to.slice(0, 4)) - i), m, d)).filter((x) => x && x <= to);
  return (from && days.filter((x) => x >= from).at(-1)) || days[0] || "";
}
function realDate(y: string, m: string, d: string): string {
  const t = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return t.getUTCMonth() === Number(m) - 1 && t.getUTCDate() === Number(d)
    ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "";
}

type ColumnMap = { title: number; brand: number; category: number; size: number; price: number; date: number };

// Find the columns we need by header name. The price column prefers the item's
// own price over totals; fee/shipping/tax/discount columns are never used.
export function mapColumns(header: string[]): ColumnMap | null {
  const h = header.map((x) => x.trim().toLowerCase());
  const find = (...tests: RegExp[]) => {
    for (const t of tests) {
      const i = h.findIndex((x) => t.test(x));
      if (i >= 0) return i;
    }
    return -1;
  };
  const notMoney = /fee|ship|postage|tax|discount|refund|payout|net/;
  const priceIdx = (() => {
    for (const t of [/^item price$/, /(sold|sale|item|selling|listing) price/, /^price( \(.*\))?$/, /^amount$/, /^(total|gross)/]) {
      const i = h.findIndex((x) => t.test(x) && !notMoney.test(x));
      if (i >= 0) return i;
    }
    return -1;
  })();
  const title = find(/^(item )?description$/, /description/, /^(title|item|item name|product|product name|name of item)$/, /title/);
  if (title < 0 || priceIdx < 0) return null;
  return {
    title,
    brand: find(/^brand/),
    category: find(/categor/, /^type$/),
    size: find(/^size/),
    price: priceIdx,
    date: find(/date of sale/, /sold (on|date)/, /^date/, /date/),
  };
}

// today: "YYYY-MM-DD", for dates typed without a year.
export function importSalesCsv(text: string, today = new Date().toLocaleDateString("en-CA")): { sales: Sale[]; skipped: number } | { error: string } {
  const rows = parseCsv(text);
  if (rows.length < 2) return { error: "That file has no rows." };
  // The header is the first row we can map (some exports put a title line above it).
  let headerAt = -1, cols: ColumnMap | null = null;
  for (let i = 0; i < Math.min(rows.length, 6) && !cols; i++) {
    cols = mapColumns(rows[i]);
    if (cols) headerAt = i;
  }
  if (!cols) return { error: "Couldn't find an item description and a price column in that file." };
  const c = cols;
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
  const sales: Sale[] = [];
  let skipped = 0;
  for (const r of rows.slice(headerAt + 1)) {
    const title = get(r, c.title).replace(/\s+/g, " ").slice(0, 200);
    const price = parsePrice(get(r, c.price));
    if (!title || price == null) { skipped++; continue; }
    sales.push({ title, price, brand: get(r, c.brand).slice(0, 60), category: get(r, c.category).slice(0, 60), size: get(r, c.size).slice(0, 20), date: parseDate(get(r, c.date)) || parseBareDate(get(r, c.date), today) });
  }
  if (!sales.length) return { error: "No sold items with a price were found in that file." };
  // Oldest first, so an export that lists the newest first doesn't lose its newest sales to the limit.
  if (sales.length > MAX_SALES) sales.sort((a, b) => a.date.localeCompare(b.date));
  return { sales: sales.slice(-MAX_SALES), skipped };
}

// A new export replaces the dates it covers and leaves the rest: an export can be
// just this year's orders, and loading it wiped every size and brand sold before.
// An old sale with no date stays too, unless the file lists the same item.
// A file without dates doesn't tell what it covers, so it replaces everything.
export function mergeSales(old: Sale[], fresh: Sale[]): { sales: Sale[]; kept: number } {
  const dates = fresh.map((s) => s.date).filter(Boolean).sort();
  const first = dates[0], last = dates[dates.length - 1];
  const item = (s: Sale) => JSON.stringify([s.title, s.size, s.price]);
  const listed = new Set(fresh.map(item));
  const others = first ? old.filter((s) => (s.date ? s.date < first || s.date > last : !listed.has(item(s)))) : [];
  if (!others.length) return { sales: fresh, kept: 0 };
  const sales = [...others, ...fresh].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_SALES);
  return { sales, kept: sales.filter((s) => others.includes(s)).length };
}

export type SaleMatch = Sale & { similarity: number };
export type MySales = {
  matches: SaleMatch[];      // her sold items most like this one
  matchedMedian: number | null;
  familyCount: number;       // her sales of the same kind of garment
  familyMedian: number | null;
  total: number;
};

// First words that many brands share, so alone they don't name one: Tommy Hilfiger isn't Tommy Bahama.
// Colours count too: a White Sox tee isn't White House Black Market.
// shortcut: a hand-kept list, add a word when two resale brands turn out to share it.
const SHARED_FIRST_WORD = /^(the|new|old|american|tommy|north|under|urban|free|banana|calvin|kate|michael|saint|vintage|brooks|alexander|christian|cotton|golden|jack|john|johnny|marc|paul|peter|stone|universal)$/;

// "L.L. Bean" -> l, ll, llbean: a name can be spaced differently and still has to end where a word ends.
const openings = (words: string[]) => words.map((_, i) => words.slice(0, i + 1).join(""));

// The title opens with the brand, or with enough of it to tell: its first word ("Adidas track
// jacket" is Adidas Originals) or its last two or more ("Ralph Lauren shirt" is Polo Ralph Lauren).
function titleStartsWithBrand(title: string, brand: string): boolean {
  const words = (s: string) => normWords(s.replace(/&/g, " and "));
  const b = words(brand);
  const t = openings(words(title.replace(/([a-z])([A-Z])/g, "$1 $2"))); // "NikeSB" is Nike SB
  if (b.some((_, i) => (i === 0 || b.length - i > 1) && t.includes(b.slice(i).join("")))) return true;
  const first = t[0] ?? "";
  return first.length > 2 && !SHARED_FIRST_WORD.test(first) && !COLOR_WORDS.has(first) && openings(b).includes(first);
}

// Same rules as the Depop comps: same garment family, same brand for real
// brands, shared design for blanks — plus her own brand when it matches.
export function matchMySales(target: Pick<Analysis, "brand" | "brandTier" | "itemType" | "distinctiveFeatures" | "searchQuery">, sales: Sale[]): MySales {
  const fam = garmentFamily(target.itemType);
  const keyWords = designWords(target);
  // No family for it ("Quarter zip", "Swimsuit"): only her sales that use the same word are the
  // same kind. Without this, all of them were, and a quarter zip got the typical price of a tee.
  // A sale that is another kind has to name the whole type: "full zip hoodie" isn't a quarter zip,
  // "quarter zip sweatshirt" is, and so is one her sheet groups under "Sweaters & fleece".
  const type = normWords(target.itemType);
  const kind = type.at(-1) ?? "";
  const sameFamily = sales.filter((s) => {
    const words = `${s.category} ${s.title}`;
    if (garmentFamily(words) === fam) return fam !== "other" || normWords(words).includes(kind);
    return fam === "other" && ` ${normWords(words).join(" ")} `.includes(` ${type.join(" ")} `);
  });
  const scored: SaleMatch[] = sameFamily.map((s) => {
    const brandOk = brandMatches(target.brand, s.brand) || titleStartsWithBrand(s.title, target.brand)
      // A recorded brand beats a word later in the title: a Nike "Super Bowl Champion" tee isn't Champion.
      || (NO_BRAND.test(s.brand.trim()) && titleHasBrand(s.title, target.brand));
    const design = designMatch(keyWords, `${s.title} ${s.brand}`);
    let similarity: number;
    if (needsBrandMatch(target)) similarity = brandOk ? (design === "different" ? 80 : 92) : design === "different" ? 0 : 70;
    else similarity = design === "same" ? 95 : design === "similar" ? 85 : brandOk ? 72 : 0;
    return { ...s, similarity };
  });
  const matches = scored.filter((s) => s.similarity >= 70).sort((a, b) => b.similarity - a.similarity || b.date.localeCompare(a.date)).slice(0, 12);
  const famPrices = sameFamily.map((s) => s.price).sort((a, b) => a - b);
  const matchPrices = matches.map((s) => s.price).sort((a, b) => a - b);
  return {
    matches,
    matchedMedian: matchPrices.length ? Math.round(median(matchPrices)) : null,
    familyCount: sameFamily.length,
    familyMedian: famPrices.length >= 3 ? Math.round(median(famPrices)) : null,
    total: sales.length,
  };
}

// Defensive check on anything the client sends.
export function cleanSales(x: unknown): Sale[] {
  if (!Array.isArray(x)) return [];
  const out: Sale[] = [];
  for (const s of x.slice(-MAX_SALES)) { // newest last, in her sheet and in imports
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const price = typeof o.price === "number" && Number.isFinite(o.price) && o.price > 0 && o.price < 100000 ? o.price : null;
    const title = typeof o.title === "string" ? o.title.slice(0, 200) : "";
    if (!title || price == null) continue;
    const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
    out.push({ title, price, brand: str(o.brand, 60), category: str(o.category, 60), size: str(o.size, 20), date: parseDate(str(o.date, 30)) }); // older imports kept the raw text
  }
  return out;
}
