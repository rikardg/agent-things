import { spawnSync } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { serialise } from "../src/queue.ts";
import { closeAll, type Lease, newestPlan, type ShowDeps, show as showIn } from "../src/show.ts";
import {
	fileWritePath,
	isTodoMutation,
	parseViewArgs,
	resolveViewCommand,
	type Slot,
	slotFor,
	watchRefreshes,
} from "../src/slots.ts";

const PANE_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/pane");
const DEBOUNCE_MS = 150;
const SPAWN_TIMEOUT_MS = 5_000;
const LEASES_KEY = "__piViewLeases";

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

	const deps = (ctx: Ctx): ShowDeps => ({
		leases,
		env: process.env,
		cwd,
		run,
		paneScript: PANE_SCRIPT,
		notify: (text) => notify(ctx, text),
		noHost: (reason) => {
			if (warned) return;
			warned = true;
			notify(ctx, `${reason}; run bin/pane in a pane yourself`);
		},
		dryRun: process.env.PI_VIEW_DRY_RUN ? (command) => console.log(`md-viewer: ${command}`) : undefined,
	});

	const show = async (ctx: Ctx, slot: Slot, file: string): Promise<void> => showIn(deps(ctx), slot, file);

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
				closeAll({ leases, env: process.env, run });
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
				planFile: newestPlan(planDirs()),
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

		closeAll({ leases, env: process.env, run });
	});
}
