export type Host =
	| { kind: "herdr"; pane: string }
	| { kind: "kitty"; socket: string; window: string }
	| { kind: "tmux"; pane: string }
	| { kind: "none"; reason: string };

type Env = Record<string, string | undefined>;

/** Which terminal splitter this process runs under; herdr first, since it strips kitty's variables. */
export function detectHost(env: Env): Host {
	if (env.HERDR_ENV === "1" && env.HERDR_PANE_ID) return { kind: "herdr", pane: env.HERDR_PANE_ID };

	const window = env.KITTY_WINDOW_ID;
	if (window) {
		return env.KITTY_LISTEN_ON
			? { kind: "kitty", socket: env.KITTY_LISTEN_ON, window }
			: { kind: "none", reason: "kitty has no listen_on socket" };
	}

	if (env.TMUX && env.TMUX_PANE) return { kind: "tmux", pane: env.TMUX_PANE };

	return { kind: "none", reason: "not in herdr, kitty or tmux" };
}

export interface SplitOptions {
	cwd: string;
	argv: string[];
	ratio?: number;
	belowPaneId?: string;
}

const shellJoin = (argv: string[]) => argv.map((arg) => (/[\s'"]/.test(arg) ? `'${arg.replaceAll("'", `'\\''`)}'` : arg)).join(" ");

/** The command that opens a pane running `argv`; `belowPaneId` stacks under a live pane. */
export function splitCommand(host: Host, options: SplitOptions): string[] {
	const { cwd, argv, ratio, belowPaneId } = options;
	switch (host.kind) {
		case "herdr": {
			const cmd = ["herdr", "pane", "split", belowPaneId ?? host.pane];
			if (belowPaneId) {
				cmd.push("--direction", "down");
			} else {
				cmd.push("--direction", "right");
				if (ratio !== undefined) cmd.push("--ratio", String(ratio));
			}
			cmd.push("--no-focus", "--cwd", cwd);
			return cmd;
		}
		case "kitty":
			return [
				"kitty",
				"@",
				"--to",
				host.socket,
				"launch",
				"--type=window",
				"--keep-focus",
				"--match",
				`window_id:${host.window}`,
				"--next-to",
				`id:${belowPaneId ?? host.window}`,
				"--location=after",
				"--cwd",
				cwd,
				...argv,
			];
		case "tmux": {
			const base = ["tmux", "split-window"];
			const stack = belowPaneId
				? ["-v", "-d", "-t", belowPaneId]
				: ["-h", "-d", "-t", host.pane, "-l", "104"];
			return [...base, ...stack, "-c", cwd, "-P", "-F", "#{pane_id}", shellJoin(argv)];
		}
		case "none":
			throw new Error(host.reason);
	}
}

/** herdr splits an empty pane; the command is typed into it afterwards. */
export function runInPane(host: Host, paneId: string, argv: string[]): string[] {
	if (host.kind !== "herdr") throw new Error(`runInPane is herdr-only, got ${host.kind}`);
	return ["herdr", "pane", "run", paneId, ` exec ${shellJoin(argv)}`];
}

export function closeCommand(host: Host, paneId: string): string[] {
	switch (host.kind) {
		case "herdr":
			return ["herdr", "pane", "close", paneId];
		case "kitty":
			return ["kitty", "@", "--to", host.socket, "close-window", "--match", `id:${paneId}`];
		case "tmux":
			return ["tmux", "kill-pane", "-t", paneId];
		case "none":
			throw new Error(host.reason);
	}
}

export function aliveCommand(host: Host, paneId: string): string[] {
	switch (host.kind) {
		case "herdr":
			return ["herdr", "pane", "get", paneId];
		case "kitty":
			return ["kitty", "@", "--to", host.socket, "ls", "--match", `id:${paneId}`];
		case "tmux":
			return ["tmux", "display", "-p", "-t", paneId];
		case "none":
			throw new Error(host.reason);
	}
}

/** Pull the new pane id out of whatever the splitter printed. */
export function paneIdFrom(host: Host, stdout: string): string | undefined {
	const trimmed = stdout.trim();
	if (host.kind === "herdr") {
		const match = /"pane_id":"([^"]+)"/.exec(trimmed);
		return match?.[1];
	}
	if (host.kind === "kitty") return /^\d+$/.test(trimmed) ? trimmed : undefined;
	if (host.kind === "tmux") return /^%\d+$/.test(trimmed) ? trimmed : undefined;
	return undefined;
}

/**
 * What to do with a slot's pane before showing `file`: a live pane showing the
 * same file is reused, anything else is replaced.
 */
export function reopenDecision(
	current: { id: string; file?: string } | undefined,
	alive: boolean,
	file?: string,
): "open" | "reuse" | "replace" {
	if (!current) return "open";
	if (!alive) return "replace";
	if (file !== undefined && current.file !== undefined && current.file !== file) return "replace";
	return "reuse";
}
