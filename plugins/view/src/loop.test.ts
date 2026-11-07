import { describe, expect, it } from "bun:test";
import { POLL_MS, shouldRepaint } from "./loop.ts";

describe("shouldRepaint", () => {
  it("repaints when the file appears, changes or disappears", () => {
    expect(shouldRepaint(undefined, 1000)).toBe(true);
    expect(shouldRepaint(1000, 1001)).toBe(true);
    expect(shouldRepaint(1000, undefined)).toBe(true);
  });
  it("stays idle when nothing changed", () => {
    expect(shouldRepaint(1000, 1000)).toBe(false);
    expect(shouldRepaint(undefined, undefined)).toBe(false);
  });
  it("polls fast enough to feel live", () => {
    expect(POLL_MS).toBeLessThanOrEqual(500);
  });
});
