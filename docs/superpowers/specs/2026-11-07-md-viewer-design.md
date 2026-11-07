# md-viewer — design

2026-11-07 · short design · status: awaiting approval

## Intent

Markdown in a pane beside the conversation, not on top of it: the session TODO
list, and superpowers plans, visible while you work. pi's TUI cannot do that —
`WidgetPlacement` is `"aboveEditor" | "belowEditor"`, with no panel or split API
— so the pane is a terminal split owned by the splitter, holding a renderer.

This is a port of `~/.claude/mods/md-viewer` (Claude Code), which already solved
the hard parts: measured widths, stacking two viewers, serialised changes, and
failing softly. pi-first, and tmux joins herdr and kitty as a host.

## Slots

| slot | file | when it opens |
|---|---|---|
| `todo` | `~/.pi/agent/todo/<session-id>.md` | when a write creates or changes it — the first list mutation is the "started" signal |
| `plan` | `docs/superpowers/plans/*.md` under the session cwd | when one is written |

`/view [plan\|todo\|close\|<file>]` opens one by hand; `<file>` uses the plan
slot. A missing file opens nothing and says so.

## Decisions

**Refresh by repaint, not reopen.** The original closes and reopens the viewer
on every write. Here each pane runs a loop: stat the file, and on an mtime
change clear and re-render. One split per slot for the whole session, no flicker,
no drifting pane ids. (The one thing kept from the original: a viewer failure
never blocks the write that triggered it — it notifies instead.)

**Widths measured, not guessed** — ported as-is. `VIEWER_COLUMNS = 104` (glow's
wrap width plus margin), `AGENT_MIN_COLUMNS = 60` (the agent's side never goes
narrower), herdr's `--ratio` computed from the real pane width via
`herdr pane layout` and clamped to `0.8`; kitty and tmux take 104 columns
directly (`--location=after`, `-l 104`).

**Stacked, not side by side twice.** Plan above, todo below: herdr
`--direction down` off the plan pane, kitty `--next-to id:<plan>`. Only the
first viewer splits to the right.

**One change at a time.** A promise queue serialises viewer changes, so a plan
and a todo write in the same turn cannot both split.

**Renderer behind one function.** `render(file, width)`: `mdcat --columns
<w>` when installed, else `glow -s dark -w <w>`, else the raw file. mdcat is
primary by preference; both render GFM tables, emoji and strikethrough on a
TTY. They differ in flourish: glow has themes and OSC-8 clickable links, mdcat
has footnote references, task-list glyphs and image support. Picking one is a
one-line change, which is why the seam exists.

## Layout

```
plugins/view/
├── package.json          # pi package
├── src/hosts.ts          # detectHost(env), open/close/isAlive per host
├── src/hosts.test.ts
├── src/render.ts         # renderer selection + the repaint loop body
├── src/render.test.ts
├── bin/pane              # the loop: one file, one width, repaint on mtime
└── pi/extension.ts       # watches slots, /view command, queue, soft failure
```

Hosts, in detection order (herdr first: it strips kitty's variables):

| host | signal | split | close | alive |
|---|---|---|---|---|
| herdr | `HERDR_ENV=1` + `HERDR_PANE_ID` | `herdr pane split <pane> --direction right --ratio R --no-focus --cwd C`, then `herdr pane run <id> …` | `herdr pane close <id>` | `herdr pane get <id>` |
| kitty | `KITTY_WINDOW_ID` + `KITTY_LISTEN_ON` | `kitty @ launch --type=window --keep-focus --next-to id:<pane> --location=after` | `kitty @ close-window --match id:<id>` | `kitty @ ls --match id:<id>` |
| tmux | `TMUX` | `tmux split-window -h -l 104 -P -F '#{pane_id}' '<cmd>'` | `tmux kill-pane -t <id>` | `tmux display -p -t <id>` |

No host detected: one notification per session, then silence.

## Non-goals

- Changing pi's TUI, or asking upstream for a right-side widget placement.
- Several viewers per slot, or one pane shared between sessions.
- Windows terminals.
- Replacing the `/todo` overlay. (It was removed on 2026-11-08, once the pane and the `/todo` add shorthand covered both jobs.)

## Risks

- herdr's and tmux's CLI surfaces can drift; detection fails soft.
- The extension spawns splits outside pi, which is the point but is the one place
  it reaches into your terminal.
- Renderer fidelity differs per host terminal (emoji width, strikethrough).
