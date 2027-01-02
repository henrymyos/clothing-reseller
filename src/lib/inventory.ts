// Her inventory sheet — every item she's bought, with what she paid, when it was
// listed and (once sold) what it sold for. Imported as CSV or pasted straight from
// Google Sheets; parsed and kept in the browser only. From it: profit per item,
// how fast things sell, which kinds of items and which sourcing trips pay best,
// and what to do about stock that isn't moving.

import { DEFAULT_FEES, amount, profit, type Fees } from "@/lib/depop";
import { parseBareDate, parseCsv, parseDate, parsePrice, type Sale } from "@/lib/sales";
import { garmentFamily, median, quantile } from "@/lib/comps";

export type InvItem = {
  sku: string;
  name: string;
  cost: number;
  purchased: string;       // ISO dates, "" when blank
  listed: string;
  listPrice: number | null;
  sold: boolean;
  soldDate: string;
  soldPrice: number | null;
  revenue: number | null;  // what Depop actually paid out, when the sheet has it
  noSoldPrice?: boolean;   // ticked sold, but with no selling price to count
};

export const MAX_ITEMS = 5000;

// ---------- parsing ----------

const money = (v: string): number | null => {
  const s = (v || "").trim();
  if (!s || /^-/.test(s)) return null;
  return parsePrice(s);
};

type Cols = Record<"sold" | "sku" | "name" | "cost" | "purchased" | "listed" | "listPrice" | "soldDate" | "soldPrice" | "revenue" | "estimated", number>;

export function mapInventoryColumns(header: string[]): Cols | null {
  const h = header.map((x) => x.trim().toLowerCase().replace(/\s+/g, " "));
  const used = new Set<number>();
  const find = (...tests: RegExp[]) => {
    for (const t of tests) {
      const i = h.findIndex((x, j) => !used.has(j) && t.test(x));
      if (i >= 0) { used.add(i); return i; }
    }
    return -1;
  };
  // Order matters: the specific "listing price"/"selling price" columns are claimed
  // before the generic ones, so "price" never steals the wrong column.
  const c = {
    soldDate: find(/^(selling|sold|sale) date$/, /^date sold$/, /^sold on$/),
    purchased: find(/^(purchase|purchased|bought|buy) date$/, /^date (purchased|bought)$/, /^(purchased|bought)( on)?$/),
    listed: find(/^(listing|listed|list) date$/, /^date listed$/, /^listed( on)?$/),
    listPrice: find(/^(listing|listed|list|asking) price$/),
    soldPrice: find(/^(selling|sold|sale) price$/, /^sold for$/),
    estimated: find(/^payout estimated$/), // the downloaded report: "yes" = our guess, not what Depop paid
    revenue: find(/^(revenue|payout|net|received|earnings|take home)/),
    cost: find(/^(cost|paid|purchase price|buy price|cost price|cogs)/),
    sold: find(/^sold\??$/, /^status$/),
    sku: find(/^(sku|id|item #|item number|#)$/),
    name: find(/^(name|item|item name|title|description|product)$/, /name|title|description/),
  };
  if (c.name < 0 || c.cost < 0) return null;
  return c;
}

// noCost: items left out because nothing says what she paid (0 counts as a cost).
// today: "YYYY-MM-DD", for dates typed without a year.
export function importInventory(text: string, today = new Date().toLocaleDateString("en-CA")): { items: InvItem[]; skipped: number; noCost: string[] } | { error: string } {
  // Sheets puts quotes around a cell with a line break in it, which would cut its row in two.
  // Never across a tab: a lone " (a ditto mark) would pair with a later one and swallow the rows between.
  const unquoted = text.replace(/(^|[\t\n])"((?:[^"\t]|"")*)"(?=[\t\r\n]|$)/g, (_, before, cell) => before + cell.replace(/""/g, '"').replace(/\s+/g, " "));
  // Pasted from Google Sheets → tab-separated; a downloaded file → CSV.
  const firstLine = unquoted.split(/\r?\n/, 1)[0] ?? "";
  const rows = firstLine.includes("\t")
    ? unquoted.split(/\r?\n/).map((l) => l.split("\t")).filter((r) => r.some((f) => f.trim()))
    : parseCsv(text);
  if (rows.length < 2) return { error: "That sheet has no rows." };
  let headerAt = -1, cols: Cols | null = null;
  for (let i = 0; i < Math.min(rows.length, 6) && !cols; i++) {
    cols = mapInventoryColumns(rows[i]);
    if (cols) headerAt = i;
  }
  if (!cols) return { error: "Couldn't find an item name and a cost column in that sheet." };
  const c = cols;
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
  const items: InvItem[] = [];
  let skipped = 0;
  const noCost: string[] = [];
  for (const r of rows.slice(headerAt + 1)) {
    const name = get(r, c.name).replace(/\s+/g, " ").slice(0, 200);
    // "0", "free" and the "$ -" an accounting format shows for zero are a cost of 0; "?" or "TBD" isn't one.
    const cost = money(get(r, c.cost)) ?? (/^\D*0+([.,]0+)?\D*$|^free$|^\$?\s*-\s*$/i.test(get(r, c.cost)) ? 0 : null);
    if (!name) { skipped++; continue; }
    if (cost == null) { noCost.push(get(r, c.sku) || name); continue; }
    const soldPrice = money(get(r, c.soldPrice));
    // Dates without a year take it from each other: bought, then listed, then sold.
    const dates = { bought: get(r, c.purchased), listed: get(r, c.listed), sold: get(r, c.soldDate) };
    const boughtFull = parseDate(dates.bought), soldFull = parseDate(dates.sold);
    // Listed before sold: a sale is only placed right once the listing it follows has its year.
    const listedFirst = parseDate(dates.listed) || (boughtFull && parseBareDate(dates.listed, soldFull || today, boughtFull));
    const soldDate = soldFull || parseBareDate(dates.sold, today, listedFirst || boughtFull);
    const listed = listedFirst || parseBareDate(dates.listed, soldDate || today);
    const flag = get(r, c.sold).toLowerCase();
    const ticked = c.sold >= 0 && /^(true|yes|y|x|✓|✔|sold|1)$/.test(flag);
    const sold = c.sold >= 0 && flag ? ticked && soldPrice != null : soldPrice != null && !!soldDate;
    items.push({
      sku: get(r, c.sku).slice(0, 20),
      name,
      cost,
      purchased: boughtFull || parseBareDate(dates.bought, listed || soldDate || today),
      listed,
      listPrice: money(get(r, c.listPrice)),
      sold,
      soldDate: sold ? soldDate : "",
      soldPrice: sold ? soldPrice : null,
      revenue: sold && !/^yes$/i.test(get(r, c.estimated)) ? money(get(r, c.revenue)) : null,
      ...(ticked && !sold ? { noSoldPrice: true } : {}),
    });
  }
  if (!items.length) return { error: "No items with a name and cost were found in that sheet." };
  return { items: items.slice(0, MAX_ITEMS), skipped, noCost };
}

// Defensive check on anything read back from storage.
export function cleanInventory(x: unknown): InvItem[] {
  if (!Array.isArray(x)) return [];
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return x.slice(0, MAX_ITEMS).flatMap((o): InvItem[] => {
    if (!o || typeof o !== "object") return [];
    const r = o as Record<string, unknown>;
    const name = str(r.name, 200);
    if (!name) return [];
    return [{
      sku: str(r.sku, 20), name, cost: Math.max(0, num(r.cost) ?? 0),
      purchased: parseDate(str(r.purchased, 10)), listed: parseDate(str(r.listed, 10)), listPrice: num(r.listPrice),
      sold: r.sold === true, soldDate: parseDate(str(r.soldDate, 10)), soldPrice: num(r.soldPrice), revenue: num(r.revenue),
      ...(r.noSoldPrice === true ? { noSoldPrice: true } : {}),
    }];
  });
}

// ---------- analysis ----------

const DAY = 86_400_000;
export const daysBetween = (a: string, b: string): number | null =>
  a && b ? Math.round((Date.parse(b) - Date.parse(a)) / DAY) : null;
// A re-list or a typo: a negative wait would drag the medians down.
const soldBeforeListed = (i: InvItem) => i.sold && !!i.listed && !!i.soldDate && i.soldDate < i.listed;
const r2 = (n: number) => Math.round(n * 100) / 100;
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const med = (xs: number[]) => (xs.length ? median([...xs].sort((a, b) => a - b)) : null);

// Her shop in plain groups. Thermals/henleys are split out because they're most of it.
// Short words match whole, or "Steelers" is a tee and "harvest" is a vest.
// OTHER is only what's left over (hats, bags): no advice or price can come from that mix.
export const OTHER = "Other";
export function itemGroup(name: string): string {
  const t = name.toLowerCase();
  if (/thermal|henley|waffle/.test(t)) return "Thermals & henleys";
  // The garment beats its fabric: "fleece joggers" are pants, not a sweater.
  const fam = garmentFamily(t);
  if (fam === "shorts") return "Shorts";
  if (fam === "jeans" || fam === "trousers") return "Jeans & pants";
  if (fam === "dress" || fam === "skirt") return "Dresses & skirts";
  if (fam === "shoes") return "Shoes";
  if (/^(hat|bag|scarf|belt)$/.test(fam)) return OTHER; // a knit beanie isn't a sweater
  if (fam === "jacket" && !/fleece/.test(t)) return "Jackets & coats";
  if (/hoodie|sweatshirt|crewneck(?!.*\b(t-?shirts?|tees?|sweaters?)\b)/.test(t)) return "Hoodies & crewnecks";
  if (fam === "knit" || /(quarter|half|1\/[42])[- ]zip|pullover|sweater|cardigan|knit|fleece|\bvests?\b/.test(t)) return "Sweaters & fleece";
  if (/shorts/.test(t)) return "Shorts";
  if (/jean|pants|trousers|joggers|cargos?$/.test(t)) return "Jeans & pants";
  if (/^(shirt|tee|top)$/.test(fam) || /polo|shirt|\btees?\b|\btank|\btops?\b|long sleeve|jersey|\bflannels?\b/.test(t)) return "Shirts & tees";
  return OTHER;
}

export type ItemCalc = InvItem & {
  group: string;
  payout: number | null;     // actual (sheet) or estimated Depop payout
  payoutEstimated: boolean;
  profit: number | null;     // payout − cost (sold items)
  roi: number | null;        // profit ÷ cost
  daysToSell: number | null; // listed → sold
  offerOff: number | null;   // list − sold price
  boosted: boolean | null;   // inferred from the fee Depop took
  // unsold
  ageDays: number | null;    // days since listed
  projected: number | null;  // profit if it sells at its list price
  breakEven: number | null;  // lowest price that still covers its cost
};

export type Settings = { fees: Fees; assumeBoosted: boolean; staleDays: number };
export const DEFAULT_SETTINGS: Settings = { fees: DEFAULT_FEES, assumeBoosted: true, staleDays: 30 };

export const payoutAt = (price: number, boosted: boolean, fees: Fees) =>
  profit({ price, cost: 0, boosted, sellerPaysShipping: false, shippingCost: 0, fees }).payout;

// Lowest whole-dollar-ish price (to the cent) whose payout covers the cost.
// `label`: what the shipping label costs when she pays for it.
export function breakEvenPrice(cost: number, boosted: boolean, fees: Fees, label: number | null = null): number {
  const payoutAt = (price: number) => profit({ price, cost: 0, boosted, sellerPaysShipping: label != null, shippingCost: label ?? 0, fees }).payout;
  let lo = 0, hi = Math.max(5, (cost + (label ?? 0)) * 3 + 10);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (payoutAt(mid) >= cost) hi = mid; else lo = mid;
  }
  return Math.ceil(hi * 100) / 100;
}

export function calcItem(it: InvItem, today: string, s: Settings): ItemCalc {
  const group = itemGroup(it.name);
  if (it.sold && it.soldPrice != null) {
    const est = payoutAt(it.soldPrice, s.assumeBoosted, s.fees);
    const payout = it.revenue ?? est;
    const p = payout - it.cost;
    // The fee Depop took tells us whether it was boosted: unboosted fees are ~5–8% of a small sale.
    const boosted = it.revenue != null ? (it.soldPrice - it.revenue) - (it.soldPrice - payoutAt(it.soldPrice, false, s.fees)) > it.soldPrice * 0.06 : null;
    return {
      ...it, group, payout: r2(payout), payoutEstimated: it.revenue == null, profit: r2(p),
      roi: it.cost > 0 ? r2(p / it.cost) : null, daysToSell: soldBeforeListed(it) ? null : daysBetween(it.listed, it.soldDate),
      offerOff: it.listPrice != null ? r2(it.listPrice - it.soldPrice) : null, boosted,
      ageDays: null, projected: null, breakEven: null,
    };
  }
  const projected = it.listPrice != null ? r2(payoutAt(it.listPrice, s.assumeBoosted, s.fees) - it.cost) : null;
  return {
    ...it, group, payout: null, payoutEstimated: false, profit: null, roi: null, daysToSell: null, offerOff: null, boosted: null,
    ageDays: it.listed ? daysBetween(it.listed, today) : null, projected,
    breakEven: breakEvenPrice(it.cost, s.assumeBoosted, s.fees),
  };
}

export type GroupStat = {
  key: string; sold: number; unsold: number; sellThrough: number;
  avgSale: number | null; avgProfit: number | null; avgRoi: number | null; medianDays: number | null; totalProfit: number;
};

function groupStats(items: ItemCalc[], keyOf: (i: ItemCalc) => string): GroupStat[] {
  const by = new Map<string, ItemCalc[]>();
  for (const i of items) by.set(keyOf(i), [...(by.get(keyOf(i)) ?? []), i]);
  return [...by].map(([key, xs]) => {
    const sold = xs.filter((x) => x.sold);
    const unsold = xs.length - sold.length;
    return {
      key, sold: sold.length, unsold, sellThrough: xs.length ? sold.length / xs.length : 0,
      avgSale: avg(sold.map((x) => x.soldPrice!)), avgProfit: avg(sold.map((x) => x.profit!)),
      avgRoi: avg(sold.filter((x) => x.roi != null).map((x) => x.roi!)),
      medianDays: med(sold.filter((x) => x.daysToSell != null).map((x) => x.daysToSell!)),
      totalProfit: r2(sold.reduce((s, x) => s + x.profit!, 0)),
    };
  });
}

export type Haul = GroupStat & { date: string; spent: number; returned: number; paidBack: boolean };
export type Suggestion = { item: ItemCalc; price: number; reason: string };

export type Report = {
  items: ItemCalc[];
  sold: ItemCalc[];
  unsold: ItemCalc[];
  totals: {
    items: number; sold: number; unsold: number; sellThrough: number;
    grossSales: number; payout: number; fees: number; costOfSold: number; profit: number;
    totalSpent: number; cashBack: number;     // payouts − everything ever bought
    unsoldCost: number; unsoldPotential: number;
    avgProfit: number | null; medianProfit: number | null; avgRoi: number | null;
    medianDaysToSell: number | null; soldWithin7: number;
    offerShare: number; avgOfferOff: number | null;
    boostedShare: number | null; boostFees: number | null;
    boostTopFee: boolean;                     // boosting cost more than everything else Depop kept
    estimatedPayouts: number;
  };
  months: { month: string; sold: number; sales: number; profit: number; spent: number }[];
  years: { year: string; sold: number; sales: number; fees: number; cost: number; profit: number }[]; // by year sold, newest first; year "" = sold with no date, last
  groups: GroupStat[];
  hauls: Haul[];
  best: ItemCalc[];
  worst: ItemCalc[];
  stale: Suggestion[];
  issues: string[];
};

export function analyzeInventory(raw: InvItem[], today: string, s: Settings = DEFAULT_SETTINGS): Report {
  const items = raw.map((i) => calcItem(i, today, s));
  const sold = items.filter((i) => i.sold);
  const unsold = items.filter((i) => !i.sold);
  const sum = (xs: number[]) => r2(xs.reduce((a, b) => a + b, 0));
  const grossSales = sum(sold.map((i) => i.soldPrice!));
  const payout = sum(sold.map((i) => i.payout!));
  const costOfSold = sum(sold.map((i) => i.cost));
  const totalSpent = sum(items.map((i) => i.cost));
  const withRev = sold.filter((i) => i.boosted != null);
  const boostedSold = withRev.filter((i) => i.boosted);
  const offered = sold.filter((i) => (i.offerOff ?? 0) > 0);
  const days = sold.filter((i) => i.daysToSell != null).map((i) => i.daysToSell!);

  // By month sold (profit) and month bought (spend).
  const monthMap = new Map<string, { month: string; sold: number; sales: number; profit: number; spent: number }>();
  const mOf = (m: string) => monthMap.get(m) ?? monthMap.set(m, { month: m, sold: 0, sales: 0, profit: 0, spent: 0 }).get(m)!;
  for (const i of sold) if (i.soldDate) { const m = mOf(i.soldDate.slice(0, 7)); m.sold++; m.sales = r2(m.sales + i.soldPrice!); m.profit = r2(m.profit + i.profit!); }
  for (const i of items) if (i.purchased) { const m = mOf(i.purchased.slice(0, 7)); m.spent = r2(m.spent + i.cost); }
  const months = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  // Undated sales keep their own row, so the years always add up to the all-time totals.
  const years = [...new Set(sold.map((i) => i.soldDate.slice(0, 4)))].sort().reverse().map((year) => {
    const xs = sold.filter((i) => i.soldDate.slice(0, 4) === year);
    const sales = sum(xs.map((i) => i.soldPrice!)), paid = sum(xs.map((i) => i.payout!)), cost = sum(xs.map((i) => i.cost));
    return { year, sold: xs.length, sales, fees: r2(sales - paid), cost, profit: r2(paid - cost) };
  });

  // Sourcing trips: everything bought on the same day.
  const hauls: Haul[] = groupStats(items.filter((i) => i.purchased), (i) => i.purchased).map((g) => {
    const xs = items.filter((i) => i.purchased === g.key);
    const spent = sum(xs.map((i) => i.cost));
    const returned = sum(xs.filter((i) => i.sold).map((i) => i.payout!));
    return { ...g, date: g.key, spent, returned, paidBack: returned >= spent };
  }).sort((a, b) => b.date.localeCompare(a.date));

  // What usually sells, per group, to suggest markdowns for stale stock.
  const groupSold = new Map<string, number[]>();
  for (const i of sold) groupSold.set(i.group, [...(groupSold.get(i.group) ?? []), i.soldPrice!]);
  const stale: Suggestion[] = unsold
    .filter((i) => (i.ageDays ?? 0) >= s.staleDays && i.listPrice != null && !i.noSoldPrice)
    .sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0))
    .map((item) => {
      const prices = [...(item.group === OTHER ? [] : groupSold.get(item.group) ?? [])].sort((a, b) => a - b);
      const typical = prices.length >= 3 ? Math.round(quantile(prices, 0.5)) : null;
      const floor = Math.ceil(item.breakEven! + 1);
      // Toward what they usually sell for, one step at a time: straight to it, a $60 jacket was sent
      // to $20 at once, and a $21 tee to $20 after weeks of no buyer.
      const drop = Math.round(item.listPrice! * 0.85), most = Math.round(item.listPrice! * 0.7);
      let price = Math.min(drop, Math.max(most, typical ?? drop));
      let reason = `listed ${item.ageDays} days`;
      if (typical != null && price < drop) reason += `; your ${item.group.toLowerCase()} usually sell for ~$${typical}${price > typical ? ", so go down in steps" : ""}`;
      else reason += "; a 15% drop to get it moving";
      if (price < floor) { price = floor; reason += ` (kept above break-even $${item.breakEven!.toFixed(2)})`; }
      if (price >= item.listPrice!) { price = item.listPrice!; reason = `listed ${item.ageDays} days and already near break-even — try a re-list or bundle instead of a price cut`; }
      return { item, price, reason };
    });

  const fees = r2(grossSales - payout);
  // What her payout is short of an unboosted one, as Depop's rate was lower before (8%). Never more
  // than today's rate: the rest would be something else, like a label she paid for.
  const boostFees = withRev.length ? sum(boostedSold.map((i) => Math.min(payoutAt(i.soldPrice!, false, s.fees) - i.revenue!, (i.soldPrice! * s.fees.boostPct) / 100))) : null;

  const issues: string[] = [];
  const skus = new Map<string, number>();
  for (const i of items) if (i.sku) skus.set(i.sku, (skus.get(i.sku) ?? 0) + 1);
  const dupes = [...skus].filter(([, n]) => n > 1).map(([k]) => k);
  if (dupes.length) issues.push(`SKU ${dupes.join(", ")} is used for more than one item.`);
  const names = (xs: ItemCalc[]) => `${xs.slice(0, 3).map((i) => i.sku || i.name).join(", ")}${xs.length > 3 ? "…" : ""}`;
  const noPrice = unsold.filter((i) => i.noSoldPrice);
  if (noPrice.length) issues.push(`${noPrice.length} item${noPrice.length === 1 ? " is" : "s are"} marked sold with no selling price, so ${noPrice.length === 1 ? "it counts" : "they count"} as unsold (${names(noPrice)}).`);
  const noDate = sold.filter((i) => !i.soldDate);
  if (noDate.length) issues.push(`${noDate.length} sold item${noDate.length === 1 ? " has" : "s have"} no selling date, so ${noDate.length === 1 ? "it's" : "they're"} missing from the monthly totals and under "No date" in the yearly ones (${names(noDate)}).`);
  const noList = unsold.filter((i) => !i.noSoldPrice && (!i.listed || i.listPrice == null));
  if (noList.length) issues.push(`${noList.length} unsold item${noList.length === 1 ? " has" : "s have"} no listing date or price yet (${names(noList)}).`);
  const est = sold.filter((i) => i.payoutEstimated).length;
  if (est) issues.push(`${est} sold item${est === 1 ? " has" : "s have"} no payout in the sheet, so ${est === 1 ? "its" : "their"} profit uses estimated Depop fees.`);
  const odd = sold.filter((i) => i.offerOff != null && i.offerOff < 0);
  if (odd.length) issues.push(`${odd.map((i) => i.sku || i.name).join(", ")} sold for more than the list price — check the listing price.`);

  const early = sold.filter(soldBeforeListed);
  if (early.length) issues.push(`${early.map((i) => i.sku || i.name).join(", ")} sold before the listing date — left out of days to sell; check the dates.`);

  const byProfit = [...sold].sort((a, b) => b.profit! - a.profit!);
  return {
    items, sold, unsold,
    totals: {
      items: items.length, sold: sold.length, unsold: unsold.length, sellThrough: items.length ? sold.length / items.length : 0,
      grossSales, payout, fees, costOfSold, profit: r2(payout - costOfSold),
      totalSpent, cashBack: r2(payout - totalSpent),
      unsoldCost: sum(unsold.map((i) => i.cost)), unsoldPotential: sum(unsold.filter((i) => i.projected != null).map((i) => i.projected! + i.cost)),
      avgProfit: avg(sold.map((i) => i.profit!)), medianProfit: med(sold.map((i) => i.profit!)),
      avgRoi: avg(sold.filter((i) => i.roi != null).map((i) => i.roi!)),
      medianDaysToSell: med(days), soldWithin7: days.length ? days.filter((d) => d <= 7).length / days.length : 0,
      offerShare: sold.length ? offered.length / sold.length : 0, avgOfferOff: avg(offered.map((i) => i.offerOff!)),
      boostedShare: withRev.length ? boostedSold.length / withRev.length : null,
      boostFees, boostTopFee: (boostFees ?? 0) > fees - (boostFees ?? 0),
      estimatedPayouts: est,
    },
    months,
    years,
    groups: groupStats(items, (i) => i.group).sort((a, b) => b.sold + b.unsold - (a.sold + a.unsold)),
    hauls,
    best: byProfit.slice(0, 5),
    worst: [...sold].sort((a, b) => (a.roi ?? a.profit!) - (b.roi ?? b.profit!)).slice(0, 5),
    stale,
    issues,
  };
}

// Her sold items as sales history, for pricing new listings when no Depop export is loaded.
export function inventoryToSales(items: InvItem[]): Sale[] {
  return items
    .filter((i) => i.sold && i.soldPrice != null)
    // The group is only a fallback: "Jeans & pants" in front of "Dickies work pants" made
    // every pair of pants count as jeans, so her pants sales never priced new pants.
    .map((i) => ({ title: i.name, brand: "", category: garmentFamily(i.name) === "other" ? itemGroup(i.name) : "", size: "", price: i.soldPrice!, date: i.soldDate }));
}

// Next SKU in her numbering ("0189" → "0190"). `listed` are the ones she used here (the last
// row she copied, her recent listings), which the imported copy of her sheet doesn't have yet.
export function nextSku(items: InvItem[], ...listed: string[]): string {
  const nums = [...items.map((i) => i.sku), ...listed.map((k) => k.trim())].filter((k) => /^\d+$/.test(k));
  if (!nums.length) return "";
  const width = Math.max(...nums.map((k) => k.length));
  return String(Math.max(...nums.map(Number)) + 1).padStart(width, "0");
}

// One row in her sheet's column order, ready to paste into Google Sheets.
export function sheetRow(v: { sku: string; name: string; cost: string; listPrice: string; date: Date }): string {
  const d = `${v.date.getMonth() + 1}/${v.date.getDate()}/${v.date.getFullYear()}`;
  // Read like the profit card does ("$5", "1,200"); a cost left blank here drops the item from My shop.
  const cell = (typed: string) => (/\d/.test(typed) ? amount(typed).toFixed(2) : "");
  return ["FALSE", v.sku, v.name, cell(v.cost), "", d, cell(v.listPrice)].join("\t");
}

// Search box: every word somewhere in the SKU or name, in any order. "nike hoodie" finds
// "Nike grey hoodie" and "levis" finds "Levi's".
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "");
export function matchesSearch(item: Pick<InvItem, "sku" | "name">, query: string): boolean {
  const hay = plain(`${item.sku} ${item.name}`);
  return plain(query).split(/\s+/).every((w) => hay.includes(w));
}

const csvText = (rows: (string | number | null)[][]) => rows.map((row) => row.map((v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(",")).join("\n") + "\n";

// Everything computed, as a CSV to keep or paste back into the sheet.
export function reportCsv(r: Report): string {
  const head = ["SKU", "Name", "Group", "Sold", "Cost", "Purchased", "Listed", "List price", "Sold date", "Sold price", "Payout", "Payout estimated", "Profit", "ROI %", "Days to sell", "Offer discount", "Boosted", "Days listed (unsold)", "Profit at list price", "Break-even price"];
  const rows = r.items.map((i) => [
    // Ticked sold without a price still says "yes", or the backup loads back as stock to mark down.
    i.sku, i.name, i.group, i.sold || i.noSoldPrice ? "yes" : "no", i.cost.toFixed(2), i.purchased, i.listed, i.listPrice, i.soldDate, i.soldPrice, i.payout,
    i.sold ? (i.payoutEstimated ? "yes" : "no") : "", i.profit, i.roi != null ? Math.round(i.roi * 100) : null, i.daysToSell, i.offerOff,
    i.boosted == null ? "" : i.boosted ? "yes" : "no", i.ageDays, i.projected, i.breakEven,
  ]);
  return csvText([head, ...rows]);
}

// One year's sales, item by item with a total: the rows behind the By year table, for taxes.
// No column is called cost or price, so loading it by mistake is refused, not taken for her stock.
export function yearSalesCsv(r: Report, year: string): string {
  const y = r.years.find((x) => x.year === year);
  const rows = r.items.filter((i) => i.sold && i.soldDate.slice(0, 4) === year).sort((a, b) => a.soldDate.localeCompare(b.soldDate))
    .map((i) => [i.soldDate, i.sku, i.name, i.soldPrice!.toFixed(2), (i.soldPrice! - i.payout!).toFixed(2), i.payoutEstimated ? "yes" : "no", i.cost.toFixed(2), i.profit!.toFixed(2)]);
  return csvText([
    ["Date sold", "SKU", "Item", "Sold for", "Depop fees", "Fees estimated", "Bought for", "Profit"],
    ...rows,
    ...(y ? [["Total", "", `${y.sold} sold`, y.sales.toFixed(2), y.fees.toFixed(2), "", y.cost.toFixed(2), y.profit.toFixed(2)]] : []),
  ]);
}
