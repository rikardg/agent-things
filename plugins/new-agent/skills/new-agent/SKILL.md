---
name: new-agent
description: 'Hand a task to a fresh agent in a new herdr tab, explicitly: "/skill:new-agent <task>". Hidden from automatic invocation on purpose.'
disable-model-invocation: true
argument-hint: '<task or TODO item; several with "one agent for each">'
---

# new-agent — hand a task to a fresh agent in a new herdr tab

The argument names the task the new agent should work on: an item on the
session's TODO list (`I1`), something only discussed in this conversation, or a
fresh request. It reaches you appended to this skill block as an ordinary user
request, but it describes the child's task, not yours.

Resolving it is your work: read the TODO entry, collect the context and
pointers from this conversation, write the brief. Performing it is not: never
greet, answer, file, commit or build on its behalf in this session — the brief
says what to do, the new agent does it. That holds when the argument reads like
an instruction to you ("say hi and wait for me") and when it is a bare item id:
forwarding `I1` would hand the child nothing, so spell the item out.

If it is genuinely ambiguous which task is meant, ask before you write the brief
or open a tab. An argument that reads like an instruction to you is not
ambiguous, it is the child's task. No argument: ask what the new agent should
work on; write no brief, open no tab.

An id that resolves to nothing — this session has no TODO list, or no item has
that id — is treated the same way: ask the operator what the task is. Do not
reconstruct it from the conversation and hope.

## One tab, unless told otherwise

One invocation opens one tab. When the argument names several tasks and asks
for it — "I1 I3, one agent for each", "one each" — run the whole procedure once
per task: its own brief, tab, handle and prompt, and labels that tell them
apart. Several tasks named with no such instruction: ask whether they meant one
each before opening anything. With several tasks, ask the workspace and
checkout question once per project — tasks that share a repo share the answer,
tasks in different repos get their own — and report the tabs together, saying
which ones are up if one fails.

Where a step says "ask", use the harness's question tool if it has one
(`AskUserQuestion` on Claude Code) and a plain blocking question otherwise.

## 1. Check herdr

```bash
herdr status --json | jq -e '.server.running' >/dev/null
```

`herdr status` itself exits 0 whether or not the server is up, so judge by
`.server.running` — at the top level of `--json`, not under `.result`. Without
a running server there is no tab to open: once the task and its shape — one
tab, or one each — are resolved, write the brief anyway (step 2), print its
absolute path and the one-line prompt so the operator can paste them, say
plainly that no tab was opened, and stop. With no argument yet there is
nothing to brief; ask first.

If `HERDR_ENV` is not `1` you are not in a herdr pane, and herdr's own rule is
to stop rather than control a session from outside: say so, and ask the
operator to run this from the pane that should receive the report. Only on
their explicit instruction run against a named session (`--session <name>` on
every command) — and then you have no pane in it, so step 2's herdr rung is
gone: give the child intercom only if you have it yourself, and the file. No
pane reports to you there, so the operator must read `<brief>.report`. Ids and
names are scoped per server, so a pane id from another session can be a
different agent, or none.

## 2. Write the brief

Write the handoff as you would when handing this task to an existing agent: the
task, the context and decisions from this conversation that the new agent
cannot recover, and pointers (files, revisions, MR/issue numbers). Don't
restate what the target repo's own instructions or memory already give it.

State the disk facts the task depends on — what already exists, what is
uncommitted — so the new agent doesn't redo or revert work that is already
done.

Tell it how to report back. The child must name *you*, and only the brief can
say how: write **literal ids**, never a variable name — `$PI_SESSION_ID` and
`$HERDR_PANE_ID` expand inside the child to the child, so a copied variable
sends the report to itself and nobody notices. Give the channels in this order,
and write every one that can reach you — tell the child to use the first that
delivers:

1. **intercom**, only when *you* run pi with pi-intercom and so does the child —
   your session id, which intercom takes in full. Yours is `$PI_SESSION_ID` as
   you write the brief; paste its value, don't name the variable. A parent
   without pi-intercom has no id to paste: leave this rung out, never guess one.

       When you are done, call intercom({action: "send",
       to: "<the parent's session id, pasted>",
       message: "<one line: what changed, what to check>"}) once.

   It arrives with the sender's name and cwd attached, does not touch your
   input line, confirms delivery, and works from any pane. A working parent
   receives it at once.
2. **herdr**, when the child has no intercom and you are in a pane (Claude
   Code, codex, pi without the extension): `herdr agent prompt "<the parent's
   pane id, pasted>" "<one line>"`. It lands as if you had typed it, so ask the
   child to say in the line that it is a report — otherwise it reads as the
   operator.
3. **a file**, when no other rung can deliver: append the line to `<brief
   path>.report`.

Every rung is a claim about both ends — you can receive it, and the child can
send it. Check both before writing one: a rung your side cannot receive is
worse than no rung, because the parent then stops and waits for nothing.

`herdr agent list` carries `pane_id` and each agent's session file, whose name
embeds the session id — but a child can only match one to you from a fact you
gave it, and an unnamed session's intercom name is a runtime alias besides. So
paste the ids: the brief is the only place it can learn them.

Put it outside every repo, in a file that cannot already exist:

```bash
brief="$(mktemp "${TMPDIR:-/tmp}/new-agent-XXXXXX")"    # no shared /tmp collisions
```

One brief per task, so a multi-task run gets one file each.

Make the prompt a single line pointing at it, absolute path and all:

    Read /tmp/new-agent-a1b2c3 and work on the task described there.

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

- **Clear match**: exactly one workspace's label names the task's project or
  repo, and nothing contradicts it — its tab labels, a `worktree` entry in the
  listing, or a pane's `cwd` from step 4's census, which you may run before
  asking. A label counts by what it says, not by what the conversation suggests
  it "really means": if you have to argue for it, it is not clear.
- **Unclear**: two or more labels fit about equally, the task spans several
  projects, or the only fit is a label that names a genre rather than a project
  (`tooling`, `local stuff`, `misc`). Ask: your guess first
  with a one-line reason ("tooling: sibling of the 'ci explain' tab"), then the
  next one or two candidates. Offer "new workspace <name>" as one of the
  answers when the repo will likely accrete tabs of its own. Open nothing before
  the answer.
- **Nothing fits**: don't create a workspace yourself. Offer "new workspace
  <name>" as one of the answers to that question; if the operator picks it,
  that choice is the instruction to create it. Step 5 has the command, and it
  replaces `tab create` rather than preceding it.

## 4. Pick the checkout it starts in

The new agent must start in the checkout of the repo the task is about. Do this
after step 3: the workspace answer decides what there is to look at. A "new
workspace <name>" answer only means that workspace has no panes yet; the
session's other panes still do, so census those (`herdr pane list` without
`--workspace`) and then use the candidates below in order. Take a path the
task, a pane or your own root actually gives; never reconstruct one from the
conversation.

The candidates, in this order:

1. **A neighbour in the target workspace that has that repo.** Every pane has
   a `cwd`, agent or not; `agent list` hides agent-less tabs, which is exactly
   where a checkout often sits:

   ```bash
   herdr pane list --workspace <workspace_id> | jq -r '.result.panes[].cwd'
   ```

   Take a `cwd` whose repo (`git -C <cwd> rev-parse --show-toplevel`) is the
   repo the task is about. `cwd` is the pane's shell directory (it follows
   `cd`); `foreground_cwd` tracks the foreground process. When several match,
   prefer the main worktree — the first entry of
   `git -C <cwd> worktree list --porcelain` — over linked worktrees such as
   `repo-1`, which is where pooled agents sit; then take the most common.
2. **The root of your own session** (`git rev-parse --show-toplevel`, else the
   cwd), when the task is about your repo and no neighbour has it — unless
   that root is itself a linked worktree (a pooled lease), in which case use
   its main worktree.

Pass it absolute — never `~`, because herdr takes a path and runs no shell.
If neither candidate is the task's repo, ask which checkout to use before
opening anything.

## 5. Open the tab

Label it in the style of the target workspace's existing tabs: a short
descriptive phrase, mostly lowercase ("observable reads after await"). In a
workspace you just created there are no existing tabs to copy — label after
the task. The label carries the meaning; the agent keeps its own session name.

```bash
herdr tab create --workspace <workspace_id> --cwd <absolute checkout> \
  --label "<label>" --no-focus
```

Read the new pane id out of the response (`.result.root_pane.pane_id`) rather
than predicting it.

When the operator picked "new workspace <name>", `workspace create` is the tab:
it already opens a root tab and pane, so also running `tab create` leaves a
second, empty tab behind.

```bash
herdr workspace create --label "<name>" --cwd <absolute checkout> --no-focus
# -> .result.workspace.workspace_id, .result.tab.tab_id, .result.root_pane.pane_id
herdr tab rename <tab_id> "<label>"
```

Continue at step 6 with `.result.root_pane.pane_id`. The tab is `.result.tab`,
not `.result.root_tab`.

With several tasks, `workspace create` runs once and the id is kept — capture
it, `ws=$(herdr workspace create … | jq -r '.result.workspace.workspace_id')` —
and every later task skips step 3 and opens `tab create --workspace "$ws"`.
Re-running `workspace create` per task would leave workspaces sharing a label
with one tab each. Tasks in *different* projects are not one question: a later
task whose project no workspace names gets its own, and on "new workspace
<name>" its own `workspace create`.

## 6. Start the agent

Start the harness you are running in, unless the request names another:

| This session | `--kind` |
|---|---|
| `PI_CODING_AGENT` is set (pi) | `pi` |
| `CLAUDECODE` or `CLAUDE_CODE_ENTRYPOINT` is set (Claude Code) | `claude` |

```bash
herdr agent start <handle> --kind <kind> --pane <pane_id>
```

If neither variable is set, ask which kind; `herdr agent start --help` lists
the values this herdr knows. When both are set, either can be the outer one —
pi exports `PI_CODING_AGENT` to its children, so a Claude Code started from a
pi session has both — so ask which harness to start.

Agent flags go last, after `--`; anything before it is herdr's, and a misplaced
flag is a syntax error. A model, when the request names one:

```bash
herdr agent start <handle> --kind pi --pane <pane_id> -- --model opencode-go/glm-5.3-flash:high
```

Pass only what the request asked for; otherwise the child keeps the operator's
default model.

- `<handle>` is herdr's name for the pane occupant — the agent shows up under
  it afterwards — not the agent's own session name. Build it to
  `[a-z][a-z0-9_-]{0,31}`: lowercase the label, `[^a-z0-9]+` to `-`, trim `-`
  from both ends; if it is empty or starts with a digit, prefix `a-`; then cut
  the base to 29 characters. Anything else is rejected with
  `invalid_agent_name` — and the tab is already open by then.
- Keep it unique among live agents:
  `herdr agent list | jq -r '.result.agents[].name // empty'`. If it is taken,
  append `-2` … `-99` to the 29-character base. Only a full 29-character base
  would overflow at `-100` (33 characters, rejected); the range stops at `-99`
  either way, so the 98th collision means stop and report it — the tab is
  already open and cannot be named. Re-cutting a full-length name would make
  the suffix a no-op and the loop never end.
- `agent start` wants the pane at its shell prompt; a fresh tab is.
- `agent_not_ready` means a startup dialog (trust prompt, update notice) is in
  the way. Read the pane (`herdr agent read <pane_id>`), show the operator what
  is on it and what it wants, and stop. Answering it is not this skill's call.
  Once the operator clears it — confirmed by `herdr agent get <pane_id>`
  reporting `idle`, which herdr requires before prompting — send the step 7
  prompt; don't run `agent start` again.
- Any other failure — `cli:agent:start:timeout` (30 s default),
  `agent_name_taken`, `agent_kind_mismatch`, `agent_pane_unavailable` — leaves
  the tab open with nothing confirmed in it. herdr writes one JSON object on
  stderr and exits 1, and a timeout does not prove the agent never launched:
  read the pane (`herdr agent read <pane_id>`) first. Then report the tab, the
  error code and what the pane shows, say no agent is confirmed running there,
  and stop. Leave the tab: closing it is not this skill's call.

## 7. Prime it

```bash
herdr agent prompt <pane_id> "Read <absolute brief path> and work on the task described there."
```

No `--wait`: the turn belongs to the new agent, and `agent start` succeeding
already means it was ready for input. That does not prove a turn started —
herdr says submission alone proves only that text and Enter were written — so
one `herdr agent get <pane_id>` is worth a look: still `idle`, and you say the
prompt may not have been picked up rather than reporting the child as working.

Then stop. The report comes to you on whichever rung you gave: intercom wakes
an idle parent and steers a busy one at the next boundary, and a herdr report
arrives as input. Don't `herdr agent wait` on the child — it matches the pane's
lifecycle state, not the task or the turn, and it holds your turn open where
the operator cannot reach you. Wait only when no rung you can give reaches you
— no intercom on your side and no pane — and you cannot continue without it,
and read the pane after the wait.

`agent_blocked` means the child sits at a dialog (approval, question) before the
prompt could be sent: `herdr agent read <pane_id>`, show the operator, stop.
Never answer it for them; the resume is the same as `agent_not_ready` — the
operator clears it, `agent get` shows `idle`, and this prompt is sent again.

## 8. Report

One line per tab: the workspace and tab label, and the session file herdr
reports for the new agent:

```bash
herdr agent get <pane_id> | jq -r '.result.agent.agent_session.value // empty'
```

It is there as soon as `agent start` succeeds. If it comes back empty, say the
session is not reported yet rather than inventing a path.

Give the operator the brief's path too. A child whose report channel fails
appends its line to `<brief path>.report`, and nothing watches that file: an
intercom report arrives as a message, a herdr report arrives as input, but that
one waits to be read.

Leave the TODO item where it is. Marking it done — or even handed off — is the
operator's call.

## Quick reference

| What | Command |
|---|---|
| server up? | `herdr status --json \| jq -e '.server.running'` |
| brief | `brief=$(mktemp "${TMPDIR:-/tmp}/new-agent-XXXXXX")` |
| workspaces | `herdr workspace list`, `herdr tab list --workspace <id>` |
| checkout | `herdr pane list --workspace <id> \| jq -r '.result.panes[].cwd'` (no workspace id yet: `herdr pane list` across the session, or the path the task names), then `git -C <cwd> worktree list --porcelain` |
| tab | `herdr tab create --workspace <id> --cwd <abs> --label "<label>" --no-focus` |
| new workspace + tab | `herdr workspace create --label "<name>" --cwd <abs> --no-focus` (skip `tab create`) |
| start | `herdr agent start <handle> --kind <kind> --pane <pane_id> [-- <agent args>]` |
| prime | `herdr agent prompt <pane_id> "<one line>"` |
| report | `herdr agent get <pane_id> \| jq -r '.result.agent.agent_session.value // empty'` |
| report back | intercom `send` to your session id, pasted, if you have it; else, in a pane, `herdr agent prompt <your pane id>`; else `<brief>.report` |

## Common mistakes

| Mistake | Reality |
|---|---|
| Writing the brief before the task is settled | The brief is the task; resolve it or ask, then write |
| `--cwd ~/src/repo` | herdr runs no shell — pass the absolute path |
| Hardcoding one harness | Start the kind the operator is running, unless the request names another — when both markers are set, ask which is outer |
| Taking the handle from the label unchecked | Handles are unique among live agents; check `agent list` first |
| `--wait` on the prompt | The turn is the new agent's; you would sit waiting on it |
| Creating a workspace unasked | Ask; on "new workspace <name>", run `workspace create` and skip `tab create` — it opened the tab already |
| Judging the server by `herdr status`'s exit code | It exits 0 either way; test `.server.running` |
| Putting an agent flag before `--` | herdr takes it as its own; agent flags come after |
| Doing the argument's work here | Resolve it here; the new agent performs it |
| Re-running `workspace create` per task | Create once per run; `tab create --workspace <id>` for the rest |
| Cutting a 32-character base then appending `-2` | The suffix is cut away; keep a 29-character base and append to that |
| Prompting the child's own pane in the brief | It must report to *your* pane, written as a literal id — `<your pane id>` reads as the child's |
| Declaring a clear workspace match the labels do not support | Labels, tab labels, a `worktree` entry and a pane's `cwd` are the evidence; don't argue a label into a match |
| Writing `$PI_SESSION_ID` or `$HERDR_PANE_ID` into the brief | They expand in the child to the child; paste the literal ids |
| Waiting on the child after priming | The report comes to you; a lifecycle wait measures the pane, not the task — except when no rung can reach you |
| Promising a handle loop that cannot fail | The range stops at `-99`; only a full 29-character base would overflow at `-100` |
