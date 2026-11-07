import { describe, expect, it } from "bun:test";
import { fileWritePath, isTodoMutation, parseViewArgs, resolveViewCommand, shouldOpen, slotFor, watchRefreshes } from "./slots.ts";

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

describe("fileWritePath", () => {
  it("only follows real writes", () => {
    expect(fileWritePath({ toolName: "write", input: { path: "/p/a.md" }, isError: false })).toBe("/p/a.md");
    expect(fileWritePath({ toolName: "edit", input: { path: "/p/a.md" }, isError: false })).toBe("/p/a.md");
    expect(fileWritePath({ toolName: "read", input: { path: "/p/a.md" }, isError: false })).toBeUndefined();
    expect(fileWritePath({ toolName: "write", input: { path: "/p/a.md" }, isError: true })).toBeUndefined();
    expect(fileWritePath({ toolName: "write", input: {}, isError: false })).toBeUndefined();
  });
});

describe("isTodoMutation", () => {
  it("ignores reads, failures and listing", () => {
    expect(isTodoMutation({ toolName: "todo", input: { action: "add" }, isError: false })).toBe(true);
    expect(isTodoMutation({ toolName: "todo", input: { action: "list" }, isError: false })).toBe(false);
    expect(isTodoMutation({ toolName: "todo", input: { action: "add" }, isError: true })).toBe(false);
    expect(isTodoMutation({ toolName: "bash", input: { action: "add" }, isError: false })).toBe(false);
  });
});

describe("resolveViewCommand", () => {
  const files = { todoFile: "/root/todo/abc.md", planFile: "/repo/docs/superpowers/plans/x.md" };

  it("shows what exists and says what does not", () => {
    expect(resolveViewCommand({ kind: "slot", slot: "todo" }, { ...files, todoExists: true })).toEqual([
      { slot: "todo", file: files.todoFile },
    ]);
    expect(resolveViewCommand({ kind: "slot", slot: "todo" }, { ...files, todoExists: false })).toEqual({
      message: "no todo list yet",
    });
    expect(resolveViewCommand({ kind: "slot", slot: "plan" }, { ...files, planFile: undefined })).toEqual({
      message: "no plan yet",
    });
    expect(resolveViewCommand({ kind: "all" }, { ...files, todoExists: true })).toEqual([
      { slot: "plan", file: files.planFile },
      { slot: "todo", file: files.todoFile },
    ]);
    expect(resolveViewCommand({ kind: "all" }, { ...files, todoExists: false, planFile: undefined })).toEqual({
      message: "nothing to show yet",
    });
  });
});

describe("watchRefreshes", () => {
  const todo = "/root/todo/abc.md";

  it("opens the todo slot but never the plan slot on its own", () => {
    expect(watchRefreshes({ todoFile: todo, todoExists: true })).toEqual([{ slot: "todo", file: todo }]);
    expect(watchRefreshes({ todoFile: todo, todoExists: false })).toEqual([]);
  });

  it("only refreshes a plan that is already on screen", () => {
    expect(watchRefreshes({ todoFile: todo, todoExists: false, planLeaseFile: "/repo/docs/plans/x.md" })).toEqual([
      { slot: "plan", file: "/repo/docs/plans/x.md" },
    ]);
  });
});
