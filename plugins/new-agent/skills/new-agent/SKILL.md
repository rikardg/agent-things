---
name: new-agent
description: 'Use when the operator wants a task handed off to a fresh agent in a new herdr tab — "/new-agent <task>", "start a new agent on X", "hand this to another session", "spin up an agent for task B".'
disable-model-invocation: true
argument-hint: '<what the new agent should work on>'
---

# new-agent — hand a task to a fresh agent in a new herdr tab

The argument says what the new agent should work on: an item on the session's
TODO list, something only discussed in this conversation, or a fresh request.
Resolve it first, from the TODO list when the session has one and from the
conversation otherwise — a subagent or a fresh session often has no list of its
own. If it is genuinely ambiguous which task is meant, ask before you write the
brief or open a tab.

Where a step says "ask", use the harness's question tool if it has one
(`AskUserQuestion` on Claude Code) and a plain blocking question otherwise.

## 1. Check herdr

```bash
herdr status        # is the server running?
```

Without a running server there is no tab to open. Write the brief anyway
(step 2), print its absolute path and the one-line prompt so the operator can
paste them, say plainly that no tab was opened, and stop.

## 2. Write the brief

Write the handoff as you would when handing this task to an existing agent: the
task, the context and decisions from this conversation that the new agent
cannot recover, and pointers (files, revisions, MR/issue numbers). Don't
restate what the target repo's own instructions or memory already give it.

State the disk facts the task depends on — what already exists, what is
uncommitted — so the new agent doesn't redo or revert work that is already
done.

Put it outside every repo:

```bash
brief="${TMPDIR:-/tmp}/new-agent-<slug>.md"    # TMPDIR keeps it off a shared /tmp
```

Make the prompt a single line pointing at it, absolute path and all:

    Read /var/folders/…/new-agent-foo.md and work on the task described there.

An absolute path avoids shell quoting trouble and the macOS limit on long
command lines.

## 3. Pick the herdr workspace

The operator groups tabs into workspaces by topic, typically one per app plus
broader ones (framework, tooling, local setup). Herdr stores no purpose for a
workspace, so infer it from the labels and the tabs already in each:

```bash
herdr workspace list                        # workspace_id + label for each
herdr tab list --workspace <workspace_id>   # tab labels, per workspace
```

Work the mapping out from the live labels every time rather than from a
remembered table; it drifts as workspaces come and go.

- **Clear match**: the task plainly belongs with the tabs of exactly one
  workspace — an app that has a workspace of its own, or a repo whose tabs all
  live in one place. Use it without asking.
- **Unclear**: two or more fit about equally, the topic spans several, or the
  only fit is a broad or catch-all workspace (`tooling`, `local stuff`, `misc`)
  whose tabs share a genre rather than an app or a repo. Ask: your guess first
  with a one-line reason ("tooling: sibling of the 'ci explain' tab"), then the
  next one or two candidates. Offer "new workspace <name>" as one of the
  answers when the repo will likely accrete tabs of its own. Open nothing before
  the answer.
- **Nothing fits**: don't create a workspace yourself. Offer "new workspace
  <name>" as one of the answers to that question.

## 4. Pick the checkout it starts in

The new agent must start in the checkout of the repo the task is about. Two
candidates, in this order:

1. **A neighbour in the target workspace that has that repo.** Agents report
   the directory they were launched in — `cwd`, not `foreground_cwd`, which
   drifts into a leased workspace — so a pooled repo shows its control checkout
   rather than a lease:

   ```bash
   herdr agent list \
     | jq -r '.result.agents[] | select(.workspace_id == "<workspace_id>") | .cwd' \
     | sort | uniq -c | sort -rn
   ```

   Take a cwd whose repo (`git -C <cwd> rev-parse --show-toplevel`) is the repo
   the task is about. When several match, the most common one wins; where they
   disagree, prefer the repo's base checkout over a leased workspace inside it
   — the new agent starts where leases are handed out, not inside one.
2. **The root of your own session** (`git rev-parse --show-toplevel`, else the
   cwd), when the task is about your repo and no neighbour has it.

Pass it absolute — never `~`, because herdr takes a path and runs no shell.
If neither candidate is the task's repo, ask which checkout to use before
opening anything.

## 5. Open the tab

Label it in the style of the target workspace's existing tabs: a short
descriptive phrase, mostly lowercase ("observable reads after await"). The
label carries the meaning; the agent keeps its own session name.

```bash
herdr tab create --workspace <workspace_id> --cwd <absolute checkout> \
  --label "<label>" --no-focus
```

Read the new pane id out of the response (`.result.root_pane.pane_id`) rather
than predicting it.

## 6. Start the agent

Start the harness you are running in, unless the request names another:

| This session | `--kind` |
|---|---|
| `PI_CODING_AGENT` is set (pi) | `pi` |
| `CLAUDECODE` or `CLAUDE_CODE_ENTRYPOINT` is set (Claude Code) | `claude` |

```bash
herdr agent start <handle> --kind <pi|claude> --pane <pane_id>
```

If neither variable is set, ask which kind; `herdr agent start --help` lists
the values this herdr knows. When both are set — pi started from inside a
Claude Code pane inherits its variables — pi wins.

- `<handle>` is herdr's name for the pane occupant — the agent shows up under
  it afterwards — not the agent's own session name. Slugify the label to
  `[a-z][a-z0-9_-]{0,31}`: lowercase it, `[^a-z0-9]+` to `-`, trim the `-`,
  trim to 32 characters.
- Keep the handle unique among live agents:
  `herdr agent list | jq -r '.result.agents[].name // empty'`, then append
  `-2`, `-3`, … until it is free.
- `agent start` wants the pane at its shell prompt; a fresh tab is.
- `agent_not_ready` means a startup dialog (trust prompt, update notice) is in
  the way. Read the pane (`herdr agent read <pane_id>`), show the operator what
  is on it and what it wants, and stop. Answering it is not this skill's call.

## 7. Prime it

```bash
herdr agent prompt <pane_id> "Read <absolute brief path> and work on the task described there."
```

No `--wait`: the turn belongs to the new agent, and `agent start` succeeding
already means it was ready for input.

## 8. Report

One line: the workspace and tab label, and the new agent's session id:

```bash
herdr agent get <pane_id> | jq -r '.result.agent.agent_session.value'
```

The id is there as soon as `agent start` succeeds.

Leave the TODO item where it is. Marking it done — or even handed off — is the
operator's call.

## Quick reference

| What | Command |
|---|---|
| server up? | `herdr status` |
| brief | `${TMPDIR:-/tmp}/new-agent-<slug>.md` |
| workspaces | `herdr workspace list`, `herdr tab list --workspace <id>` |
| checkout | `herdr agent list \| jq -r '.result.agents[] \| select(.workspace_id=="<id>") \| .cwd'` |
| tab | `herdr tab create --workspace <id> --cwd <abs> --label "<label>" --no-focus` |
| start | `herdr agent start <handle> --kind <pi\|claude> --pane <pane_id>` |
| prime | `herdr agent prompt <pane_id> "<one line>"` |
| report | `herdr agent get <pane_id> \| jq -r '.result.agent.agent_session.value'` |

## Common mistakes

| Mistake | Reality |
|---|---|
| Writing the brief before the task is settled | The brief is the task; resolve it or ask, then write |
| `--cwd ~/src/repo` | herdr runs no shell — pass the absolute path |
| Hardcoding one harness | Start the kind the operator is running, unless the request names another |
| Taking the handle from the label unchecked | Handles are unique among live agents; check `agent list` first |
| `--wait` on the prompt | The turn is the new agent's; you would sit waiting on it |
| Creating a workspace yourself | Ask; the layout is the operator's |
