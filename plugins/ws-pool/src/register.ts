import { basename, join } from "node:path";
import { homedir } from "node:os";
import { parseCheck, parseState, resolvePath, type RunWs, type StateInfo } from "./ws.ts";

export interface FactoryTool {
  description: string;
  label: string;
  parameters: unknown;
  execute(toolCallId: string, params: any, signal?: AbortSignal, onUpdate?: (r: any) => void, ctx?: unknown): Promise<any>;
}
export type ToolFactory = (cwd: string) => FactoryTool;
export interface WsPoolDeps {
  runWs: RunWs;
  binDir: string;
  tools: Record<"read" | "write" | "edit" | "grep" | "find" | "ls", ToolFactory>;
  createBashTool: (cwd: string, options: { spawnHook: (c: { command: string; cwd: string; env: Record<string, string | undefined> }) => { command: string; cwd: string; env: Record<string, string | undefined> } }) => FactoryTool;
  parameters: { enterWorktree: unknown; exitWorktree: unknown };
  now: () => number;
}

interface SessionEntry { type?: string; customType?: string; data?: { workspace?: unknown } }

interface SessionContext {
  sessionManager: { getSessionId: () => string; getCwd: () => string; getBranch?: () => SessionEntry[] };
  ui?: {
    setStatus(key: string, text: string | undefined): void;
    theme?: { fg(color: string, text: string): string };
  };
}

interface ExtensionAPI {
  registerTool(tool: { name: string; description: string; label: string; parameters: unknown; promptSnippet?: string; promptGuidelines?: string[]; execute: (...args: any[]) => Promise<any> }): void;
  on(event: string, handler: (...args: any[]) => any): () => void;
  sendMessage(message: any, options?: any): void;
  appendEntry(type: string, data: unknown): void;
}

const BUILTIN_TOOL_NAMES = ["read", "write", "edit", "grep", "find", "ls"] as const;

// Pi joins extension statuses onto one footer line, sorted by key, and truncates
// the right end. "agent-ws" sorts before "auto-mode", "subagent-slash" and
// "usage", so this segment survives on a narrow terminal.
const STATUS_KEY = "agent-ws";

const ENTER_NOTE = "Start your task with `jj new <rev>`.";

// The last workspace this session entered or released. Used only to report
// what happened to it; recovery never adopts a workspace on the strength of
// this entry (a free workspace is not ours until EnterWorktree leases it).
const lastWorkspace = (ctx: SessionContext): string | null => {
  const entries = ctx.sessionManager.getBranch?.() ?? [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry?.type === "custom" && entry.customType === "ws-pool") {
      const workspace = entry.data?.workspace;
      return typeof workspace === "string" && workspace ? workspace : null;
    }
  }
  return null;
};

const NO_POOL = "This session is not in a ws pool; run `ws init` in the base checkout to set one up.";

const controlPlaneGuidance = (primary: string) =>
  `This session runs in ${primary}, the user's control plane: the checkout where you start and gather sessions. It is never leased to agents (\`ws ls\` shows it as "control"). Reading files, jj log/show/diff, \`ws ls\` and answering questions are fine here. Before editing files in this repo, building, running tests, or anything that changes its working copy or moves @, call EnterWorktree with a short task name and do that work in the pool workspace it gives you. Keep that workspace for the whole session: call ExitWorktree only when the user asks you to release it. File edits under ${primary} are denied. Work in other directories is not affected.`;

// Same wording as the Claude Code hook (bin/ws hook_guard).
const guardReason = (path: string, primary: string) =>
  `${path} is in ${primary}, the user's control plane; agents do not edit there. Call EnterWorktree with a short task name and make the edit in the pool workspace it gives you.`;

// A write, or a cd, into a pool workspace this session does not hold. The
// state query is read-only: a free workspace is still not ours until
// EnterWorktree leases it.
const workspaceBlock = (state: StateInfo | null, path: string): { block: true; reason: string } | undefined => {
  if (!state) return undefined;
  const workspace = basename(state.path);
  if (state.state === "free") {
    return { block: true, reason: `${path} is in pool workspace ${workspace}, which this session does not hold. Call EnterWorktree with a short task name to lease a workspace; if the user wants you to edit it, ask them.` };
  }
  if (state.state === "other") {
    return { block: true, reason: state.message ?? `${path} is in pool workspace ${workspace}, which another session holds. Do not edit, build, or run jj there. Note the change ID of your work (jj log), then call EnterWorktree with a short task name to get a new workspace.` };
  }
  if (state.state === "gone") {
    return { block: true, reason: `${path} is in pool workspace ${workspace}, which no longer exists. Call EnterWorktree with a short task name to get a new workspace.` };
  }
  return undefined;
};

// `cd`/`pushd` at a command position, with optional flags. Deliberately
// lexical: it misses targets reached through eval or an unparsed script, so
// this is a guard rail, not a sandbox.
const CD_TARGET = /(?:^|[;&|()\n])\s*(?:builtin\s+)?(?:cd|pushd)\s+(?:(?:--?[A-Za-z]+|--)\s+)*(?:"([^"]*)"|'([^']*)'|([^\s;&|()]+))/g;
const cdTargets = (command: string): string[] => {
  const targets: string[] = [];
  for (const match of command.matchAll(CD_TARGET)) {
    const target = match[1] ?? match[2] ?? match[3];
    if (target !== undefined) targets.push(target);
  }
  return targets;
};

export function register(pi: ExtensionAPI, deps: WsPoolDeps): void {
  let active: string | null = null;
  let disabled = false;
  let lastTouch = 0;

  const effectiveCwd = (ctx: SessionContext) => active ?? ctx.sessionManager.getCwd();
  const stateArgs = (ctx: SessionContext, path: string) => ["state", "--path", path, "--session", ctx.sessionManager.getSessionId(), "--pid", String(process.pid)];
  const cdBlock = async (command: string, ctx: SessionContext): Promise<{ block: true; reason: string } | undefined> => {
    const cwd = effectiveCwd(ctx);
    for (const target of cdTargets(command)) {
      if (target === "-") continue;
      let abs: string;
      if (target === "~" || target === "$HOME" || target === "${HOME}") abs = homedir();
      else if (target.startsWith("~/")) abs = join(homedir(), target.slice(2));
      else if (target.startsWith("$HOME/")) abs = join(homedir(), target.slice(6));
      else if (target.startsWith("${HOME}/")) abs = join(homedir(), target.slice(8));
      else if (target.startsWith("~") || target.startsWith("$") || target.includes("$(") || target.includes("`")) {
        return { block: true, reason: `Could not verify the cd target ${target}; run the command without cd, or ask the user.` };
      } else {
        abs = resolvePath(cwd, target);
      }
      const blocked = workspaceBlock(parseState((await deps.runWs(stateArgs(ctx, abs))).stdout), abs);
      if (blocked) return blocked;
    }
    return undefined;
  };
  const showStatus = (ctx: SessionContext) => {
    const theme = ctx.ui?.theme;
    const paint = (color: string, text: string) => (theme ? theme.fg(color, text) : text);
    const text = disabled
      ? undefined
      : paint("mdCode", active ? `[ws: ${basename(active)}]` : "[ws: -]");
    ctx.ui?.setStatus(STATUS_KEY, text);
  };
  const checkArgs = (ctx: SessionContext, cwd: string) => ["check", "--session", ctx.sessionManager.getSessionId(), "--pid", String(process.pid), "--cwd", cwd];
  // Lease commands find the pool from the session's own cwd.
  const inPool = (ctx: SessionContext, ...args: string[]) => ["-C", ctx.sessionManager.getCwd(), ...args];
  const leaseArgs = (ctx: SessionContext, command: string) => inPool(ctx, command, "--session", ctx.sessionManager.getSessionId(), "--pid", String(process.pid));

  pi.registerTool({
    name: "EnterWorktree",
    description: "Lease a pool workspace and work there",
    label: "EnterWorktree",
    promptSnippet: "Lease a pool workspace and work there",
    promptGuidelines: ["Enter a pool workspace before editing or building in the control plane."],
    parameters: deps.parameters.enterWorktree,
    execute: async (_id, params, _signal, _onUpdate, ctx) => {
      if (disabled) {
        return { content: [{ type: "text", text: NO_POOL }], details: { error: true }, isError: true };
      }
      if (active) {
        return { content: [{ type: "text", text: `Already working in ${active}` }], details: { workspace: active } };
      }
      const args = leaseArgs(ctx as SessionContext, "hold");
      if (params?.name) args.push("--name", String(params.name));
      const result = await deps.runWs(args);
      if (result.code !== 0) {
        const reason = result.stderr.trim() || `ws hold exited with code ${result.code}`;
        return { content: [{ type: "text", text: `Could not lease a workspace: ${reason}\nAsk the user.` }], details: { error: true }, isError: true };
      }
      active = result.stdout.trim();
      pi.appendEntry("ws-pool", { workspace: active });
      showStatus(ctx as SessionContext);
      return { content: [{ type: "text", text: `${active}\n${ENTER_NOTE}` }], details: { workspace: active } };
    },
  });

  pi.registerTool({
    name: "ExitWorktree",
    description: "Release the pool workspace lease. Only call this when the user asks; keep the workspace for the session.",
    label: "ExitWorktree",
    promptSnippet: "Release the pool workspace lease only when the user asks",
    promptGuidelines: ["Keep the workspace for the whole session. Call ExitWorktree only when the user asks you to release it, or when the workspace is no longer yours; a release lets another session take it and follow-ups then rebuild elsewhere."],
    parameters: deps.parameters.exitWorktree,
    execute: async (_id, _params, _signal, _onUpdate, ctx) => {
      if (disabled) {
        return { content: [{ type: "text", text: NO_POOL }], details: { workspace: null } };
      }
      const held = await deps.runWs(leaseArgs(ctx as SessionContext, "held"));
      if (held.code !== 0) {
        const reason = held.stderr.trim() || `ws held exited with code ${held.code}`;
        return { content: [{ type: "text", text: `Could not check the lease: ${reason}` }], details: { error: true }, isError: true };
      }
      const path = held.stdout.trim();
      if (!path) {
        active = null;
        pi.appendEntry("ws-pool", { workspace: null });
        showStatus(ctx as SessionContext);
        return { content: [{ type: "text", text: "This session holds no workspace; nothing was released." }], details: { workspace: null } };
      }
      await deps.runWs(leaseArgs(ctx as SessionContext, "release"));
      active = null;
      pi.appendEntry("ws-pool", { workspace: null });
      showStatus(ctx as SessionContext);
      return { content: [{ type: "text", text: `Released ${basename(path)}; nothing deleted, changes remain in @` }], details: { workspace: null } };
    },
  });

  for (const name of BUILTIN_TOOL_NAMES) {
    const base = deps.tools[name](process.cwd());
    pi.registerTool({
      ...base,
      name,
      execute: async (toolCallId, params, signal, onUpdate, ctx) => {
        const cwd = active ?? (ctx as SessionContext).sessionManager.getCwd();
        const callCtx = ctx ? { ...(ctx as object), cwd } : undefined;
        return deps.tools[name](cwd).execute(toolCallId, params, signal, onUpdate, callCtx);
      },
    });
  }

  const bash = deps.createBashTool(process.cwd(), {
    spawnHook: (c) => {
      const path = c.env.PATH ?? process.env.PATH ?? "";
      return {
        ...c,
        cwd: active ?? c.cwd,
        env: { ...c.env, PATH: path ? `${deps.binDir}:${path}` : deps.binDir },
      };
    },
  });
  pi.registerTool({
    ...bash,
    name: "bash",
    execute: (toolCallId, params, signal, onUpdate, ctx) => bash.execute(toolCallId, params, signal, onUpdate, ctx),
  });

  pi.on("session_start", async (_event: unknown, ctx: SessionContext) => {
    const primaryResult = await deps.runWs(inPool(ctx, "primary"));
    if (primaryResult.code !== 0) {
      disabled = true;
      showStatus(ctx);
      return;
    }
    const primary = primaryResult.stdout.trim();
    const cwd = ctx.sessionManager.getCwd();

    // A reload or resume loses `active` but not necessarily the lease. Re-adopt
    // only a workspace this session still holds.
    const held = await deps.runWs(leaseArgs(ctx, "held"));
    const heldPath = held.code === 0 ? held.stdout.trim() : "";
    if (heldPath) {
      const info = parseCheck((await deps.runWs(checkArgs(ctx, heldPath))).stdout);
      if (info && info.state !== "reassigned") {
        active = info.path || heldPath;
        pi.appendEntry("ws-pool", { workspace: active });
        pi.sendMessage({ customType: "ws-pool-resumed", content: `Resumed in ${basename(active)}; this session still holds the workspace. Keep it until the session ends or the user asks you to release it.`, display: true }, { deliverAs: "nextTurn" });
        showStatus(ctx);
        return;
      }
    }

    // Starting inside a workspace is an explicit choice; adopt that one.
    let warned = false;
    const info = parseCheck((await deps.runWs(checkArgs(ctx, cwd))).stdout);
    if (info?.state === "reassigned") {
      pi.sendMessage({ customType: "ws-pool-reassigned", content: info.message ?? "", display: true }, { deliverAs: "nextTurn" });
      warned = true;
    } else if (info) {
      active = info.path;
      pi.appendEntry("ws-pool", { workspace: active });
    }

    // No active workspace: report what happened to the last one, but never
    // adopt it. A free workspace is not ours until EnterWorktree leases it.
    if (!active && !warned) {
      const last = lastWorkspace(ctx);
      if (last) {
        const state = parseState((await deps.runWs(["state", "--path", last, "--session", ctx.sessionManager.getSessionId(), "--pid", String(process.pid)])).stdout);
        if (state?.state === "other") {
          pi.sendMessage({ customType: "ws-pool-reassigned", content: state.message ?? "", display: true }, { deliverAs: "nextTurn" });
          warned = true;
        } else if (state?.state === "free") {
          pi.sendMessage({ customType: "ws-pool-reassigned", content: `Your previous workspace ${basename(last)} is free; this session does not hold it. Call EnterWorktree with a short task name to get a workspace.`, display: true }, { deliverAs: "nextTurn" });
          warned = true;
        } else if (state?.state === "gone" || state?.state === "outside") {
          pi.sendMessage({ customType: "ws-pool-reassigned", content: `Your previous workspace ${basename(last)} is gone; call EnterWorktree with a short task name to get a new one.`, display: true }, { deliverAs: "nextTurn" });
          warned = true;
        }
      }
    }

    if (!active && !warned && (await deps.runWs(["is-primary", "--path", cwd])).code === 0) {
      pi.sendMessage({ customType: "ws-pool-control-plane", content: controlPlaneGuidance(primary), display: true }, { deliverAs: "nextTurn" });
    }
    showStatus(ctx);
  });

  pi.on("before_agent_start", async (_event: unknown, ctx: SessionContext) => {
    if (disabled) return;
    const info = parseCheck((await deps.runWs(checkArgs(ctx, effectiveCwd(ctx)))).stdout);
    if (!info) return;
    if (info.state === "reassigned") {
      active = null;
      showStatus(ctx);
      return { message: { customType: "ws-pool-reassigned", content: info.message ?? "", display: true } };
    }
    active = info.path;
    showStatus(ctx);
  });

  pi.on("tool_call", async (event: { toolName: string; input?: { path?: unknown; command?: unknown } }, ctx: SessionContext) => {
    if (disabled) return;
    const now = deps.now();
    if (active && now - lastTouch > 60_000) {
      lastTouch = now;
      await deps.runWs(leaseArgs(ctx, "touch"));
    }
    if (event.toolName === "bash") {
      const command = event.input?.command;
      if (typeof command !== "string") return;
      return cdBlock(command, ctx);
    }
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    const raw = event.input?.path;
    if (typeof raw !== "string") return;
    const path = resolvePath(effectiveCwd(ctx), raw);
    if (active && (path === active || path.startsWith(`${active}/`))) return;
    if ((await deps.runWs(["is-primary", "--path", path])).code === 0) {
      const primary = (await deps.runWs(["-C", path, "primary"])).stdout.trim() || "the control plane";
      return { block: true, reason: guardReason(path, primary) };
    }
    return workspaceBlock(parseState((await deps.runWs(stateArgs(ctx, path))).stdout), path);
  });

  pi.on("session_shutdown", async (event: { reason: string }, ctx: SessionContext) => {
    if (disabled || event.reason === "reload") return;
    await deps.runWs(leaseArgs(ctx, "release"));
    active = null;
  });
}
