# SnapList

Snap a clothing item → get a **ready-to-post Depop listing**: description with hashtags,
measurements, condition and flaws, every field Depop's Sell form asks for, a price grounded
on matching Depop listings, packed weight, and your take-home profit after fees.

Built with Next.js (App Router) + the Vercel AI SDK, with a vision model called directly on
Google's Gemini API (free key) or through the Vercel AI Gateway, and Depop search via
[Exa](https://exa.ai).

## Setup

```bash
vercel env pull .env.local   # AI Gateway (OIDC) + EXA_API_KEY (+ GOOGLE_GENERATIVE_AI_API_KEY if set in Vercel)
npm install
npm run dev                  # http://localhost:3000
npm test                     # unit tests (vitest)
```

## How it works

1. **Photos** (`src/app/page.tsx`): up to 6 — front, back, brand/size tag, care tag, flaws.
   Resized in the browser before upload. iPhone HEIC photos that the browser can't draw (anything
   but Safari) are converted to JPEG first with `heic-to` (`src/lib/heic.ts`), loaded only when needed.
2. **Analysis** (`src/app/api/analyze/route.ts`, `src/lib/schema.ts`): one vision call reads
   every photo and fills in Depop's fields (department, category, size, condition, colours,
   styles, age, source, material), visible flaws, weight, and search queries. A size "from
   the tag" must quote the text read off it, otherwise it's reported as not visible.
3. **Comps** (`src/lib/comps.ts`): up to three Depop searches, then each result is read from
   the structured line Depop puts on product pages (`# Brand Men's Colour Type $price Size X
   Condition`) — no AI. Fixed rules decide what counts: same garment family; same brand for
   real brands; shared design (or same blank maker) for blanks; kids only vs kids; UK £
   listings skipped; price outliers trimmed.
4. **Her sales** (`src/lib/sales.ts`): the seller imports her own Depop sales export (CSV); a later export replaces the dates it covers and keeps the rest, undated sales included;
   it's parsed in the browser, only item/brand/category/size/price/date are kept (buyer details
   are dropped), stored in localStorage, and sent with each analysis. Her sold items like this one
   are matched with the same rules and are the strongest price signal.
5. **Price**: one more call prices the item off her sales and the matched listings. These are live asking
   prices (Depop doesn't expose sold prices publicly), so the suggestion is anchored on her own
   matched sales when she has 2+, otherwise capped just above the closest Depop matches' median.
6. **Listing** (`src/lib/depop.ts`): everything is editable; the Depop description is written in
   her own format — a keyword-rich first line (colour + style words buyers search + item, topped
   up by `enrichHeadline`, then every other fitting word-bank word past the 5 hashtags inserted after its style words by `insertKeywords`), `size …`, any flaws "(pictured)", optional measurements and 5 hashtags
   chosen from her word bank (`HASHTAG_BANK`; `pickHashtags` guarantees 5, no SKU in the text) — rebuilt live and copied in one tap. Brand, condition and material go in
   Depop's own fields, not the description. Shipping weight and fee/profit math use editable Depop US defaults
   (processing 3.3% + $0.45 on item + shipping + tax, 12% boost fee — checked against real payouts); rates she changes stay on the device
   (`readFees`) and My shop's estimates use them too.
   With a cost typed in, the profit card also gives the break-even price for judging offers.
   "Copy row" puts the new item on the clipboard in her inventory sheet's column order.

## My shop (`/shop`)

Paste her inventory sheet from Google Sheets, link it (if shared "anyone with the link"; read
via `/api/sheet`, Google Sheets URLs only), or upload a CSV. Parsed and stored in the browser
(`src/lib/inventory.ts`, `src/lib/inventoryStore.ts`). It works out profit, return on cost and
days-to-sell per item, totals, fees (and how much boosting costs), monthly results, results by
kind of item and by sourcing trip, best/worst items, markdown suggestions for stale stock
(never below break-even), sheet problems (duplicate SKUs etc.), and a full CSV export. Sold items
from the sheet also price new listings when no Depop sales export is loaded.

The app has two tabs (`src/components/AppNav.tsx`): **List an item** (photos → listing + price)
and **My shop** — recommendations for future buying and listing (`src/lib/recommend.ts`: what to
buy more of and the most to pay, what to skip, sizes/brands that sell, pricing for offers,
boosting, restock timing, markdowns), her past orders from the sheet and the Depop export, her
stock, and the data imports. `/inventory` redirects to `/shop`.

## Models

`src/lib/model.ts` builds the chain of models to try, in order:

1. **Direct Gemini**, only when `GOOGLE_GENERATIVE_AI_API_KEY` is set: Gemini 3.5 Flash Lite,
   then Gemini 3.8 Flash, called on Google's Gemini API with a free Google AI Studio key
   (`@ai-sdk/google`). Both are vision models on Google's free tier.
2. **The Vercel AI Gateway** (uses the gateway's credit): Claude Haiku, then the gateway's
   free-tier fallbacks Gemini 2.5 Flash Lite → GPT-5 nano → Gemini 3.1 Flash Lite.

Without the Google key the app runs exactly as before (gateway only). With it, the gateway is
the backup. Refused models are remembered for 15 minutes (a used-up Google daily quota counts
as refused), rate limits get one quick retry and then the next model, any other failure
(retired model, outage, bad key) also falls through, and every call has a time limit so a
stuck request can't exceed the 60s function limit. Model ids in logs and notices are tagged
`google-direct/…` for direct Gemini so they don't get mixed up with the gateway's `google/…`.

Gemini's structured output isn't told array lengths (the Google provider drops `maxItems`),
so `trimAnalysisArrays` in `src/lib/schema.ts` trims an over-long list (say, four styles)
instead of failing the call.

### Turning on the free Google key (direct Gemini)

1. Go to https://aistudio.google.com/apikey, signed in with your Google account or your
   sister's, and click **Create API key**. Copy it. (Whoever's account it is owns the quota.)
2. In Vercel: the SnapList project → **Settings → Environment Variables** → add
   `GOOGLE_GENERATIVE_AI_API_KEY` with the key as the value, for **Production** (and
   **Preview** if you use preview deployments). Mark it Sensitive.
3. Locally: add the line `GOOGLE_GENERATIVE_AI_API_KEY=<the key>` to `.env.local` (it's
   gitignored), or run `vercel env pull .env.local` after step 2.
4. **Redeploy** (Deployments → latest production → Redeploy). A new environment variable only
   reaches deployments made after it was added.
5. Check https://<your SnapList domain>/api/health: `checks.ai.route` should say
   `"google-direct"` and `checks.ai.detail` should start with `google-direct/gemini-3.5-flash-lite`.

**Free tier limits.** Google's free tier has per-minute and per-day request limits for each
model, counted per Google Cloud project (not per key), and the daily count resets at midnight
Pacific time. Google no longer prints the numbers in its docs; your project's exact limits and
usage are on AI Studio's rate-limit page (https://aistudio.google.com/rate-limit). Each listing
uses about two requests (reading the photos, then the price check). When Flash Lite's limit is
hit SnapList moves to Flash, then to the gateway; if everything is used up she sees a message
saying the free Google requests reset overnight.

**Privacy on the free tier.** Google's pricing page says that on the free tier, what you send
(prompts and photos) **may be used by Google to improve its products**; on the paid tier it
isn't. For SnapList that means the clothing photos, her notes on the item, and her matching past
sales (item titles and prices, no buyer details) that go into the price check. That's likely
fine for clothing photos, but it's your call. Turning on billing for the Google project switches
it to the paid tier (no training use, but it costs money per request).

## Styled photos (free)

Under the description, a **Styled photos (free)** card gives two ready-to-paste prompts,
**On a model** (neck down, face out of frame) and **Flat-lay outfit** (overhead, neutral surface,
2–4 plain unbranded pieces that never cover the item; style chip Streetwear / Vintage / Casual /
Dressy, default Casual). They're filled from the listing (type, brand, colours, material, size,
details, style) and follow her edits; if the analysis failed, they're built from her notes.
Every prompt tells the AI to use the attached photo as the reference, keep the exact garment
(colour, print, logo, text, shape), show no face and output 2:3 portrait for Pinterest. Kids'
items get no on-model prompt.

She taps **Copy prompt** (falls back to selecting the text if the clipboard is blocked), opens
the Gemini app (or ChatGPT), attaches her front photo, pastes and saves the result. The free
Gemini app allows roughly 20 images a day. SnapList makes **no image calls**, costs nothing and
stores nothing for this; the templates are in `src/lib/stylePrompts.ts` (tests in
`tests/stylePrompts.test.ts`). Automatic generation in the app (Nova's full spec,
`~/Documents/Ideas/specs/snaplist-ai-images.md`) needs a paid Google key and isn't built.

## Staying up

- `/api/health` checks the AI models, Exa's Depop search and Depop's listing format. Only the AI
  is core: if it fails the endpoint answers 503 with details. If only the Depop search or parsing
  fails (e.g. Exa out of credits) listings still work, so it answers 200 with `ok: true` and
  `degraded: ["exa"]` (or `["depop"]`) and no alert (`src/lib/health.ts`). The project-hub uptime
  workflow checks it hourly (healthy answers cached 12h on the CDN, degraded ones 1h) and opens a
  GitHub issue on a 503.
- `/api/analyze` is limited to 60 items per IP per hour so a bot can't drain the free credits.
- Nothing degrades silently (`src/lib/notices.ts`): a "Heads up" box on the listing says when a
  backup AI model wrote it, when Depop's pages couldn't be read (and what the price fell back to),
  or when the AI price check was skipped. A Depop search that's down (out of credits, broken key)
  is a small "Depop price comps unavailable" note on the price card instead; whole-analysis failures
  explain themselves (out of credits, busy, not responding). If the browser wipes her saved
  sheet/sales, both pages say so — `/api/remember` keeps a server-set cookie recording that
  data was loaded (never the data), which Safari's 7-day cleanup doesn't touch.
- On iPhone, Safari clears site data after 7 days without a visit; My shop asks her to add
  SnapList to the Home Screen (manifest in `src/app/manifest.ts`), which keeps it.
