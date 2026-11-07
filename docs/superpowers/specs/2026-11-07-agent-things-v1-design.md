# agent-things v1: `jj` and `todo` as pi plugins

2026-11-07 · design · status: awaiting approval

> 2026-11-08: the `/todo` overlay described below was removed. `/todo` is now
the add shorthand (a prompt template) and the list is read in the side pane
(`docs/superpowers/specs/2026-11-07-md-viewer-design.md`).

## Intent

A project-specific agent setup mixes project guidance with general agent
knowledge. Two of its pieces are general and wanted in personal projects too: how to work with
jujutsu, and a session TODO list. This repo (`agent-things`) re-creates those as
self-contained plugins.

The point is not a copy. Today both are prose: the model is *told* to use `jj`
instead of `git`, and *told* to keep stable IDs in a markdown table. Where a
behaviour matters and can be enforced, v1 enforces it in code and keeps prose
for what code cannot judge.

## Scope

Goals
- `plugins/jj`: skill + guard. In a jj checkout, `git` writes and unchecked
  fetches are refused; the how-to is available on demand; the agent is told the
  repo is jj-managed without any per-repo setup.
- `plugins/todo`: a `todo` tool with a durable per-session list, plus a skill
  that describes the same format for harnesses without the tool.
- Both install as pi packages from this repo and work in any repo, personal or
  work.

Non-goals
- Any Claude implementation. The layout leaves room
  (`.claude-plugin/plugin.json`, `hooks/hooks.json`) but nothing is built.
- The workspace pool (`plugins/ws-pool/`, deferred).
- Renumbering/archival machinery beyond what the existing todo format defines.

Anti-goals (fail even if it works)
- A guard that blocks `git log`/`jj show`, or that fires outside jj repos.
- A `todo` tool that drifts from the markdown format: the file must stay
  readable and hand-editable, and the skill must stay an accurate description.
- A skill so long that firing it is expensive, or so thin that the agent must
  guess at the mechanics.

## Constraints

- pi-first. pi packaging is a package directory; skills and extensions ship in
  one install: `pi install ./plugins/<name>`.
- Plugin directory is the unit of install in every harness. Skills live inside
  the plugin directory because Claude Code only loads skills from there.

## Decisions

**A. Repo shape: one repo, one directory per plugin.**
Rejected: a root aggregate pi package (installs the same skills twice if a
plugin is also installed directly); a repo per plugin (a repo boundary is a
release boundary, which works against keeping harness adapters in sync — the
reason `ws-pool` will later be one directory with `bin/`, `pi/`, `hooks/`,
`opencode/` side by side).

**B. `todo`: pi extension + skill.**
Rejected: skill only. It keeps every weakness — read-and-retable each turn,
and every rule ("IDs are stable", "✅ for done") is advisory prose nothing
checks. The extension owns the file, so IDs, statuses and rendering are code.
The skill remains the portable spec and the fallback where no tool exists.

**C. `jj` skill: leaner, ~100 lines instead of `jj.md`'s 281.**
`jj.md` is 177/281 lines of workspace leasing — a tutorial the agent cannot act
on in a personal project with no pool, and it belongs to `ws-pool` later.
Detection becomes one announcement line; most of Rules becomes enforcement.
Kept verbatim: the git↔jj mapping table, commit-is-not-describing, describing
non-interactively (`-m`, `--stdin`, no `--editor`), the short change-ID prefix
rule, and the conflict-resolution workflow (below).
Rejected: copying `jj.md` verbatim — one less document to maintain, but every
commit in a personal project pays ~1.5k tokens of leasing tutorial.

## Layout

```
agent-things/
├── README.md                       # what each plugin is; install lines
├── docs/superpowers/specs/         # this document
└── plugins/
    ├── jj/
    │   ├── package.json            # pi manifest: skills, extensions
    │   ├── skills/jj/SKILL.md      # ~100 lines
    │   ├── src/guard.ts            # pure: detect + classify a command
    │   ├── src/guard.test.ts
    │   └── pi/extension.ts         # tool_call guard + session_start announce
    └── todo/
        ├── package.json
        ├── skills/todo/SKILL.md    # format spec + when-to-use judgement
        ├── src/store.ts            # parse/render/IDs over the markdown file
        ├── src/store.test.ts
        └── pi/extension.ts         # `todo` tool, /todo command, renderer
```

## The `jj` guard

Gates on `.jj/` in the cwd or an ancestor. Implemented in the pi
extension via `tool_call`.

| command | decision |
|---|---|
| `git add` / `git commit` / `git commit --amend` / `git stash` | deny, with the jj equivalent in the message |
| `git fetch` / `git pull` / `jj git fetch` | ask the human for that run |
| `jj edit <rev>` | ask (carried over from `ws-pool`) |
| everything else, including `git log/show/diff/status` | allow |

A Bash-command regex is a guard, not a sandbox: `sh -c`, aliases and
`cd x && git …` are matched conservatively, and an unparseable command passes.

`session_start` injects one line (jj checkout detected → use `jj`; `git` writes
are refused) plus a pointer to the `jj` skill. `before_agent_start` keeps it in
front of the agent after compaction, as `ws-pool` does.

## The `todo` tool

State: `~/.pi/agent/todo/<session-id>.md` — durable, per session, plain
markdown in the existing format (IDs, statuses, ✅/☁️, categories, archive
section). `PI_TODO_DIR` overrides the root, mirroring `PI_SCRATCHPAD_DIR`.

Actions: `add`, `done`, `undo`, `drop`, `list` (optionally one category),
`renumber`. The tool allocates IDs, validates statuses, applies strikethrough
and marks, and returns the rendered table so the model never retypes it.

Rendering (pi TUI, see `docs/tui.md`): a `/todo` command opens an overlay
rendered with `ctx.ui.custom()` + pi's Markdown component and theme; the tool's
result gets a custom renderer so tables look like tables. A persistent
`setWidget()` summary near the editor is deferred — it costs screen space and
is a second thing to keep in sync with the file.

Relationship to existing tools, to be stated sharply in the skill and the tool
description: pi-memory's `scratchpad` is a durable fix-later checklist;
`scratchpad_path` (separate user extension) is a `/tmp` scratch directory; the
`todo` tool is the session list with stable IDs and statuses.

## `jj` skill contents (~100 lines)

- jj checkout detected; use `jj` for commits, descriptions, bookmarks, working
  copy. `git log/show/diff` are fine.
- git↔jj mapping table.
- Committing is not describing; `@` keeps collecting edits until `jj new`.
- Describing non-interactively: `-m`, `--stdin`, `jj commit -m`, no `--editor`.
- Short change-ID prefixes: pass them to jj; do not grep `jj log -r all()`.
- Conflict resolution: `jj new <conflicted change>`, resolve the materialised
  markers (destination/base/rebased revision), `jj squash`, repeat bottom-up
  until `jj st` is clean, then leave the empty working-copy commit on top.
- Commit message content: follow the host repo's conventions.

## Verification

- `bun test` per plugin; guard tests cover each rule plus non-jj repos, quoted
  arguments, `sh -c`, and read-only commands.
- Manual: in a scratch jj repo, `git commit` is refused with a usable message;
  `jj describe -m` works; `git log` passes. In a git-only repo, nothing fires.
- Manual: `todo` add/done/list across a `/reload`, and a simulated restart
  (`--continue`), proving the list survives.

## Left to the builder

Exact action names and tool description wording; the announcement text;
whether the guard matches by tokenising or by conservative regex; test
framework details; whether `/todo` should also accept `renumber`.
