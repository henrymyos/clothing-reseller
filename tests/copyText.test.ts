import { afterEach, expect, test, vi } from "vitest";
import { copyText } from "@/lib/copyText";

function page(clipboardWorks: boolean, execWorks: boolean) {
  const el = { style: {}, select: vi.fn(), setSelectionRange: vi.fn(), remove: vi.fn(), value: "" };
  vi.stubGlobal("navigator", { clipboard: { writeText: () => (clipboardWorks ? Promise.resolve() : Promise.reject(new Error("blocked"))) } });
  vi.stubGlobal("document", { activeElement: null, createElement: () => el, body: { append: vi.fn() }, execCommand: () => execWorks });
  return el;
}
afterEach(() => vi.unstubAllGlobals());

test("a blocked clipboard falls back to select-and-copy, and says so when that fails too", async () => {
  page(true, false);
  expect(await copyText("a")).toBe(true);
  const el = page(false, true);
  expect(await copyText("FALSE\t12\tGap tee")).toBe(true);
  expect(el.value).toBe("FALSE\t12\tGap tee");
  expect(el.remove).toHaveBeenCalled();
  page(false, false);
  expect(await copyText("a")).toBe(false);
});
