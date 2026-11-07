import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findJjRoot } from "./guard.ts";

const mkRepo = (withJj: boolean) => {
  const root = mkdtempSync(join(tmpdir(), "jjguard-"));
  if (withJj) mkdirSync(join(root, ".jj"));
  return root;
};

describe("findJjRoot", () => {
  it("finds .jj at the root itself", () => {
    const root = mkRepo(true);
    expect(findJjRoot(root)).toBe(root);
  });

  it("finds .jj in an ancestor", () => {
    const root = mkRepo(true);
    const deep = join(root, "a", "b");
    mkdirSync(deep, { recursive: true });
    expect(findJjRoot(deep)).toBe(root);
  });

  it("returns null for a plain git repo", () => {
    const root = mkRepo(false);
    mkdirSync(join(root, ".git"));
    expect(findJjRoot(root)).toBeNull();
  });
});
