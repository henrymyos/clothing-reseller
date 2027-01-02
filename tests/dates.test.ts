import { expect, it } from "vitest";
import { parseDate } from "@/lib/sales";

it("reads a date however the sheet displays it, and blanks what isn't one", () => {
  for (const d of ["7/18/2026", "7/18/26", "7-18-2026", "2026-07-18", "2026/7/18", "18-Jul-26", "2026-07-18T10:00", "Jul 18, 2026", "July 18 2026", "18 Jul 2026", "18-Jul-2026", "Sat, 18 July 2026", "Saturday, July 18, 2026"]) expect(parseDate(d), d).toBe("2026-07-18");
  for (const d of ["", "7/18", "Jul 2026", "Foo 18, 2026", "2/30/2026", "7/18/202", "18-Foo-26", "18/7/2026", "Feb 30, 2026", "listed 18", "18 Jul 18 2026"]) expect(parseDate(d), d).toBe("");
  expect(parseDate("Sept. 5, 2026")).toBe("2026-09-05");
  expect(parseDate("May 5, 2026")).toBe("2026-05-05");
});
