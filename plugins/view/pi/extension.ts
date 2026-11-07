import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	aliveCommand,
	closeCommand,
	detectHost,
	type Host,
	paneIdFrom,
	reopenDecision,
	runInPane,
	splitCommand,
} from "../src/hosts.ts";
import { serialise } from "../src/queue.ts";
import {
	fileWritePath,
	isTodoMutation,
	parseViewArgs,
	resolveViewCommand,
	type Slot,
	shouldOpen,
	slotFor,
	watchRefreshes,
} from "../src/slots.ts";
import { agentShare, parsePaneWidth } from "../src/width.ts";

const PANE_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/pane");
const DEBOUNCE_MS = 150;
const SPAWN_TIMEOUT_MS = 5_000;
const LEASES_KEY = "__piViewLeases";

interface Lease {
	host: Host;
	id: string;
	file: string;
}

interface Ctx {
	ui: { notify: (text: string, type?: "info" | "warning" | "error") => void };
	sessionManager: { getSessionId: () => string; getCwd: () => string };
}

/** Survive `/reload`: the new instance inherits the panes the old one opened. */
function sharedLeases(): Map<Slot, Lease> {
	const global = globalThis as Record<string, unknown>;
	const existing = global[LEASES_KEY] as Map<Slot, Lease> | undefined;
	const leases = existing ?? new Map<Slot, Lease>();
	global[LEASES_KEY] = leases;
	return leases;
}

export default function (pi: ExtensionAPI) {
	const leases = sharedLeases();
	const watchers: FSWatcher[] = [];
	const watched = new Set<string>();
	let sessionId = "";
	let cwd = process.cwd();
	let todoRoot = "";
	let warned = false;
	let debounce: ReturnType<typeof setTimeout> | undefined;

	const todoFile = () => join(todoRoot, `${sessionId}.md`);
	const planDirs = () => [join(cwd, "docs", "superpowers", "plans")];

	const notify = (ctx: Ctx, text: string, type: "info" | "warning" = "warning") => ctx.ui.notify(`md-viewer: ${text}`, type);

	const run = (argv: string[]): { code: number; stdout: string } => {
		const result = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", timeout: SPAWN_TIMEOUT_MS });
		return { code: result.status ?? 1, stdout: result.stdout ?? "" };
	};

	/** The most recently written plan, since that slot's file is not fixed. */
	const newestPlan = (): string | undefined => {
		for (const dir of planDirs()) {
			if (!existsSync(dir)) continue;
			const plans = readdirSync(dir)
				.filter((name) => name.endsWith(".md"))
				.map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
				.sort((a, b) => b.mtime - a.mtime);
			if (plans.length > 0) return join(dir, plans[0].name);
		}
		return undefined;
	};

	const isAlive = (host: Host, lease: Lease) =>
		lease.host.kind === host.kind && run(aliveCommand(host, lease.id)).code === 0;

	const closeLease = (host: Host, slot: Slot) => {
		const lease = leases.get(slot);
		if (lease) run(closeCommand(host, lease.id));
		leases.delete(slot);
	};

	const show = async (ctx: Ctx, slot: Slot, file: string): Promise<void> => {
		if (!shouldOpen(existsSync(file))) return;

		const host = detectHost(process.env);
		if (host.kind === "none") {
			if (!warned) {
				warned = true;
				notify(ctx, `${host.reason}; run bin/pane in a pane yourself`);
			}
			return;
		}

		const current = leases.get(slot);
		const alive = current !== undefined && isAlive(host, current);
		if (reopenDecision(current, alive, file) === "reuse") return;
		closeLease(host, slot);

		// The plan sits above the todo list, so a todo pane stacks under it.
		let belowPaneId: string | undefined;
		if (slot === "todo") {
			const plan = leases.get("plan");
			if (plan && isAlive(host, plan)) belowPaneId = plan.id;
			else if (plan) leases.delete("plan");
		}

		const ratio = host.kind === "herdr" ? agentShare(parsePaneWidth(run(["herdr", "pane", "layout", "--pane", host.pane]).stdout, host.pane)) : undefined;
		// A split-launched pane can start with a trimmed PATH, so hand it an
		// absolute runtime path rather than a bare `bun`.
		const bun = run(["/bin/sh", "-c", "command -v bun"]).stdout.trim();
		if (!bun) {
			notify(ctx, "bun is not on PATH, so the viewer cannot start");
			return;
		}
		const argv = [bun, PANE_SCRIPT, "--file", file];

		if (process.env.PI_VIEW_DRY_RUN) {
			console.log(`md-viewer: ${splitCommand(host, { cwd, argv, ratio, belowPaneId }).join(" ")}`);
			return;
		}

		const split = run(splitCommand(host, { cwd, argv, ratio, belowPaneId }));
		const id = paneIdFrom(host, split.stdout);
		if (split.code !== 0 || !id) {
			notify(ctx, `could not open the ${slot} pane`);
			return;
		}
		if (host.kind === "herdr" && run(runInPane(host, id, argv)).code !== 0) {
			notify(ctx, `opened the ${slot} pane but could not start the viewer`);
			run(closeCommand(host, id));
			return;
		}
		leases.set(slot, { host, id, file });
	};

	const requestShow = (ctx: Ctx, slot: Slot, file: string) =>
		void serialise(() => show(ctx, slot, file)).catch((error: unknown) => notify(ctx, String(error)));

	const watchDir = (dir: string, ctx: Ctx) => {
		if (watched.has(dir) || !existsSync(dir)) return;
		try {
			watchers.push(
				watch(dir, () => {
					clearTimeout(debounce);
					debounce = setTimeout(() => {
						const targets = watchRefreshes({
							todoFile: todoFile(),
							todoExists: existsSync(todoFile()),
							planLeaseFile: leases.get("plan")?.file,
						});
						for (const target of targets) requestShow(ctx, target.slot, target.file);
					}, DEBOUNCE_MS);
				}),
			);
			watched.add(dir);
		} catch {
			// Watching is a nicety; tool writes still come through tool_result.
		}
	};

	const armWatches = (ctx: Ctx) => {
		watchDir(todoRoot, ctx);
		for (const dir of planDirs()) watchDir(dir, ctx);
	};

	pi.on("session_start", async (_event, ctx: Ctx) => {
		sessionId = ctx.sessionManager.getSessionId();
		cwd = ctx.sessionManager.getCwd();
		todoRoot = process.env.PI_TODO_DIR ?? join(homedir(), ".pi", "agent", "todo");
		warned = false;
		armWatches(ctx);
	});

	pi.registerCommand("view", {
		description: "Show markdown in a side pane: /view [plan|todo|close|<file>]",
		handler: async (args, ctx: Ctx) => {
			const command = parseViewArgs(args);
			armWatches(ctx);

			if (command.kind === "close") {
				const host = detectHost(process.env);
				for (const slot of ["plan", "todo"] as Slot[]) if (host.kind !== "none") closeLease(host, slot);
				ctx.ui.notify("md-viewer: closed", "info");
				return;
			}

			if (command.kind === "file") {
				const file = resolve(cwd, command.file);
				if (!existsSync(file)) {
					notify(ctx, `no file ${command.file}`);
					return;
				}
				requestShow(ctx, "plan", file);
				return;
			}

			const resolution = resolveViewCommand(command, {
				todoFile: todoFile(),
				todoExists: existsSync(todoFile()),
				planFile: newestPlan(),
			});
			if (!Array.isArray(resolution)) {
				ctx.ui.notify(`md-viewer: ${resolution.message}`, "info");
				return;
			}
			for (const target of resolution) requestShow(ctx, target.slot, target.file);
		},
	});

	pi.on("tool_result", async (event, ctx: Ctx) => {
		armWatches(ctx);
		if (isTodoMutation(event)) {
			requestShow(ctx, "todo", todoFile());
			return;
		}
		const path = fileWritePath(event);
		if (!path) return;
		const file = resolve(cwd, path);
		const slot = slotFor(file, { todoRoot, sessionId, planDirs: planDirs() });
		if (slot) requestShow(ctx, slot, file);
	});

	pi.on("session_shutdown", async (event) => {
		clearTimeout(debounce);
		for (const watcher of watchers) watcher.close();
		watchers.length = 0;
		watched.clear();
		if (event.reason === "reload") return;

		const host = detectHost(process.env);
		if (host.kind !== "none") for (const lease of leases.values()) run(closeCommand(host, lease.id));
		leases.clear();
	});
}
