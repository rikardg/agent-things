import { test } from "bun:test";
import assert from "node:assert/strict";
import { register, type WsPoolDeps } from "./register.ts";

let nowMs = 0;

function harness(responses: Array<{ code?: number; stdout?: string; stderr?: string }>) {
  const calls: string[][] = [];
  const tools = new Map<string, any>();
  const handlers = new Map<string, Function[]>();
  const messages: any[] = [];
  const statuses = new Map<string, string | undefined>();
  const ui = { setStatus: (key: string, text: string | undefined) => statuses.set(key, text) };
  const deps: WsPoolDeps = {
    runWs: async (args) => { calls.push(args); const r = responses.shift() ?? {}; return { code: r.code ?? 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; },
    binDir: "/ws/bin",
    tools: Object.fromEntries(["read","write","edit","grep","find","ls"].map((n) => [n, (cwd: string) => ({
      description: n, label: n, parameters: {}, execute: async (_id: string, _p: any, _s?: any, _u?: any, ctx?: any) => {
        const at = ctx?.cwd ?? cwd;
        return { content: [{ type: "text", text: `${n}:${at}` }], details: {} };
      },
    })])) as any,
    createBashTool: (cwd, opts) => ({
      description: "bash", label: "bash", parameters: {},
      execute: async (_id, _p, _s, _u, ctx) => {
        const base = { command: "x", cwd: (ctx as any)?.cwd ?? cwd, env: { PATH: "/usr/bin" } };
        const hooked = opts.spawnHook(base);
        return { content: [{ type: "text", text: `bash:${hooked.cwd}:${hooked.env.PATH ?? ""}` }], details: {} };
      },
    }),
    parameters: { enterWorktree: {}, exitWorktree: {} },
    now: () => nowMs,
  };
  const pi = {
    registerTool: (t: any) => tools.set(t.name, t),
    on: (ev: string, h: Function) => { handlers.set(ev, [...(handlers.get(ev) ?? []), h]); return () => {}; },
    sendMessage: (m: any, o?: any) => messages.push({ m, o }),
    appendEntry: () => {},
  };
  register(pi as any, deps);
  return { calls, tools, handlers, messages, statuses, ui };
}

const c = (cwd: string, sessionId = "s1", ui: any = { setStatus: () => {} }, entries: any[] = []) => ({ cwd, ui, sessionManager: { getSessionId: () => sessionId, getCwd: () => cwd, getBranch: () => entries } });

test("registers the worktree tools", () => {
  const { tools } = harness([]);
  assert.ok(tools.has("EnterWorktree"));
  assert.ok(tools.has("ExitWorktree"));
});

test("EnterWorktree holds and reports the workspace", async () => {
  const { tools, calls } = harness([{ stdout: "/ws/repo-2\n" }]);
  const res = await tools.get("EnterWorktree").execute("id", { name: "task-a" }, undefined, undefined, c("/primary"));
  assert.deepEqual(calls[0], ["-C", "/primary", "hold", "--session", "s1", "--pid", String(process.pid), "--name", "task-a"]);
  assert.match(res.content[0].text, /\/ws\/repo-2/);
});

test("EnterWorktree surfaces a full pool as an error", async () => {
  const { tools } = harness([{ code: 1, stdout: "" }]);
  const res = await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  assert.equal(res.isError, true);
});

test("ExitWorktree releases", async () => {
  const { tools, calls } = harness([{ stdout: "/ws/repo-2\n" }, { stdout: "/ws/repo-2\n" }, {}]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const res = await tools.get("ExitWorktree").execute("id", { action: "keep" }, undefined, undefined, c("/primary"));
  assert.deepEqual(calls[2], ["-C", "/primary", "release", "--session", "s1", "--pid", String(process.pid)]);
  assert.match(res.content[0].text, /Released repo-2/);
});

test("ExitWorktree with no lease says so and calls nothing", async () => {
  const { tools, calls } = harness([{ stdout: "" }]);
  const res = await tools.get("ExitWorktree").execute("id", {}, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /holds no workspace/);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("held"));
});

test("file tools bind to the session cwd before entering", async () => {
  const { tools } = harness([]);
  const res = await tools.get("read").execute("id", { path: "f.ts" }, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /read:\/primary/);
});

test("file tools bind to the workspace after entering", async () => {
  const { tools } = harness([{ stdout: "/ws/repo-2\n" }]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const res = await tools.get("read").execute("id", { path: "f.ts" }, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /read:\/ws\/repo-2/);
});

test("bash binds to the workspace after entering", async () => {
  const { tools } = harness([{ stdout: "/ws/repo-2\n" }]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const res = await tools.get("bash").execute("id", { command: "ls" }, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /bash:\/ws\/repo-2/);
});

test("bash gets the ws bin dir on PATH", async () => {
  const { tools } = harness([{ stdout: "/ws/repo-2\n" }]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const res = await tools.get("bash").execute("id", { command: "ls" }, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /bash:\/ws\/repo-2:\/ws\/bin:\/usr\/bin/);
});

test("tool binding reverts on exit", async () => {
  const { tools } = harness([{ stdout: "/ws/repo-2\n" }, { stdout: "/ws/repo-2\n" }, {}]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  await tools.get("ExitWorktree").execute("id", {}, undefined, undefined, c("/primary"));
  const res = await tools.get("bash").execute("id", { command: "ls" }, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /bash:\/primary/);
});

test("session_start sends control-plane guidance when cwd is primary", async () => {
  const { handlers, messages, calls } = harness([{ stdout: "/primary\n" }, { code: 0 }, { stdout: "" }]);
  await (handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/primary"));
  assert.deepEqual(calls[0], ["-C", "/primary", "primary"]);
  assert.match(messages[0].m.content, /control plane/);
  assert.match(messages[0].m.content, /Keep that workspace for the whole session/);
});

test("session_start adopts a workspace when check says adopted", async () => {
  const { handlers, tools } = harness([{ stdout: "/primary\n" }, { code: 1 }, { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"adopted"}\n' }]);
  await (handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "resume" }, c("/ws/repo-2"));
  const res = await tools.get("read").execute("id", { path: "f.ts" }, undefined, undefined, c("/ws/repo-2"));
  assert.match(res.content[0].text, /read:\/ws\/repo-2/);
});

test("session_start re-adopts the lease this session still holds", async () => {
  const h = harness([
    { stdout: "/primary\n" },
    { stdout: "/ws/repo-2\n" },
    { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"held"}\n' },
  ]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "reload" },
    c("/primary", "s1", h.ui, [{ type: "custom", customType: "ws-pool", data: { workspace: "/ws/repo-3" } }]));
  assert.equal(h.statuses.get("agent-ws"), "[ws: repo-2]");
  assert.match(h.messages[0].m.content, /Resumed in repo-2/);
  assert.equal(h.calls.some((a) => a[0] === "-C" && a[1] === "/ws/repo-3"), false);
});

test("session_start does not adopt a free previous workspace", async () => {
  const h = harness([
    { stdout: "/primary\n" },
    { stdout: "" },
    { stdout: "" },
    { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"free"}\n' },
  ]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" },
    c("/primary", "s1", h.ui, [{ type: "custom", customType: "ws-pool", data: { workspace: "/ws/repo-2" } }]));
  assert.equal(h.statuses.get("agent-ws"), "[ws: -]");
  assert.match(h.messages[0].m.content, /is free/);
  const res = await h.tools.get("read").execute("id", { path: "f" }, undefined, undefined, c("/primary"));
  assert.match(res.content[0].text, /read:\/primary/);
});

test("session_start warns when the previous workspace was reassigned", async () => {
  const h = harness([
    { stdout: "/primary\n" },
    { stdout: "" },
    { stdout: "" },
    { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"other","message":"taken"}\n' },
  ]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" },
    c("/primary", "s1", h.ui, [{ type: "custom", customType: "ws-pool", data: { workspace: "/ws/repo-2" } }]));
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].m.content, "taken");
  assert.equal(h.statuses.get("agent-ws"), "[ws: -]");
});

test("before_agent_start returns a message when reassigned", async () => {
  const { handlers } = harness([{ stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"reassigned","message":"moved"}\n' }]);
  const out = await (handlers.get("before_agent_start")![0] as Function)({ type: "before_agent_start" }, c("/primary"));
  assert.equal(out.message.content, "moved");
});

test("guard blocks an edit whose path is in the primary", async () => {
  const { handlers } = harness([{ code: 0 }, { stdout: "/primary\n" }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "/primary/f.ts" } }, c("/primary"));
  assert.equal(out.block, true);
});

test("guard blocks a relative edit from the primary", async () => {
  const { handlers, calls } = harness([{ code: 0 }, { stdout: "/primary\n" }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "f.ts" } }, c("/primary"));
  assert.equal(out.block, true);
  assert.deepEqual(calls.at(-2), ["is-primary", "--path", "/primary/f.ts"]);
});

test("guard allows an edit outside the primary", async () => {
  const { handlers } = harness([{ code: 1 }, { stdout: '{"workspace":"","path":"/elsewhere/f.ts","state":"outside"}\n' }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "/ws/repo-2/f.ts" } }, c("/primary"));
  assert.equal(out, undefined);
});

test("guard blocks an edit in a free pool workspace", async () => {
  const { handlers } = harness([{ code: 1 }, { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"free"}\n' }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "/ws/repo-2/f.ts" } }, c("/primary"));
  assert.equal(out.block, true);
  assert.match(out.reason, /does not hold/);
});

test("guard blocks an edit in a reassigned workspace", async () => {
  const { handlers } = harness([{ code: 1 }, { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"other","message":"taken"}\n' }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "/ws/repo-2/f.ts" } }, c("/primary"));
  assert.equal(out.block, true);
  assert.equal(out.reason, "taken");
});

test("guard allows an edit in the active workspace", async () => {
  nowMs = 0;
  const h = harness([{ stdout: "/ws/repo-2\n" }, { code: 1 }, { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"held"}\n' }]);
  await h.tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const out = await (h.handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "/ws/repo-2/f.ts" } }, c("/primary"));
  assert.equal(out, undefined);
  assert.ok(h.calls.at(-1)!.includes("state"));
});

test("guard blocks cd into a workspace this session does not hold", async () => {
  const { handlers } = harness([{ stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"other","message":"taken"}\n' }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "bash", input: { command: "cd /ws/repo-2 && jj st" } }, c("/primary"));
  assert.equal(out.block, true);
  assert.equal(out.reason, "taken");
});

test("guard allows cd inside the active workspace", async () => {
  nowMs = 0;
  const h = harness([{ stdout: "/ws/repo-2\n" }, { stdout: '{"workspace":"repo-2","path":"/ws/repo-2/sub","state":"held"}\n' }]);
  await h.tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const out = await (h.handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "bash", input: { command: "cd sub && ls" } }, c("/primary"));
  assert.equal(out, undefined);
});

test("guard leaves absolute-path reads alone", async () => {
  const { handlers, calls } = harness([]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "bash", input: { command: "jj log -R /ws/repo-2" } }, c("/primary"));
  assert.equal(out, undefined);
  assert.equal(calls.length, 0);
});

test("guard blocks an unresolvable cd target", async () => {
  const { handlers } = harness([]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "bash", input: { command: "cd $DIR && ls" } }, c("/primary"));
  assert.equal(out.block, true);
  assert.match(out.reason, /Could not verify/);
});

test("session_shutdown releases on quit", async () => {
  const { tools, handlers, calls } = harness([{ stdout: "/ws/repo-2\n" }, {}]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  await (handlers.get("session_shutdown")![0] as Function)({ type: "session_shutdown", reason: "quit" }, c("/primary"));
  assert.deepEqual(calls.at(-1), ["-C", "/primary", "release", "--session", "s1", "--pid", String(process.pid)]);
});

test("session_shutdown releases a lease even when active was lost", async () => {
  const { handlers, calls } = harness([{}]);
  await (handlers.get("session_shutdown")![0] as Function)({ type: "session_shutdown", reason: "quit" }, c("/primary"));
  assert.deepEqual(calls[0], ["-C", "/primary", "release", "--session", "s1", "--pid", String(process.pid)]);
});

test("session_shutdown keeps the lease on reload", async () => {
  const { tools, handlers, calls } = harness([{ stdout: "/ws/repo-2\n" }]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const before = calls.length;
  await (handlers.get("session_shutdown")![0] as Function)({ type: "session_shutdown", reason: "reload" }, c("/primary"));
  assert.equal(calls.length, before);
});

test("heartbeat is debounced, then fires again", async () => {
  const { tools, handlers, calls } = harness([{ stdout: "/ws/repo-2\n" }, {}, {}]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  const h = handlers.get("tool_call")![0] as Function;
  nowMs = 100_000;
  await h({ type: "tool_call", toolName: "bash", input: { command: "ls" } }, c("/primary"));
  await h({ type: "tool_call", toolName: "bash", input: { command: "ls" } }, c("/primary"));
  assert.equal(calls.filter((a) => a.includes("touch")).length, 1);
  nowMs = 161_000;
  await h({ type: "tool_call", toolName: "bash", input: { command: "ls" } }, c("/primary"));
  assert.equal(calls.filter((a) => a.includes("touch")).length, 2);
});

test("touch carries the session cwd", async () => {
  const { tools, handlers, calls } = harness([{ stdout: "/ws/repo-2\n" }, {}]);
  await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  nowMs = 500_000;
  await (handlers.get("tool_call")![0] as Function)({ type: "tool_call", toolName: "bash", input: { command: "ls" } }, c("/primary"));
  assert.deepEqual(calls.at(-1), ["-C", "/primary", "touch", "--session", "s1", "--pid", String(process.pid)]);
});

test("outside a pool nothing holds and EnterWorktree says so", async () => {
  const { tools, handlers, calls } = harness([{ code: 1 }]);
  await (handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/elsewhere"));
  const res = await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/elsewhere"));
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /ws init/);
  assert.equal(calls.some((a) => a.includes("hold")), false);
  const read = await tools.get("read").execute("id", { path: "f" }, undefined, undefined, c("/elsewhere"));
  assert.match(read.content[0].text, /read:\/elsewhere/);
});

test("ExitWorktree outside a pool calls nothing", async () => {
  const { tools, handlers, calls } = harness([{ code: 1 }]);
  await (handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/elsewhere"));
  const before = calls.length;
  await tools.get("ExitWorktree").execute("id", {}, undefined, undefined, c("/elsewhere"));
  assert.equal(calls.length, before);
});

test("EnterWorktree result has no checklist", async () => {
  const { tools } = harness([{ stdout: "/ws/repo-2\n" }]);
  const res = await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  assert.equal(res.content[0].text, "/ws/repo-2\nStart your task with `jj new <rev>`.");
});

test("control-plane guidance asks the core, so a symlinked cwd still matches", async () => {
  const { handlers, messages, calls } = harness([{ stdout: "/private/primary\n" }, { code: 0 }, { stdout: "" }, { code: 0 }]);
  await (handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/primary"));
  assert.deepEqual(calls.at(-1), ["is-primary", "--path", "/primary"]);
  assert.match(messages[0].m.content, /control plane/);
});

test("no control-plane guidance in a pool workspace", async () => {
  const { handlers, messages } = harness([{ stdout: "/primary\n" }, { code: 1 }, { stdout: "" }, { code: 1 }]);
  await (handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/ws/repo-2"));
  assert.equal(messages.length, 0);
});

test("EnterWorktree failure shows the core's error", async () => {
  const { tools } = harness([{ code: 1, stderr: "ws: could not lock /x/.ws/repo/lock\n" }]);
  const res = await tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary"));
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /could not lock \/x\/\.ws\/repo\/lock/);
  assert.doesNotMatch(res.content[0].text, /pool is full/);
});

test("guard reason matches the Claude hook's wording", async () => {
  const { handlers, calls } = harness([{ code: 0 }, { stdout: "/primary\n" }]);
  const out = await (handlers.get("tool_call")![0] as Function)(
    { type: "tool_call", toolName: "edit", input: { path: "/primary/f.ts" } }, c("/primary"));
  assert.deepEqual(calls.at(-1), ["-C", "/primary/f.ts", "primary"]);
  assert.equal(out.reason, "/primary/f.ts is in /primary, the user's control plane; agents do not edit there. Call EnterWorktree with a short task name and make the edit in the pool workspace it gives you.");
});

test("status shows the leased workspace", async () => {
  const h = harness([{ stdout: "/ws/repo-2\n" }]);
  await h.tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary", "s1", h.ui));
  assert.deepEqual([...h.statuses.entries()], [["agent-ws", "[ws: repo-2]"]]);
});

test("status is a dash once the lease is released", async () => {
  const h = harness([{ stdout: "/ws/repo-2\n" }, { stdout: "/ws/repo-2\n" }, {}]);
  await h.tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary", "s1", h.ui));
  await h.tools.get("ExitWorktree").execute("id", {}, undefined, undefined, c("/primary", "s1", h.ui));
  assert.equal(h.statuses.get("agent-ws"), "[ws: -]");
});

test("status is a dash in the control plane on session start", async () => {
  const h = harness([{ stdout: "/primary\n" }, { code: 0 }, { stdout: "" }]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/primary", "s1", h.ui));
  assert.equal(h.statuses.get("agent-ws"), "[ws: -]");
});

test("status adopts the workspace an existing session holds", async () => {
  const h = harness([{ stdout: "/primary\n" }, { code: 1 }, { stdout: '{"workspace":"repo-2","path":"/ws/repo-2","state":"adopted"}\n' }]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "resume" }, c("/ws/repo-2", "s1", h.ui));
  assert.equal(h.statuses.get("agent-ws"), "[ws: repo-2]");
});

test("status follows a reassignment", async () => {
  const h = harness([{ stdout: "/ws/repo-2\n" }, { stdout: '{"workspace":"repo-3","path":"/ws/repo-3","state":"held"}\n' }]);
  await h.tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary", "s1", h.ui));
  await (h.handlers.get("before_agent_start")![0] as Function)({ type: "before_agent_start" }, c("/primary", "s1", h.ui));
  assert.equal(h.statuses.get("agent-ws"), "[ws: repo-3]");
});

test("status clears outside a pool", async () => {
  const h = harness([{ code: 1 }]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/elsewhere", "s1", h.ui));
  assert.equal(h.statuses.get("agent-ws"), undefined);
});

const themed = (h: ReturnType<typeof harness>) => ({
  ...h.ui,
  theme: { fg: (color: string, text: string) => `<${color}>${text}</${color}>` },
});

test("the workspace segment uses the inline-code colour", async () => {
  const h = harness([{ stdout: "/ws/repo-2\n" }]);
  await h.tools.get("EnterWorktree").execute("id", { name: "x" }, undefined, undefined, c("/primary", "s1", themed(h)));
  assert.equal(h.statuses.get("agent-ws"), "<mdCode>[ws: repo-2]</mdCode>");
});

test("the unleased dash uses the same colour, with a dash to tell them apart", async () => {
  const h = harness([{ stdout: "/primary\n" }, { code: 0 }, { stdout: "" }]);
  await (h.handlers.get("session_start")![0] as Function)({ type: "session_start", reason: "startup" }, c("/primary", "s1", themed(h)));
  assert.equal(h.statuses.get("agent-ws"), "<mdCode>[ws: -]</mdCode>");
});
