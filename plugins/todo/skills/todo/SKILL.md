---
name: todo
description: 'Session TODO list. Use when the user asks to add items to the TODO list ("add to TODO", "add these as todo items", "put that on the list", "track these"), show it ("show TODO", "where are we"), change an item''s status ("B is done", "drop C", "T2 is blocked", "skip A for now"), pick the next item ("next: D1"), or renumber the list. Plain "TODO" means this list; it means a source-code comment only when the user says so explicitly ("TODO comment", "add a TODO in the code").'
---

# Session TODO list

One list per session, kept so a resumed session finds it again. Prefer pi's
`todo` tool (from the `todo` extension) when it exists: it owns the file,
allocates IDs, and returns the rendered table. Claude Code's built-in task or
todo tool is not it. Without pi's tool, maintain the file yourself in the
format below.

The operator's shorthand is the `/todo` template: `/todo fix the parser` and
`/todo add the review findings` both mean "add this", and a bare `/todo` means
"build the list from what we have been discussing — the items that are
clearly work to track — and ask what to track, adding nothing until I
answer". So when one of those turns
arrives, the text is the item, not a change of subject.

- pi with the `todo` extension: the tool handles it; the file lives at
  `~/.pi/agent/todo/<session-id>.md` (or under `$PI_TODO_DIR` when set).
- Claude Code: `~/.claude/todo/<session-id>.md`. Read the ID once with
  `printenv CLAUDE_CODE_SESSION_ID` and reuse the path. If it prints nothing,
  tell the user and ask where to keep the list. A resumed session keeps its
  ID; a forked session (`--fork-session`, `/branch`) has a new ID and starts
  an empty list. Copy another session's list only when the user asks.
- Anything else: `todo.md` in the session's scratch directory.

Without pi's tool, create the file (and its directory) on first use, and
re-read it before every change, since the conversation may have been
summarised since the last edit.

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
  dropped. If a flat list later gains distinct categories, keep the existing
  letters and start the new prefixes alongside them.
- Letters follow conversation order, not any other numbering.

## Statuses and marks

| Status | Meaning |
|---|---|
| todo | not started |
| active | being worked on (several may be active at once) |
| done | finished |
| blocked | waiting; add the reason, e.g. `blocked: needs D2` |
| later | parked by the user ("skip for now"); not a candidate for next |
| dropped | won't do; keep the row |

Statuses are plain words. The fourth, unlabelled column carries ✅ for done
and ☁️ for dropped, empty otherwise; done and dropped items also have their
text struck through. No other styling (bold and italic do not render inside
tables).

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
letters first under `**Other**` when both kinds coexist. When asked for one
category ("show the V items"), print just that table.

## Task tool (Claude Code only)

Claude Code's built-in task tool is never the list itself: "add to TODO"
always means the file above. The task tool holds only the active items, so
the footer stays short. Usually one item is active; several are fine when
the user runs work in parallel. When an item becomes active, create one task
for it (subject prefixed with its ID, e.g. `D2. Handle empty dialog list`),
plus sub-step tasks only if the item really needs them. When it is done,
mark those tasks completed and do not create the next one until the user
picks it.

pi has no task tool: there, the active items live in the list only.

## Judgement the tool does not encode

- Show the list (without the Done section) when items are added, when a
  status changes, and when asked — not every turn. For a single status
  change, a one-line note plus the affected category's table is enough.
- Adding: add exactly what the user listed; split compound items only if
  they are clearly separate.
- When an item is done, mark it done and wait. Never start the next item
  unasked; you may say which one looks next, but never suggest a later item.
- Renumber only when asked; you may suggest it when the list is messy
  (many done rows). Done and dropped rows move to the archive with their old
  IDs, open items are numbered from 1 within their group, and the old→new
  mapping is shown once, e.g. `C → B, D3 → D1`. pi's tool does exactly
  this and never moves items between groups. Without pi's tool, re-group the
  open items into categories (or back to plain letters if categories no
  longer help) when that helps, e.g. `A → D1`. In Claude Code, rename active
  tasks if their IDs changed.
- Item text is one short line; longer notes go on an indented line under the
  table, and only when needed to resume the work.
