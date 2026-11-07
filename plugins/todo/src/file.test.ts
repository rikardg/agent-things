import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addItem, parse, render } from "./store.ts";
import { readBoard, todoPath, writeBoard } from "./file.ts";

describe("todoPath", () => {
  it("uses PI_TODO_DIR when set", () => {
    expect(todoPath("abc", { PI_TODO_DIR: "/x" })).toBe("/x/abc.md");
  });
  it("defaults under the agent dir", () => {
    expect(todoPath("abc", {})).toEndWith("/.pi/agent/todo/abc.md");
  });
  it("keeps sessions apart", () => {
    expect(todoPath("one", {})).not.toBe(todoPath("two", {}));
  });
});

describe("read and write", () => {
  it("returns an empty board for a missing file and round-trips", () => {
    const dir = mkdtempSync(join(tmpdir(), "todo-"));
    const path = join(dir, "s.md");
    expect(readBoard(path)).toEqual({ sections: [], archived: [] });
    writeBoard(path, addItem(parse(""), "One"));
    expect(readBoard(path).sections[0].items[0].text).toBe("One");
    expect(readFileSync(path, "utf8")).toBe(render(readBoard(path)));
  });
});
