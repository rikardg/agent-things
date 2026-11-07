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
