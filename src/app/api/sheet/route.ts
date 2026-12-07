import { NextRequest, NextResponse } from "next/server";
import { sheetExportUrl } from "@/lib/sheets";
import { clientIp, rateLimited } from "@/lib/rateLimit";

// Reads a Google Sheet the seller has shared "Anyone with the link can view", as
// CSV, so her inventory page can refresh from the sheet she already keeps. Only
// Google Sheets links are accepted — this never fetches arbitrary URLs.
const MAX_BYTES = 2_000_000;

export async function GET(req: NextRequest) {
  // Each call makes the server fetch up to 2 MB from Google, so a script can't use
  // this as a free proxy; a seller refreshing by hand never gets near 60 an hour.
  if (rateLimited(`sheet:${clientIp(req.headers)}`, 60, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many sheet refreshes. Try again in a few minutes." }, { status: 429, headers: { "cache-control": "no-store" } });
  }
  const exportUrl = sheetExportUrl(req.nextUrl.searchParams.get("url") ?? "");
  if (!exportUrl) return NextResponse.json({ error: "That isn't a Google Sheets link." }, { status: 400 });
  try {
    const res = await fetch(exportUrl, { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const type = res.headers.get("content-type") ?? "";
    // A private sheet redirects to Google's sign-in page (HTML) instead of CSV.
    if (!res.ok || !type.includes("text/csv")) {
      return NextResponse.json(
        { error: "Couldn't read that sheet. In Google Sheets choose Share → General access → “Anyone with the link” (Viewer), or import a downloaded CSV instead." },
        { status: 403 },
      );
    }
    const text = await readCapped(res, MAX_BYTES);
    if (text === null) return NextResponse.json({ error: "That sheet is too large to import." }, { status: 413 });
    return new NextResponse(text, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Google Sheets didn't respond — try again." }, { status: 502 });
  }
}

// Stops reading once the body passes max bytes, so a huge public sheet never sits
// whole in the function's memory; null means it was too large.
async function readCapped(res: Response, max: number): Promise<string | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) { await res.body?.cancel(); return null; }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
