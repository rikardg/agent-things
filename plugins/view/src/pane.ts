import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { POLL_MS, shouldRepaint } from "./loop.ts";
import { PLACEHOLDER, pickRenderer, renderCommand } from "./render.ts";

export interface PaneOptions {
	file: string;
	once: boolean;
	columns: number;
	write: (text: string) => void;
	sleep: (ms: number) => Promise<void>;
}

const CLEAR = "\x1b[2J\x1b[H";

function mtimeOf(file: string): number | undefined {
	try {
		return statSync(file).mtimeMs;
	} catch {
		return undefined;
	}
}

function render(file: string, columns: number): string {
	const renderer = pickRenderer((name) => Bun.which(name) !== null);
	const [program, ...args] = renderCommand(renderer, file, columns);
	const out = spawnSync(program, args, { encoding: "utf8" });
	return out.stdout || out.stderr || "";
}

/** Render one file into a pane, repainting whenever its mtime changes. */
export async function runPane(options: PaneOptions): Promise<void> {
	const { file, once, columns, write, sleep } = options;
	let previous: number | undefined;
	let first = true;

	for (;;) {
		const mtime = mtimeOf(file);
		if (first || shouldRepaint(previous, mtime)) {
			write(CLEAR + (mtime === undefined ? `${PLACEHOLDER}\n` : render(file, columns)));
			previous = mtime;
			first = false;
		}
		if (once) return;
		await sleep(POLL_MS);
	}
}

/** Parse `--file <path> [--once]`; anything else is a mistake worth failing on. */
export function parsePaneArgs(argv: string[]): { file: string; once: boolean } {
	let file: string | undefined;
	let once = false;
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (arg === "--once") {
			once = true;
		} else if (arg === "--file") {
			file = argv[++index];
			if (!file) throw new Error("--file needs a path");
		} else {
			throw new Error(`unknown argument: ${arg}`);
		}
	}
	if (!file) throw new Error("usage: pane --file <path> [--once]");
	return { file, once };
}
