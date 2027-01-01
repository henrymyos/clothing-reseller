"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { analyzeInventory, importInventory, matchesSearch, OTHER, reportCsv, yearSalesCsv, type ItemCalc, type Report } from "@/lib/inventory";
import { median } from "@/lib/comps";
import { importSalesCsv, mergeSales, NO_BRAND, type Sale } from "@/lib/sales";
import { readSales, saveSales, type SalesStore } from "@/lib/salesStore";
import { normSize, recommend, type Rec } from "@/lib/recommend";
import { clearedMessage, rememberSaved, whatWasCleared } from "@/lib/savedFlag";
import { DEFAULT_FEES } from "@/lib/depop";
import { isIosBrowserTab, oldSheetDays, readFees, readInventory, readShopSettings, requestPersistentStorage, saveInventory, saveShopSettings, type InventoryStore, type ShopSettings } from "@/lib/inventoryStore";
import { Card, Label, input } from "@/components/ui";

const usd = (n: number | null | undefined, digits = 2) =>
  n == null ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(digits)}`;
const pct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleString("en-US", { month: "short", year: "numeric" });
// With the year once it isn't this one: last January's trip and this January's would read the same.
const shortDate = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.startsWith(`${new Date().getFullYear()}-`) ? undefined : "numeric" }) : "");
const inline = input.replace("w-full ", "w-auto ");
const todayIso = (at = Date.now()) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function Shop() {
  const [store, setStore] = useState<InventoryStore | null>(null);
  const [settings, setSettings] = useState<ShopSettings>({ assumeBoosted: true, staleDays: 30 });
  const [fees, setFees] = useState(DEFAULT_FEES); // the rates on List an item
  const [sales, setSales] = useState<SalesStore | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [iosTab, setIosTab] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);
  const [cleared, setCleared] = useState<string | null>(null);

  useEffect(() => {
    const inv = readInventory(), orders = readSales();
    /* eslint-disable react-hooks/set-state-in-effect */
    setStore(inv); setSales(orders); setSettings(readShopSettings()); setFees(readFees()); setIosTab(isIosBrowserTab()); setOpenedAt(Date.now()); setLoaded(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // If the browser wiped data she'd loaded, say so; otherwise keep the record in sync.
    void whatWasCleared({ inventory: !!inv, sales: !!orders }).then((c) => { const msg = clearedMessage(c); if (msg) setCleared(msg); else rememberSaved(); });
  }, []);

  function save(v: InventoryStore | null) {
    setStore(v); const kept = saveInventory(v); if (v) requestPersistentStorage();
    rememberSaved(); setCleared(null);
    return kept;
  }
  function saveOrders(v: SalesStore | null) {
    setSales(v); const kept = saveSales(v); if (v) requestPersistentStorage();
    rememberSaved(); setCleared(null);
    return kept;
  }
  function updateSettings(v: ShopSettings) { setSettings(v); saveShopSettings(v); }

  const report = useMemo(
    () => (store ? analyzeInventory(store.items, todayIso(), { fees, ...settings }) : null),
    [store, settings, fees],
  );
  const recs = useMemo(
    // As of the day the sheet was loaded: it can't know what sold since, so her pace would look slower.
    () => (report ? recommend(report, sales?.sales ?? [], todayIso(store?.importedAt || undefined), { fees, ...settings }) : []),
    [report, sales, settings, fees, store],
  );

  const oldDays = store && oldSheetDays(store.importedAt, openedAt);

  return (
    <main className="min-h-screen bg-cream text-ink">
      <div className="mx-auto max-w-3xl px-4 py-6">
        <header className="mb-5">
          <h1 className="font-display text-3xl font-semibold tracking-tight">My shop</h1>
          <p className="mt-1 text-sm text-ink-soft">Everything about your past orders, and what to do next.</p>
          {(report || sales) && (
            <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
              {[report && ["next", "What to do next"], report && ["orders", "Past orders"], sales && ["depop", "Depop orders"], report && ["stock", "Stock"], ["data", "Your data"]]
                .filter((x): x is string[] => !!x)
                .map(([id, label]) => <a key={id} href={`#${id}`} className="rounded-full border border-line-strong bg-surface px-2.5 py-1 font-medium text-ink-soft hover:border-cherry/50 pointer-coarse:py-2.5 hover:text-cherry">{label}</a>)}
            </div>
          )}
          {oldDays && (
            <p className="mt-2 text-sm text-ink-soft">
              Your sheet here is {oldDays} days old. <a href="#data" className="inline-flex min-h-11 items-center font-semibold text-cherry hover:underline">Load it again</a>
            </p>
          )}
        </header>

        {cleared && (
          <div role="status" className="mb-5 rounded-2xl border border-honey/40 bg-honey-soft p-4 text-sm text-ink-soft">
            <p className="font-semibold text-honey">⚠️ Your saved data is gone</p>
            <p className="mt-1">{cleared}</p>
          </div>
        )}

        {iosTab && (store || sales) && (
          <div className="mb-5 rounded-2xl border border-honey/40 bg-honey-soft p-4 text-sm text-ink-soft">
            <p className="font-semibold text-honey">Keep your data: add SnapList to your Home Screen</p>
            <p className="mt-1">Safari clears saved website data after 7 days without a visit. Tap Share <span aria-hidden>⬆︎</span> → <b>Add to Home Screen</b>, open SnapList from there and load your sheet and sales once more — the Home Screen app keeps its own copy, and keeps it.</p>
          </div>
        )}

        {loaded && !store && !sales && (
          <div className="mb-5 rounded-2xl border border-cherry/25 bg-blush p-5 text-sm text-ink-soft">
            <p className="font-semibold text-ink">Start here</p>
            <p className="mt-1">Load your inventory sheet (for profit and buying advice) and your Depop sales export (for sizes and brands). Both stay on this device.</p>
          </div>
        )}

        {report && store && (
          <div className="space-y-5">
            <Section id="next" title="What to do next" sub="Recommendations for your next buying trips and listings, from your own numbers.">
              <Recs recs={recs} />
            </Section>
            <Section id="orders" title="Past orders" sub={`${report.totals.sold} sold items from your inventory sheet.`}>
            <Summary r={report} />
            {report.issues.length > 0 && (
              <div className="rounded-2xl border border-honey/40 bg-honey-soft p-4 text-sm">
                <p className="font-semibold text-honey">Check your sheet</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-soft">{report.issues.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            )}
            {report.totals.sold > 0 && <FeesCard r={report} boostPct={fees.boostPct} />}
            <Years r={report} />
            <Months r={report} />
            <Groups r={report} />
            <Hauls r={report} />
            {report.totals.sold > 0 && <BestWorst r={report} />}
            </Section>
          </div>
        )}

        {sales && (
          <div className="mt-5">
            <Section id="depop" title="Depop orders" sub={`${sales.sales.length} sales from your Depop export, with sizes and brands.`}>
              <DepopOrders sales={sales.sales} />
            </Section>
          </div>
        )}

        {report && store && (
          <div className="mt-5 space-y-5">
            <Section id="stock" title="Stock" sub={`${report.totals.unsold} items not sold yet.`}>
            <StaleCard r={report} staleDays={settings.staleDays} />
            <AllItems items={report.items} />
            </Section>
            <Card>
              <Label>Settings</Label>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <label>
                  <span className="font-medium">Call stock stale after (days)</span>
                  {/* Uncontrolled, so the field can be cleared while typing a new number. */}
                  <input inputMode="numeric" defaultValue={settings.staleDays}
                    onChange={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 1) updateSettings({ ...settings, staleDays: n }); }}
                    onBlur={(e) => { e.target.value = String(settings.staleDays); }} className={`${input} mt-1`} />
                </label>
                <label className="flex items-center gap-2 pt-6">
                  <input type="checkbox" checked={settings.assumeBoosted} onChange={(e) => updateSettings({ ...settings, assumeBoosted: e.target.checked })} />
                  Estimates assume boosted listings
                </label>
              </div>
              <p className="mt-2 text-xs text-muted">
                Estimates use the fee rates on List an item: {fees.processingPct}% + ${fees.processingFixed} payment processing on what the buyer pays, plus {fees.boostPct}% when a boosted listing sells. Sold items with a payout in your sheet use the real number.
              </p>
              <button type="button" onClick={() => downloadCsv(`snaplist-profit-${todayIso()}.csv`, reportCsv(report))} className="mt-3 rounded-lg border border-line-strong px-3 py-2 text-xs font-semibold hover:bg-blush">
                Download the full breakdown (CSV)
              </button>
              <p className="mt-1.5 text-xs text-muted">Works as a backup too: load the file under “Your data” to get your items back, or to move them to another phone.</p>
            </Card>
          </div>
        )}

        <div className="mt-5">
          <Section id="data" title="Your data" sub="Stored on this device only. Update whenever your sheet or Depop sales change.">
            <ImportCard store={store} onChange={save} />
            <OrdersImport store={sales} onChange={saveOrders} />
          </Section>
        </div>
      </div>
    </main>
  );
}

function Section({ id, title, sub, children }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-4">
      <div className="pt-2">
        <h2 className="font-display text-2xl font-semibold tracking-tight">{title}</h2>
        {sub && <p className="text-sm text-muted">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

const REC_ICON: Record<Rec["kind"], string> = { buy: "🛍️", skip: "✋", pay: "💵", size: "📏", brand: "🏷️", price: "🤝", boost: "🚀", stock: "📦", markdown: "✂️" };
function Recs({ recs }: { recs: Rec[] }) {
  if (!recs.length) return <Card><p className="text-sm text-muted">Not enough sales yet for recommendations.</p></Card>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {recs.map((r) => (
        <div key={r.title} className={`rounded-2xl border p-4 card-shadow ${r.kind === "buy" ? "border-sage/30 bg-sage-soft" : r.kind === "skip" ? "border-honey/30 bg-honey-soft" : "border-line bg-surface"}`}>
          <p className="font-semibold"><span aria-hidden className="mr-2">{REC_ICON[r.kind]}</span>{r.title}</p>
          <p className="mt-1 text-sm text-ink-soft">{r.detail}</p>
        </div>
      ))}
    </div>
  );
}

function DepopOrders({ sales }: { sales: Sale[] }) {
  const [limit, setLimit] = useState(15);
  const [q, setQ] = useState("");
  const sorted = useMemo(() => [...sales].sort((a, b) => b.date.localeCompare(a.date)), [sales]);
  const found = useMemo(() => sorted.filter((x) => matchesSearch({ sku: x.brand, name: x.title }, q)), [sorted, q]);
  const foundPrices = found.map((x) => x.price).sort((a, b) => a - b);
  const prices = sales.map((x) => x.price).sort((a, b) => a - b);
  const mid = prices.length ? median(prices) : 0;
  const total = prices.reduce((a, b) => a + b, 0);
  const sizes = new Map<string, number>();
  for (const x of sales) { const z = normSize(x.size); if (z) sizes.set(z, (sizes.get(z) ?? 0) + 1); }
  const sizeList = [...sizes].sort((a, b) => b[1] - a[1]);
  const brands = new Map<string, number[]>();
  for (const x of sales) if (!NO_BRAND.test(x.brand.trim())) brands.set(x.brand, [...(brands.get(x.brand) ?? []), x.price]);
  const brandList = [...brands].sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  const dated = sorted.filter((x) => x.date);
  const range = dated.length ? `${shortDate(dated[dated.length - 1].date)} – ${shortDate(dated[0].date)}` : "";
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Orders" value={`${sales.length}`} sub={range} />
        <Tile label="Typical price" value={usd(mid, 0)} sub="median sale" />
        <Tile label="Total sales" value={usd(total, 0)} sub="before fees" />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Card>
          <Label>Sizes sold</Label>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {sizeList.map(([k, n]) => <span key={k} className="rounded-full border border-line-strong bg-cream px-2.5 py-0.5 text-xs"><b>{k}</b> · {n}</span>)}
          </div>
        </Card>
        <Card>
          <Label>Top brands</Label>
          <ul className="mt-2 space-y-1 text-sm">
            {brandList.map(([b, p]) => <li key={b} className="flex justify-between gap-3"><span className="truncate">{b}</span><span className="shrink-0 text-muted">{p.length} sold · ~{usd(median([...p].sort((x, y) => x - y)), 0)}</span></li>)}
          </ul>
        </Card>
      </div>
      <Card>
        <Label>Recent orders</Label>
        <input aria-label="Search orders by title or brand" value={q} onChange={(e) => setQ(e.target.value)} placeholder="What did it sell for? Try “nike hoodie”" className={`${input} mt-3`} />
        <p role="status" className="text-sm text-ink-soft not-empty:mt-2">
          {q.trim() && (found.length
            ? `${found.length} sold · typical price ${usd(median(foundPrices), 0)}${found.length > 1 ? ` · from ${usd(foundPrices[0], 0)} to ${usd(foundPrices.at(-1), 0)}` : ""}`
            : "Nothing matches.")}
        </p>
        <ul className="mt-2 divide-y divide-line">
          {found.slice(0, limit).map((x, i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <div className="min-w-0">
                <p className="truncate">{x.title}</p>
                <p className="text-xs text-muted">{[shortDate(x.date), x.brand, x.size && `size ${x.size}`].filter(Boolean).join(" · ")}</p>
              </div>
              <span className="shrink-0 font-semibold">{usd(x.price)}</span>
            </li>
          ))}
        </ul>
        {found.length > limit && <button onClick={() => setLimit((n) => n + 50)} className="mt-2 w-full rounded-lg border border-line py-2 text-sm font-medium text-ink-soft hover:bg-blush">Show more ({found.length - limit} left)</button>}
      </Card>
    </>
  );
}

// What an import or Remove just did; `undo` is the data it replaced or removed.
type Msg<T> = { text: string; bad?: boolean; undo?: T | null };
const NOT_KEPT = " But this browser couldn't save it (storage full or private browsing), so it's only here until you close SnapList.";
function ImportMsg<T>({ msg, onUndo }: { msg: Msg<T> | null; onUndo: (v: T) => void }) {
  if (!msg) return null;
  const { undo } = msg;
  return (
    <p role="status" className={`mt-2 text-xs ${msg.bad ? "text-cherry" : "text-sage"}`}>
      {msg.text}
      {undo && <> <button type="button" onClick={() => onUndo(undo)} className="min-h-11 px-1 font-semibold text-cherry underline">Undo</button></>}
    </p>
  );
}

// Her Depop sales export (sizes, brands, full titles). Also prices new listings.
function OrdersImport({ store, onChange }: { store: SalesStore | null; onChange: (v: SalesStore | null) => boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<Msg<SalesStore> | null>(null);
  async function onFile(f: File) {
    const r = importSalesCsv(await f.text());
    if ("error" in r) { setMsg({ text: r.error, bad: true }); return; }
    const merged = mergeSales(store?.sales ?? [], r.sales);
    const kept = onChange({ sales: merged.sales, fileName: f.name, importedAt: Date.now() });
    setMsg({ text: `Loaded ${r.sales.length} orders${r.skipped ? ` (${r.skipped} rows without a price skipped)` : ""}.${merged.kept ? ` Kept ${merged.kept} loaded before that this file doesn't cover.` : ""}${kept ? "" : NOT_KEPT}`, bad: !kept, undo: store });
  }
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 card-shadow">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Depop sales export</p>
          <p className="text-xs text-muted">{store ? `${store.sales.length} orders · ${store.fileName}` : "A CSV of your Depop sales — sizes, brands and full titles. Also used to price new listings."}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {store && <button type="button" onClick={() => { onChange(null); setMsg({ text: "Depop orders removed from this device.", undo: store }); }} className="min-h-11 rounded-lg px-2 py-1.5 text-xs text-muted hover:text-cherry">Remove</button>}
          <button type="button" onClick={() => ref.current?.click()} className="min-h-11 rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold hover:bg-blush">{store ? "Update" : "Import"}</button>
        </div>
      </div>
      <ImportMsg msg={msg} onUndo={(v) => { const kept = onChange(v); setMsg({ text: `Put back.${kept ? "" : NOT_KEPT}`, bad: !kept }); }} />
      <input ref={ref} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }} />
    </div>
  );
}

function downloadCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- import ----------

function ImportCard({ store, onChange }: { store: InventoryStore | null; onChange: (v: InventoryStore | null) => boolean }) {
  const [open, setOpen] = useState(false);
  const [paste, setPaste] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg<InventoryStore> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function take(text: string, source: string, sheetUrl?: string) {
    const r = importInventory(text);
    if ("error" in r) { setMsg({ text: r.error, bad: true }); return; }
    const kept = onChange({ items: r.items, source, sheetUrl, importedAt: Date.now() });
    const n = r.noCost.length;
    const left = n ? ` ${n} left out because ${n === 1 ? "it has" : "they have"} no cost: ${r.noCost.slice(0, 5).join(", ")}${n > 5 ? "…" : ""}. Put 0 in your sheet if ${n === 1 ? "it was" : "they were"} free.` : "";
    setMsg({ text: `Loaded ${r.items.length} items${r.skipped ? ` (${r.skipped} empty rows skipped)` : ""}.${left}${kept ? "" : NOT_KEPT}`, bad: !kept, undo: store });
    setOpen(false); setPaste("");
  }
  async function fromLink(url: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/sheet?url=${encodeURIComponent(url)}`);
      const text = await res.text();
      if (!res.ok) { let e = "Couldn't read that sheet."; try { e = JSON.parse(text).error ?? e; } catch { /* not JSON */ } setMsg({ text: e, bad: true }); return; }
      take(text, "Google Sheet", url);
    } catch { setMsg({ text: "Couldn't reach the sheet — check your connection.", bad: true }); }
    finally { setBusy(false); }
  }

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 card-shadow">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Your inventory sheet</p>
          <p className="text-xs text-muted">
            {store ? `${store.items.length} items · ${store.source} · updated ${new Date(store.importedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Paste or link the sheet where you track cost, listing and sale prices."}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {store?.sheetUrl && (
            <button type="button" disabled={busy} onClick={() => void fromLink(store.sheetUrl!)} className="min-h-11 rounded-lg bg-cherry px-3 py-1.5 text-xs font-semibold text-on-cherry shadow-sm shadow-cherry/30 hover:bg-cherry-dark disabled:opacity-50">
              {busy ? "Refreshing…" : "Refresh"}
            </button>
          )}
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="min-h-11 rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold hover:bg-blush">{store ? "Update" : "Import"}</button>
        </div>
      </div>
      {open && (
        <div className="mt-3 space-y-4 rounded-xl bg-cream p-3 text-xs text-ink-soft">
          <div>
            <p className="font-semibold text-ink">Paste from Google Sheets</p>
            <p className="mt-0.5">In the sheet, click the corner box to select everything, copy (⌘C), and paste here.</p>
            <textarea aria-label="Paste from Google Sheets" value={paste} onChange={(e) => setPaste(e.target.value)} rows={3} placeholder="SOLD?  SKU  NAME  COST  …" className={`${input} mt-1.5 font-mono text-xs`} />
            <button type="button" disabled={!paste.trim()} onClick={() => take(paste, "pasted sheet")} className="mt-1.5 min-h-11 rounded-lg bg-cherry px-3 py-2 text-xs font-semibold text-on-cherry hover:bg-cherry-dark disabled:opacity-40">Use pasted sheet</button>
          </div>
          <div>
            <p className="font-semibold text-ink">Or link it (refreshes with one tap)</p>
            <p className="mt-0.5">The sheet must be shared as “Anyone with the link — Viewer”. Anyone with the link could then see your costs.</p>
            <div className="mt-1.5 flex gap-2">
              <input aria-label="Google Sheet link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" className={input} />
              <button type="button" disabled={!link.trim() || busy} onClick={() => void fromLink(link)} className="min-h-11 shrink-0 rounded-lg bg-cherry px-3 py-2 text-xs font-semibold text-on-cherry hover:bg-cherry-dark disabled:opacity-40">{busy ? "Loading…" : "Load"}</button>
            </div>
          </div>
          <div>
            <p className="font-semibold text-ink">Or a CSV file</p>
            <button type="button" onClick={() => fileRef.current?.click()} className="mt-1.5 min-h-11 rounded-lg border border-line-strong bg-surface px-3 py-2 text-xs font-semibold hover:bg-blush">Choose CSV file</button>
          </div>
          <p className="text-muted">
            Needs at least an item name and a cost column; sold?, SKU, purchase/listing/selling dates, listing/selling price and revenue (payout) are used when present.
            Stored on this device only.
            {store && <> · <button type="button" onClick={() => { onChange(null); setMsg({ text: "Inventory removed from this device.", undo: store }); }} className="underline hover:text-cherry pointer-coarse:min-h-11">Remove it</button></>}
          </p>
        </div>
      )}
      <ImportMsg msg={msg} onUndo={(v) => { const kept = onChange(v); setMsg({ text: `Put back.${kept ? "" : NOT_KEPT}`, bad: !kept }); }} />
      <input ref={fileRef} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" className="hidden"
        onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) take(await f.text(), f.name); }} />
    </div>
  );
}

// ---------- report sections ----------

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-0.5 text-xl font-bold ${tone === "good" ? "text-sage" : tone === "bad" ? "text-cherry" : ""}`}>{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}

function Summary({ r }: { r: Report }) {
  const t = r.totals;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Tile label="Profit" value={usd(t.profit, 0)} tone={t.profit >= 0 ? "good" : "bad"} sub={`after fees + what you paid`} />
      <Tile label="Depop paid you" value={usd(t.payout, 0)} sub={`${usd(t.grossSales, 0)} in sales`} />
      <Tile label="Sold" value={`${t.sold} of ${t.items}`} sub={`${pct(t.sellThrough)} sell-through`} />
      <Tile label="Per item" value={usd(t.avgProfit)} sub={`median ${usd(t.medianProfit)} · ${pct(t.avgRoi)} return on cost`} />
      <Tile label="Days to sell" value={t.medianDaysToSell == null ? "—" : `${t.medianDaysToSell}`} sub={`median · ${pct(t.soldWithin7)} sell within a week`} />
      <Tile label="Cash back" value={usd(t.cashBack, 0)} tone={t.cashBack >= 0 ? "good" : "bad"} sub={`payouts − ${usd(t.totalSpent, 0)} spent on stock`} />
      <Tile label="Unsold stock" value={`${t.unsold}`} sub={`${usd(t.unsoldCost, 0)} paid · ~${usd(t.unsoldPotential, 0)} if it sells at list`} />
      <Tile label="Offers" value={pct(t.offerShare)} sub={`sold under list · avg ${usd(t.avgOfferOff)} off`} />
    </div>
  );
}

function FeesCard({ r, boostPct }: { r: Report; boostPct: number }) {
  const t = r.totals;
  return (
    <Card>
      <Label>Fees</Label>
      <p className="mt-2 text-sm text-ink-soft">
        Depop kept <b className="text-ink">{usd(t.fees)}</b> of {usd(t.grossSales)} in sales ({pct(t.grossSales ? t.fees / t.grossSales : 0)}).
        {/* Whether boosting is worth it is advice from her own numbers: it's under "What to do next". */}
        {t.boostedShare === 0 && " None of those sales look boosted."}
        {!!t.boostedShare && t.boostFees != null && (
          <> About <b className="text-ink">{pct(t.boostedShare)}</b> of your sales were boosted, which cost roughly <b className="text-ink">{usd(t.boostFees)}</b> (up to {boostPct}% each){t.boostTopFee && " — your biggest fee"}.</>
        )}
      </p>
    </Card>
  );
}

function StaleCard({ r, staleDays }: { r: Report; staleDays: number }) {
  const [all, setAll] = useState(false);
  if (!r.stale.length) return null;
  const shown = all ? r.stale : r.stale.slice(0, 6);
  return (
    <Card>
      <Label>Not moving — listed {staleDays}+ days</Label>
      <p className="mt-1 text-xs text-muted">{r.stale.length} item{r.stale.length === 1 ? "" : "s"}, {usd(r.stale.reduce((s, x) => s + x.item.cost, 0))} of stock. Suggested prices never go below what covers the item&apos;s cost after fees.</p>
      <ul className="mt-3 divide-y divide-line">
        {shown.map(({ item, price, reason }, n) => (
          <li key={n} className="flex items-center justify-between gap-3 py-2 text-sm">
            <div className="min-w-0">
              <p className="truncate">{item.sku && <span className="text-muted">{item.sku} · </span>}{item.name}</p>
              <p className="text-xs text-muted">{reason}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-semibold">{price < item.listPrice! ? <><span className="mr-1 text-xs font-normal text-muted line-through">{usd(item.listPrice, 0)}</span>{usd(price, 0)}</> : usd(price, 0)}</p>
              <p className="text-xs text-muted">break-even {usd(item.breakEven)}</p>
            </div>
          </li>
        ))}
      </ul>
      {r.stale.length > 6 && <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="mt-2 min-h-11 w-full rounded-lg border border-line py-2 text-sm font-medium text-ink-soft hover:bg-blush">{all ? "Show fewer" : `See all ${r.stale.length}`}</button>}
    </Card>
  );
}

// A table on wider screens; on a phone each row becomes a small block so no column is hidden.
// Months and trips keep coming, so only the first few show until she asks for the rest.
const FIRST_ROWS = 6;
function Table({ head, rows: allRows }: { head: string[]; rows: (string | number)[][] }) {
  const [all, setAll] = useState(false);
  const rows = all ? allRows : allRows.slice(0, FIRST_ROWS);
  return (
    <>
    <ul className="mt-3 divide-y divide-line sm:hidden">
      {rows.map((row, i) => (
        <li key={i} className="py-2 text-sm">
          <p className="font-medium">{row[0]}</p>
          <dl className={`mt-1 grid gap-x-3 gap-y-1 text-xs ${row.length === 5 ? "grid-cols-4" : "grid-cols-3"}`}>
            {row.slice(1).map((c, j) => (
              <div key={j} className="min-w-0"><dt className="truncate text-muted">{head[j + 1]}</dt><dd className="font-semibold tabular-nums">{c}</dd></div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
    <div className="-mx-1 mt-3 hidden overflow-x-auto sm:block">
      <table className="w-full min-w-[480px] text-sm">
        <thead><tr className="text-left text-xs text-muted">{head.map((h, i) => <th key={h} className={`px-1 pb-1 font-medium ${i ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j} className={`px-1 py-1.5 ${j ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
    {allRows.length > FIRST_ROWS && <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="mt-2 min-h-11 w-full rounded-lg border border-line py-2 text-sm font-medium text-ink-soft hover:bg-blush">{all ? "Show fewer" : `See all ${allRows.length}`}</button>}
    </>
  );
}

function Years({ r }: { r: Report }) {
  if (!r.years.length) return null;
  return (
    <Card>
      <Label>By year</Label>
      <p className="mt-1 text-xs text-muted">An item counts in the year it sold, with what you paid for it whenever you bought it.{r.years.some((y) => !y.year) && " Sales with no selling date are under “No date”: add their dates to put them in the right year."}</p>
      <Table head={["Year", "Sold", "Sales", "Depop fees", "Paid for them", "Profit"]}
        rows={r.years.map((y) => [y.year || "No date", y.sold, usd(y.sales), usd(y.fees), usd(y.cost), usd(y.profit)])} />
      <div className="mt-3 flex flex-wrap gap-2">
        {r.years.filter((y) => y.year).map(({ year }) => (
          <button key={year} type="button" onClick={() => downloadCsv(`snaplist-sales-${year}.csv`, yearSalesCsv(r, year))} className="min-h-11 rounded-lg border border-line-strong px-3 py-2 text-xs font-semibold hover:bg-blush">
            Save {year} sales (CSV)
          </button>
        ))}
      </div>
    </Card>
  );
}

function Months({ r }: { r: Report }) {
  return (
    <Card>
      <Label>By month</Label>
      <p className="mt-1 text-xs text-muted">Spent is what you paid for stock that month, sold or not.</p>
      <Table head={["Month", "Sold", "Sales", "Profit", "Spent"]}
        rows={[...r.months].reverse().map((m) => [monthName(m.month), m.sold, usd(m.sales, 0), usd(m.profit, 0), usd(m.spent, 0)])} />
    </Card>
  );
}

function Groups({ r }: { r: Report }) {
  const best = r.groups.filter((g) => g.key !== OTHER && g.sold >= 3).sort((a, b) => (b.avgProfit ?? 0) - (a.avgProfit ?? 0))[0];
  const fastest = r.groups.filter((g) => g.key !== OTHER && g.sold >= 3 && g.medianDays != null).sort((a, b) => a.medianDays! - b.medianDays!)[0];
  return (
    <Card>
      <Label>What sells</Label>
      {best && fastest && (
        <p className="mt-2 text-sm text-ink-soft">
          <b className="text-ink">{fastest.key}</b> sell fastest (median {fastest.medianDays} day{fastest.medianDays === 1 ? "" : "s"}, {pct(fastest.sellThrough)} sold);
          {" "}<b className="text-ink">{best.key}</b> make the most per item ({usd(best.avgProfit)}).
        </p>
      )}
      <Table head={["Kind", "Sold", "Unsold", "Sell-through", "Avg sale", "Avg profit", "Days to sell"]}
        rows={r.groups.map((g) => [g.key, g.sold, g.unsold, pct(g.sellThrough), usd(g.avgSale), usd(g.avgProfit), g.medianDays ?? "—"])} />
    </Card>
  );
}

function Hauls({ r }: { r: Report }) {
  return (
    <Card>
      <Label>Sourcing trips</Label>
      <p className="mt-1 text-xs text-muted">Everything bought on the same day, and whether it has paid for itself yet.</p>
      <Table head={["Bought", "Items", "Sold", "Spent", "Paid out", "Profit so far", "Status"]}
        rows={r.hauls.map((h) => [shortDate(h.date), h.sold + h.unsold, h.sold, usd(h.spent, 0), usd(h.returned, 0), usd(h.totalProfit, 0), h.paidBack ? "✓ paid back" : `${usd(h.spent - h.returned, 0)} to go`])} />
    </Card>
  );
}

function ItemLine({ i, right }: { i: ItemCalc; right: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <div className="min-w-0">
        <p className="truncate">{i.name}</p>
        <p className="text-xs text-muted">
          {[i.sku, `paid ${usd(i.cost)}`, i.sold ? `sold ${usd(i.soldPrice)}${i.daysToSell != null ? ` in ${i.daysToSell}d` : ""}` : i.listPrice != null ? `listed ${usd(i.listPrice)}${i.ageDays != null ? ` · ${i.ageDays}d ago` : ""}` : "not listed", i.breakEven != null && `break-even ${usd(i.breakEven)}`]
            .filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="shrink-0 text-right">{right}</div>
    </li>
  );
}

function BestWorst({ r }: { r: Report }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Card>
        <Label>Best earners</Label>
        <ul className="mt-2 divide-y divide-line">{r.best.map((i, n) => <ItemLine key={n} i={i} right={<p className="font-semibold text-sage">{usd(i.profit)}</p>} />)}</ul>
      </Card>
      <Card>
        <Label>Lowest return on cost</Label>
        <ul className="mt-2 divide-y divide-line">{r.worst.map((i, n) => <ItemLine key={n} i={i} right={<><p className="font-semibold">{usd(i.profit)}</p><p className="text-xs text-muted">{pct(i.roi)} on cost</p></>} />)}</ul>
      </Card>
    </div>
  );
}

type Sort = "recent" | "profit" | "roi" | "days" | "age";
function AllItems({ items }: { items: ItemCalc[] }) {
  const [filter, setFilter] = useState<"all" | "sold" | "unsold">("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(25);
  const list = useMemo(() => {
    const xs = items.filter((i) => (filter === "all" || (filter === "sold") === i.sold) && matchesSearch(i, q));
    const key: Record<Sort, (i: ItemCalc) => number> = {
      recent: (i) => -Date.parse(i.soldDate || i.listed || i.purchased || "1970-01-01"),
      profit: (i) => -(i.profit ?? i.projected ?? -1e9),
      roi: (i) => -(i.roi ?? -1e9),
      days: (i) => i.daysToSell ?? 1e9,
      age: (i) => -(i.ageDays ?? -1),
    };
    return [...xs].sort((a, b) => key[sort](a) - key[sort](b));
  }, [items, filter, sort, q]);
  return (
    <Card>
      <Label>Every item</Label>
      <div className="mt-3 flex flex-wrap gap-2">
        <input aria-label="Search name or SKU" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or SKU" className={`${input} min-w-0 basis-full sm:basis-auto sm:flex-1`} />
        <select aria-label="Filter items" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className={inline}>
          <option value="all">All</option><option value="sold">Sold</option><option value="unsold">Unsold</option>
        </select>
        <select aria-label="Sort items" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={inline}>
          <option value="recent">Newest</option><option value="profit">Most profit</option><option value="roi">Best return</option>
          <option value="days">Fastest sold</option><option value="age">Listed longest</option>
        </select>
      </div>
      <ul className="mt-2 divide-y divide-line">
        {/* Keyed by row: names repeat, and SKUs can be blank or used twice. */}
        {list.slice(0, limit).map((i, n) => (
          <ItemLine key={n} i={i} right={i.sold
            ? <><p className={`font-semibold ${(i.profit ?? 0) >= 0 ? "text-sage" : "text-cherry"}`}>{usd(i.profit)}</p><p className="text-xs text-muted">{i.payoutEstimated ? "est. " : ""}payout {usd(i.payout)}</p></>
            : <><p className="font-semibold text-ink-soft">{i.projected != null ? `~${usd(i.projected)}` : "—"}</p><p className="text-xs text-muted">at list price</p></>} />
        ))}
      </ul>
      {list.length > limit && <button onClick={() => setLimit((n) => n + 50)} className="mt-2 w-full rounded-lg border border-line py-2 text-sm font-medium text-ink-soft hover:bg-blush">Show more ({list.length - limit} left)</button>}
      {!list.length && <p className="mt-3 text-sm text-muted">Nothing matches.</p>}
    </Card>
  );
}
