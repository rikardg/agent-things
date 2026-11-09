# ws-pool: a leased jj workspace pool for any repo

## Intent

A pool of jj workspaces that agents lease instead of each creating a
worktree. It works for any jj repo the user opts in, finding the pool from
the session's cwd. It replaces an earlier version that was hard-wired to one
project's paths, setup script and app selection. The user runs Claude Code and pi; opencode is dropped (its own
worktree support collided with the pool).

The workflow it serves: the user starts every agent in the base checkout (the
control plane), does manual work there, and agents lease a numbered sibling
workspace for their edits.

## Goals

- One pool per opted-in repo, named after its base checkout: `morot` is the
  control plane, `morot-1` … `morot-N` are the pool, `morot-<label>` are
  labelled workspaces claimed by name only.
- `ws init` in the base checkout opts a repo in. Without it, every hook and
  the pi extension stay out of the way.
- Same lease semantics as today: flock'd lease files, PID + start-time
  liveness, idle TTL, pinning, reassignment detection, subagent workspaces.
- Claude Code (hooks plugin) and pi (extension) share one core and one state.
- The on-disk state layout (`<parent>/.ws/<base>/leases`, `lock`) matches
  the earlier version, so existing leases stay valid after `ws init`.

## Non-goals

- opencode support.
- Plain git repos / git worktrees. jj only.
- A per-workspace setup command. Sessions start in the control
  plane and already have its instruction files loaded. Can be added later as
  an optional `setup=` config key if a need shows up.
- The enter-worktree checklist (`jj st` plus project build steps).
- The `APP` column in `ws ls`.
- The `jj edit` ask and the "`jj new` left @ non-empty" leak warning. They
  are jj advice, not pool logic; pi already gets the `jj edit` ask from this
  repo's `jj` plugin. A Claude Code version belongs in the `jj` plugin later.

## Anti-goals

- A jj repo that was never `ws init`'d becoming edit-locked or growing
  workspaces.

## Approaches

- **A. Port the zsh core and generalize it (chosen).** Keeps the proven
  lease logic (kernel-released `zsystem flock`, PID start times) and its
  test suite; hooks and pi shell out to it as today. Cost: one zsh core in an
  otherwise TypeScript repo.
- **B. Rewrite the core in TypeScript/bun.** Fits the repo's language, and
  pi could import it directly, but rewrites ~600 lines of subtle locking,
  needs a lock scheme without native flock, and adds bun startup to every
  tool call's heartbeat.

The user picked A.

## Design

### Layout

```
.claude-plugin/marketplace.json     # new: this repo as a Claude Code marketplace
plugins/ws-pool/
  .claude-plugin/plugin.json
  hooks/hooks.json
  bin/ws                            # zsh core
  bin/ws.zsh                        # shell function for humans
  pi/extension.ts                   # pi entry (from ws-pool-pi)
  src/register.ts, src/ws.ts        # pi logic, unit-tested with bun test
  test/ws-test.zsh                  # core tests
  package.json                      # pi package: extensions -> ./pi/extension.ts
```

The pi extension finds `bin/ws` relative to itself (`../bin/ws`); `WS_BIN`
still overrides.

### Pool discovery

A pool is identified by its **parent directory** `P` and **base name** `B`.
Its files live in `P/.ws/B/`:

- `config` — written by `ws init`, its presence marks the pool.
- `leases/`, `lock` — as today.

E.g. `~/source/.ws/morot/` for a base checkout `~/source/morot`.

Resolving a path (a cwd, or a file path for the edit guard): walk up from the
path; for each ancestor `D` with name `n` and parent `P`:

1. If `P/.ws/n/config` exists, `D` is the control plane of pool `n`.
2. Else, for each `-` in `n` from the right, take the prefix `p`; if
   `P/.ws/p/config` exists, `D` is workspace `n` of pool `p`.

The first match wins. No match: the path is not in a pool, and every command
that needs one either no-ops (hooks, pi) or exits with
`not in a ws pool; run 'ws init' in the base checkout` (human commands).

Hooks resolve from the hook input's `cwd`; human commands from `$PWD`; pi
from the session cwd (or the active workspace). `bin/ws` takes `--cwd` for
the commands pi calls, rather than relying on the spawn cwd.

### Config

`P/.ws/B/config`, `key=value` lines like the lease files:

| key        | default   | meaning                                   |
|------------|-----------|-------------------------------------------|
| `base`     | `trunk()` | revision new workspaces start at          |
| `max_pool` | `6`       | most numbered workspaces `ws add` creates |
| `idle_ttl` | `7200`    | seconds without heartbeat before stale    |

Missing keys take the default. The old `WS_PRIMARY`, `WS_PREFIX`,
`WS_STATE`, `WS_BASE`, `WS_MAX_POOL`, `WS_IDLE_TTL`, `WS_SETUP` environment
variables go away; tests point the core at a scratch pool by creating a
`.ws/<base>/config` in a scratch parent. `WS_DEBUG_LOG`, `WS_HOLDER_PID`,
`CLAUDE_PID` stay.

### `ws init`

Run in the base checkout (a jj repo's default workspace root, or anywhere in
it). It:

- refuses if the path already resolves to a pool (prints which);
- refuses if the checkout is not jj's `default` workspace;
- writes `P/.ws/B/config` with the defaults spelled out, and prints the path
  and the existing `B-<n>` / `B-<label>` workspaces it now treats as the pool.

Existing sibling workspaces are picked up automatically, since the pool's
members come from `jj workspace list`.

### Core changes beyond discovery

- `add_ws` numbers from 1 (`morot-1` first), filling to max + 1 as today.
- `ws ls` drops the APP column.
- `prepare` keeps `jj workspace update-stale` only; no setup call.
- `hook_create` reads `cwd` from its input to find the pool.
- The session-start control-plane message is generic (no project tools).
- The enter-worktree checklist, `leak_warning`, `runs_jj`, `hook_bash_guard`
  and the `Bash` PreToolUse entry go. After EnterWorktree the agent gets no
  extra context (the tool result already names the workspace).
- `primary` and `is-primary` take `--cwd` / `--path` and resolve the pool
  from them.
- Messages say "the control plane (`<path>`)" and name no project.

### Shell function (`ws.zsh`)

Unchanged in shape: `ws claim` cds into the claimed workspace and the precmd
heartbeat touches the lease. The lease path is no longer derived from
`WS_STATE`; `ws claim` derives it from the claimed directory
(`${dir:h}/.ws/<base>/leases/${dir:t}`), with the base name printed by the
core or resolved by a small `ws lease-path` subcommand (builder's choice).

### Claude Code plugin

Hooks: WorktreeCreate, WorktreeRemove,
PostToolUse (heartbeat and ExitWorktree release), UserPromptSubmit
(reassignment check), SubagentStop, SessionStart (control-plane message),
PreToolUse on `Edit|MultiEdit|Write|NotebookEdit` (deny in control plane).
All are fast no-ops outside a pool.

### pi extension

Port of `ws-pool-pi` (`register.ts`, `ws.ts`, their tests), changed to:

- pass the session cwd to `primary` / `check` / `is-primary`, and disable
  itself when the session cwd is not in a pool;
- drop the enter checklist from the EnterWorktree result;
- use the same generic control-plane wording as the Claude hook.

### Tests

- `test/ws-test.zsh`: the earlier suite, with the env setup replaced by a scratch
  `.ws/repo/config`; drop tests for removed features; add tests for
  discovery (control plane, numbered, labelled, base names containing `-`,
  path outside any pool), `ws init` (writes config, refuses twice, refuses
  in a non-default workspace), and hooks no-opping outside a pool.
- `bun test` for the pi register/ws units.

### Docs

README section for `ws-pool`: what it is, `ws init`, install for Claude Code
(`claude plugin marketplace add <repo>`, `claude plugin install
ws-pool@agent-things`) and pi (`pi install <abs path>`), and sourcing
`ws.zsh`. No migration notes and no references to other repos.

Nothing outside this repo is changed.

## Left to the builder

- How `ws.zsh` learns the lease path (see above).
- Marketplace name (`agent-things` suggested) and plugin version.
- Exact wording of messages, within the constraints above.
