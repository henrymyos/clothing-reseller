import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// Patch bumps can pull in deps that need a newer Node (ai 7.1.10 -> @vercel/oidc 6 needs >= 22).
// Vercel deploys with package.json engines.node, so it must stay at or above every locked package's floor.
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));

// Lowest Node major a range accepts: the smallest leading number across its "||" alternatives.
// shortcut: ignores upper bounds like "<22"; switch to semver if a dep ever caps Node below ours.
const floorMajor = (range: string) =>
  Math.min(...range.split("||").map((alt) => Number(alt.match(/\d+/)?.[0] ?? 0)));

describe("Node version", () => {
  it("declares engines.node", () => {
    expect(pkg.engines?.node).toMatch(/^\d+\.x$/);
  });

  it("meets every locked package's minimum Node version", () => {
    const ours = floorMajor(pkg.engines.node);
    const tooNew = Object.entries(lock.packages as Record<string, { engines?: { node?: string } }>)
      .filter(([name, p]) => name && typeof p.engines?.node === "string" && floorMajor(p.engines.node) > ours)
      .map(([name, p]) => `${name} needs node ${p.engines!.node}`);
    expect(tooNew).toEqual([]);
  });

  it("matches the @types/node major the code is typed against", () => {
    expect(floorMajor(pkg.devDependencies["@types/node"])).toBe(floorMajor(pkg.engines.node));
  });
});
