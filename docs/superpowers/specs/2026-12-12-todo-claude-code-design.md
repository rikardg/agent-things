# todo for Claude Code — design

## Intent

The `todo` plugin works in pi through its tool. Make the same session TODO
list work in Claude Code, using the skill-only approach already proven on
another machine (a Claude Code skill whose format and rules match this repo's
`todo` skill almost line for line).

## Goals

- `claude plugin install todo@agent-things` gives Claude Code the `todo` skill
  and a `/todo` command.
- One list per Claude Code session, surviving a restart and a resume; a forked
  session (`--fork-session`, `/branch`) starts empty.
- In Claude Code the built-in task tool holds only the active items, never the
  whole list.
- One skill serves both harnesses; pi's behaviour does not change.

## Non-goals

- No tool or MCP server in Claude Code (option 2, possible later without
  changing the file format or the rules).
- No sharing of a list between pi and Claude Code, or across sessions.
- No `view` pane in Claude Code.

## Anti-goals

- Claude using the built-in task tool as the list, so items never reach the
  file.
- Claude starting the next item unasked.

## Approaches

1. **Skill only** (chosen): package the existing plugin for Claude Code with
   one merged skill and a `/todo` command. Proven, no code, no runtime. Nothing
   enforces the format; Claude edits the file by hand.
2. Skill plus an MCP server reusing `src/`: format guaranteed, but needs bun,
   ~60 lines and unverified session-id plumbing.
3. CLI through Bash: like 2 but with shell quoting and no schema. Dropped.

## Decided

- `plugins/todo/.claude-plugin/plugin.json` plus a `todo` entry in
  `.claude-plugin/marketplace.json`.
- `plugins/todo/commands/todo.md`: the Claude Code form of
  `prompts/todo.md`, using `$ARGUMENTS`; with no arguments, build the list
  from the conversation and ask, adding nothing until answered.
- `skills/todo/SKILL.md` gains, from the other machine's skill: the Claude
  Code location bullet, the fork note, "re-read before every change", the
  status table, "letters follow conversation order", "show one category on
  request", "add exactly what the user listed", "never suggest a later item",
  and the Task tool section (including renaming tasks at renumber). The pi
  bullet keeps pointing at the tool.
- The session ID comes from `$CLAUDE_CODE_SESSION_ID`, not from parsing the
  scratchpad path (its form differs between machines and versions).
- README: the `todo` section gets the Claude Code install lines; the general
  Claude Code section lists `todo` among the plugins.

## My calls (check these)

- **Location:** `~/.claude/todo/<session-id>.md` rather than next to the
  transcript under `~/.claude/projects/<slug>/`. The slug depends on the
  directory the session started in, which Claude cannot always tell once the
  working directory has moved; a session ID is unique on its own.
- The skill tells Claude to read the session ID with
  `echo $CLAUDE_CODE_SESSION_ID` once and reuse the path.

## Left to the builder

- Verify `CLAUDE_CODE_SESSION_ID` is unchanged after `claude --resume` and
  changes after `--fork-session`; if resume changes it, stop and report.
- Wording, as long as the rules above survive.
