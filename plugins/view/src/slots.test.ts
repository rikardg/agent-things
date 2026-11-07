import { describe, expect, it } from "bun:test";
import { parseViewArgs, shouldOpen, slotFor } from "./slots.ts";

const options = { todoRoot: "/root/todo", sessionId: "abc", planDirs: ["/repo/docs/superpowers/plans"] };

describe("slotFor", () => {
  it("recognises this session's todo file", () => {
    expect(slotFor("/root/todo/abc.md", options)).toBe("todo");
  });
  it("ignores another session's todo file", () => {
    expect(slotFor("/root/todo/other.md", options)).toBeUndefined();
  });
  it("recognises a plan", () => {
    expect(slotFor("/repo/docs/superpowers/plans/2026-11-07-x.md", options)).toBe("plan");
  });
  it("ignores everything else", () => {
    expect(slotFor("/repo/README.md", options)).toBeUndefined();
    expect(slotFor("/repo/docs/superpowers/plans/notes.txt", options)).toBeUndefined();
  });
});

describe("shouldOpen", () => {
  it("leaves a slot closed until its file exists", () => {
    expect(shouldOpen(false)).toBe(false);
    expect(shouldOpen(true)).toBe(true);
  });
});

describe("parseViewArgs", () => {
  it("understands the three slots and close", () => {
    expect(parseViewArgs("")).toEqual({ kind: "all" });
    expect(parseViewArgs("todo")).toEqual({ kind: "slot", slot: "todo" });
    expect(parseViewArgs("plan")).toEqual({ kind: "slot", slot: "plan" });
    expect(parseViewArgs("close")).toEqual({ kind: "close" });
  });
  it("treats anything else as a path", () => {
    expect(parseViewArgs("docs/x.md")).toEqual({ kind: "file", file: "docs/x.md" });
  });
});
