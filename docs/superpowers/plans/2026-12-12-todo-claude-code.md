# todo for Claude Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `claude plugin install todo@agent-things` gives Claude Code the session TODO list (skill plus `/todo`), with pi unchanged.

**Architecture:** No code. The existing `plugins/todo` gains a Claude Code manifest and a `commands/todo.md`; its one skill gains the Claude Code storage and task-tool rules from the other machine's proven skill (`/tmp/SKILL.md`, copied into this plan's Task 2 where needed). pi keeps loading the same skill and its tool.

**Tech Stack:** Markdown skill and command, Claude Code plugin manifests, `claude plugin validate`.

**Spec:** `docs/superpowers/specs/2026-12-12-todo-claude-code-design.md`

## Global Constraints

- `/tmp/SKILL.md` is the other machine's skill and may be cleared by a reboot. Task 2 needs it; if it is gone, ask the user for it again.

- List location in Claude Code: `~/.claude/todo/<session-id>.md`, session ID from `$CLAUDE_CODE_SESSION_ID`.
- pi behaviour does not change: `pi/extension.ts`, `src/`, `prompts/todo.md` and `package.json` stay as they are; `cd plugins/todo && bun test` still passes.
- No MCP server, no hooks, no Bash CLI.
- Commit messages: lowercase type prefix, imperative subject, no trailing period.

## Review Focus

- A forked session (`--fork-session`, `/branch`): new ID, empty list; another session's list is copied only when asked. Pinned by the fork line in Task 2.
- A list edited by hand, or a conversation summarised since the last edit: the skill says re-read the file before every change (Task 2).
- "Add to TODO" where Claude Code has a built-in task tool: items go to the file, and the task tool holds only active items (Task 2).
- Bare `/todo`: builds the list from the conversation and asks, adding nothing until answered (Task 3).
- `$CLAUDE_CODE_SESSION_ID` unset (an older Claude Code): the skill says to tell the user and ask where to keep the list, rather than guessing a path (Task 2).

---

### Task 1: Verify the session ID across resume and fork

**Files:** none (findings go in the task report).

The rest of the plan rests on this. Needs a terminal outside this session; ask the user to run it if you cannot start `claude` yourself.

- [ ] **Step 1:** In a scratch directory, `claude -p 'run: echo $CLAUDE_CODE_SESSION_ID'` and note the ID it prints and the session it created.
- [ ] **Step 2:** `claude -p --resume <that id> 'run: echo $CLAUDE_CODE_SESSION_ID'`. Expected: the same ID.
- [ ] **Step 3:** `claude -p --resume <that id> --fork-session 'run: echo $CLAUDE_CODE_SESSION_ID'`. Expected: a different ID.
- [ ] **Step 4:** If Step 2 gave a different ID, stop and report to the user: the per-session location does not survive a resume, and the design needs revisiting.

### Task 2: Merge the Claude Code rules into the skill

**Files:**
- Modify: `plugins/todo/skills/todo/SKILL.md`

**Interfaces:**
- Produces: a skill that names the Claude Code path `~/.claude/todo/$CLAUDE_CODE_SESSION_ID.md` and a "Task tool (Claude Code only)" section; Task 3's command refers to "the todo skill".

- [ ] **Step 1: Replace the location bullets.** Keep "pi with the `todo` extension" as is. Replace "Anything else: keep `todo.md` in the session's scratch directory" with:
  - Claude Code: `~/.claude/todo/<session-id>.md`, where the ID is `$CLAUDE_CODE_SESSION_ID` (read it once with `echo` and reuse the path). If it is unset, tell the user and ask where to keep the list. A forked session (`--fork-session`, `/branch`) has a new ID and starts an empty list; copy another session's list only when the user asks.
  - Anything else: `todo.md` in the session's scratch directory.
  - Without the tool: create the file and its directory on first use, and re-read it before every change, since the conversation may have been summarised since the last edit.
- [ ] **Step 2: Bring over the rules the pi skill lacks**, from `/tmp/SKILL.md`, worded to fit:
  - the status table (todo / active, several may be active / done / blocked with reason / later, not a candidate for next / dropped, keep the row), replacing the one-line status list;
  - "If a flat list later gains distinct categories, keep the existing letters and start the new prefixes alongside them." and "Letters follow conversation order, not any other numbering." under IDs;
  - "When asked for one category, print just that table." and "bold and italic do not render inside tables";
  - Adding: "add exactly what the user listed; split compound items only if they are clearly separate";
  - Next item: "never suggest a later item";
  - Renumber: may be suggested when the list is messy; open items re-grouped into categories or back to plain letters, numbered from 1 within each.
- [ ] **Step 3: Add the section "Task tool (Claude Code only)"** with the content of `/tmp/SKILL.md` lines 89–101 (task tool holds only active items; one task per active item, subject prefixed with its ID; sub-step tasks only when needed; on done, complete them and create nothing until the user picks; pi skips this), plus the renumber step "rename active tasks if their IDs changed". Add one line: the task tool is never the list itself; "add to TODO" always means the file.
- [ ] **Step 4: Verify.**
  Run: `claude plugin validate plugins/todo/skills` and `cd plugins/todo && bun test`.
  Expected: validation passes; tests pass unchanged.
  Run: `grep -c 'CLAUDE_CODE_SESSION_ID\|Task tool (Claude Code only)\|--fork-session\|re-read' plugins/todo/skills/todo/SKILL.md`. Expected: at least 4.
- [ ] **Step 5: Commit**

```bash
git add plugins/todo/skills/todo/SKILL.md
git commit -m "feat: teach the todo skill to keep the list in Claude Code"
```

### Task 3: Package todo for Claude Code

**Files:**
- Create: `plugins/todo/.claude-plugin/plugin.json`
- Create: `plugins/todo/commands/todo.md`
- Modify: `.claude-plugin/marketplace.json`
- Modify: `README.md` (the `todo` section and the general "Claude Code" section)

**Interfaces:**
- Consumes: the skill from Task 2, named `todo`.

- [ ] **Step 1: Manifest.** `plugin.json` in the shape of `plugins/new-agent/.claude-plugin/plugin.json`: name `todo`, version `0.1.0`, description `Session TODO list with stable IDs, kept as markdown`, same author. Add the matching entry to `marketplace.json` (`source: "./plugins/todo"`, same description and author).
- [ ] **Step 2: Command.** `commands/todo.md`, frontmatter copied from `prompts/todo.md` (description, argument-hint). Body: "Turn what follows into TODO list items, following the todo skill: one item, or several where that is clearly right." then `$ARGUMENTS`, then "If nothing follows, build the session TODO list from what we have been discussing — the items that are clearly work to track — and ask me what to track, adding nothing until I answer."
- [ ] **Step 3: README.** In the `todo` section, after the pi line, add a "Claude Code:" paragraph with `claude plugin marketplace add "$PWD"` and `claude plugin install todo@agent-things`, and one sentence: there the skill keeps the list at `~/.claude/todo/<session-id>.md` and the task tool shows only active items. In the general "Claude Code" section, change "offering `new-agent` and `ws-pool`. The other plugins are pi-only." to name `new-agent`, `todo` and `ws-pool`.
- [ ] **Step 4: Verify.**
  Run: `claude plugin validate .` and `claude plugin validate plugins/todo`.
  Expected: both pass.
  Run (adding the marketplace first with `claude plugin marketplace add "$PWD"` if `claude plugin marketplace list` lacks `agent-things`): `claude plugin marketplace update agent-things && claude plugin install todo@agent-things --scope local`, then `claude plugin details todo@agent-things`. Expected: lists the `todo` skill and the `todo` command. Uninstall again with `claude plugin uninstall todo@agent-things --scope local`.
- [ ] **Step 5: Commit**

```bash
git add plugins/todo/.claude-plugin plugins/todo/commands .claude-plugin/marketplace.json README.md
git commit -m "feat: offer the todo plugin in Claude Code"
```
