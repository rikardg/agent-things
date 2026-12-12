import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  aliveCommand,
  closeCommand,
  detectHost,
  type Host,
  paneIdFrom,
  reopenDecision,
  runInPane,
  splitCommand,
} from "./hosts.ts";
import { type Slot, shouldOpen } from "./slots.ts";
import { agentShare, parsePaneWidth } from "./width.ts";

export interface Lease {
  host: Host;
  id: string;
  file: string;
}

export type Run = (argv: string[]) => { code: number; stdout: string };

export interface ShowDeps {
  /** The panes open per slot; the caller decides whether this lives in memory or on disk. */
  leases: Map<Slot, Lease>;
  env: Record<string, string | undefined>;
  cwd: string;
  run: Run;
  /** The script the pane runs: bin/pane. */
  paneScript: string;
  notify: (text: string) => void;
  /** Called instead of opening anything when no splitter is around. */
  noHost: (reason: string) => void;
  /** Print the split command instead of running it. */
  dryRun?: (command: string) => void;
}

/** The most recently written plan in the first directory that has one. */
export function newestPlan(dirs: string[]): string | undefined {
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    const plans = readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (plans.length > 0) return join(dir, plans[0].name);
  }
  return undefined;
}

const isAlive = (deps: ShowDeps, host: Host, lease: Lease) =>
  lease.host.kind === host.kind &&
  deps.run(aliveCommand(host, lease.id)).code === 0;

function closeLease(deps: ShowDeps, host: Host, slot: Slot): void {
  const lease = deps.leases.get(slot);
  if (lease) deps.run(closeCommand(host, lease.id));
  deps.leases.delete(slot);
}

/** Close every pane this session opened. */
export function closeAll(deps: Pick<ShowDeps, "leases" | "env" | "run">): void {
  const host = detectHost(deps.env);
  if (host.kind !== "none")
    for (const lease of deps.leases.values())
      deps.run(closeCommand(host, lease.id));
  deps.leases.clear();
}

/** Show `file` in `slot`, reusing a live pane that already shows it. */
export function show(deps: ShowDeps, slot: Slot, file: string): void {
  if (!shouldOpen(existsSync(file))) return;
  const { leases, run } = deps;

  const host = detectHost(deps.env);
  if (host.kind === "none") {
    deps.noHost(host.reason);
    return;
  }

  const current = leases.get(slot);
  const alive = current !== undefined && isAlive(deps, host, current);
  if (reopenDecision(current, alive, file) === "reuse") return;
  closeLease(deps, host, slot);

  // The plan sits above the todo list, so a todo pane stacks under it.
  let belowPaneId: string | undefined;
  if (slot === "todo") {
    const plan = leases.get("plan");
    if (plan && isAlive(deps, host, plan)) belowPaneId = plan.id;
    else if (plan) leases.delete("plan");
  }

  const ratio =
    host.kind === "herdr"
      ? agentShare(
          parsePaneWidth(
            run(["herdr", "pane", "layout", "--pane", host.pane]).stdout,
            host.pane,
          ),
        )
      : undefined;
  // A split-launched pane can start with a trimmed PATH, so hand it an
  // absolute runtime path rather than a bare `bun`.
  const bun = run(["/bin/sh", "-c", "command -v bun"]).stdout.trim();
  if (!bun) {
    deps.notify("bun is not on PATH, so the viewer cannot start");
    return;
  }
  const argv = [bun, deps.paneScript, "--file", file];
  const split = splitCommand(host, { cwd: deps.cwd, argv, ratio, belowPaneId });

  if (deps.dryRun) {
    deps.dryRun(split.join(" "));
    return;
  }

  const result = run(split);
  const id = paneIdFrom(host, result.stdout);
  if (result.code !== 0 || !id) {
    deps.notify(`could not open the ${slot} pane`);
    return;
  }
  if (host.kind === "herdr" && run(runInPane(host, id, argv)).code !== 0) {
    deps.notify(`opened the ${slot} pane but could not start the viewer`);
    run(closeCommand(host, id));
    return;
  }
  leases.set(slot, { host, id, file });
}
