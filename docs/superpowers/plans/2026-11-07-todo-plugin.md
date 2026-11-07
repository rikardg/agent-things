# todo plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pi package providing a `todo` tool with a durable per-session list in the existing markdown format, a `/todo` overlay, and a `todo` skill that describes the same format for harnesses without the tool.

**Architecture:** Pure board logic (`parse`, `render`, mutations, `applyAction`) in `src/`, tested directly; a thin file layer for path and disk; a thin pi extension exposing the tool and the command. The markdown file stays the source of truth and stays hand-editable.

**Tech Stack:** TypeScript run by Bun, pi extension API (`pi.registerTool`, `pi.registerCommand`, `ctx.ui.custom`), `typebox`, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-11-07-agent-things-v1-design.md`

## Global Constraints

- Assumes `plugins/jj` Task 1 created the repo root. This plan creates `plugins/todo/`.
- State file: `<root>/<session-id>.md`, root `env.PI_TODO_DIR ?? join(homedir(), ".pi/agent/todo")`.
- The on-disk format is the existing one: `# TODO`, `**D · Development**` headings, `| ID | Item | Status | |` tables, `~~text~~` plus ✅ (done) / ☁️ (dropped), and a `## Done (archived at renumber)` table.
- The file must remain valid if a human edits it by hand; parsing tolerates missing sections and trailing whitespace.
- Commit messages: lowercase type prefix, imperative subject, no trailing period.

## Review Focus

- A hand-edited file with a missing trailing `|` or extra blank lines — parses, and re-rendering normalises it rather than corrupting it.
- An item added after items were done or dropped — gets the next free ID, never a reused one.
- `done` then `undo` — restores `todo` status and clears ✅ and the strikethrough.
- Two sessions at once — each writes only its own `<session-id>.md`.
- `/todo` with an empty or missing file — shows an empty list, does not create a file just by viewing.

---

### Task 1: Skeleton, types and parsing

**Files:**
- Create: `plugins/todo/package.json`
- Create: `plugins/todo/src/store.ts`
- Test: `plugins/todo/src/store.test.ts`

**Interfaces:**
- Produces: `type Status = "todo" | "active" | "done" | "blocked" | "later" | "dropped"`.
- Produces: `interface Item { id: string; text: string; status: Status; note?: string }`.
- Produces: `interface Section { prefix: string; name?: string; items: Item[] }` — `prefix` is `""` for the plain-letter table, `name` is absent when the table has no heading.
- Produces: `interface Board { sections: Section[]; archived: Item[] }`.
- Produces: `parse(markdown: string): Board`.

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, expect, it } from "bun:test";
import { parse } from "./store.ts";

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd plugins/todo && bun test src/store.test.ts`
Expected: FAIL — cannot resolve `./store.ts`.

- [ ] **Step 3: Create `plugins/todo/package.json`**

```json
{
  "name": "agent-things-todo",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "keywords": ["pi-package"],
  "pi": {
    "skills": ["./skills"],
    "extensions": ["./pi/extension.ts"]
  },
  "scripts": { "test": "bun test" },
  "peerDependencies": {
    "@earendil-works/pi-coding-agent": "*",
    "typebox": "*"
  }
}
```

- [ ] **Step 4: Implement `parse`**

Strip `~~` from item text and take the status from the status column. A `**X · Name**` line opens a section with `prefix: "X"`. A row whose `|` cells number four is an item; the `## Done` heading switches to the archive, whose table has `Old ID`. Tolerate missing cells by treating absent columns as empty.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd plugins/todo && bun test src/store.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 6: Commit**

```bash
git add plugins/todo/package.json plugins/todo/src/store.ts plugins/todo/src/store.test.ts
git commit -m "feat: scaffold todo plugin with board parsing"
```

---

### Task 2: Rendering

**Files:**
- Modify: `plugins/todo/src/store.ts`
- Test: `plugins/todo/src/store.test.ts`

**Interfaces:**
- Produces: `render(board: Board): string`.

- [ ] **Step 1: Write the failing test**

```typescript
import { parse, render } from "./store.ts";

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd plugins/todo && bun test src/store.test.ts`
Expected: FAIL — `render` not exported.

- [ ] **Step 3: Implement `render`**

Headings for sections that have a name, first in the order stored; tables with the four-column header and separator; a blank line between blocks; the archive table only when `archived` is non-empty.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd plugins/todo && bun test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugins/todo/src/store.ts plugins/todo/src/store.test.ts
git commit -m "feat: render the board back to markdown"
```

---

### Task 3: Adding items and changing status

**Files:**
- Modify: `plugins/todo/src/store.ts`
- Test: `plugins/todo/src/store.test.ts`

**Interfaces:**
- Produces: `addItem(board: Board, text: string, section?: string): Board` — appends to the section whose `prefix` matches (creating it when absent and `section` is given), else to the plain section, creating it when the board has none. Never mutates the input.
- Produces: `nextId(board: Board, prefix: string): string` — letters `A`…`Z` then `AA`… for `prefix: ""`; `prefix + n` starting at 1 for others, always above the highest existing number.
- Produces: `setStatus(board: Board, id: string, status: Status): Board` — throws `Error` for an unknown id or an invalid status.

- [ ] **Step 1: Write the failing test**

```typescript
import { addItem, nextId, setStatus } from "./store.ts";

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
    const board = { sections: [{ prefix: "", items: Array.from({ length: 26 }, (_, i) => ({ id: String.fromCharCode(65 + i), text: "x", status: "todo" as const })) }], archived: [] };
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd plugins/todo && bun test src/store.test.ts`
Expected: FAIL — not exported.

- [ ] **Step 3: Implement the three functions**

Return new board objects (`structuredClone` or explicit copies) so callers can compare before and after.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd plugins/todo && bun test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugins/todo/src/store.ts plugins/todo/src/store.test.ts
git commit -m "feat: add items and change status on the board"
```

---

### Task 4: Renumbering

**Files:**
- Modify: `plugins/todo/src/store.ts`
- Test: `plugins/todo/src/store.test.ts`

**Interfaces:**
- Produces: `renumber(board: Board): { board: Board; mapping: string[] }` — moves done and dropped items into `archived` keeping their old IDs, re-letters/re-numbers the open items per section, and returns one `"A → D1"` string per changed id.

- [ ] **Step 1: Write the failing test**

```typescript
import { renumber } from "./store.ts";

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd plugins/todo && bun test src/store.test.ts`
Expected: FAIL — `renumber` not exported.

- [ ] **Step 3: Implement `renumber`**

Archive first (in section order), then renumber each remaining section independently, appending `old → new` only when the id actually changed.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd plugins/todo && bun test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugins/todo/src/store.ts plugins/todo/src/store.test.ts
git commit -m "feat: renumber and archive settled todo items"
```

---

### Task 5: The file layer

**Files:**
- Create: `plugins/todo/src/file.ts`
- Test: `plugins/todo/src/file.test.ts`

**Interfaces:**
- Produces: `todoPath(sessionId: string, env?: Record<string, string | undefined>): string`.
- Produces: `readBoard(path: string): Board` — empty board when the file is missing; `parse` otherwise.
- Produces: `writeBoard(path: string, board: Board): void` — `mkdir -p` the parent, write `render(board)`.

- [ ] **Step 1: Write the failing test**

```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd plugins/todo && bun test src/file.test.ts`
Expected: FAIL — cannot resolve `./file.ts`.

- [ ] **Step 3: Implement `src/file.ts`**

`todoPath` joins `env.PI_TODO_DIR ?? join(homedir(), ".pi", "agent", "todo")` with `${sessionId}.md`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd plugins/todo && bun test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugins/todo/src/file.ts plugins/todo/src/file.test.ts
git commit -m "feat: read and write the per-session todo file"
```

---

### Task 6: The action dispatcher

**Files:**
- Create: `plugins/todo/src/actions.ts`
- Test: `plugins/todo/src/actions.test.ts`

**Interfaces:**
- Produces: `type TodoAction = "list" | "add" | "done" | "undo" | "drop" | "renumber"`.
- Produces: `interface ActionParams { action: TodoAction; items?: string[]; id?: string; section?: string }`.
- Produces: `applyAction(board: Board, params: ActionParams): { board: Board; text: string }` — `list` returns `render(board)` (or one section's table when `section` is given), `renumber` returns the mapping lines when non-empty followed by the board, the rest mutate and return the rendered board.

- [ ] **Step 1: Write the failing test**

```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd plugins/todo && bun test src/actions.test.ts`
Expected: FAIL — cannot resolve `./actions.ts`.

- [ ] **Step 3: Implement `applyAction`**

A switch over the action; validate required params by throwing `Error` with a message that names the missing field.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd plugins/todo && bun test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugins/todo/src/actions.ts plugins/todo/src/actions.test.ts
git commit -m "feat: dispatch todo actions"
```

---

### Task 7: The pi tool and the `/todo` overlay

**Files:**
- Create: `plugins/todo/pi/extension.ts`

**Interfaces:**
- Consumes: `todoPath`, `readBoard`, `writeBoard` (Task 5); `applyAction`, `ActionParams` (Task 6).

- [ ] **Step 1: Register the tool**

`name: "todo"`, `label: "TODO list"`, and a description that (a) says when to use it — "the session TODO list: add items, mark them done or dropped, show the list", (b) states it is not pi-memory's `scratchpad` (fix-later checklist) and not the `scratchpad_path` directory. Parameters:

```typescript
Type.Object({
  action: StringEnum(["list", "add", "done", "undo", "drop", "renumber"] as const),
  items: Type.Optional(Type.Array(Type.String({ description: "Item texts to add" }))),
  id: Type.Optional(Type.String({ description: "Item ID, e.g. D2" })),
  section: Type.Optional(Type.String({ description: "Category prefix, e.g. D" })),
})
```

`execute` resolves `todoPath(ctx.sessionManager.getSessionId())`, reads, applies, writes only when the board changed (`list` never writes), and returns `{ content: [{ type: "text", text }], details: { action } }`.

- [ ] **Step 2: Register the `/todo` command**

`pi.registerCommand("todo", { description: "Show the session TODO list", handler })`. On `ctx.mode !== "tui"`, `ctx.ui.notify(text, "info")` and return. Otherwise `ctx.ui.custom()` with a component that renders `render(board).split("\n")` truncated with `truncateToWidth`, keeps a `offset` window of 20 lines, scrolls on `tui.select.up` / `tui.select.down`, closes on `tui.select.cancel`, and follows the lifecycle in `docs/tui.md` (`invalidate`, `tui.requestRender`, `done()`).

- [ ] **Step 3: Verify manually**

Run `pi`, add two items through the tool, then `/todo`: the overlay renders the table and scrolls. Press `esc`: it closes and the session continues. Repeat after `/reload` and after `pi --continue`: the list is still there.

- [ ] **Step 4: Commit**

```bash
git add plugins/todo/pi/extension.ts
git commit -m "feat: expose the todo tool and the /todo overlay"
```

---

### Task 8: Render tool results as markdown

**Files:**
- Modify: `plugins/todo/pi/extension.ts`

**Interfaces:**
- Consumes: the registered `todo` tool (Task 7).

- [ ] **Step 1: Add `renderResult` to the tool definition**

```typescript
import { Markdown, type Component } from "@earendil-works/pi-tui";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";

renderResult(result, _options, _theme, context): Component {
  const text = result.content.find((c) => c.type === "text")?.text ?? "";
  return new Markdown(text, 0, 0, getMarkdownTheme());
}
```

Leave `renderCall` undefined so the call row keeps the built-in shape.

- [ ] **Step 2: Verify manually**

Run `pi`, add items, and confirm the tool row shows a rendered table (aligned columns, struck-through done items) rather than raw `|` markdown. Check a narrow terminal: no wrapped or overflowing rows.

- [ ] **Step 3: Commit**

```bash
git add plugins/todo/pi/extension.ts
git commit -m "feat: render the todo tool result as markdown"
```

---

### Task 9: The `todo` skill, install and README

**Files:**
- Create: `plugins/todo/skills/todo/SKILL.md`
- Modify: `README.md`

- [ ] **Step 1: Write the skill**

Frontmatter: `name: todo`; `description` quoted, listing the triggers (add to TODO, show TODO, mark done/dropped/blocked, pick the next item, renumber), and stating that plain "TODO" means this list unless the user says "TODO comment".

Body, ~40 lines:

1. Prefer the `todo` tool when it exists; otherwise maintain `<root>/<session-id>.md` yourself in the format below.
2. IDs: letters for a few items, `D1`/`T1` style prefixes for kinds; stable, never reused.
3. Statuses and marks: `todo`, `active`, `done` (✅), `blocked` (with reason), `later`, `dropped` (☁️); strikethrough only for done and dropped.
4. File format: the `# TODO` heading, category headings, the four-column tables, the archive table.
5. Judgement the tool does not encode: show the list when items change; mark done and wait — never start the next item unasked; renumber only on request.
6. Draw the line against pi-memory's `scratchpad` and the `/tmp` scratchpad directory.

- [ ] **Step 2: Install and verify**

```bash
pi install ./plugins/todo
pi list
```

Expected: the package is listed; the `todo` tool is available; `/skill:todo` renders without a frontmatter warning.

- [ ] **Step 3: Add the README section** — one paragraph: what the plugin stores, where, the `PI_TODO_DIR` override, and the `scratchpad` distinction.

- [ ] **Step 4: Commit**

```bash
git add plugins/todo/skills/todo/SKILL.md README.md
git commit -m "feat: add the todo skill and install docs"
```
