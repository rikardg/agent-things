import { describe, expect, it } from "bun:test";
import { locateBinary, STANDARD_DIRS } from "./binaries.ts";

const only = (...paths: string[]) => (candidate: string) => paths.includes(candidate);

describe("locateBinary", () => {
  it("finds a tool in a standard directory when PATH misses it", () => {
    expect(locateBinary("mdcat", [], only("/opt/homebrew/bin/mdcat"))).toBe("/opt/homebrew/bin/mdcat");
  });

  it("prefers the caller's extra directories", () => {
    expect(locateBinary("bun", ["/custom/bin"], only("/custom/bin/bun", "/opt/homebrew/bin/bun"))).toBe("/custom/bin/bun");
  });

  it("returns undefined when the tool is nowhere", () => {
    expect(locateBinary("nope", [], only())).toBeUndefined();
  });

  it("includes homebrew, the usual casualty of a trimmed PATH", () => {
    expect(STANDARD_DIRS).toContain("/opt/homebrew/bin");
  });
});
