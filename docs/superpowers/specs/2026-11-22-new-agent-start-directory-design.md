# new-agent: start the tab in this session's directory

## Intent

`new-agent` hands a task to a fresh agent in a new herdr tab. Step 4 of the
skill currently hunts for a checkout to start that tab in: a pane census of
the target workspace, `git -C <cwd> worktree list --porcelain`, a preference
for the main worktree over linked ones (`repo-1`, "which is where pooled
agents sit"), and a fallback to the session's own root.

That machinery answers a question the skill should not ask. Whether the child
ever needs a workspace is unknown when the tab opens, and the child's own
harness allocates one — in a ws-pool repo by `EnterWorktree`, with the pool's
hooks doing the claiming. The skill's business is the starting directory and
the tab.

Two failures came out of the census. An orchestrator read `ws ls` ("repo-1
held, repo-2 free") as a cap on how many tabs could start; the skill never
says that, but the `pooled` phrases licensed the reading, and the pool in fact
grows on demand up to `max_pool`. And the census is git-specific: in a jj repo
the listing it reads exists only because the checkout is colocated, and `jj
workspace list` is the real form.

## Goals

- One directory, chosen without a search. Nothing in the skill mentions
  capacity, leases or pools.
- A handoff into another repo still works when the request says where. This
  session was exactly that handoff — an agent-things brief dispatched from the
  noido control plane — and its brief named the path verbatim.
- A session that finds no workspace when it needs one simply waits in its tab.
  The skill promises nothing about allocation.

## Non-goals

- Teaching new-agent how the child allocates a workspace, or what happens when
  the pool is full. The child's harness owns that.
- Touching ws-pool's claiming, expiry or reassignment logic.

## Approaches

- **A. Session's start directory, or a path the request names (chosen).** The
  request's path wins when given; when another directory is only implied, name
  the presumed path and ask once.
- **B. Session's start directory only.** Cross-repo handoffs become the
  operator's. Rejected: this session is that handoff, and it would have
  started in the noido control plane with the task in agent-things.
- **C. Keep a picker, jj-native** (`jj workspace list`, first entry is the
  default). Rejected: it keeps the search, and the search is what made the
  pool look like a cap.

The operator picked A.

## Design

Step 4 becomes:

- The tab starts in the directory this session was started in — the project
  root it was launched in, not one it has moved to since. Pass it absolute;
  herdr runs no shell.
- When the request names a path, use that path.
- When the request only implies another directory (a repo name, a file in
  another project), name the path you think it means and ask once before
  opening the tab; when it implies none, ask which directory.
- Never look one up: no pane census, no `git worktree list`, no main-vs-linked
  preference, no `pooled`.

Delete the census paragraph and both candidates, and with them both `pooled`
phrases. Step 5 and the quick reference carry the same directory; the
quick-reference row loses `git worktree list`. Step 3's workspace question,
the multi-task lines, the handle rules and the report rungs are unchanged;
step 3's evidence sentence loses its reference to step 4's census.

Two places cite "a `worktree` entry in the listing" as evidence. `herdr
workspace list` has no such field — its keys are `active_tab_id`,
`agent_status`, `focused`, `label`, `number`, `pane_count`, `tab_count` and
`workspace_id` — so both sentences lose it and rest on labels, tab labels and
a pane's `cwd`.

## Adjacent ws-pool findings

Checked alongside this change; no skill wording depends on them.

- Lease expiry is handled: pid + start-time liveness, `idle_ttl` (7200 in
  noido), pinning, heartbeats from both harnesses, and `reassigned` after a
  steal. No change.
- `ws ls` prints no pool size. Add used/max to its footer: free rows are not a
  cap, and a count says so without teaching the mechanism.
- `ws rm --force` on a live workspace deletes the directory, and the pi
  extension then ignores the resulting null `check`, so the session's tools
  keep a dead cwd. Fix when convenient.
- Whether `hook-guard` should deny edits in another session's live lease is
  open. Nothing starts a session there deliberately now, so it can wait.

## What is left to the builder

The exact wording, and whether `herdr tab create` needs `--cwd` at all — if
herdr defaults it to the caller's directory, the flag goes and the skill says
only "start it where this session started".
