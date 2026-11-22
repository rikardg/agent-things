# new-agent start directory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `new-agent` start the herdr tab in the directory this session was started in, dropping every checkout hunt and every word that lets a reader treat workspace availability as a cap.

**Architecture:** A prose-only change to one skill file. Step 4 stops searching (no pane census, no version-control listing, no main-vs-linked preference) and states one rule in four bullets; step 5, the quick reference and the common-mistakes table carry the same rule; the two places that claim `herdr workspace list` shows a `worktree` field are corrected, since it has no such field. No script, hook or test file changes.

**Tech Stack:** Markdown skill file consumed by pi and Claude Code; verification is `grep` plus a read-through, because nothing in the repo tests skill prose.

**Spec:** `docs/superpowers/specs/2026-11-22-new-agent-start-directory-design.md`

## Global Constraints

- The file is `plugins/new-agent/skills/new-agent/SKILL.md`; change only it.
- After the change these words appear nowhere in the file: `git`, `pool`, `lease`, `max_pool`, `worktree`, `checkout`, `census`. (`ws` as a shell variable in step 5 is fine.)
- Keep the file's voice: second person, lowercase-ish, short declaratives, no bullet that restates its neighbour.
- Paths are passed absolute, never `~`: herdr runs no shell.
- The skill must not promise anything about how or when the child obtains a working copy, nor what happens when none is available.
- `--cwd` stays on `tab create` / `workspace create`; dropping it is a separate question (whether herdr defaults to the caller's directory is unverified).
- Out of scope: the spec's Adjacent ws-pool findings (`ws ls` pool count, `ws rm --force`, `hook-guard` scope). They are session TODO items W1-W3 and land in their own change.

## Review Focus

- A reader still finds a number to count: any mention of availability, free rows or a cap. Pinned by the `pool|lease|max_pool` grep in Task 1.
- A reader still infers a version-control dependency, or a way to look a path up. Pinned by the `git|checkout|census` grep in Task 1.
- A session that already moved into another directory hands the child that path. Pinned by the "not one it has moved to since" sentence, grepped in Task 1.
- A task for another repo whose directory is only implied gets a silently guessed path. Pinned by the "ask once" sentence, grepped in Task 1.
- A task naming a repo but no directory starts somewhere arbitrary. Pinned by the "ask which directory" sentence, grepped in Task 1.
- A reader trusts `herdr workspace list` to show a `worktree` field it does not have. Pinned by the `worktree` grep in Task 2.

---

### Task 1: Rewrite step 4 and carry the rule through

**Files:**
- Modify: `plugins/new-agent/skills/new-agent/SKILL.md` (step 3 evidence line, step 4 entirely, step 5's two commands, the quick-reference row)

**Interfaces:**
- Consumes: nothing.
- Produces: the phrase "this session was started in" (step 4's subject), and the four-bullet rule that Task 2 leaves untouched.

- [ ] **Step 1: Replace the step 3 evidence sentence**

In step 3, the Clear-match bullet (around line 143-148), replace the sentence that lists the evidence so it no longer mentions a listing field or a census:

Old:

```
  repo, and nothing contradicts it — its tab labels, a `worktree` entry in the
  listing, or a pane's `cwd` from step 4's census, which you may run before
  asking. A label counts by what it says, not by what the conversation suggests
```

New:

```
  repo, and nothing contradicts it — its tab labels, or a pane's `cwd` (run
  `herdr pane list --workspace <workspace_id>` before asking). A label counts
  by what it says, not by what the conversation suggests
```

- [ ] **Step 2: Replace step 4 whole**

Replace everything from `## 4. Pick the checkout it starts in` through the
"ask which checkout to use before opening anything." sentence (lines 162-195)
with exactly:

```markdown
## 4. Pick the directory it starts in

The tab starts in the directory this session was started in. Pass it absolute —
never `~`, because herdr takes a path and runs no shell. It is the directory
this session was launched in, not one it has moved to since: if you are
working in one, its path is not this one.

- **The request names a path**: use that path.
- **It only implies another directory** (a repo name, a file in another
  project): name the path you think it means and ask once before opening the
  tab. When it implies none, ask which directory.
- **Never look one up.** Not from the panes, the workspace listing or a
  version-control command: a path the conversation does not actually give is
  one to ask for.

Whether the new agent ever needs a working copy of its own is not this skill's
question, and is unknown when the tab opens: it finds its bearings, and if it
wants one it allocates it the way its harness always does. Nothing here caps
how many tabs a run opens — every task gets one.
```

- [ ] **Step 3: Carry it through step 5**

Two command blocks in step 5 say `--cwd <absolute checkout>`. Replace both with
`--cwd <absolute directory from step 4>`. The prose around them (labels, the
new-workspace shortcut, the multi-task reuse) is unchanged.

- [ ] **Step 4: Carry it through the quick reference**

Replace the checkout row (around line 341) with:

```
| directory | the absolute directory from step 4: this session's start directory, or a path the request names |
```

- [ ] **Step 5: Add the common-mistakes row**

Append to the common-mistakes table:

```
| Hunting for the child's working copy | It starts in this session's directory; a working copy it needs is its own business |
```

- [ ] **Step 6: Verify the words are gone**

```bash
cd /home/rikard/hack/agent-things
f=plugins/new-agent/skills/new-agent/SKILL.md
grep -nE '\bgit\b|pool|lease|max_pool|checkout|census' $f
grep -nE '\bws\b' $f
```

Expected: the first grep prints nothing. The second prints only the two lines
in step 5 that use `ws` as a shell variable (`ws=$(herdr workspace create …)`).
Any other hit is a leftover to fix before committing.

- [ ] **Step 7: Verify the new rule is present and unambiguous**

```bash
cd /home/rikard/hack/agent-things
grep -nE 'started in|moved to since|ask once|ask which directory|Never look one up|caps' \
  plugins/new-agent/skills/new-agent/SKILL.md
```

Expected: six matches, one per sentence of the new step 4 plus the step 4
heading's neighbour. Read step 4 top to bottom once: a reader must be able to
pick a directory without opening another file or running a command.

- [ ] **Step 8: Commit**

```bash
cd /home/rikard/hack/agent-things
git add plugins/new-agent/skills/new-agent/SKILL.md
git commit -m "fix: start the new-agent tab in this session's directory"
```

---

### Task 2: Drop the imagined `worktree` field

**Files:**
- Modify: `plugins/new-agent/skills/new-agent/SKILL.md` (common-mistakes row, around line 365)

**Interfaces:**
- Consumes: Task 1's file state; nothing else.
- Produces: nothing later tasks use.

- [ ] **Step 1: Confirm the field does not exist**

```bash
timeout 15 herdr workspace list | jq -r '.result.workspaces[0] | keys[]'
```

Expected: `active_tab_id`, `agent_status`, `focused`, `label`, `number`,
`pane_count`, `tab_count`, `workspace_id`. No `worktree`.

- [ ] **Step 2: Rewrite the common-mistakes row**

Old:

```
| Declaring a clear workspace match the labels do not support | Labels, tab labels, a `worktree` entry and a pane's `cwd` are the evidence; don't argue a label into a match |
```

New:

```
| Declaring a clear workspace match the labels do not support | Labels, tab labels and a pane's `cwd` are the evidence; don't argue a label into a match |
```

- [ ] **Step 3: Verify**

```bash
cd /home/rikard/hack/agent-things
grep -n 'worktree' plugins/new-agent/skills/new-agent/SKILL.md
```

Expected: no output.

- [ ] **Step 4: Commit**

```bash
cd /home/rikard/hack/agent-things
git add plugins/new-agent/skills/new-agent/SKILL.md
git commit -m "fix: new-agent no longer claims a worktree field herdr lacks"
```

---

### Task 3: Whole-file read-through

**Files:**
- Read: `plugins/new-agent/skills/new-agent/SKILL.md` (whole file)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: nothing; the gate before the final review.

- [ ] **Step 1: Read the file end to end**

Check, in order, and fix in place anything that fails:

1. Step 3's evidence sentence names only things `herdr workspace list` / `tab list` / `pane list` actually show.
2. Step 4's four bullets do not contradict each other: a named path wins, an implied one is asked about, nothing is looked up.
3. Step 4 says nothing about how or when a working copy is obtained.
4. Step 5's commands and prose match step 4's directory, and the multi-task paragraph still reads.
5. The quick reference's directory row matches step 4.
6. The common-mistakes table has no row describing the deleted census, and
   carries the new "Hunting for the child's working copy" row.

- [ ] **Step 2: Final grep sweep**

```bash
cd /home/rikard/hack/agent-things
f=plugins/new-agent/skills/new-agent/SKILL.md
grep -nE '\bgit\b|pool|lease|max_pool|worktree|checkout|census' $f
git status --porcelain
```

Expected: no grep output; `git status` clean if Step 1 changed nothing, else one
uncommitted edit to commit with a `fix:` message describing it.
