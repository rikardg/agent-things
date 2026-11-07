# agent-things

General agent tooling, reusable across work and personal projects: pi-first,
with room for other harnesses beside the pi adapters.

Each directory under `plugins/` is a self-contained unit — a skill, the code
that enforces what the skill advises, and its tests — installable on its own:

```
pi install <absolute path to the plugin directory>
```

Install by absolute path. A relative path in `settings.json` resolves against
the settings file, not your shell's working directory.

## `jj`

```
pi install "$PWD/plugins/jj"
```

In a jj checkout: `git add`, `git commit`, `git stash`, and the history or
working-copy mutators (`reset`, `checkout`, `switch`, `restore`, `rebase`,
`merge`, `cherry-pick`, `revert`, `clean`, `rm`, `mv`, and every branch change
(`git branch <name>`, `-d`, `-D`, `-m`, `-c`, `-f`, `--track`)
are refused with the jj equivalent in the message; `git fetch`, `git pull`,
`jj git fetch` and `jj edit` ask before running. Reads stay allowed — `git
log`, `diff`, `show`, `status`, `stash list`/`show`, and `git branch` listings. Session start announces that the checkout is jj-managed, so no
per-repo file is needed. The `jj` skill carries the
git-to-jj mapping, describing without an editor, short change-ID prefixes,
the conflict-resolution workflow, and `jj run`.

The guard is a guard, not a sandbox: it matches the bash command it is given,
segment by segment (`&&`, `;`, `|`, and `sh -c`), and a command it cannot
parse passes through. It never fires outside a jj checkout, and it never
blocks a read-only command.

Tests: `cd plugins/jj && bun test`

## `todo`

```
pi install "$PWD/plugins/todo"
```

A `todo` tool for the session list: `add`, `done`, `undo`, `drop`, `list`,
`renumber`. It owns the file, so IDs stay stable, statuses stay valid, and
the returned table is rendered rather than retyped. `/todo` opens the list as
an overlay (`esc` closes, up/down scrolls).

State is plain markdown at `~/.pi/agent/todo/<session-id>.md` unless
`PI_TODO_DIR` is set — hand-editable, per session, and it survives a restart.
The `todo` skill ships alongside for harnesses without the tool, and states
the format and the judgement the tool does not encode (when to show the list,
never starting the next item unasked, when to renumber).

Not pi-memory's `scratchpad` (a fix-later checklist) and not the
`scratchpad_path` directory (throwaway files under `/tmp`).

Tests: `cd plugins/todo && bun test`
