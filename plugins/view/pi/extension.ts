import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { aliveCommand, closeCommand, detectHost, type Host, paneIdFrom, reopenDecision, splitCommand } from "../src/hosts.ts";
import { serialise } from "../src/queue.ts";
import { parseViewArgs, type Slot, shouldOpen, slotFor } from "../src/slots.ts";
import { agentShare } from "../src/width.ts";

const PANE_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/pane");
const DEBOUNCE_MS = 150;
const HERDR_LAYOUT_WIDTH = /"rect":\{[^}]*"width":(\d+)/;

interface Lease {
	host: Host;
	slot: Slot;
	id: string;
	file: string;
}

export default function (pi: ExtensionAPI) {
	const leases = new Map<Slot, Lease>();
	const watchers: FSWatcher[] = [];
	let sessionId = "";
	let cwd = process.cwd();
	let todoRoot = "";
	let warned = false;
	let debounce: ReturnType<typeof setTimeout> | undefined;

	const todoFile = () => join(todoRoot, `${sessionId}.md`);
	const planDirs = () => [join(cwd, "docs", "superpowers", "plans")];

	const notify = (ctx: { ui: { notify: (text: string, type?: "info" | "warning" | "error") => void } }, text: string) => {
		ctx.ui.notify(`md-viewer: ${text}`, "warning");
	};

	const run = (argv: string[]): { code: number; stdout: string } => {
		const result = spawnSync(argv[0], argv.slice(1), { encoding: "utf8" });
		return { code: result.status ?? 1, stdout: result.stdout ?? "" };
	};

	/** The most recently written plan, since the slot's file is not fixed. */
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

	const herdrWidth = (pane: string): number => {
		const layout = run(["herdr", "pane", "layout", "--pane", pane]).stdout;
		const width = Number(HERDR_LAYOUT_WIDTH.exec(layout)?.[1]);
		return Number.isFinite(width) ? width : 0;
	};

	const show = async (ctx: Parameters<Parameters<ExtensionAPI["on"]>[1]>[1], slot: Slot, file: string): Promise<void> => {
		if (!shouldOpen(existsSync(file))) return;
		const host = detectHost(process.env);
		if (host.kind === "none") {
			if (!warned) {
				warned = true;
				notify(ctx, `${host.reason}; run /view in a pane yourself`);
			}
			return;
		}

		const current = leases.get(slot);
		const alive = current !== undefined && current.host.kind === host.kind && run(aliveCommand(host, current.id)).code === 0;
		const decision = reopenDecision(current ? { id: current.id } : undefined, alive);

		if (decision === "replace" && current) run(closeCommand(host, current.id));
		if (decision === "reuse" && current) return;

		const ratio = host.kind === "herdr" ? agentShare(herdrWidth(host.pane)) : undefined;
		const argv = ["bun", PANE_SCRIPT, "--file", file];
		const belowPaneId = slot === "todo" ? leases.get("plan")?.id : undefined;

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
		// herdr splits an empty pane; the others launch the command themselves.
		if (host.kind === "herdr") run(["herdr", "pane", "run", id, `${argv.join(" ")}`]);
		leases.set(slot, { host, slot, id, file });
	};

	const requestShow = (ctx: Parameters<Parameters<ExtensionAPI["on"]>[1]>[1], slot: Slot, file: string) =>
		void serialise(() => show(ctx, slot, file)).catch((error: unknown) => notify(ctx, String(error)));

	const watchDir = (dir: string, ctx: Parameters<Parameters<ExtensionAPI["on"]>[1]>[1]) => {
		if (!existsSync(dir) || watchers.some((w) => (w as unknown as { path?: string }).path === dir)) return;
		try {
			const watcher = watch(dir, () => {
				clearTimeout(debounce);
				debounce = setTimeout(() => {
					for (const slot of ["plan", "todo"] as Slot[]) {
						const lease = leases.get(slot);
						if (lease && existsSync(lease.file)) requestShow(ctx, slot, lease.file);
					}
				}, DEBOUNCE_MS);
			});
			watchers.push(watcher);
		} catch {
			// Watching is a nicety; tool writes still work through tool_result.
		}
	};

	pi.on("session_start", async (_event, ctx) => {
		sessionId = ctx.sessionManager.getSessionId();
		cwd = ctx.sessionManager.getCwd();
		todoRoot = process.env.PI_TODO_DIR ?? join(homedir(), ".pi", "agent", "todo");
		watchDir(todoRoot, ctx);
		for (const dir of planDirs()) watchDir(dir, ctx);
	});

	pi.registerCommand("view", {
		description: "Show markdown in a side pane: /view [plan|todo|close|<file>]",
		handler: async (args, ctx) => {
			const command = parseViewArgs(args);
			if (command.kind === "close") {
				for (const lease of leases.values()) run(closeCommand(lease.host, lease.id));
				leases.clear();
				ctx.ui.notify("md-viewer: closed", "info");
				return;
			}
			if (command.kind === "all" || command.kind === "slot") {
				const wantPlan = command.kind === "all" || command.slot === "plan";
				const wantTodo = command.kind === "all" || command.slot === "todo";
				if (wantPlan) {
					const plan = newestPlan();
					if (plan) requestShow(ctx, "plan", plan);
					else if (command.kind === "slot") ctx.ui.notify("md-viewer: no plan yet", "info");
				}
				if (wantTodo) requestShow(ctx, "todo", todoFile());
				return;
			}
			requestShow(ctx, "plan", resolve(cwd, command.file));
		},
	});

	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName === "todo") {
			requestShow(ctx, "todo", todoFile());
			return;
		}
		const input = event.input as { path?: unknown; file_path?: unknown } | undefined;
		const path = typeof input?.path === "string" ? input.path : typeof input?.file_path === "string" ? input.file_path : undefined;
		if (!path) return;
		const slot = slotFor(resolve(cwd, path), { todoRoot, sessionId, planDirs: planDirs() });
		if (slot) requestShow(ctx, slot, resolve(cwd, path));
	});

	pi.on("session_shutdown", async (event) => {
		for (const watcher of watchers) watcher.close();
		watchers.length = 0;
		if (event.reason === "reload") return;
		for (const lease of leases.values()) run(closeCommand(lease.host, lease.id));
		leases.clear();
	});
}
