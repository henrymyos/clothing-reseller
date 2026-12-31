@AGENTS.md

## Threat model

- **Who can reach it:** anyone; it's a public URL with no login and no database. One seller is the real user.
- **Protect first:** the AI and Exa credits (`/api/analyze`, `/api/health`) and the server's keys. Every route that calls a paid or metered service, or fetches for the caller, needs the `rateLimited` check, input caps and a timeout; keys never reach the browser or the logs.
- **Protect next:** the seller's inventory and sales. They live in localStorage; sales go to `/api/analyze` only to price an item and are never stored or logged. Losing or overwriting them is the worst bug for the seller.
- **Untrusted input:** photos, notes, imported CSV and Sheet cells, Depop/Exa results and model output. `/api/sheet` may only fetch docs.google.com spreadsheet links, never a URL the caller picks.
- **Accepted, don't flag:** no accounts, a per-instance (approximate) rate limit, and someone with the seller's unlocked device seeing the shop.
