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

In a jj checkout: `git add`, `git commit`, and `git stash` are refused with
the jj equivalent in the message; `git fetch`, `git pull`, `jj git fetch` and
`jj edit` ask before running. Session start announces that the checkout is
jj-managed, so no per-repo file is needed. The `jj` skill carries the
git-to-jj mapping, describing without an editor, short change-ID prefixes,
the conflict-resolution workflow, and `jj run`.

The guard is a guard, not a sandbox: it matches the bash command it is given,
segment by segment (`&&`, `;`, `|`, and `sh -c`), and a command it cannot
parse passes through. It never fires outside a jj checkout, and it never
blocks a read-only command.

Tests: `cd plugins/jj && bun test`
