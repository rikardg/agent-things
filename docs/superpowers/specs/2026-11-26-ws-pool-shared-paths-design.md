# ws-pool: paths shared by every workspace of a pool

## Why

Pool workspaces come and go (`ws rm`, a lost directory), and git-ignored
scratch inside them goes with them. A plan's execution ledger
(`.superpowers/sdd/<plan>/progress.md`) was lost that way with a workspace,
and a plan could not resume in another workspace because each had its own
copy. Some ignored state belongs to the pool, not to one workspace.

## What

The pool gets a shared tree, `<parent>/.ws/<base>/common/`, that mirrors a
workspace's layout. The config lists its leaves, one `shared=` line each:

```
shared=.superpowers/sdd
shared=.claude/settings.local.json
```

Whenever `ws` prepares a workspace (after `ws add`, and on every claim, by a
human, an agent or a resume), it links each leaf into it:
`<workspace>/<path>` → `<parent>/.ws/<base>/common/<path>`. A config edit
reaches existing workspaces at their next claim.

- **The link is relative** (`../../.ws/<base>/common/.superpowers/sdd` for a
  two-part path), so moving the whole parent directory keeps it working.
- **A missing leaf in `common/` is created as a directory**, with its parents.
  A file leaf is created there by hand first.
- **Only ignored paths are linked.** Git is asked in the workspace (`git
  check-ignore`), whose ignore files are at its own revision, about the path
  as the link will be: absent, or the link itself, both files to git. So a
  directory-only pattern (`dir/`) does not cover a link at `dir`, and an
  ignore line only the control plane has does not count. A refused path gets
  a note, and a link already there is removed, so a link can never be
  committed. A workspace with no git to ask gets no links, also with a note.
  (Asking the control plane, as first written, let links be committed: the
  review found both cases.)
- **A path is rejected** if it is absolute, empty or contains `.` or `..`
  components; `//` and a trailing `/` are tidied. A path inside another
  shared path is refused, and so is one whose parent in the workspace is a
  link or a file: either would make the link through another link.
- **What is already in the workspace stays:** a correct link is left as it is.
  A real file or directory at the path, or a link pointing elsewhere, is left
  alone with a note, except an empty directory, which is replaced by the link.
- **Removal follows the links, never their targets:** `ws rm` deletes the
  workspace with the link in it, and `common/` is untouched. Releasing a lease
  changes nothing.
- **The control plane gets no links:** it is never prepared, and agents don't
  edit there.
- `ws init` writes no `shared=` line, so a pool shares nothing until asked.

One plan's ledger stays one directory under `common/.superpowers/sdd/`.
Two sessions running the same plan in two workspaces now share one ledger,
which they could not before; one session per plan stays the rule.

## Approaches

- **One fixed path** (`.ws/<base>/sdd`, linked to `.superpowers/sdd`): least
  code, but every future shared thing needs a change to `ws`.
- **Mirror tree, leaves found by a marker file**: no config, but a marker
  can't sit inside a file leaf, and the config is where the pool's other
  settings are.
- **Mirror tree, leaves listed in the config** (chosen): the tree mirrors the
  workspace, the config says which entries are links, files and directories
  alike.

## Tests (test/ws-test.zsh)

- a claimed workspace has a relative link at each `shared=` path, resolving
  into `common/`, with the leaf created there;
- a file leaf created in `common/` by hand is linked as a file;
- an unignored path is not linked, with a note, and nor is one ignored only
  by a directory-only pattern;
- a path with `..` or a leading `/` is refused, and so are an empty line and a
  path inside another shared path;
- no link reaches the workspace's change (`jj diff` is empty), with a real
  directory and an uncommitted ignore line in the control plane;
- a non-empty real directory at the path is left alone; an empty one becomes
  the link;
- `ws rm` leaves `common/` and its contents in place;
- a pool without `shared=` lines gets no links and no `common/`.

README: the new config key in the table, and a paragraph on `common/`.
