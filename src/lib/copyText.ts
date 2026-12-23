/** Copies text; false when the browser refuses. In-app browsers, older iOS and http pages
 *  block the clipboard API, so those get the old select-and-copy way first. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* blocked: fall through */ }
  const before = document.activeElement as HTMLElement | null;
  const el = document.createElement("textarea"); // a textarea keeps a sheet row's tabs
  el.value = text;
  el.readOnly = true; // no keyboard popping up on a phone
  el.style.cssText = "position:fixed;top:0;opacity:0;font-size:16px";
  document.body.append(el);
  el.select();
  el.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not supported */ }
  el.remove();
  before?.focus();
  return ok;
}
