---
name: jj
description: 'Working with jujutsu (jj). Use when the checkout is jj-managed and you need to commit, describe, squash, split, rebase, move a bookmark, resolve conflicts, check every revision with `jj run`, or read jj output.'
---

# Jujutsu (jj)

This checkout is jj-managed: drive it with `jj`, not `git`. Commits,
descriptions, bookmarks, and the working copy all belong to jj. Read-only
`git` (`log`, `diff`, `show`, `status`, `stash list`/`show`, and `branch`
listings with no bare name) is fine. `git` writes, history rewrites, branch
creation and branch deletion are refused.

The rule is per checkout: a directory with a `.jj` is jj-managed; a plain
`git clone` elsewhere (a tap repo, for example) is ordinary git.

## Workspaces

A jj repo can have several working copies on disk, each with its own `@`.
Commits and bookmarks are shared. `@` and `@-` mean "this workspace's
working copy and its parent" — another session can move them if it takes
the workspace. When a target must be a specific commit, name its change id;
use `@` only for "whatever I am editing now".

Bookmarks are repo-global labels: `jj bookmark create/set` and `jj git push`
affect every workspace in the repo. Before creating, moving or pushing one,
check the target with `jj log -r <change>` and `jj bookmark list <name>`.

If the checkout is a leased workspace, the lease is the authority: do not
create or move bookmarks, start changes, or push from a workspace you do not
currently hold. On returning after a gap, check `jj log -r '@|@-'` and the
lease before the first dependent command.

## Command mapping

| Git | jj |
|---|---|
| `git status` | `jj status` (`jj st`) |
| `git log` | `jj log` |
| `git diff` | `jj diff` |
| `git commit -m <msg>` | `jj commit -m <msg>` (describe `@`, then start a new `@`) |
| `git checkout -b <name>` | `jj bookmark create <name>` |
| `git push` / `git pull` | `jj git push` / `jj git fetch` (a fetch asks first) |
| `git rebase -i` / fixup | `jj squash`, `jj split`, `jj describe -r` (check `conflicts()` after a squash) |
| `git add` | nothing: jj snapshots the working copy on every command |

## Committing is not describing

`jj describe` rewrites the description of the change you point it at. It does
not finalise anything, and it does not start a new change. Edits keep landing
in the same working-copy change `@` until you create a new one:

- describe `@`, then `jj new` — one change for the work just done, fresh `@`
- `jj commit -m <msg>` — the shorthand for exactly that pair

So "commit this" means `jj commit -m …`, and "amend" means `jj describe -m …`
on the change that is already there. `git add` has no counterpart; jj
snapshots the working copy at the start of every command.

`jj commit` takes the whole working copy, not a selection: a file restored
for inspection or a second fix in the tree goes in too. To split by file,
`jj new <base>`, `jj restore --from <old> -- <file>`, `jj commit -m …`,
then repeat; `jj split` does it interactively.

## Pushing and abandoning

`jj git push` is already lease-like: it updates the remote only if the
remote has not moved since the last fetch. It has no `--force` or
`--force-with-lease` flag.

If a branch was created on the wrong commit:

- If it should not exist, `jj bookmark delete <name>` then
  `jj git push --bookmark <name>` (this pushes the deletion). No force.
- If it should exist at another commit, `jj bookmark set <name> -r <change>
  --allow-backwards`, then `jj git push --bookmark <name>`. A plain push is
  enough.
- If jj refuses because the remote moved, `jj git fetch`, re-check, and push
  again. Do not reach for `git push --force`.

`jj abandon` deletes bookmarks pointing at the abandoned commits and marks
them deleted for the next push. Move the bookmark first (`jj bookmark set -r
<new> --allow-backwards` if it is not a forward move) or re-create it with
`jj bookmark set`. `jj bookmark forget` only forgets the local name; it does
not propagate. A deleted bookmark is recreated with `set`, not `create`.

Never leave a stray branch on another session's commit.

## Describing without an editor

`jj describe` opens `$EDITOR`. To avoid it:

- `jj describe -m "message"` — `@`
- `jj describe -r <rev> -m "message"` — a specific revision (`@-` parent, `@--` grandparent)
- `jj describe --stdin` — read the description from stdin, e.g. `printf 'subject\n\nbody\n' | jj describe --stdin`
- `jj commit -m "message"` — describe `@`, then start a new `@`

Never pass `--editor` when scripting; it forces the editor open even with
`-m`. `-m ""` clears a description. Multi-line bodies work in one `-m`
argument, but `--stdin` is clearer.

## Short change IDs

When the operator names a change by a prefix — "explain ovv", "rebase onto
qkx" — pass the prefix straight to jj: `jj show ovv`, `jj log -r ovv`. jj
resolves it against the default revset.

Do not resolve a prefix by grepping `jj log -r all()`: `all()` digs through
the entire history, so a prefix that is unique among the changes that matter
looks ambiguous there. If jj says the prefix is ambiguous, extend it.

## Resolving conflicts

jj materialises conflicts in the files rather than stopping at a rebase.
Work from the bottom of the stack upward:

1. `jj new <conflicted change>` for the lowest conflicted commit.
2. Edit the conflicted file(s). The markers are jj's diff style:
   `<<<<<<< destination`, `||||||| base`, `=======`, `>>>>>>> rebased revision`.
3. `jj squash` the resolution into the original change.
4. Continue to the next conflicted change; stop when
   `jj log -r 'conflicts() & ::@'` is empty. `jj st` only looks at `@`.
5. Leave the empty working-copy commit back on top of the branch:
   `jj new <tip>`. The working tree is then the tip's tree, so one build or
   test run exercises every commit's combined result.

## Squashing can leave a conflict behind

`jj squash --from <fixup> --into <target>` applies the fixup to the target.
If the fixup was written against a later revision's content, the target can
become conflicted; jj prints `New conflicts appeared in N commits` and
carries on. The tip can still be clean: a descendant may already carry the
resolution, so `jj st` and `jj resolve --list` at `@` report nothing while
markers sit below. The squash can also leave the source behind as a
sibling, its content duplicated.

Ask jj, not the working copy:

- `jj log -r 'conflicts() & ::@'` — conflicted revisions in this stack.
- `jj log -r <source>` / `jj diff -r <source>` — did the source survive
  the squash? If so, `jj abandon` it.
- `jj resolve --list -r <rev>` — which files conflict in one revision.

The general repair is the workflow above: `jj new <conflicted>`, edit the
markers, `jj squash`. If a descendant's tree already is the resolution,
`jj squash --from <descendant> --into <conflicted>` also works, but it
brings that descendant's other changes with it. `jj op log` / `jj op
restore` has every earlier state.

## `jj run` across revisions

`jj run` checks out each revision of a revset into a scratch working copy,
runs a command there, and by default amends whatever it changed back into
that revision. For "does every commit in this MR compile / is prettier happy
with all of them", pass `--ignore-changes` so the run is read-only and
nothing is amended. Drop it only when asked to *fix* the changes.

## Commit message content

The description text follows the host repo's own conventions; read its
history before composing. This skill covers the mechanics, not the style.
