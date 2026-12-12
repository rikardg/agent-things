# agent-things

General agent tooling, reusable across work and personal projects: pi-first,
with Claude Code plugins beside the pi adapters where a plugin serves both.

Each directory under `plugins/` is a self-contained unit — a skill, the code
that enforces what the skill advises, and its tests — installable on its own:

```
pi install <absolute path to the plugin directory>
```

Install by absolute path. A relative path in `settings.json` resolves against
the settings file, not your shell's working directory.

### Claude Code

The repo is also a Claude Code plugin marketplace, `agent-things`, offering
`new-agent`, `todo`, `view` and `ws-pool`. The other plugins are pi-only.

Add the marketplace once, from GitHub or from a local checkout:

```
claude plugin marketplace add rikardg/agent-things
# or, from the root of a checkout:
claude plugin marketplace add "$PWD"
```

Then install a plugin by `<plugin>@agent-things`:

```
claude plugin install new-agent@agent-things
```

`ws-pool` is the exception: install it per base checkout with `--scope local`,
not user-wide (see its section below). `/plugin` inside a session does the
same through a menu. Restart Claude Code after installing or updating.

To pick up changes later:

```
claude plugin marketplace update agent-things
claude plugin update new-agent@agent-things
```

An installed plugin is a copy, so edits in a checkout take effect only after
an update. A marketplace added from GitHub only sees what has been pushed.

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
parse passes through. It never denies outside a jj checkout; when it cannot
tell which directory a git write would land in, or what a wrapped program
will run, it asks first.

Tests: `cd plugins/jj && bun test`

## `new-agent`

```
pi install "$PWD/plugins/new-agent"
```

Hand a task to a fresh agent in a new herdr tab: `/skill:new-agent work on task B`
(`/new-agent` on Claude Code) resolves the task against the TODO list or the
conversation, writes the brief to a temp file outside every repo, and opens a
descriptively named tab in the herdr workspace the task belongs to — asking
first when it is unclear which workspace, or which task, is meant.

The brief names the parent session, and the child reports back through the
first channel it has: `intercom({action: "send"})` to the parent's session id,
else `herdr agent prompt` to the parent's pane, else a `<brief>.report` file.

Repo-neutral and harness-neutral: the checkout the new agent starts in comes
from the `cwd` a pane in that workspace reports, when one has the
task's repo, from the running session otherwise, or from a path the task names
when the workspace is new; the harness comes from the
one running the skill (`PI_CODING_AGENT` → `pi`, `CLAUDECODE` → `claude`,
overridable in the request), and so does the model — it is passed to the agent
after `--`, e.g. `-- --model opencode-go/glm-5.3-flash:high`. The brief is a
file, so the prompt stays one line and nothing large goes through the shell.

Claude Code:

```
claude plugin marketplace add "$PWD"
claude plugin install new-agent@agent-things
```

No code, no tests — the skill is the whole plugin.

## `titlebar-spinner`

```
pi install "$PWD/plugins/titlebar-spinner"
```

A braille spinner in the terminal title while the agent is working — `⠋ π -
<session> - <directory>` — so a background tab tells you at a glance whether pi
is still running. Between runs it restores the title pi sets itself, so nothing
jumps when it stops.

Busy means `agent_start` to `agent_settled`, not `agent_end`: auto-retries,
compaction retries and queued follow-ups keep the run alive past `agent_end`, and
a spinner stopped there would freeze mid-run. The timer is cleared on
`session_shutdown`, and print and JSON mode are left alone — nothing is written
to stdout on the answer's side of the pipe.

Works in any terminal that honours OSC 0 for its tab or window title (kitty,
iTerm2, WezTerm, Ghostty, Windows Terminal). Under tmux, `set-titles on` passes
it through. Kitty's own `activity_symbol` is not an alternative — it lights up on
kitty's activity events, which pi never triggers while working.

Tests: `cd plugins/titlebar-spinner && bun test`

## `todo`

```
pi install "$PWD/plugins/todo"
```

A `todo` tool for the session list: `add`, `done`, `undo`, `drop`, `active`,
`blocked`, `later`, `list`, `renumber`. It owns the file, so IDs stay stable,
statuses stay valid, and the returned table is rendered rather than retyped.

`/todo <text>` is the shorthand for adding — one item, or several where that
is clearly right — and a bare `/todo` asks the agent to build the list from
the conversation (or ask what to track). Other changes stay in plain language:
"mark B done", "drop C", "T2 is blocked: needs D1". To *read* the list, use the
side pane (`/view todo`, or it opens itself on the first write), not the chat.

State is plain markdown at `~/.pi/agent/todo/<session-id>.md` unless
`PI_TODO_DIR` is set — hand-editable, per session, and it survives a restart.
The `todo` skill ships alongside for harnesses without the tool, and states
the format and the judgement the tool does not encode (when to show the list,
never starting the next item unasked, when to renumber).

Claude Code:

```
claude plugin marketplace add "$PWD"
claude plugin install todo@agent-things
```

There it is the skill and `/todo` without the tool: the list is kept at
`~/.claude/todo/<session-id>.md`, and the task tool shows only the active
items.

Not pi-memory's `scratchpad` (a fix-later checklist) and not the
`scratchpad_path` directory (throwaway files under `/tmp`).

Tests: `cd plugins/todo && bun test`

## `view`

```
pi install "$PWD/plugins/view"
```

Shows markdown in a pane beside the conversation, refreshing in place: the
session TODO list, and the newest plan under `docs/superpowers/plans/`. The
pane opens itself the first time the list is written, and `/view
[plan|todo|close|<file>]` opens, closes or points it by hand. It repaints
within a quarter second, including on a hand edit.

Needs a splitter, detected at runtime: herdr (`HERDR_ENV`), then kitty
(`KITTY_LISTEN_ON`), then tmux (`TMUX`). Without one it says so once and stays
out of the way — `/view` still works as a no-op. The split is sized by the
ported rules from the Claude Code `md-viewer`: the viewer gets about 104
columns, the agent's side keeps at least 60, and herdr's ratio is measured from
the real pane width.

Rendering: `mdcat` when installed, else `glow -s dark`, else the raw file.
`PI_VIEW_DRY_RUN=1` prints the split command instead of running it.

In Claude Code (`claude plugin install view@agent-things`), hooks do the
same: a Write or Edit to `~/.claude/todo/<session-id>.md` (where the `todo`
skill keeps the list) or to a plan under `~/.claude/plans/` or
`docs/superpowers/plans/` opens its pane, and a Bash command that names a
`plans/` or `/todo/` folder is checked for changes before and after it runs.
`/view` runs `bin/cc view`; the panes this session opened are kept in
`~/.claude/view/<session-id>.json` and close when the session ends. Disable
the old `md-viewer` mod first, or every write opens two panes.

Tests: `cd plugins/view && bun test`

## `ws-pool`

A pool of jj workspaces that agents lease instead of each creating a
worktree. A pool belongs to a base checkout, the control plane, where you
start sessions and do manual work; it is never leased, and agent file edits
there are denied. Its workspaces are siblings: `morot-1` … `morot-N` are
handed out automatically, `morot-<label>` only by name.

Opt a repo in once, from its base checkout:

```
cd ~/source/morot && ws init
```

That writes `~/source/.ws/morot/config`; leases and the lock live beside it.
Repos without one are left alone. The config keys:

| key        | default   | meaning                                   |
|------------|-----------|-------------------------------------------|
| `base`     | `trunk()` | revision new and parked workspaces start at |
| `max_pool` | `6`       | most numbered workspaces the pool grows to |
| `idle_ttl` | `7200`    | seconds without a heartbeat before a lease is stale |
| `shared`   | none      | a path shared by every workspace; one line each |

Git-ignored scratch inside a workspace goes when the workspace does. What
should outlive one, like an agent's plan ledger, goes in the pool's shared
tree `~/source/.ws/morot/common/`, which mirrors a workspace's layout. Each
`shared=` line names a path in it:

```
shared=.superpowers/sdd
shared=.claude/settings.local.json
```

Every time a workspace is added or claimed, `ws` links each one into it, as a
relative link into `common/` (so moving `~/source` keeps them working). A
missing directory is created in `common/`; to share a file, create it there
first. Only paths the workspace ignores are linked, so a link is never
committed; a link is a file, so a pattern like `dir/` does not cover a link
at `dir`. A path inside another shared path is refused. Anything already at the path is left alone, except an empty
directory. `ws rm` removes the links with the workspace and never touches
`common/`.

Claude Code — EnterWorktree leases a workspace; ExitWorktree releases it
only when asked (the lease lasts for the session), and nothing is ever
deleted:

```
claude plugin marketplace add "$PWD"
cd ~/source/morot && claude plugin install ws-pool@agent-things --scope local
```

Install it per base checkout (`--scope local`), not user-wide. Its
WorktreeCreate hook replaces Claude Code's own worktree creation, so outside a
pool EnterWorktree, `claude --worktree` and isolated subagents fail with
"not in a ws pool" instead of making a git worktree.

pi — the same `EnterWorktree`/`ExitWorktree` tools, with the file tools and
`bash` following the active workspace. The footer shows `[ws: repo-1]` for
the workspace the session holds and `[ws: -]` when it holds none:

```
pi install "$PWD/plugins/ws-pool"
```

A lease changes the directory the tools run in, not the session's cwd: while a
session holds a workspace, `ctx.cwd` still reports the control plane and every
extension that reasons about paths from `ctx.cwd` alone sees the control plane
for that whole session. The jj guard is the one extension this does not
mislead, because a pool's workspaces are siblings of the same base checkout
and therefore have the same jj-ness; keep the limitation in mind for anything
else that inspects paths.

Both drive `plugins/ws-pool/bin/ws` and share its state, so `ws ls` shows
every holder. For your own shells, source the function from `.zshrc` by
absolute path:

```
source <absolute path>/plugins/ws-pool/bin/ws.zsh
```

Then `ws --help`: `ws claim` takes a workspace and cds into it, `ws release`
gives it back, `ws add`/`rm`/`park` manage the pool. `ws claim` is for a
terminal: inside a Claude Code session (including `! ws claim`) it refuses
and points to EnterWorktree, since its lease would belong to the Bash
tool's one-shot shell.

Tests: `plugins/ws-pool/test/ws-test.zsh` and `cd plugins/ws-pool && bun test`
