import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  bashMayWriteViewed,
  changedFiles,
  claudePaths,
  findTodoFile,
  isTodoFile,
  todoCandidates,
  leasesFrom,
  leasesTo,
  orderTargets,
  parseState,
  snapshotMtimes,
  writtenFile,
} from "./claude.ts";

describe("claudePaths", () => {
  it("keeps the TODO list where the todo skill does", () => {
    const paths = claudePaths("/h", "/repo", "abc");
    expect(paths.todoRoot).toBe("/h/.claude/todo");
    expect(paths.planDirs).toEqual([
      "/h/.claude/plans",
      "/repo/docs/superpowers/plans",
    ]);
    expect(paths.stateFile).toBe("/h/.claude/view/abc.json");
  });
});

describe("writtenFile", () => {
  it("reads file_path from Write, Edit and MultiEdit", () => {
    for (const tool_name of ["Write", "Edit", "MultiEdit"]) {
      expect(
        writtenFile({ tool_name, tool_input: { file_path: "/a.md" } }),
      ).toBe("/a.md");
    }
  });

  it("ignores other tools and missing paths", () => {
    expect(
      writtenFile({ tool_name: "Read", tool_input: { file_path: "/a.md" } }),
    ).toBeUndefined();
    expect(writtenFile({ tool_name: "Write", tool_input: {} })).toBeUndefined();
  });
});

describe("bashMayWriteViewed", () => {
  it("spots commands naming a plans or todo folder", () => {
    expect(
      bashMayWriteViewed({
        tool_name: "Bash",
        tool_input: { command: "cat > ~/.claude/todo/x.md <<EOF" },
      }),
    ).toBe(true);
    expect(
      bashMayWriteViewed({
        tool_name: "Bash",
        tool_input: { command: "sed -i '' s/a/b/ docs/superpowers/plans/p.md" },
      }),
    ).toBe(true);
  });

  it("leaves everything else alone", () => {
    expect(
      bashMayWriteViewed({ tool_name: "Bash", tool_input: { command: "ls" } }),
    ).toBe(false);
    expect(
      bashMayWriteViewed({
        tool_name: "Write",
        tool_input: { command: "plans/" },
      }),
    ).toBe(false);
  });
});

describe("snapshots", () => {
  it("records the TODO list and plans, and reports what changed", () => {
    const dir = mkdtempSync(join(tmpdir(), "view-"));
    const todo = join(dir, "todo.md");
    const plan = join(dir, "plan.md");
    writeFileSync(plan, "x");
    writeFileSync(join(dir, "notes.txt"), "x");
    utimesSync(plan, 1000, 1000);

    const before = snapshotMtimes([todo], [dir, join(dir, "missing")]);
    expect(Object.keys(before)).toEqual([plan]);

    writeFileSync(todo, "x");
    utimesSync(plan, 2000, 2000);
    const after = snapshotMtimes([todo], [dir]);
    expect(changedFiles(before, after).sort()).toEqual([plan, todo].sort());
    expect(changedFiles(after, after)).toEqual([]);
  });
});

describe("orderTargets", () => {
  it("puts plans before the TODO list", () => {
    const ordered = orderTargets([
      { slot: "todo", file: "t" },
      { slot: "plan", file: "p" },
    ]);
    expect(ordered.map((target) => target.slot)).toEqual(["plan", "todo"]);
  });
});

describe("state", () => {
  it("starts empty on a missing or broken file", () => {
    expect(parseState(undefined)).toEqual({ leases: {}, bash: {} });
    expect(parseState("{nope")).toEqual({ leases: {}, bash: {} });
  });

  it("round-trips leases", () => {
    const lease = {
      host: { kind: "tmux" as const, pane: "%1" },
      id: "%2",
      file: "/t.md",
    };
    const state = parseState(
      JSON.stringify({ leases: { todo: lease }, bash: {}, warned: true }),
    );
    expect(state.warned).toBe(true);
    const map = leasesFrom(state);
    expect(map.get("todo")).toEqual(lease);
    expect(leasesTo(map)).toEqual({ todo: lease });
  });
});

describe("TODO list in either folder", () => {
  const paths = claudePaths("/h", "/repo", "sid");

  it("recognises the todo plugin's folder and any project folder", () => {
    expect(isTodoFile("/h/.claude/todo/sid.md", paths, "sid")).toBe(true);
    expect(isTodoFile("/h/.claude/projects/-a-b/todo/sid.md", paths, "sid")).toBe(true);
  });

  it("ignores other sessions and other shapes", () => {
    expect(isTodoFile("/h/.claude/todo/other.md", paths, "sid")).toBe(false);
    expect(isTodoFile("/h/.claude/projects/-a-b/todo/other.md", paths, "sid")).toBe(false);
    expect(isTodoFile("/h/.claude/projects/-a-b/notes/sid.md", paths, "sid")).toBe(false);
    expect(isTodoFile("/h/.claude/projects/x/y/todo/sid.md", paths, "sid")).toBe(false);
  });

  it("finds the list where it was most recently written", () => {
    const home = mkdtempSync(join(tmpdir(), "view-home-"));
    const p = claudePaths(home, "/repo", "sid");
    const def = join(home, ".claude", "todo", "sid.md");
    expect(findTodoFile(p, "sid")).toBe(def);

    const project = join(home, ".claude", "projects", "-a", "todo");
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, "sid.md"), "x");
    expect(todoCandidates(p, "sid")).toEqual([def, join(project, "sid.md")]);
    expect(findTodoFile(p, "sid")).toBe(join(project, "sid.md"));

    mkdirSync(dirname(def), { recursive: true });
    writeFileSync(def, "x");
    utimesSync(join(project, "sid.md"), 1000, 1000);
    expect(findTodoFile(p, "sid")).toBe(def);
  });
});
