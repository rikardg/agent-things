---
name: todo
description: 'Session TODO list. Use when the user asks to add items to the TODO list ("add to TODO", "add these as todo items", "put that on the list", "track these"), show it ("show TODO", "where are we"), change an item''s status ("B is done", "drop C", "T2 is blocked", "skip A for now"), pick the next item ("next: D1"), or renumber the list. Plain "TODO" means this list; it means a source-code comment only when the user says so explicitly ("TODO comment", "add a TODO in the code").'
---

# Session TODO list

One list per session, kept so a resumed session finds it again. Prefer the
`todo` tool when it exists: it owns the file, allocates IDs, and returns the
rendered table. Without the tool, maintain the file yourself in the format
below.

The operator's shorthand is the `/todo` template: `/todo fix the parser` and
`/todo add the review findings` both mean "add this", and a bare `/todo` means
"work out what belongs on the list — or ask". So when one of those turns
arrives, the text is the item, not a change of subject.

- pi with the `todo` extension: the tool handles it; the file lives at
  `~/.pi/agent/todo/<session-id>.md` (or under `$PI_TODO_DIR` when set).
- Anything else: keep `todo.md` in the session's scratch directory and follow
  the format below exactly.

Not to be confused with pi-memory's `scratchpad` tool (a fix-later checklist
that survives across sessions) or the `scratchpad_path` directory (throwaway
files under `/tmp`). This list is per session, has stable IDs and statuses.

## IDs

- A few items of one kind: plain letters `A`, `B`, `C`.
- Distinct kinds of work: a prefix plus a number — `D1` (development),
  `T1` (tests), `R1` (review), `C1` (cleanup). Take the prefix from the
  category name and avoid clashing prefixes.
- IDs are stable: never re-letter, reorder or reuse one implicitly. New items
  take the next free ID in their group even after earlier ones are done or
  dropped.

## Statuses and marks

`todo`, `active`, `done`, `blocked` (with a reason, e.g. `blocked: needs D2`),
`later` (parked by the user), `dropped` (won't do, keep the row). The fourth,
unlabelled column carries ✅ for done and ☁️ for dropped, empty otherwise; done
and dropped items also have their text struck through. No other styling.

## File format

```markdown
# TODO

**D · Development**

| ID | Item | Status | |
|---|---|---|---|
| D1 | ~~Add unread dot~~ | done | ✅ |
| D2 | Handle empty dialog list | active | |

## Done (archived at renumber)

| Old ID | Item | Status | |
|---|---|---|---|
| A1 | ~~Old thing~~ | done | ✅ |
```

A plain-letter list is one table with no heading. Categories get a bold
`**<prefix> · <name>**` line, categories in the order introduced, and plain
letters first under `**Other**` when both kinds coexist.

## Judgement the tool does not encode

- Show the list when items are added, when a status changes, and when asked —
  not every turn.
- When an item is done, mark it done and wait. Never start the next item
  unasked; you may say which one looks next.
- Renumber only when asked. Before renumbering, move done and dropped rows to
  the archive with their old IDs, then show the old→new mapping once.
- Item text is one short line; longer notes go on an indented line under the
  table, and only when needed to resume the work.
