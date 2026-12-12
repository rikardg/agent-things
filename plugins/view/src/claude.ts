import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Lease } from "./show.ts";
import type { Slot } from "./slots.ts";

/** What Claude Code hands a hook on stdin; only the fields this plugin reads. */
export interface HookInput {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: { file_path?: unknown; command?: unknown };
}

export interface ClaudePaths {
  /** Where the todo plugin's skill keeps the list: ~/.claude/todo. */
  todoRoot: string;
  /** Session folders by project, where a local todo skill may keep it instead. */
  projectsRoot: string;
  planDirs: string[];
  stateFile: string;
}

/**
 * Where things live under Claude Code. The TODO list is either where the todo
 * plugin's skill keeps it, ~/.claude/todo/<session-id>.md, or next to the
 * session transcript, ~/.claude/projects/<slug>/todo/<session-id>.md; plans
 * are Claude Code's own folder and the superpowers one in the project.
 */
export function claudePaths(
  home: string,
  cwd: string,
  sessionId: string,
): ClaudePaths {
  return {
    todoRoot: join(home, ".claude", "todo"),
    projectsRoot: join(home, ".claude", "projects"),
    planDirs: [
      join(home, ".claude", "plans"),
      join(cwd, "docs", "superpowers", "plans"),
    ],
    stateFile: join(home, ".claude", "view", `${sessionId}.json`),
  };
}

/** Whether `file` is this session's TODO list, in either folder. */
export function isTodoFile(
  file: string,
  paths: ClaudePaths,
  sessionId: string,
): boolean {
  const path = resolve(file);
  if (path === join(paths.todoRoot, `${sessionId}.md`)) return true;
  // The session ID is unique, so any project folder will do: the session may
  // have moved into a workspace whose slug differs from where it started.
  if (dirname(dirname(dirname(path))) !== paths.projectsRoot) return false;
  return (
    basename(path) === `${sessionId}.md` && basename(dirname(path)) === "todo"
  );
}

/** Every place this session's TODO list exists right now, plus the default. */
export function todoCandidates(
  paths: ClaudePaths,
  sessionId: string,
): string[] {
  const found = [join(paths.todoRoot, `${sessionId}.md`)];
  if (!existsSync(paths.projectsRoot)) return found;
  for (const project of readdirSync(paths.projectsRoot)) {
    const file = join(paths.projectsRoot, project, "todo", `${sessionId}.md`);
    if (existsSync(file)) found.push(file);
  }
  return found;
}

/** The session's TODO list: the most recently written candidate, else the default. */
export function findTodoFile(paths: ClaudePaths, sessionId: string): string {
  const candidates = todoCandidates(paths, sessionId);
  const mtime = (file: string) => {
    try {
      return statSync(file).mtimeMs;
    } catch {
      return -1;
    }
  };
  return candidates.reduce((best, file) =>
    mtime(file) > mtime(best) ? file : best,
  );
}

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit"]);

/** The file a Write or Edit call wrote. PostToolUse only fires on success. */
export function writtenFile(input: HookInput): string | undefined {
  if (!WRITE_TOOLS.has(input.tool_name ?? "")) return undefined;
  const path = input.tool_input?.file_path;
  return typeof path === "string" ? path : undefined;
}

/** A Bash command that might write a plan or the TODO list (a heredoc, say). */
const MAY_WRITE_VIEWED = /plans\/|\/todo\//;

export function bashMayWriteViewed(input: HookInput): boolean {
  if (input.tool_name !== "Bash") return false;
  const command = input.tool_input?.command;
  return typeof command === "string" && MAY_WRITE_VIEWED.test(command);
}

export type Mtimes = Record<string, number>;

/** Modification times of this session's TODO list (wherever it is) and every plan. */
export function snapshotMtimes(todoFiles: string[], planDirs: string[]): Mtimes {
  const mtimes: Mtimes = {};
  const record = (file: string) => {
    try {
      mtimes[file] = statSync(file).mtimeMs;
    } catch {
      // Not there (yet).
    }
  };
  for (const file of todoFiles) record(file);
  for (const dir of planDirs) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir))
      if (name.endsWith(".md")) record(join(dir, name));
  }
  return mtimes;
}

/** Files that appeared or changed between two snapshots. */
export function changedFiles(before: Mtimes, after: Mtimes): string[] {
  return Object.keys(after).filter((file) => before[file] !== after[file]);
}

/** Plans before the TODO list, so the TODO pane stacks under a new plan pane. */
export function orderTargets(
  targets: { slot: Slot; file: string }[],
): { slot: Slot; file: string }[] {
  return [...targets].sort((a, b) =>
    a.slot === b.slot ? 0 : a.slot === "plan" ? -1 : 1,
  );
}

/** What a session keeps between hook runs, each of which is a fresh process. */
export interface State {
  leases: Partial<Record<Slot, Lease>>;
  /** Mtimes taken before a Bash call, keyed by tool_use_id. */
  bash: Record<string, Mtimes>;
  /** Set once the no-splitter warning has been shown. */
  warned?: boolean;
}

export function parseState(text: string | undefined): State {
  try {
    const parsed = JSON.parse(text ?? "") as Partial<State>;
    return {
      leases: parsed.leases ?? {},
      bash: parsed.bash ?? {},
      warned: parsed.warned,
    };
  } catch {
    return { leases: {}, bash: {} };
  }
}

export function leasesFrom(state: State): Map<Slot, Lease> {
  const map = new Map<Slot, Lease>();
  for (const slot of ["plan", "todo"] as Slot[]) {
    const lease = state.leases[slot];
    if (lease) map.set(slot, lease);
  }
  return map;
}

export function leasesTo(map: Map<Slot, Lease>): State["leases"] {
  return Object.fromEntries(map) as State["leases"];
}
