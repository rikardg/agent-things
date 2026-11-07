import { describe, expect, it } from "bun:test";
import { PLACEHOLDER, pickRenderer, renderCommand } from "./render.ts";

describe("pickRenderer", () => {
  it("prefers mdcat, falls back to glow, then raw", () => {
    expect(pickRenderer(() => true)).toBe("mdcat");
    expect(pickRenderer((name) => name === "glow")).toBe("glow");
    expect(pickRenderer(() => false)).toBe("raw");
  });
});

describe("renderCommand", () => {
  it("passes the column width to whichever renderer is chosen", () => {
    expect(renderCommand("mdcat", "/tmp/a.md", 80)).toEqual(["mdcat", "--columns", "80", "/tmp/a.md"]);
    expect(renderCommand("glow", "/tmp/a.md", 80)).toEqual(["glow", "-s", "dark", "-w", "80", "/tmp/a.md"]);
    expect(renderCommand("raw", "/tmp/a.md", 80)).toEqual(["cat", "/tmp/a.md"]);
  });
});

describe("PLACEHOLDER", () => {
  it("says what is missing", () => {
    expect(PLACEHOLDER).toContain("TODO");
  });
});
