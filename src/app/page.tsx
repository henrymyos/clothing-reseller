"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { AnalyzeResponse, Comps } from "@/lib/schema";
import type { MySales } from "@/lib/sales";
import {
  AGES, COLORS, CONDITIONS, DEFAULT_FEES, DEPARTMENTS, HASHTAG_BANK, MAX_COLORS, MAX_DESCRIPTION, MAX_HASHTAGS,
  MAX_STYLES, MEASUREMENT_FIELDS, MEASUREMENT_KINDS, SOURCES, STYLES,
  amount, buildDescription, formatWeight, ounces, profit, shippedWeightOz,
  type MeasurementKind,
} from "@/lib/depop";
import { Card, Label, input } from "@/components/ui";
import { breakEvenPrice, inventoryToSales, nextSku, sheetRow, type InvItem } from "@/lib/inventory";
import { readCopiedSku, readFees, readInventory, saveCopiedSku, saveFees } from "@/lib/inventoryStore";
import { MAX_RECENT, draftFrom, readListing, readRecent, runningAnalysis, saveListing, savePhotos, startAnalysis, swapKept, withCondition, type Analyzed, type Draft, type Kept, type RecentListing } from "@/lib/listing";
import { readSales, type SalesStore } from "@/lib/salesStore";
import { clearedMessage, whatWasCleared } from "@/lib/savedFlag";
import { StyledPhotos } from "@/components/StyledPhotos";
import type { PromptItem } from "@/lib/stylePrompts";
import { PhotoError, photoErrorMessage, preparePhoto } from "@/lib/heic";
import { copyText } from "@/lib/copyText";
import { resizeImage } from "@/lib/resizeImage";
import { parseManualComps, repriceWithManual } from "@/lib/pricing";

type Status = "idle" | "loading" | "done" | "error";
const MAX_PHOTOS = 6;
const PHOTO_HINTS = ["Front", "Back", "Brand / size tag", "Care tag", "Flaw close-up", "Detail"];

export default function Home() {
  const [photos, setPhotos] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState(0); // remounts the results per analysis
  const [sales, setSales] = useState<SalesStore | null>(null);
  const [inventory, setInventory] = useState<InvItem[]>([]);
  const [preparing, setPreparing] = useState(false); // resizing / converting picked photos
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [restored, setRestored] = useState(false); // nothing is saved before the saved listing was read

  const [recent, setRecent] = useState<RecentListing[]>([]);
  const [cleared, setCleared] = useState<string | null>(null);

  // Shows an analysis on this page, whether it was started here or before she opened My shop.
  async function follow(run: Promise<Analyzed>) {
    setStatus("loading");
    setError(null);
    try {
      const done = await run;
      setResult(done.result);
      setDraft(done.draft);
      setRunId((n) => n + 1);
      setStatus("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setStatus("error");
    }
  }

  // Her Depop sales and inventory sheet live only in this browser; they're loaded on My shop.
  // If the browser wiped them, say so — prices would otherwise quietly stop using her sales.
  useEffect(() => {
    const orders = readSales(), inv = readInventory(), saved = readListing();
    /* eslint-disable react-hooks/set-state-in-effect */
    setSales(orders); setInventory(inv?.items ?? []);
    setPhotos(saved.photos); setNotes(saved.notes); setResult(saved.result); setDraft(saved.draft);
    setRecent(readRecent());
    if (saved.result) setStatus("done");
    const run = runningAnalysis();
    if (run) void follow(run); // she left for My shop and came back before it finished
    setRestored(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    void whatWasCleared({ inventory: !!inv, sales: !!orders }).then((c) => setCleared(clearedMessage(c)));
  }, []);
  useEffect(() => { if (restored) savePhotos(photos); }, [restored, photos]);
  useEffect(() => { if (restored) saveListing({ notes, result, draft }); }, [restored, notes, result, draft]);
  // Without a Depop sales export, the sold items in her inventory sheet price new listings.
  const pricingSales = sales?.sales ?? (inventory.length ? inventoryToSales(inventory) : undefined);
  async function addFiles(files: FileList) {
    const room = MAX_PHOTOS - photos.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    const out: string[] = [];
    const failed: PhotoError[] = [];
    setPreparing(true);
    try {
      for (const f of picked) {
        try {
          out.push(await preparePhoto(f, (img) => resizeImage(img, 900, 0.82)));
        } catch (err) {
          failed.push(err instanceof PhotoError ? err : new PhotoError("unreadable", f.name));
        }
      }
    } finally {
      setPreparing(false);
    }
    if (out.length) setPhotos((p) => [...p, ...out].slice(0, MAX_PHOTOS));
    const messages = [
      photoErrorMessage(failed),
      files.length > room ? `Up to ${MAX_PHOTOS} photos — the extra ones were skipped.` : null,
    ].filter(Boolean);
    setError(messages.length ? messages.join(" ") : null);
  }

  function analyze() {
    if (!photos.length) return;
    setLast(result && draft ? { photos, notes, done: { result, draft }, sameItem: true } : null);
    void follow(startAnalysis(async () => {
      // Reading the photos can outlast a phone's auto-lock, and a locked phone drops the request.
      const awake = navigator.wakeLock?.request("screen").catch(() => null);
      let res: Response, text: string;
      try {
        res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ images: photos, description: notes.trim() || undefined, sales: pricingSales }),
        });
        text = await res.text();
      } catch {
        throw new Error("The connection dropped before the listing came back. Check your signal and analyze again; your photos are still here.");
      } finally {
        void awake?.then((lock) => lock?.release());
      }
      let data: AnalyzeResponse & { error?: string };
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(res.status === 413 ? "Those photos are too large together — try fewer or smaller photos." : res.status === 504 ? "The AI took too long to answer. Try again in a minute." : text.slice(0, 160) || `Request failed (${res.status})`);
      }
      if (!res.ok) throw new Error(data.error || "Analysis failed");
      // Two items analyzed before their rows are copied must not share a number.
      return { result: data, draft: draftFrom(data, photos, result && draft ? { result, draft } : null, () => nextSku(inventory, readCopiedSku(), ...readRecent().map((r) => r.draft.sku))) };
    }));
  }

  // "New item" and Re-analyze sit side by side: a slip on either would lose her edits.
  const [last, setLast] = useState<Kept | null>(null);
  function bringBack() {
    if (!last) return;
    const { show, kept } = swapKept(last, { photos, notes, done: result && draft ? { result, draft } : null });
    setLast(kept);
    setPhotos(show.photos); setNotes(show.notes); setResult(show.done.result); setDraft(show.done.draft); setStatus("done"); setError(null);
    setRunId((n) => n + 1);
  }
  function reopen(r: RecentListing) {
    // The "New item" undo stays: it has the only copy of that item's photos.
    setNotes(r.notes); setResult(r.result); setDraft(r.draft); setRunId((n) => n + 1); setStatus("done"); setError(null);
  }
  function startOver() {
    if (result && draft) setLast({ photos, notes, done: { result, draft }, sameItem: false });
    setRecent(readRecent());
    setPhotos([]); setNotes(""); setResult(null); setDraft(null); setStatus("idle"); setError(null);
  }

  return (
    <main className="min-h-screen bg-cream text-ink">
      <div className="mx-auto max-w-2xl px-4 py-6">
        <header className="mb-5">
          <h1 className="font-display text-3xl font-semibold tracking-tight">List an item</h1>
          <p className="mt-1 text-sm text-ink-soft">Add photos — get the title, description, every Depop field and a price based on your own sales.</p>
          <p className="mt-1 text-xs text-muted">
            {pricingSales ? `Pricing from ${pricingSales.length} of your past sales.` : <>Load your sheet on <Link href="/shop" className="font-semibold text-cherry hover:underline">My shop</Link> so prices use your own sales.</>}
          </p>
          {cleared && (
            <div role="status" className="mt-3 rounded-2xl border border-honey/40 bg-honey-soft p-3 text-sm text-ink-soft">
              <p className="font-semibold text-honey">⚠️ Your saved data is gone</p>
              <p className="mt-0.5">{cleared}</p>
            </div>
          )}
        </header>

        {/* Photos + notes */}
        <Card>
          <div className="grid grid-cols-3 gap-2">
            {photos.map((src, i) => (
              <div key={i} className="relative aspect-square overflow-hidden rounded-xl border border-line bg-cream">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={`photo ${i + 1}`} className="h-full w-full object-cover" />
                {i === 0 && <span className="absolute left-1.5 top-1.5 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-semibold text-white">Cover</span>}
                <button
                  type="button"
                  onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))}
                  className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1.5"
                  aria-label={`Remove photo ${i + 1}`}
                >
                  {/* 24 px dot inside a 44 px tap area */}
                  <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-sm leading-none text-white">×</span>
                </button>
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={preparing}
                className="flex aspect-square flex-col items-center justify-center rounded-xl border-2 border-dashed border-line-strong bg-cream px-2 text-center text-muted transition hover:border-cherry/60 hover:bg-blush/40"
              >
                <span className="text-3xl">{preparing ? "⏳" : "📷"}</span>
                <span className="mt-1 text-xs" aria-live="polite">
                  {preparing ? "Preparing photos…" : photos.length === 0 ? "Add photos" : `Add ${PHOTO_HINTS[photos.length] ?? "photo"}`}
                </span>
              </button>
            )}
          </div>
          <p className="mt-2 text-xs text-muted">
            Up to {MAX_PHOTOS}: front, back, brand/size tag, care tag, and close-ups of any flaws. Tag photos are how size, brand and material get read.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            className="hidden"
            onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }}
          />
          <textarea aria-label="Notes for the AI"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="Optional: anything the photos don't show — brand, size, era, fit, flaws."
            className="mt-3 w-full resize-none rounded-xl border border-line-strong bg-surface p-3 text-sm placeholder:text-muted focus:border-cherry focus:outline-none focus:ring-2 focus:ring-cherry/15"
          />
          <div className="mt-3 flex gap-3">
            {result && (
              // Off while photos convert or a re-analysis runs: they'd land on the emptied form.
              <button onClick={startOver} disabled={preparing || status === "loading"} className="flex-1 rounded-xl border border-line-strong bg-surface py-3 font-medium transition hover:bg-blush disabled:opacity-40">
                New item
              </button>
            )}
            <button
              onClick={analyze}
              disabled={!photos.length || preparing || status === "loading"}
              className="flex-1 rounded-xl bg-cherry py-3 font-semibold text-on-cherry shadow-sm shadow-cherry/30 transition hover:bg-cherry-dark disabled:opacity-40 disabled:shadow-none"
            >
              {status === "loading" ? "Analyzing…" : result ? "Re-analyze" : "Analyze"}
            </button>
          </div>
          {last && !result && !photos.length && !notes && !preparing && (
            <p role="status" className="mt-1 text-sm text-muted">
              Ready for the next item. <button type="button" onClick={bringBack} className="min-h-11 font-semibold text-cherry hover:underline">Undo: bring the last one back</button>
            </p>
          )}
          {last && result && last.done.result !== result && status === "done" && (
            <p role="status" className="mt-1 text-sm text-muted">
              {last.sameItem ? "This replaced your last analysis and edits." : "Your last item is kept, photos too."} <button type="button" onClick={bringBack} disabled={preparing} className="min-h-11 font-semibold text-cherry hover:underline disabled:opacity-40">{last.sameItem ? "Undo" : "Undo: bring the last one back"}</button>
            </p>
          )}
        </Card>

        {error && <div role="alert" className="mt-4 rounded-xl border border-cherry/30 bg-blush p-4 text-sm text-cherry-dark">{error}</div>}

        {/* Only on the empty form: opening one there replaces nothing. */}
        {!result && !photos.length && !preparing && status !== "loading" && recent.length > 0 && (
          <div className="mt-4">
            <Card>
              <Label>Recent listings</Label>
              <p className="mt-1 text-xs text-muted">Open one to copy it again or fix it, without a new analysis. Your last {MAX_RECENT} stay on this device, without their photos.</p>
              <ul className="mt-2 divide-y divide-line">
                {recent.map((r) => (
                  <li key={r.at}>
                    <button type="button" onClick={() => reopen(r)} className="min-h-11 w-full py-2 text-left text-sm hover:text-cherry">
                      <span className="line-clamp-2 font-medium">{r.draft.headline || r.draft.sheetName}</span>
                      <span className="block text-xs text-muted">
                        {[r.draft.sku && `SKU ${r.draft.sku}`, r.draft.price && `$${r.draft.price}`, new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}

        {/* Hidden, not unmounted, during a re-analysis: if it fails, her edits are still there. */}
        {result && draft && <div hidden={status === "loading"}><Results key={runId} result={result} draft={draft} setDraft={setDraft} /></div>}

        {/* The free styled-photo prompts still work when the analysis failed: built from her notes. */}
        {status === "error" && !result && photos.length > 0 && (
          <div className="mt-4"><StyledPhotos item={{ notes }} fromNotes /></div>
        )}
      </div>
    </main>
  );
}

function Results({ result, draft, setDraft }: { result: AnalyzeResponse; draft: Draft; setDraft: (d: Draft) => void }) {
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...draft, [k]: v });
  const description = useMemo(() => buildDescription(draft), [draft]);
  const [fees, setFees] = useState(readFees);
  const setFee = (k: keyof typeof fees, v: number | null) => { const next = { ...fees, [k]: v ?? DEFAULT_FEES[k] }; setFees(next); saveFees(next); };
  const { cost, boosted, sellerPaysShipping, shippingCost, sheetName, manual } = draft;
  const [manualText, setManualText] = useState(manual.join(", "));
  const parsedManual = parseManualComps(manualText);
  // Priced on the condition and flaws as she corrected them, not as the AI read them.
  const edited = { ...result, condition: draft.condition, visibleFlaws: draft.flaws.filter((f) => f.trim()) };
  const shown = manual.length ? repriceWithManual(edited, manual) : { suggested: result.suggestedPrice, low: result.priceLow, high: result.priceHigh, basis: result.priceBasis, reasoning: result.priceReasoning };
  const applyManual = () => setDraft({ ...draft, manual: parsedManual.prices, price: String(repriceWithManual(edited, parsedManual.prices).suggested) });
  const clearManual = () => { setManualText(""); setDraft({ ...draft, manual: [], price: String(result.suggestedPrice) }); };
  const price = Number(draft.price) || 0;
  const money = profit({ price, cost: amount(cost), boosted, sellerPaysShipping, shippingCost: amount(shippingCost), fees });
  const shipOz = shippedWeightOz(ounces(draft.weightOz));
  const fields = MEASUREMENT_FIELDS[draft.measurementKind];
  const sizeMissing = !draft.size.trim() || /not visible/i.test(draft.size);
  // The styled-photo prompts follow her edits (brand, colours, department…).
  const promptItem: PromptItem = useMemo(() => ({
    itemType: result.itemType, brand: draft.brand, colors: draft.colors, material: draft.material, size: draft.size,
    distinctiveFeatures: result.distinctiveFeatures, styles: draft.styles, department: draft.department,
    category: draft.category, subcategory: draft.subcategory, measurementKind: draft.measurementKind,
  }), [result, draft]);

  return (
    <div className="mt-6 space-y-4">
      {/* Anything SnapList had to work around — never applied silently. */}
      {!!result.notices?.length && <Notices items={result.notices} />}

      {/* Price */}
      <Card>
        <Label>Price</Label>
        <div className="mt-2 flex items-end gap-4">
          <div className="flex items-center font-display text-4xl font-semibold text-cherry">
            $<input
              type="number" inputMode="decimal" min={0} value={draft.price}
              onChange={(e) => set("price", e.target.value)}
              className="w-28 rounded-lg border border-transparent bg-transparent px-0.5 hover:border-line focus:border-cherry focus:outline-none"
              aria-label="Listing price"
            />
          </div>
          <p className="pb-1 text-sm text-muted">Suggested ${shown.suggested} · range ${shown.low}–${shown.high}</p>
        </div>
        <p className="mt-2 text-sm text-muted">{shown.reasoning}</p>
        {result.mySales && result.mySales.matches.length >= 2 && (
          <p className="mt-2 mr-2 inline-block rounded-full bg-blush px-2.5 py-0.5 text-xs font-semibold text-cherry">
            ★ Based on {result.mySales.matches.length} of your own sales (median ${result.mySales.matchedMedian})
          </p>
        )}
        {manual.length > 0 && (
          <p className="mt-2 mr-2 inline-block rounded-full bg-blush px-2.5 py-0.5 text-xs font-semibold text-cherry">
            ★ {shown.basis === "manual" ? "Based on" : "Checked against"} {manual.length} Depop prices you found
          </p>
        )}
        {shown.basis === "family" && result.mySales?.familyMedian != null && (
          <p className="mt-2 mr-2 inline-block rounded-full bg-blush px-2.5 py-0.5 text-xs font-semibold text-cherry">
            ★ Based on your typical ${result.mySales.familyMedian} for this kind of item ({result.mySales.familyCount} sales)
          </p>
        )}
        {result.comps ? (
          <p className="mt-2 inline-block rounded-full bg-sage-soft px-2.5 py-0.5 text-xs font-semibold text-sage">
            ✓ {shown.basis === "comps" ? "Based on" : "Checked against"} {result.comps.sampleSize} matching Depop listings (median ${result.comps.median})
          </p>
        ) : manual.length ? null /* the badge above says what the price is based on now */ : result.compsNote ? (
          <p className="mt-2 text-xs text-muted">{result.compsNote}</p>
        ) : result.priceBasis === "mine" || result.priceBasis === "family" ? (
          <p className="mt-2 text-xs text-muted">No close Depop listings to compare against, so this comes from your own sales.</p>
        ) : (
          <p className="mt-2 text-xs text-muted">Estimate from the photos — nothing of yours or on Depop close enough to ground it. Check Depop before pricing.</p>
        )}
        {/* Open when the automatic Depop search found nothing, tucked away when it did. */}
        <details open={!result.comps} className="mt-3 rounded-xl border border-line p-3 text-sm">
          <summary className={`cursor-pointer font-medium ${result.comps ? "text-xs text-muted" : "text-cherry"}`}>
            {result.comps ? "Add Depop prices you found" : "Found similar items on Depop? Add their prices"}
          </summary>
          <p className="mt-1 text-xs text-muted">Type 2–5 asking prices from close matches. They count like your own sales.</p>
          <div className="mt-2 flex gap-2">
            <input
              value={manualText} onChange={(e) => setManualText(e.target.value)} placeholder="24, 30, 28" /* no inputMode: the iPhone number pad has no comma or space */
              className={input} aria-label="Depop prices you found" aria-invalid={!!parsedManual.error}
              aria-describedby={parsedManual.error ? "manual-comps-error" : undefined}
            />
            <button type="button" onClick={applyManual} disabled={!parsedManual.prices.length}
              className="shrink-0 rounded-lg bg-cherry px-3 py-1.5 text-sm font-semibold text-on-cherry shadow-sm shadow-cherry/30 hover:bg-cherry-dark disabled:opacity-40">
              Update price
            </button>
          </div>
          {parsedManual.error && <p id="manual-comps-error" className="mt-1 text-xs text-cherry">{parsedManual.error}</p>}
          {manual.length > 0 && (
            <button type="button" onClick={clearManual} className="mt-1 text-xs text-muted underline hover:text-cherry pointer-coarse:min-h-11">Remove these prices</button>
          )}
        </details>
      </Card>

      {result.mySales && <MySalesCard mine={result.mySales} />}
      {result.comps && <CompsCard comps={result.comps} />}

      {/* Description */}
      <Card>
        <div className="flex items-center justify-between gap-3">
          <Label>Depop description</Label>
          <CopyButton text={description} label="Copy description" primary />
        </div>
        <Field label="First line (shows as the title)">
          <textarea value={draft.headline} onChange={(e) => set("headline", e.target.value.replace(/\n/g, " "))} rows={2} className={`${input} resize-none`} />
        </Field>
        <p className="mt-1 text-xs text-muted">Written like your listings, with extra words buyers search for. Brand, condition and material go in Depop&apos;s own fields below.</p>
        <Chips label={`Hashtags — ${draft.hashtags.length} of ${MAX_HASHTAGS} from your word bank (tap to swap)`} options={HASHTAG_BANK} value={draft.hashtags} max={MAX_HASHTAGS} onChange={(v) => set("hashtags", v)} />
        <p className="mt-3 text-xs font-medium text-muted">Preview</p>
        <pre className="mt-1 whitespace-pre-wrap rounded-xl bg-cream p-3 font-sans text-sm text-ink-soft">{description}</pre>
        <p className={`mt-1 text-right text-xs ${description.length > MAX_DESCRIPTION ? "text-cherry" : "text-muted"}`}>
          {description.length}/{MAX_DESCRIPTION}{description.length > MAX_DESCRIPTION ? " — too long for Depop, shorten the first line" : ""}
        </p>
      </Card>

      <StyledPhotos item={promptItem} />

      {/* Measurements */}
      <Card>
        <div className="flex items-center justify-between gap-3">
          <Label>Measurements</Label>
          <select aria-label="Measurement type" value={draft.measurementKind} onChange={(e) => set("measurementKind", e.target.value as MeasurementKind)} className="rounded-lg border border-line-strong bg-surface px-2 py-1 text-sm">
            {MEASUREMENT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>
        <p className="mt-1 text-xs text-muted">Lay it flat and measure in inches. These go straight into the description — buyers ask for them more than anything else.</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {fields.map((f) => (
            <label key={f.key} className="text-sm">
              <span className="font-medium">{f.label}</span>
              {f.hint && <span className="block text-xs text-muted">{f.hint}</span>}
              <input
                inputMode="decimal" placeholder='e.g. 22' value={draft.measurements[f.key] ?? ""}
                onChange={(e) => set("measurements", { ...draft.measurements, [f.key]: e.target.value })}
                className={`${input} mt-1`}
              />
            </label>
          ))}
        </div>
      </Card>

      {/* Condition + flaws */}
      <Card>
        <Label>Condition & flaws</Label>
        <div className="mt-2 flex flex-wrap gap-2">
          {CONDITIONS.map((c) => (
            <button key={c} type="button" aria-pressed={draft.condition === c} onClick={() => setDraft(withCondition(result, draft, c))}
              className={`rounded-full border px-3 py-1 text-sm pointer-coarse:min-h-11 ${draft.condition === c ? "border-cherry bg-cherry text-on-cherry" : "border-line-strong bg-surface"}`}>{c}</button>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">
          {result.visibleFlaws.length ? "Flaws spotted in your photos — edit or add any it missed. Listing them up front prevents returns." : "No flaws spotted in the photos. Add any you know about."}
        </p>
        <div className="mt-2 space-y-2">
          {draft.flaws.map((f, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label={`Flaw ${i + 1}`} value={f} onChange={(e) => set("flaws", draft.flaws.map((x, j) => (j === i ? e.target.value : x)))} className={input} />
              <button type="button" onClick={() => set("flaws", draft.flaws.filter((_, j) => j !== i))} className="rounded-lg border border-line-strong px-3 text-sm" aria-label={`Remove flaw ${i + 1}`}>×</button>
            </div>
          ))}
          <button type="button" onClick={() => set("flaws", [...draft.flaws, ""])} className="text-sm font-medium text-ink-soft hover:text-cherry pointer-coarse:min-h-11">+ Add a flaw</button>
        </div>
      </Card>

      {/* Depop form fields */}
      <Card>
        <Label>Depop listing details</Label>
        <p className="mt-1 text-xs text-muted">Fill these into Depop&apos;s Sell form. Tap copy on any text field.</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <SelectField label="Department" value={draft.department} options={DEPARTMENTS} onChange={(v) => set("department", v)} />
          <TextField label="Category" value={draft.category} onChange={(v) => set("category", v)} />
          <TextField label="Subcategory" value={draft.subcategory} onChange={(v) => set("subcategory", v)} />
          <TextField label="Brand" value={draft.brand} onChange={(v) => set("brand", v)} />
          <TextField
            label="Size" value={draft.size} onChange={(v) => set("size", v)}
            warn={sizeMissing ? "Size not visible — add it from the tag" : result.sizeSource === "tag" && draft.size === result.size ? `Read “${result.sizeTagText || result.size}” off the tag — confirm before posting` : undefined}
          />
          <TextField label="Material" value={draft.material} onChange={(v) => set("material", v)} />
          <SelectField label="Age" value={draft.age} options={AGES} onChange={(v) => set("age", v)} />
          <SelectField label="Source" value={draft.source} options={SOURCES} onChange={(v) => set("source", v)} />
        </div>
        <Chips label={`Colour (up to ${MAX_COLORS})`} options={COLORS} value={draft.colors} max={MAX_COLORS} onChange={(v) => set("colors", v)} />
        <Chips label={`Style (up to ${MAX_STYLES})`} options={STYLES} value={draft.styles} max={MAX_STYLES} onChange={(v) => set("styles", v)} />
      </Card>

      {/* Shipping + profit */}
      <Card>
        <Label>Shipping & profit</Label>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <label>
            <span className="font-medium">Item weight (oz)</span>
            <input inputMode="decimal" value={draft.weightOz} onChange={(e) => set("weightOz", e.target.value)} className={`${input} mt-1`} />
          </label>
          <div>
            <span className="font-medium">Packed weight</span>
            <p className="mt-2 text-lg font-semibold">{formatWeight(shipOz)}</p>
            <p className="text-xs text-muted">Pick the smallest Depop package size that covers this.</p>
          </div>
          <label>
            <span className="font-medium">What you paid ($)</span>
            <input inputMode="decimal" placeholder="0" value={cost} onChange={(e) => set("cost", e.target.value)} className={`${input} mt-1`} />
          </label>
          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2"><input type="checkbox" checked={boosted} onChange={(e) => set("boosted", e.target.checked)} /> Boosted listing</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={sellerPaysShipping} onChange={(e) => set("sellerPaysShipping", e.target.checked)} /> I pay shipping</label>
            {sellerPaysShipping && (
              <input aria-label="Label cost" inputMode="decimal" placeholder="Label cost $" value={shippingCost} onChange={(e) => set("shippingCost", e.target.value)} className={input} />
            )}
          </div>
        </div>
        <dl className="mt-4 space-y-1 rounded-xl bg-cream p-3 text-sm">
          <Row k="Sale price" v={price} />
          <Row k={`Payment processing (${fees.processingPct}% + $${fees.processingFixed})`} v={-money.processing} />
          {boosted && <Row k={`Boost fee (${fees.boostPct}%)`} v={-money.boost} />}
          {sellerPaysShipping && <Row k="Shipping label" v={-money.shipping} />}
          <Row k="You receive" v={money.payout} bold />
          <Row k="Profit after what you paid" v={money.net} bold color={money.net >= 0 ? "text-sage" : "text-cherry"} />
        </dl>
        {/\d/.test(cost) && (
          <p className="mt-2 text-sm text-ink-soft">
            Got an offer? You break even at <strong>${breakEvenPrice(amount(cost), boosted, fees, sellerPaysShipping ? amount(shippingCost) : null).toFixed(2)}</strong>; anything above that is profit.
          </p>
        )}
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer">Fee rates (edit if Depop&apos;s have changed)</summary>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <FeeInput label="Processing %" value={fees.processingPct} onChange={(v) => setFee("processingPct", v)} />
            <FeeInput label="Processing $" value={fees.processingFixed} onChange={(v) => setFee("processingFixed", v)} />
            <FeeInput label="Boost %" value={fees.boostPct} onChange={(v) => setFee("boostPct", v)} />
            <FeeInput label="Buyer shipping $" value={fees.buyerShipping} onChange={(v) => setFee("buyerShipping", v)} />
            <FeeInput label="Sales tax %" value={fees.salesTaxPct} onChange={(v) => setFee("salesTaxPct", v)} />
          </div>
          <p className="mt-1">Processing is charged on everything the buyer pays — item, shipping and tax. Your rates are kept on this device and used on My shop too; empty a box to go back to Depop&apos;s US default.</p>
        </details>
        <div className="mt-4 rounded-xl border border-line p-3 text-sm">
          <p className="font-medium">Add to your inventory sheet</p>
          <p className="mt-0.5 text-xs text-muted">Copies a row — click the first empty cell in the SOLD? column of your sheet and paste.</p>
          <div className="mt-2 flex gap-2">
            <input value={draft.sku} onChange={(e) => set("sku", e.target.value)} placeholder="SKU" className={`${input.replace("w-full ", "")} w-20 shrink-0`} aria-label="SKU" />
            <input value={sheetName} onChange={(e) => set("sheetName", e.target.value)} className={input} aria-label="Name for your sheet" />
            <CopyButton primary label="Copy row" onCopied={() => saveCopiedSku(draft.sku)} text={sheetRow({ sku: draft.sku, name: sheetName, cost, listPrice: draft.price, date: new Date() })} />
          </div>
        </div>
      </Card>

      <p className="text-center text-xs text-muted">
        Confidence: {result.confidence} · read from {result.photoCount} photo{result.photoCount === 1 ? "" : "s"} · prices are estimates.
      </p>
    </div>
  );
}

// A clear heads-up when something didn't work the usual way.
function Notices({ items }: { items: string[] }) {
  return (
    <div role="status" className="rounded-2xl border border-honey/40 bg-honey-soft p-4 text-sm">
      <p className="font-semibold text-honey">⚠️ Heads up</p>
      <ul className={`mt-1 space-y-1 text-ink-soft ${items.length > 1 ? "list-disc pl-5" : ""}`}>
        {items.map((n) => <li key={n}>{n}</li>)}
      </ul>
    </div>
  );
}

function MySalesCard({ mine }: { mine: MySales }) {
  return (
    <div className="rounded-2xl border border-cherry/25 bg-blush p-5 card-shadow">
      <p className="text-xs font-semibold uppercase tracking-wide text-cherry">Your past sales</p>
      {mine.matches.length ? (
        <>
          <p className="mt-1 text-sm text-ink-soft">You&apos;ve sold {mine.matches.length} like this{mine.matchedMedian != null ? ` — usually for $${mine.matchedMedian}` : ""}.</p>
          <ul className="mt-3 space-y-1.5">
            {mine.matches.slice(0, 6).map((s, i) => (
              <li key={i} className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="truncate">{s.title}</p>
                  <p className="text-xs text-muted">{[s.brand, s.size && `size ${s.size}`, s.date].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="shrink-0 font-semibold">${s.price}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-1 text-sm text-ink-soft">No close matches in your sales yet.</p>
      )}
      {mine.familyMedian != null && (
        <p className="mt-3 text-xs text-muted">Across {mine.familyCount} sales of this kind of item, your typical price is ${mine.familyMedian}.</p>
      )}
    </div>
  );
}

function CompsCard({ comps }: { comps: Comps }) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? comps.listings : comps.listings.slice(0, 5);
  return (
    <Card>
      <Label>Matching Depop listings</Label>
      <div className="mt-2 flex items-baseline gap-6">
        <div><p className="text-2xl font-bold">${comps.low}–${comps.high}</p><p className="text-xs text-muted">Range</p></div>
        <div><p className="text-2xl font-bold">${comps.median}</p><p className="text-xs text-muted">Median of {comps.sampleSize}</p></div>
      </div>
      <ul className="mt-3 space-y-2">
        {visible.map((l) => (
          <li key={l.url} className="flex items-center justify-between gap-3 text-sm">
            <div className="min-w-0">
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="block truncate text-ink hover:text-cherry hover:underline">{l.title}</a>
              <p className="truncate text-xs text-muted">{l.similarity}% match · {l.brand}{l.size ? ` · size ${l.size}` : ""} · {l.reason}</p>
            </div>
            <span className="shrink-0 font-medium">${l.price}</span>
          </li>
        ))}
      </ul>
      {comps.listings.length > 5 && (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)} className="mt-3 min-h-11 w-full rounded-lg border border-line py-2 text-sm font-medium text-ink-soft hover:bg-blush">
          {showAll ? "Show fewer" : `See all ${comps.listings.length}`}
        </button>
      )}
      <p className="mt-3 text-xs text-muted">
        Live asking prices{comps.excluded ? ` · ${comps.excluded} other result${comps.excluded === 1 ? "" : "s"} left out as not comparable` : ""}. Items usually sell a little under these, so the suggestion sits below the median.
      </p>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="mt-3 block text-sm"><span className="font-medium">{label}</span><div className="mt-1">{children}</div></label>;
}
function TextField({ label, value, onChange, warn }: { label: string; value: string; onChange: (v: string) => void; warn?: string }) {
  const id = useId();
  return (
    // The Copy button stays outside the label: inside it, the label would name and press the button, not the input.
    <div className="text-sm">
      <div className="flex items-center justify-between font-medium"><label htmlFor={id} className="grow">{label}</label><CopyButton text={value} label="Copy" name={`Copy ${label.toLowerCase()}`} /></div>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={warn ? `${id}-warn` : undefined} className={`${input} mt-1 ${warn ? "border-honey" : ""}`} />
      {warn && <span id={`${id}-warn`} className="mt-1 block text-xs text-honey">{warn}</span>}
    </div>
  );
}
function SelectField({ label, value, options, onChange }: { label: string; value: string; options: readonly string[]; onChange: (v: string) => void }) {
  return (
    <label className="text-sm">
      <span className="font-medium">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${input} mt-1`}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}
function Chips({ label, options, value, max, onChange }: { label: string; options: readonly string[]; value: string[]; max: number; onChange: (v: string[]) => void }) {
  return (
    <div className="mt-4">
      <p className="text-sm font-medium">{label}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o);
          const full = !on && value.length >= max;
          return (
            <button key={o} type="button" disabled={full} aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
              className={`rounded-full border px-2.5 py-0.5 text-xs pointer-coarse:min-h-9 pointer-coarse:px-3 ${on ? "border-cherry bg-cherry text-on-cherry" : "border-line-strong bg-surface"} ${full ? "opacity-40" : ""}`}>
              {o}
            </button>
          );
        })}
      </div>
    </div>
  );
}
function CopyButton({ text, label, name, primary, onCopied }: { text: string; label: string; name?: string; primary?: boolean; onCopied?: () => void }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  return (
    <button type="button" aria-label={state ? undefined : name}
      onClick={async () => {
        const ok = await copyText(text);
        if (ok) onCopied?.();
        setState(ok ? "copied" : "failed");
        setTimeout(() => setState(null), 1400);
      }}
      className={primary
        ? "shrink-0 rounded-lg bg-cherry px-3 py-1.5 text-sm font-semibold text-on-cherry shadow-sm shadow-cherry/30 hover:bg-cherry-dark pointer-coarse:min-h-11"
        : "shrink-0 rounded px-1.5 text-xs font-normal text-muted hover:text-cherry pointer-coarse:-my-3 pointer-coarse:min-h-11 pointer-coarse:px-3"}>
      {state === "copied" ? "Copied!" : state === "failed" ? "Couldn't copy" : label}
    </button>
  );
}
function Row({ k, v, bold, color }: { k: string; v: number; bold?: boolean; color?: string }) {
  return (
    <div className={`flex justify-between ${bold ? "border-t border-line pt-1 font-semibold" : "text-ink-soft"} ${color ?? ""}`}>
      <dt>{k}</dt><dd>{v < 0 ? `−$${Math.abs(v).toFixed(2)}` : `$${v.toFixed(2)}`}</dd>
    </div>
  );
}
function FeeInput({ label, value, onChange }: { label: string; value: number; onChange: (v: number | null) => void }) {
  return (
    <label>
      {label}
      {/* Uncontrolled: a number written back on each key would eat the "." in "3.5". */}
      <input inputMode="decimal" defaultValue={value} onChange={(e) => { const n = Number(e.target.value); if (n >= 0) onChange(e.target.value.trim() ? n : null); }}
        onBlur={(e) => { e.target.value = String(value); }} className={`${input} mt-1`} />
    </label>
  );
}

