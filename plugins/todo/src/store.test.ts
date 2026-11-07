import { describe, expect, it } from "bun:test";
import { addItem, nextId, parse, renumber, render, setStatus } from "./store.ts";

const FIXTURE = `# TODO

**D · Development**

| ID | Item | Status | |
|---|---|---|---|
| D1 | ~~Add unread dot~~ | done | ✅ |
| D2 | Handle empty dialog list | active | |

**T · Tests**

| ID | Item | Status | |
|---|---|---|---|
| T1 | Snapshot test | todo | |

## Done (archived at renumber)

| Old ID | Item | Status | |
|---|---|---|---|
| A1 | ~~Old thing~~ | done | ✅ |
`;

describe("parse", () => {
  it("reads sections, items and marks", () => {
    const board = parse(FIXTURE);
    expect(board.sections.map((s) => s.prefix)).toEqual(["D", "T"]);
    expect(board.sections[0].name).toBe("Development");
    expect(board.sections[0].items[0]).toEqual({ id: "D1", text: "Add unread dot", status: "done" });
    expect(board.sections[0].items[1].status).toBe("active");
    expect(board.archived.map((i) => i.id)).toEqual(["A1"]);
  });

  it("parses a plain single table", () => {
    const board = parse("# TODO\n\n| ID | Item | Status | |\n|---|---|---|---|\n| A | Wish list | todo | |\n");
    expect(board.sections).toEqual([{ prefix: "", items: [{ id: "A", text: "Wish list", status: "todo" }] }]);
  });

  it("returns an empty board for empty input", () => {
    expect(parse("")).toEqual({ sections: [], archived: [] });
  });

  it("tolerates a sloppy hand-edited row", () => {
    const board = parse("| ID | Item | Status | |\n|---|---|---|---|\n| A | Wish list | todo\n\n\n");
    expect(board.sections[0].items).toEqual([{ id: "A", text: "Wish list", status: "todo" }]);
  });
});

describe("render", () => {
  it("round-trips a fixture", () => {
    expect(render(parse(FIXTURE))).toBe(FIXTURE);
  });

  it("marks and strikes done and dropped, and nothing else", () => {
    const board = parse(
      "| ID | Item | Status | |\n|---|---|---|---|\n| A | One | done | |\n| B | Two | dropped | |\n| C | Three | later | |\n",
    );
    const out = render(board);
    expect(out).toContain("| A | ~~One~~ | done | ✅ |");
    expect(out).toContain("| B | ~~Two~~ | dropped | ☁️ |");
    expect(out).toContain("| C | Three | later | |");
  });

  it("always starts with a TODO heading", () => {
    expect(render({ sections: [], archived: [] })).toBe("# TODO\n");
  });
});

describe("addItem", () => {
  it("allocates the next free plain letter", () => {
    const board = addItem(parse(""), "First");
    expect(board.sections[0].items[0].id).toBe("A");
    const second = addItem(board, "Second");
    expect(second.sections[0].items.map((i) => i.id)).toEqual(["A", "B"]);
  });

  it("does not reuse an id after a drop", () => {
    const board = setStatus(addItem(addItem(parse(""), "One"), "Two"), "A", "dropped");
    expect(addItem(board, "Three").sections[0].items.map((i) => i.id)).toEqual(["A", "B", "C"]);
  });

  it("creates and uses a category", () => {
    const board = addItem(addItem(parse(""), "Alpha", "D"), "Beta", "D");
    expect(board.sections[0]).toMatchObject({ prefix: "D", name: "D" });
    expect(board.sections[0].items.map((i) => i.id)).toEqual(["D1", "D2"]);
  });
});

describe("nextId", () => {
  it("rolls over past Z", () => {
    const board = {
      sections: [
        {
          prefix: "",
          items: Array.from({ length: 26 }, (_, i) => ({ id: String.fromCharCode(65 + i), text: "x", status: "todo" as const })),
        },
      ],
      archived: [],
    };
    expect(nextId(board, "")).toBe("AA");
  });
});

describe("setStatus", () => {
  it("marks done and back", () => {
    const board = setStatus(addItem(parse(""), "One"), "A", "done");
    expect(board.sections[0].items[0].status).toBe("done");
    expect(setStatus(board, "A", "todo").sections[0].items[0].status).toBe("todo");
  });
  it("rejects an unknown id", () => {
    expect(() => setStatus(parse(""), "Z9", "done")).toThrow();
  });
  it("rejects an unknown status", () => {
    expect(() => setStatus(addItem(parse(""), "One"), "A", "finished" as never)).toThrow();
  });
});

describe("renumber", () => {
  it("archives settled items and renumbers the rest", () => {
    let board = parse("");
    board = addItem(addItem(addItem(board, "One"), "Two"), "Three");
    board = setStatus(board, "A", "done");
    board = setStatus(board, "B", "dropped");
    const { board: out, mapping } = renumber(board);
    expect(out.archived.map((i) => i.id)).toEqual(["A", "B"]);
    expect(out.sections[0].items.map((i) => i.id)).toEqual(["A"]);
    expect(out.sections[0].items[0].text).toBe("Three");
    expect(mapping).toEqual(["C → A"]);
  });

  it("leaves an all-open board alone", () => {
    const board = addItem(addItem(parse(""), "One"), "Two");
    expect(renumber(board).mapping).toEqual([]);
  });
});

describe("review fixes: statuses and hand edits", () => {
  it("keeps blocked with its reason", () => {
    const board = parse("| ID | Item | Status | |\n|---|---|---|---|\n| A | Wire API | blocked: needs D1 | |\n");
    expect(board.sections[0].items[0].status).toBe("blocked: needs D1");
    expect(render(board)).toContain("| A | Wire API | blocked: needs D1 | |");
  });

  it("does not crash on a stray pipe line and ignores alignment rows", () => {
    const board = parse("| ID | Item | Status | |\n| :--- | :--- | :--- | :--- |\n| A | One | todo | |\n| stray\n");
    expect(board.sections[0].items.map((i) => i.id)).toEqual(["A"]);
  });

  it("does not reuse a letter after a hand deletion", () => {
    const board = parse("| ID | Item | Status | |\n|---|---|---|---|\n| B | Two | todo | |\n");
    expect(addItem(board, "Three").sections[0].items.map((i) => i.id)).toEqual(["B", "C"]);
  });

  it("recognises the Other heading", () => {
    const board = parse("**Other**\n\n| ID | Item | Status | |\n|---|---|---|---|\n| A | One | todo | |\n");
    expect(board.sections[0]).toMatchObject({ prefix: "" });
    expect(board.sections[0].items).toHaveLength(1);
  });

  it("renders Other when plain and named sections coexist", () => {
    let board = addItem(parse(""), "Plain");
    board = addItem(board, "Cat", "D");
    expect(render(board)).toContain("**Other**");
  });

  it("drops empty sections on renumber", () => {
    const board = setStatus(addItem(parse(""), "One", "D"), "D1", "done");
    expect(renumber(board).board.sections).toHaveLength(0);
  });
});
