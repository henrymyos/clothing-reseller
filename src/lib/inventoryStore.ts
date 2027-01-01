// Her imported inventory lives only in this browser, like her sales history.
import { DEFAULT_FEES, type Fees } from "@/lib/depop";
import { cleanInventory, DEFAULT_SETTINGS, type InvItem } from "@/lib/inventory";

export const INVENTORY_KEY = "snaplist.inventory.v1";
const SETTINGS_KEY = "snaplist.inventory.settings.v1";

const COPIED_SKU_KEY = "snaplist.copiedSku.v1";

export type InventoryStore = { items: InvItem[]; source: string; sheetUrl?: string; importedAt: number };
export type ShopSettings = { assumeBoosted: boolean; staleDays: number };

export function readInventory(): InventoryStore | null {
  try {
    const v = JSON.parse(localStorage.getItem(INVENTORY_KEY) || "null");
    if (!v || !Array.isArray(v.items)) return null;
    return { items: cleanInventory(v.items), source: String(v.source ?? ""), sheetUrl: typeof v.sheetUrl === "string" ? v.sheetUrl : undefined, importedAt: Number(v.importedAt) || 0 };
  } catch { return null; }
}

// False when the browser wouldn't keep it.
export function saveInventory(v: InventoryStore | null): boolean {
  try { if (v) localStorage.setItem(INVENTORY_KEY, JSON.stringify(v)); else localStorage.removeItem(INVENTORY_KEY); return true; } catch { return false; } // storage full or blocked
}

// Advice from a week-old sheet can name items that have sold since. Null while it's fresh.
export function oldSheetDays(importedAt: number, now: number): number | null {
  const days = Math.floor((now - importedAt) / 86_400_000);
  return importedAt > 0 && days >= 7 ? days : null;
}

// The SKU of the last row she copied for her sheet, so the next item gets the one after it.
export function readCopiedSku(): string {
  try { return localStorage.getItem(COPIED_SKU_KEY) ?? ""; } catch { return ""; }
}
export function saveCopiedSku(sku: string) {
  try { localStorage.setItem(COPIED_SKU_KEY, sku.trim().slice(0, 20)); } catch { /* storage full or blocked */ }
}

export function readShopSettings(): ShopSettings {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    return {
      assumeBoosted: typeof v?.assumeBoosted === "boolean" ? v.assumeBoosted : DEFAULT_SETTINGS.assumeBoosted,
      staleDays: Number(v?.staleDays) > 0 ? Number(v.staleDays) : DEFAULT_SETTINGS.staleDays,
    };
  } catch { return { assumeBoosted: DEFAULT_SETTINGS.assumeBoosted, staleDays: DEFAULT_SETTINGS.staleDays }; }
}

export function saveShopSettings(v: ShopSettings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(v)); } catch { /* ignore */ }
}

// Fee rates she corrected. Only what differs from the defaults is kept, so a later
// change to the rest still reaches her.
const FEES_KEY = "snaplist.fees.v1";
export function readFees(): Fees {
  const fees = { ...DEFAULT_FEES };
  try {
    const v = JSON.parse(localStorage.getItem(FEES_KEY) || "null");
    for (const k of Object.keys(fees) as (keyof Fees)[]) if (typeof v?.[k] === "number" && v[k] >= 0) fees[k] = v[k];
  } catch { /* storage blocked: the defaults */ }
  return fees;
}
export function saveFees(fees: Fees) {
  const mine = Object.entries(fees).filter(([k, v]) => v !== DEFAULT_FEES[k as keyof Fees]);
  try { localStorage.setItem(FEES_KEY, JSON.stringify(Object.fromEntries(mine))); } catch { /* storage full or blocked */ }
}

// Ask the browser to keep this site's storage instead of clearing it under
// pressure or after inactivity. Browsers may say no; it never hurts to ask.
export function requestPersistentStorage() {
  try { void navigator.storage?.persist?.(); } catch { /* not supported */ }
}

// iPhone/iPad Safari that isn't running from the home screen — the case where
// saved data is wiped after 7 days without a visit.
export function isIosBrowserTab(): boolean {
  if (typeof navigator === "undefined") return false;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
  return ios && !standalone;
}
