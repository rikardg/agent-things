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
  it("paints the file through the renderer, into the terminal itself", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pane-"));
    const file = join(dir, "todo.md");
    writeFileSync(file, "# TODO\n\n| ID | Item | Status | |\n|---|---|---|---|\n| A | One | todo | |\n");
    const painted: [string, number][] = [];
    await runPane({ file, once: true, columns: 60, paint: (f, c) => painted.push([f, c]), write: () => {}, sleep: async () => {} });
    expect(painted).toEqual([[file, 60]]);
  });

  it("says so when the file is missing, without painting", async () => {
    const out: string[] = [];
    const painted: string[] = [];
    await runPane({
      file: "/tmp/definitely-not-here.md",
      once: true,
      columns: 60,
      paint: (f) => painted.push(f),
      write: (text) => out.push(text),
      sleep: async () => {},
    });
    expect(painted).toEqual([]);
    expect(out.join("")).toContain("no TODO list yet");
  });
});
