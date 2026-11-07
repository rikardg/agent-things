import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type Decision = { kind: "allow" } | { kind: "deny"; reason: string } | { kind: "ask"; reason: string };

/** Nearest ancestor of `start` (inclusive) that is a jj checkout, or null. */
export function findJjRoot(start: string): string | null {
	let dir = resolve(start);
	for (;;) {
		if (existsSync(join(dir, ".jj"))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

const SEPARATOR = /&&|\|\||;|\||\n/;
const ENV_ASSIGNMENTS = /^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/;
const LEADING_CD = /^cd\s+\S+\s*/;
const SHELL_C = /\b(?:sh|bash|zsh)\s+-c\s+(['"])([\s\S]*)\1\s*$/;

/** Split a command line into the individual commands it would run. */
export function splitCommands(command: string): string[] {
	const segments: string[] = [];
	for (const raw of command.split(SEPARATOR)) {
		let segment = raw.trim().replace(ENV_ASSIGNMENTS, "").replace(LEADING_CD, "").trim();
		if (!segment) continue;
		segments.push(segment);
		const inner = segment.match(SHELL_C)?.[2];
		if (inner) segments.push(...splitCommands(inner));
	}
	return segments;
}

const GIT_WRITES = new Set(["add", "commit", "stash"]);

const GIT_WRITE_REASON =
	"This is a jj checkout: describe `@` with `jj describe -m`, then `jj new` (or `jj commit -m`) to start the next change. `git add`/`git stash` are not used here.";

function classifySegment(segment: string): Decision {
	const tokens = segment.split(/\s+/);
	const [program, subcommand = ""] = tokens;
	if (program === "git" && GIT_WRITES.has(subcommand)) return { kind: "deny", reason: GIT_WRITE_REASON };
	return { kind: "allow" };
}

/** Classify one shell command line. Deny wins over ask, ask over allow. */
export function classifyCommand(command: string): Decision {
	let decision: Decision = { kind: "allow" };
	for (const segment of splitCommands(command)) {
		const next = classifySegment(segment);
		if (next.kind === "deny") return next;
		if (next.kind === "ask") decision = next;
	}
	return decision;
}
