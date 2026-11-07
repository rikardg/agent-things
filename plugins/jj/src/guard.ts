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

const ENV_ASSIGNMENTS = /^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/;
const LEADING_CD = /^cd\s+\S+\s*/;
const SHELL_C = /\b(?:sh|bash|zsh)\s+-c\s+(['"])([\s\S]*)\1\s*$/;
const HEREDOC_START = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

/**
 * Drop heredoc bodies, whose contents are data, not commands (`cat <<'EOF'
 * git commit -m x` must not read as a git write).
 */
function stripHeredocs(command: string): string {
	const lines = command.split("\n");
	const kept: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		kept.push(lines[i]);
		const delimiter = lines[i].match(HEREDOC_START)?.[2];
		if (!delimiter) continue;
		i++;
		while (i < lines.length && lines[i].trim() !== delimiter) i++;
	}
	return kept.join("\n");
}

/** Split on shell separators that are outside quotes; quoted text is data. */
function splitTopLevel(command: string): string[] {
	const parts: string[] = [];
	let current = "";
	let quote: '"' | "'" | null = null;

	for (let i = 0; i < command.length; i++) {
		const char = command[i];
		if (quote) {
			current += char;
			if (char === quote) quote = null;
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
			current += char;
			continue;
		}
		if (char === "\\" && i + 1 < command.length) {
			current += char + command[++i];
			continue;
		}
		const next = command[i + 1];
		if ((char === "&" && next === "&") || (char === "|" && next === "|")) {
			parts.push(current);
			current = "";
			i++;
			continue;
		}
		if (char === "|" || char === ";" || char === "(" || char === ")" || char === "\n") {
			parts.push(current);
			current = "";
			continue;
		}
		current += char;
	}

	parts.push(current);
	return parts;
}

/** Split a command line into the individual commands it would run. */
export function splitCommands(command: string): string[] {
	const segments: string[] = [];
	for (const raw of splitTopLevel(stripHeredocs(command))) {
		const segment = raw.trim().replace(ENV_ASSIGNMENTS, "").replace(LEADING_CD, "").trim();
		if (!segment) continue;
		segments.push(segment);
		const inner = segment.match(SHELL_C)?.[2];
		if (inner) segments.push(...splitCommands(inner));
	}
	return segments;
}

const GIT_WRITES = new Set(["add", "commit", "stash"]);
const GIT_FETCHES = new Set(["fetch", "pull"]);

/** History or working-copy operations that would move things behind jj's back. */
const GIT_MUTATORS = new Set([
	"reset",
	"checkout",
	"switch",
	"restore",
	"rebase",
	"merge",
	"cherry-pick",
	"revert",
	"clean",
	"rm",
	"mv",
]);

const BRANCH_WRITE_FLAGS = new Set(["-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy", "-f", "--force"]);

/** `git branch` flags that only read; anything else, or a bare name, mutates. */
const BRANCH_READ_FLAGS = new Set([
	"-a",
	"-r",
	"-v",
	"-vv",
	"--all",
	"--remotes",
	"--verbose",
	"--show-current",
	"--omit-empty",
	"--no-color",
	"--column",
	"--no-column",
	"-i",
	"--ignore-case",
	"-q",
	"--quiet",
]);

const BRANCH_READ_FLAGS_WITH_ARG = new Set([
	"-l",
	"--list",
	"--contains",
	"--no-contains",
	"--merged",
	"--no-merged",
	"--points-at",
	"--sort",
	"--format",
	"--color",
]);

const STASH_READS = new Set(["list", "show"]);
const FLAGS_WITH_ARG = new Set(["-C", "-R", "-c", "--git-dir", "--work-tree", "--repository", "--at-op", "--config"]);

const GIT_WRITE_REASON =
	"This is a jj checkout: describe `@` with `jj describe -m`, then `jj new` (or `jj commit -m`) to start the next change. `git add`/`git stash` are not used here.";

const GIT_MUTATOR_REASON =
	"This is a jj checkout, and `git` must not move the working copy or rewrite history behind jj's back. Use `jj new`, `jj squash`, `jj rebase`, `jj split`, `jj abandon`, `jj bookmark` or `jj op restore` instead. Ask the operator if none of those fits.";

const FETCH_REASON =
	"A fetch moves local bookmarks to different commits and can wreck bookmarks involved in a pending CI merge. Ask the operator for this run.";

const JJ_EDIT_REASON =
	"`jj edit` checks a change out directly and silently snapshots files that are git-ignored where @ is now but not at the target. Use `jj new <rev>` instead.";

/** Drop global flags between the program and its subcommand (`git -C sub commit`). */
function pastGlobalFlags(tokens: string[]): string[] {
	let index = 1;
	while (index < tokens.length) {
		const token = tokens[index];
		if (!token.startsWith("-")) break;
		index += FLAGS_WITH_ARG.has(token) ? 2 : 1;
	}
	return [tokens[0] ?? "", ...tokens.slice(index)];
}

function classifySegment(segment: string): Decision {
	const tokens = pastGlobalFlags(segment.split(/\s+/));
	const [program, subcommand = "", ...rest] = tokens;
	if (program === "git") return classifyGit(subcommand, rest);
	if (program === "jj") {
		if (subcommand === "git" && rest[0] === "fetch") return { kind: "ask", reason: FETCH_REASON };
		if (subcommand === "edit") return { kind: "ask", reason: JJ_EDIT_REASON };
	}
	return { kind: "allow" };
}

function classifyGit(subcommand: string, rest: string[]): Decision {
	if (subcommand === "stash" && STASH_READS.has(rest[0] ?? "")) return { kind: "allow" };
	if (subcommand === "branch") return classifyBranch(rest);
	if (GIT_WRITES.has(subcommand)) return { kind: "deny", reason: GIT_WRITE_REASON };
	if (GIT_MUTATORS.has(subcommand)) return { kind: "deny", reason: GIT_MUTATOR_REASON };
	if (GIT_FETCHES.has(subcommand)) return { kind: "ask", reason: FETCH_REASON };
	return { kind: "allow" };
}

/** Only listings pass: a bare name creates a branch, and every other flag mutates. */
function classifyBranch(rest: string[]): Decision {
	for (let index = 0; index < rest.length; index++) {
		const token = rest[index];
		const name = token.split("=")[0];
		if (token.startsWith("-")) {
			if (BRANCH_WRITE_FLAGS.has(name)) return { kind: "deny", reason: GIT_MUTATOR_REASON };
			if (BRANCH_READ_FLAGS_WITH_ARG.has(name)) {
				if (!token.includes("=")) index++;
				continue;
			}
			if (BRANCH_READ_FLAGS.has(token)) continue;
			return { kind: "deny", reason: GIT_MUTATOR_REASON };
		}
		return { kind: "deny", reason: GIT_MUTATOR_REASON };
	}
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

/** Decide what to do with a command run in `cwd`: nothing outside a jj checkout. */
export function decide(command: string, cwd: string): Decision {
	if (findJjRoot(cwd) === null) return { kind: "allow" };
	return classifyCommand(command);
}
