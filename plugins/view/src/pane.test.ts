import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePaneArgs, runPane } from "./pane.ts";

describe("parsePaneArgs", () => {
  it("reads the file and the once flag", () => {
    expect(parsePaneArgs(["--file", "/tmp/a.md"])).toEqual({ file: "/tmp/a.md", once: false });
    expect(parsePaneArgs(["--once", "--file", "/tmp/a.md"])).toEqual({ file: "/tmp/a.md", once: true });
  });
  it("refuses to guess", () => {
    expect(() => parsePaneArgs([])).toThrow();
    expect(() => parsePaneArgs(["--file", "/tmp/a.md", "--nope"])).toThrow();
  });
});

describe("runPane once", () => {
  it("prints the file through the renderer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pane-"));
    const file = join(dir, "todo.md");
    writeFileSync(file, "# TODO\n\n| ID | Item | Status | |\n|---|---|---|---|\n| A | One | todo | |\n");
    const out: string[] = [];
    await runPane({ file, once: true, columns: 60, write: (text) => out.push(text), sleep: async () => {} });
    expect(out.join("")).toContain("One");
  });

  it("says so when the file is missing", async () => {
    const out: string[] = [];
    await runPane({ file: "/tmp/definitely-not-here.md", once: true, columns: 60, write: (text) => out.push(text), sleep: async () => {} });
    expect(out.join("")).toContain("no TODO list yet");
  });
});
