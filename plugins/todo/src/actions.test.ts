import { describe, expect, it } from "bun:test";
import { applyAction } from "./actions.ts";
import { parse } from "./store.ts";

describe("applyAction", () => {
  it("adds several items at once", () => {
    const { board, text } = applyAction(parse(""), { action: "add", items: ["One", "Two"] });
    expect(board.sections[0].items).toHaveLength(2);
    expect(text).toContain("| B | Two | todo | |");
  });

  it("requires items for add", () => {
    expect(() => applyAction(parse(""), { action: "add" })).toThrow();
  });

  it("requires an id for status changes", () => {
    expect(() => applyAction(parse(""), { action: "done" })).toThrow();
  });

  it("maps done, undo and drop", () => {
    const added = applyAction(parse(""), { action: "add", items: ["One"] }).board;
    expect(applyAction(added, { action: "done", id: "A" }).board.sections[0].items[0].status).toBe("done");
    expect(applyAction(added, { action: "drop", id: "A" }).board.sections[0].items[0].status).toBe("dropped");
    expect(applyAction(applyAction(added, { action: "done", id: "A" }).board, { action: "undo", id: "A" }).board.sections[0].items[0].status).toBe("todo");
  });

  it("lists empty without creating anything", () => {
    const { board, text } = applyAction(parse(""), { action: "list" });
    expect(board).toEqual({ sections: [], archived: [] });
    expect(text).toBe("# TODO\n");
  });
});
