import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text tokens in globals.css keep WCAG AA (4.5:1) on every background they sit on, in both themes.
const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const dark = css.indexOf("prefers-color-scheme: dark");
const tokens = (block: string) =>
  Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
const themes = { light: tokens(css.slice(0, dark)), dark: tokens(css.slice(dark, css.indexOf("@theme"))) };

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const pairs: [string, string[]][] = [
  ["ink-soft", ["surface", "cream", "blush"]],
  ["muted", ["surface", "cream", "blush"]],
  ["sage", ["surface", "cream", "sage-soft"]],
  ["honey", ["surface", "cream", "honey-soft"]],
];

describe("theme text contrast", () => {
  it("contrast matches WCAG reference values", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
  for (const [name, t] of Object.entries(themes)) {
    it(`${name} theme text tokens reach 4.5:1`, () => {
      for (const [fg, bgs] of pairs) {
        for (const bg of bgs) {
          expect(t[fg] && t[bg], `${name} --${fg}/--${bg} defined`).toBeTruthy();
          expect(contrast(t[fg], t[bg]), `${name} --${fg} on --${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
});
