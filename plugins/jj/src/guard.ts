import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export type Decision = { kind: "allow" } | { kind: "deny"; reason: string } | { kind: "ask"; reason: string };

/** Nearest ancestor of `start` (inclusive) that is a jj checkout, or null.
 *  Symlinks are resolved first, so a `cd` through a link still lands in the checkout. */
export function findJjRoot(start: string): string | null {
	let dir = realOrSelf(resolve(start));
	for (;;) {
		if (existsSync(join(dir, ".jj"))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

function realOrSelf(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

const LEADING_CD = /^cd\s+\S+\s*/;
const HEREDOC_START = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;
const INTERPRETERS = new Set([
	"sh",
	"bash",
	"zsh",
	"dash",
	"ksh",
	"ash",
	"python",
	"python3",
	"perl",
	"ruby",
	"node",
	"deno",
	"bun",
]);

/**
 * Drop heredoc bodies, whose contents are data, not commands (`cat <<'EOF'
 * git commit -m x` must not read as a git write). A body is kept when the
 * delimiter is unquoted (the shell expands it, so it can run commands) or
 * when the program reading it is an interpreter (it runs it as code).
 */
function stripHeredocs(command: string): string {
	const lines = command.split("\n");
	const kept: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		kept.push(lines[i]);
		const match = lines[i].match(HEREDOC_START);
		const delimiter = match?.[2];
		if (!delimiter) continue;
		const intro = lines[i].slice(0, lines[i].indexOf("<<"));
		const program = basename(tokenize(intro)[0] ?? "");
		const bodyIsCode = match?.[1] === "" || INTERPRETERS.has(program);
		if (bodyIsCode) continue;
		i++;
		while (i < lines.length && lines[i].trim() !== delimiter) i++;
	}
	return kept.join("\n");
}

/** Split on shell separators that are outside quotes; quoted text is data.
 *  Each piece keeps the separator that followed it, so the walk can tell a
 *  subshell opener from a plain chain. */
interface Part { text: string; sep: string }

/** Index just past the quoted string starting at `index` (the quote char). */
function skipQuoted(text: string, index: number, quote: string): number {
	for (let i = index + 1; i < text.length; i++) {
		if (text[i] === "\\" && quote !== "'") {
			i++;
			continue;
		}
		if (text[i] === quote) return i + 1;
	}
	return text.length;
}

/** Index just past a backtick substitution starting at `index`. */
function skipBacktick(text: string, index: number): number {
	for (let i = index + 1; i < text.length; i++) {
		if (text[i] === "\\") {
			i++;
			continue;
		}
		if (text[i] === "`") return i + 1;
	}
	return text.length;
}

/** Index just past the parenthesized span starting at `open` (a `(`). Quotes
 *  inside are data, so the `)` in `"$( … ")"` does not close the span. */
function skipParens(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const char = text[i];
		if (char === "\\") {
			i++;
			continue;
		}
		if (char === "'") {
			i = skipQuoted(text, i, "'") - 1;
			continue;
		}
		if (char === '"') {
			i = skipDouble(text, i) - 1;
			continue;
		}
		if (char === "`") {
			i = skipBacktick(text, i) - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "{") {
			i = skipBraced(text, i + 1) - 1;
			continue;
		}
		if (char === "(") depth++;
		else if (char === ")") {
			depth--;
			if (depth === 0) return i + 1;
		}
	}
	return text.length;
}

/** Index just past a double-quoted string starting at `index`. Substitutions
 *  inside it are skipped whole: their quotes do not close the outer string. */
function skipDouble(text: string, index: number): number {
	for (let i = index + 1; i < text.length; i++) {
		const char = text[i];
		if (char === "\\") {
			i++;
			continue;
		}
		if (char === "`") {
			i = skipBacktick(text, i) - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "(") {
			i = skipParens(text, i + 1) - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "{") {
			i = skipBraced(text, i + 1) - 1;
			continue;
		}
		if (char === '"') return i + 1;
	}
	return text.length;
}

/** Index just past a `${ … }` expansion starting at `open` (a `{`). */
function skipBraced(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const char = text[i];
		if (char === "\\") {
			i++;
			continue;
		}
		if (char === "'") {
			i = skipQuoted(text, i, "'") - 1;
			continue;
		}
		if (char === '"') {
			i = skipDouble(text, i) - 1;
			continue;
		}
		if (char === "`") {
			i = skipBacktick(text, i) - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "(") {
			i = skipParens(text, i + 1) - 1;
			continue;
		}
		if (char === "{") depth++;
		else if (char === "}") {
			depth--;
			if (depth === 0) return i + 1;
		}
	}
	return text.length;
}

function splitTopLevel(command: string): Part[] {
	const parts: Part[] = [];
	let current = "";
	const push = (sep: string) => {
		parts.push({ text: current, sep });
		current = "";
	};

	for (let i = 0; i < command.length; i++) {
		const char = command[i];
		if (char === "\\" && i + 1 < command.length) {
			current += char + command[++i];
			continue;
		}
		// Quoted text and substitutions are data: a `;` or a paren inside them
		// is not a separator, and a `"` inside `$( … )` does not end the string.
		// The commands inside a substitution are judged on their own later.
		if (char === "'" || char === '"' || char === "`") {
			const end =
				char === "'" ? skipQuoted(command, i, "'") : char === '"' ? skipDouble(command, i) : skipBacktick(command, i);
			current += command.slice(i, end);
			i = end - 1;
			continue;
		}
		if (char === "$" && command[i + 1] === "(") {
			const end = skipParens(command, i + 1);
			current += command.slice(i, end);
			i = end - 1;
			continue;
		}
		if (char === "$" && command[i + 1] === "{") {
			const end = skipBraced(command, i + 1);
			current += command.slice(i, end);
			i = end - 1;
			continue;
		}
		const next = command[i + 1];
		if (char === "&") {
			if (command[i - 1] === ">") {
				current += char;
				continue;
			}
			if (next === "&") {
				push("&&");
				i++;
				continue;
			}
			if (next === ">") {
				current += char;
				continue;
			}
			push("&");
			continue;
		}
		if (char === "|") {
			if (next === "|") {
				push("||");
				i++;
				continue;
			}
			if (next === "&") {
				push("|");
				i++;
				continue;
			}
			push("|");
			continue;
		}
		if (char === ";" || char === "(" || char === ")" || char === "{" || char === "}" || char === "\n") {
			push(char);
			continue;
		}
		current += char;
	}

	push("");
	return parts;
}

/** Split a command line into the individual commands it would run. */
export function splitCommands(command: string): string[] {
	const segments: string[] = [];
	for (const part of splitTopLevel(stripHeredocs(joinContinuations(command)))) {
		const raw = part.text.trim();
		const segment = stripEnvAssignments(raw).replace(LEADING_CD, "").trim();
		if (segment) segments.push(segment);
		for (const inner of innerPayloads(raw)) segments.push(...splitCommands(inner));
	}
	return segments;
}

const CD = /^cd(?:\s+(?:--|-[A-Za-z][\w-]*))*\s*(\S+)?$/;
const CD_WORD = /(?:^|\s)(?:cd|pushd|popd|chdir)(?=\s|$)/;
const CONDITIONAL = /^(?:if|then|elif|else|while|until|for|do|case|in|esac|fi|done)\b\s*/;
const UNCONDITIONAL_PREFIX = /^(?:\{|\}|!)\s*/;

/** Rejoin a line the shell would continue: a backslash before the newline. */
function joinContinuations(command: string): string {
	return command.replace(/\\\n/g, "");
}

const ASSIGNMENT_NAME = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** A substitution as written, with the command text it carries. */
interface Substitution { start: number; end: number; payload: string }

/** The `$( … )` and backtick spans of a command, in order, as a shell would run
 *  them. Nothing inside single quotes is a substitution; inside double quotes
 *  the substitutions still run. */
function substitutions(text: string): Substitution[] {
	const found: Substitution[] = [];
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (char === "\\") {
			i++;
			continue;
		}
		if (char === "'") {
			i = skipQuoted(text, i, "'") - 1;
			continue;
		}
		if (char === "`") {
			const end = skipBacktick(text, i);
			const closed = text[end - 1] === "`";
			found.push({ start: i, end, payload: text.slice(i + 1, closed ? end - 1 : end) });
			i = end - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "(") {
			const end = skipParens(text, i + 1);
			const closed = text[end - 1] === ")";
			found.push({ start: i, end, payload: text.slice(i + 2, closed ? end - 1 : end) });
			i = end - 1;
		}
	}
	return found;
}

/** `text` with each substitution blanked to one word, for the checks that ask
 *  what the program is: a substitution is a word, not a separator. The `$`
 *  keeps it reading as a program the guard cannot see, so `$(command -v git)
 *  commit` asks the way `$GIT commit` does: a substitution is no more readable
 *  than a variable, and it can name a git write just as well. */
function blankSubstitutions(text: string): string {
	let blanked = "";
	let at = 0;
	for (const sub of substitutions(text)) {
		blanked += text.slice(at, sub.start) + "$__substitution__";
		at = sub.end;
	}
	return blanked + text.slice(at);
}

/** Index just past one shell word: quotes and substitutions included, an
 *  unquoted separator ending it. */
function skipWord(text: string, index: number): number {
	for (let i = index; i < text.length; i++) {
		const char = text[i];
		if (char === "\\") {
			i++;
			continue;
		}
		if (char === "'") {
			i = skipQuoted(text, i, "'") - 1;
			continue;
		}
		if (char === '"') {
			i = skipDouble(text, i) - 1;
			continue;
		}
		if (char === "`") {
			i = skipBacktick(text, i) - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "(") {
			i = skipParens(text, i + 1) - 1;
			continue;
		}
		if (char === "$" && text[i + 1] === "{") {
			i = skipBraced(text, i + 1) - 1;
			continue;
		}
		if (/[\s;|&()<>]/.test(char)) return i;
	}
	return text.length;
}

/** Drop the `NAME=value ` prefixes of a command, leaving the program. A quote
 *  or substitution in the value ends the word, not the assignment, so
 *  `x="$(git add .)"` is one assignment and never `x="$(git ` + `add .)"`. */
function stripEnvAssignments(text: string): string {
	let index = 0;
	for (;;) {
		const match = ASSIGNMENT_NAME.exec(text.slice(index));
		if (!match) break;
		const end = skipWord(text, index + match[0].length);
		if (end >= text.length || !/\s/.test(text[end])) break;
		index = end;
		while (index < text.length && /\s/.test(text[index])) index++;
	}
	return text.slice(index);
}

/** A segment that only assigns a variable runs no program of its own; the
 *  commands its substitutions carry are judged separately. */
function isBareAssignment(text: string): boolean {
	const match = ASSIGNMENT_NAME.exec(text);
	return match !== null && skipWord(text, match[0].length) >= text.length;
}

/** Text with quoted spans blanked, so a `cd` inside a string is not read as one. */
function unquoted(text: string): string {
	return text.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, " ");
}

/** Split a command into tokens the way a shell does: quotes group, and are removed. */
function tokenize(text: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quote: string | null = null;
	let started = false;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (quote) {
			if (char === "\\" && quote === '"' && index + 1 < text.length) current += text[++index];
			else if (char === quote) quote = null;
			else current += char;
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
			started = true;
			continue;
		}
		if (/\s/.test(char)) {
			if (started) {
				tokens.push(current);
				current = "";
				started = false;
			}
			continue;
		}
		current += char;
		started = true;
	}
	if (started) tokens.push(current);
	return tokens;
}

/** Split `-abc` / `-I{}` / `--long=value` into a flag name and its value. */
function splitFlag(token: string): [string, string | undefined] {
	if (token.startsWith("--")) {
		const equals = token.indexOf("=");
		return equals === -1 ? [token, undefined] : [token.slice(0, equals), token.slice(equals + 1)];
	}
	return token.length > 2 ? [token.slice(0, 2), token.slice(2)] : [token, undefined];
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash"]);
const SHELL_ARG_FLAGS = new Set(["-o", "-O", "--rcfile", "--init-file"]);

/** The script a `sh -c` / `bash -lc` / `zsh -o pipefail -c` carries, or null. */
function shellPayload(text: string): string | null {
	const tokens = stripWrappers(tokenize(text));
	if (!SHELLS.has(basename(tokens[0] ?? ""))) return null;
	for (let index = 1; index < tokens.length; index++) {
		const token = tokens[index];
		if (token === "--command" || /^-[A-Za-z]*c[A-Za-z]*$/.test(token)) return tokens[index + 1] ?? null;
		if (token.startsWith("-")) {
			if (SHELL_ARG_FLAGS.has(token)) index++;
			continue;
		}
		return null; // a script file, not an inline command
	}
	return null;
}

/** The command text a wrapper embeds: `sh -c ...`, `eval ...` and backticks. */
function innerPayloads(text: string): string[] {
	const payloads: string[] = [];
	const cleaned = stripEnvAssignments(text);
	const shell = shellPayload(cleaned);
	if (shell !== null) payloads.push(shell);
	const tokens = stripWrappers(tokenize(cleaned));
	if (basename(tokens[0] ?? "") === "eval" && tokens.length > 1) payloads.push(tokens.slice(1).join(" "));
	for (const sub of substitutions(text)) payloads.push(sub.payload);
	return payloads;
}

/** Where a `cd` points, or null when it cannot be known before the shell runs it. */
function cdTarget(target: string | undefined, cwd: string): string | null {
	if (!target || target === "-" || target.includes("$") || target.includes("`")) return null;
	const expanded =
		target === "~" ? homedir() : target.startsWith("~/") ? join(homedir(), target.slice(2)) : target;
	const dir = resolve(cwd, expanded);
	try {
		return statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? dir : null;
	} catch {
		return null;
	}
}

export interface Segment {
	command: string;
	cwd: string;
	/** A directory change the walk could not place, so the directory is a guess. */
	uncertain: boolean;
	/** The segment as written, before env assignments were stripped. */
	raw: string;
}

/** The commands in `command`, each with the directory it will run in.
 *  A `cd` moves the directory for what follows it. Subshells, brace groups,
 *  pipeline elements, background jobs and `sh -c` payloads are directory
 *  scopes: a `cd` inside one is given back when it ends, or, where the shell
 *  will not run it unconditionally, marks what follows uncertain so `decide`
 *  can ask instead of allow. */
export function splitCommandsWithDirs(command: string, cwd: string): Segment[] {
	const segments: Segment[] = [];
	const frames: Array<{ paren: boolean; here: string; pipeline: string; listStart: string }> = [];
	let here = cwd;
	let listStart = cwd;
	let pipeline = cwd;
	let piped = false;
	let conditionalCd = false;
	let uncertain = false;
	let lastSep = "";

	const parts = splitTopLevel(stripHeredocs(joinContinuations(command)));
	for (let index = 0; index < parts.length; index++) {
		const part = parts[index];
		const raw = part.text.trim();
		const plain = stripEnvAssignments(raw).trim();
		if (plain) {
			let text = plain;
			while (UNCONDITIONAL_PREFIX.test(text)) text = text.replace(UNCONDITIONAL_PREFIX, "");
			const conditional = CONDITIONAL.test(text);
			const body = conditional ? text.replace(CONDITIONAL, "").trim() : text;
			const wrapperCwd = wrapperDir(body, here);
			const cd = body.match(CD);
			if (cd) {
				const target = cdTarget(cd[1], here);
				// A cd in a subshell or pipeline element runs elsewhere, one behind a
				// keyword or a case arm may not run at all, and one after && or || only
				// runs when the rest of the list does.
				const untrusted = piped || conditional || lastSep === ")";
				if (untrusted) uncertain = true;
				else {
					if (lastSep === "&&" || lastSep === "||") conditionalCd = true;
					if (target === null) uncertain = true;
					else {
						here = target;
						// A cd that always runs makes the directory known again.
						if (lastSep === "" || lastSep === ";" || lastSep === "\n" || lastSep === "&" || lastSep === "{") uncertain = false;
					}
				}
			} else {
				// A cd the walk cannot place still gets its segment classified: the
				// command may well be the write itself (`git add cd`).
				if (CD_WORD.test(unquoted(body))) uncertain = true;
				const dir = wrapperCwd === undefined ? here : (wrapperCwd ?? here);
				segments.push({ command: plain, cwd: dir, uncertain: uncertain || wrapperCwd === null, raw });
				for (const inner of innerPayloads(raw)) {
					const nested = splitCommandsWithDirs(inner, dir);
					segments.push(...nested.map((s) => ({ ...s, uncertain: s.uncertain || uncertain })));
				}
			}
		}
		if (part.sep === "(" || part.sep === "{") {
			// A function body is not run until it is called, so its cds are not
			// trusted; a plain brace group runs here and its cds persist.
			const before = parts[index - 2];
			const closer = parts[index - 1];
			const functionBody =
				part.sep === "{" &&
				((closer?.sep === ")" &&
					before?.sep === "(" &&
					/^(?:function\s+)?[A-Za-z_][\w-]*$/.test(before.text.trim())) ||
					/^\s*function\s+[A-Za-z_][\w-]*\s*$/.test(part.text));
			frames.push({ paren: part.sep === "(" || functionBody, here, pipeline, listStart });
			pipeline = here;
			listStart = here;
			piped = false;
			conditionalCd = false;
		} else if (part.sep === ")") {
			const frame = frames.pop();
			if (frame) {
				here = frame.here;
				pipeline = frame.pipeline;
				listStart = frame.listStart;
			}
			piped = false;
			conditionalCd = false;
		} else if (part.sep === "}") {
			// A brace group does not fork: its cd persists in this shell, but the
			// pipeline and list it was opened in end with it. A function body gives
			// its directory back instead, since it may never run.
			const frame = frames.pop();
			if (frame) {
				if (frame.paren) here = frame.here;
				pipeline = frame.pipeline;
				listStart = frame.listStart;
			}
			piped = false;
			conditionalCd = false;
		} else if (part.sep === "|") {
			here = pipeline;
			piped = true;
		} else if (part.sep === "&") {
			// A background job runs in a subshell: its cds do not reach the shell.
			here = listStart;
			pipeline = here;
			piped = false;
			conditionalCd = false;
		} else if (part.sep === ";" || part.sep === "\n") {
			if (conditionalCd) {
				here = listStart;
				uncertain = true;
				conditionalCd = false;
			}
			pipeline = here;
			listStart = here;
			piped = false;
		} else if (part.sep === "||") {
			// `a && cd X || b` runs b whether or not the cd ran.
			if (conditionalCd) {
				here = listStart;
				uncertain = true;
				conditionalCd = false;
			}
			pipeline = here;
			piped = false;
		} else if (part.sep === "&&") {
			pipeline = here;
			piped = false;
		}
		lastSep = part.sep || lastSep;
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

/** A token that names the git or jj program: not an assignment, and either
 *  bare or path-qualified. `basename("GIT_DIR=/x/jj")` is `jj`, so the `=`
 *  check matters. */
function isCall(token: string): boolean {
	return !token.includes("=") && (basename(token) === "git" || basename(token) === "jj");
}

const WRAPPERS = new Set([
	"sudo",
	"exec",
	"command",
	"builtin",
	"nohup",
	"time",
	"timeout",
	"xargs",
	"env",
	"nice",
	"setsid",
	"stdbuf",
	"watch",
	"busybox",
	"strace",
	"ionice",
]);

/** Wrapper flags that take a value, per wrapper: `-r` on xargs does not. */
const WRAPPER_ARG_FLAGS: Record<string, Set<string>> = {
	sudo: new Set([
		"-u", "-g", "-p", "-C", "-D", "-h", "-t", "-T", "-U", "-r", "-a",
		"--user", "--group", "--prompt", "--close-from", "--chdir", "--host", "--login-class",
		"--other-user", "--role", "--type", "--command-timeout", "--auth-type",
	]),
	xargs: new Set([
		"-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s",
		"--arg-file", "--delimiter", "--eof", "--replace", "--max-lines", "--max-args", "--max-procs", "--max-chars",
	]),
	timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
	env: new Set(["-u", "-C", "--unset", "--chdir"]),
	watch: new Set(["-n", "--interval"]),
	time: new Set(["-f", "--format", "-o", "--output"]),
	exec: new Set(["-a"]),
	nice: new Set(["-n", "--adjustment"]),
	stdbuf: new Set(["-i", "-o", "-e"]),
	ionice: new Set(["-c", "-n", "-p", "-t"]),
};

/** Wrapper flags that move the command they wrap to another directory. */
const WRAPPER_DIR_FLAGS: Record<string, Set<string>> = {
	env: new Set(["-C", "--chdir"]),
	sudo: new Set(["-D", "--chdir"]),
};

/** The directory a wrapper moves its command into: undefined when it names
 *  none, null when it names one that cannot be resolved. */
function wrapperDir(text: string, here: string): string | null | undefined {
	const tokens = tokenize(text);
	let index = 0;
	while (index < tokens.length) {
		const program = tokens[index].includes("=") ? "" : basename(tokens[index]);
		if (!WRAPPERS.has(program)) break;
		index++;
		while (index < tokens.length && tokens[index].startsWith("-")) {
			const [name, inline] = splitFlag(tokens[index]);
			if (WRAPPER_DIR_FLAGS[program]?.has(name)) {
				const value = inline ?? tokens[++index];
				return value === undefined ? null : cdTarget(value, here);
			}
			index += WRAPPER_ARG_FLAGS[program]?.has(name) && inline === undefined ? 2 : 1;
		}
		if (program === "timeout" && /^\d+(?:\.\d+)?[smhd]?$/.test(tokens[index] ?? "")) index++;
		while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index])) index++;
	}
	return undefined;
}

/** Drop leading wrapper programs and their flags, so `sudo git commit` reads as git. */
function stripWrappers(tokens: string[]): string[] {
	let index = 0;
	while (index < tokens.length) {
		const program = tokens[index].includes("=") ? "" : basename(tokens[index]);
		if (!WRAPPERS.has(program)) break;
		index++;
		while (index < tokens.length && tokens[index].startsWith("-")) {
			const [name, inline] = splitFlag(tokens[index]);
			index += WRAPPER_ARG_FLAGS[program]?.has(name) && inline === undefined ? 2 : 1;
		}
		if (program === "timeout" && /^\d+(?:\.\d+)?[smhd]?$/.test(tokens[index] ?? "")) index++;
		while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index])) index++;
	}
	return tokens.slice(index);
}

/** Whether the wrapper chain at `start` ends in `command -v` or `-V`. POSIX
 *  says the names it is given are looked up, not executed, so a variable
 *  there cannot reach git — `command -v "$tool"` is a check for a tool, not
 *  a run of one. `command` without `-v` still runs its program. */
function looksUpName(tokens: string[], start: number): boolean {
	let index = start;
	while (index < tokens.length) {
		const program = tokens[index].includes("=") ? "" : basename(tokens[index]);
		if (!WRAPPERS.has(program)) return false;
		index++;
		while (index < tokens.length && tokens[index].startsWith("-") && tokens[index] !== "--") {
			if (program === "command") {
				// `-p`, `-v` and `-V` take no argument, so `-pv` is a cluster of flags.
				if (/^-[A-Za-z]*[vV][A-Za-z]*$/.test(tokens[index])) return true;
				index++;
				continue;
			}
			const [name, inline] = splitFlag(tokens[index]);
			index += WRAPPER_ARG_FLAGS[program]?.has(name) && inline === undefined ? 2 : 1;
		}
		// `command <name>` runs the name; only the -v/-V form is a lookup.
		if (program === "command") return false;
		if (program === "timeout" && /^\d+(?:\.\d+)?[smhd]?$/.test(tokens[index] ?? "")) index++;
		while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index])) index++;
	}
	return false;
}

function classifySegment(segment: string): Decision {
	let text = segment.trim();
	for (;;) {
		const unconditional = text.replace(UNCONDITIONAL_PREFIX, "");
		// `case <subject> in <pattern>` carries data, not a program; the arm
		// after `)` is a segment of its own. Stripping `case` would leave the
		// subject (`"$s"`) as the program and ask about it.
		if (/^case(?:\s|$)/.test(unconditional)) return { kind: "allow" };
		const next = unconditional.replace(CONDITIONAL, "");
		if (next === text) break;
		text = next;
	}
	// Substitutions run as their own commands, which the caller judges; here
	// they are one word, so `x="$(date)"` is an assignment, not a hidden program.
	const readable = blankSubstitutions(text);
	if (isBareAssignment(readable)) return { kind: "allow" };
	const tokens = tokenize(readable).filter(Boolean);
	// A leading redirection is not the program: `>/dev/null git add x`.
	let start = 0;
	while (start < tokens.length && /^\d*[<>]/.test(tokens[start])) start++;
	const first = basename(tokens[start] ?? "");
	if (first.includes("$") || first.includes("`")) return { kind: "ask", reason: PROGRAM_UNKNOWN_REASON };
	let wrapped = WRAPPERS.has(first) || first === "coproc" || first === "eval";
	if (wrapped) {
		// `command -v` prints where a name would be found and runs nothing, so
		// the names it reads from variables cannot reach git.
		if (looksUpName(tokens, start)) return { kind: "allow" };
		// Whatever the wrapper's flags look like, the git/jj it wraps is the program
		// to judge. A wrapper that names no git/jj is only a risk when its program is
		// not written out: a variable or a command string can still reach git.
		const at = tokens.findIndex((token, index) => index > start && isCall(token));
		if (at === -1) {
			if (first === "eval") return { kind: "allow" };
			const split = splitStringPayload(tokens, start);
			if (split !== null) return classifySegment(split);
			const rest = first === "coproc" ? coprocBody(tokens, start) : tokens.slice(start);
			const program = stripWrappers(rest)[0];
			return program === undefined || !HIDDEN_PROGRAM.test(program)
				? { kind: "allow" }
				: { kind: "ask", reason: PROGRAM_UNKNOWN_REASON };
		}
		start = at;
	}
	const call = pastGlobalFlags(tokens.slice(start));
	const [program, subcommand = "", ...rest] = call;
	const name = basename(program ?? "");
	if (name === "git") {
		if (!subcommand && wrapped) {
			// Only `xargs` turns stdin into the wrapped command's arguments, so only
			// it can supply the subcommand; `time git` or `command -v git` cannot
			// write anything. A chain that hides its program could hold `xargs`.
			const chain = tokens.slice(0, start);
			const readsStdin = chain.some((token) => basename(token) === "xargs");
			const hidden = chain.some((token) => !token.startsWith("-") && HIDDEN_PROGRAM.test(token));
			if (readsStdin) return { kind: "ask", reason: WRAPPED_GIT_REASON };
			if (hidden) return { kind: "ask", reason: PROGRAM_UNKNOWN_REASON };
			return { kind: "allow" };
		}
		return classifyGit(subcommand, rest);
	}
	if (name === "jj") {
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

const REPO_FLAGS: Record<string, Set<string>> = {
	// `--work-tree` names a work tree, not a repo: git still discovers the repo
	// from the directory it runs in, so it must not move the guard's eye.
	git: new Set(["-C", "--git-dir"]),
	jj: new Set(["-R", "--repository"]),
};

/** The repo a `git -C` / `--git-dir` / `--work-tree` / `jj -R` or a GIT_DIR-style
 *  env assignment names, relative to `here`: undefined when the command names
 *  none, null when it names one that cannot be resolved or names two that
 *  disagree. */
function repoOverride(command: string, here: string): string | null | undefined {
	const tokens = tokenize(command);
	const named: string[] = [];
	const note = (value: string | undefined, base = here) => {
		named.push(value === undefined ? "" : (cdTarget(value, base) ?? ""));
	};
	const assignments = (list: string[]) => {
		for (const token of list) {
			if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) continue;
			const [name, ...value] = token.split("=");
			if (name === "GIT_DIR") note(value.join("="));
		}
	};
	const firstCall = tokens.findIndex(isCall);
	assignments(firstCall === -1 ? tokens : tokens.slice(0, firstCall));
	const rest = stripWrappers(tokens);
	const at = rest.findIndex(isCall);
	if (at === -1) return combine(named);
	const program = basename(rest[at]);
	const flags = REPO_FLAGS[program];
	if (!flags) return combine(named);
	let base = here;
	for (let i = at + 1; i < rest.length; i++) {
		const token = rest[i];
		let [name, inline] = splitFlag(token);
		if (!token.startsWith("-")) {
			// git overloads flags after the subcommand (`commit -C <rev>`), jj's global
			// -R is accepted anywhere, and over-reading it only ever asks more.
			if (program === "git") break;
			continue;
		}
		if (!token.startsWith("--") && token.length > 2 && (token.startsWith("-C") || token.startsWith("-R"))) {
			name = token.slice(0, 2);
			inline = token.slice(2);
		}
		if (!flags.has(name)) {
			if (FLAGS_WITH_ARG.has(name) && inline === undefined) i++;
			continue;
		}
		note(inline ?? rest[++i], base);
		if (named[named.length - 1]) base = named[named.length - 1];
	}
	return combine(named);
}

/** No name means the repo is wherever the command runs; a name that cannot be
 *  resolved, or two names that disagree, means the guard cannot tell. */
function combine(named: string[]): string | null | undefined {
	if (named.length === 0) return undefined;
	if (named.includes("")) return null;
	const first = named[0];
	return named.every((dir) => dir === first) ? first : null;
}

/** A git write hidden in `find -exec` names its own command after the flag,
 *  or holds that command in a word the guard cannot read (`-exec $GIT`). */
const EXEC_HIDES_GIT = /(?:^|\s)-exec(?:dir)?\s+(?:[^\s;|&]*[$`]|[^;|&]*\b(?:[\w./-]*\/)?git\b)/;

/** The command an `env -S` / `--split-string` carries, or null. The split
 *  string is env's own argv, so it is judged as `env <string> <rest>`. */
function splitStringPayload(tokens: string[], start: number): string | null {
	if (basename(tokens[start] ?? "") !== "env") return null;
	for (let index = start + 1; index < tokens.length; index++) {
		const token = tokens[index];
		if (!token.startsWith("-")) break;
		const [name, inline] = splitFlag(token);
		if (name === "-S" || name === "--split-string") {
			const value = inline ?? tokens[index + 1];
			if (value === undefined) return null;
			const rest = inline !== undefined ? tokens.slice(index + 1) : tokens.slice(index + 2);
			return ["env", value, ...rest].join(" ");
		}
		if (WRAPPER_ARG_FLAGS.env.has(name) && inline === undefined) index++;
	}
	return null;
}

/** `coproc [NAME] command`: the body without bash's optional job name, so the
 *  command is what the caller judges. */
function coprocBody(tokens: string[], start: number): string[] {
	const body = tokens.slice(start + 1);
	const named =
		body.length > 1 &&
		/^[A-Za-z_][A-Za-z0-9_]*$/.test(body[0]) &&
		!WRAPPERS.has(body[0]) &&
		!body[1].startsWith("-");
	return named ? body.slice(1) : body;
}

/** A program that is not a plain, written-out name: a variable or a command string. */
const HIDDEN_PROGRAM = /[\s$`]/;

const UNCLEAR_REASON =
	"Cannot tell which directory this runs in: a directory change could not be read, and a git write may land in a jj checkout. Run the change as its own command, or confirm.";

const PROGRAM_UNKNOWN_REASON =
	"The program this runs is not written out (a variable or a command string), so a git write cannot be ruled out. Name the program, or confirm.";

const WRAPPED_GIT_REASON =
	"`xargs` runs `git` with no subcommand, so the subcommand can come from stdin (e.g. `echo add | xargs git`). Name the subcommand, or confirm.";

const EXEC_REASON =
	"`find -exec` runs git once per match, and the guard cannot tell what each run does. Run it as its own command, or confirm.";

/** A bare `NAME=value` segment and the plain word it gives the variable, or
 *  null when the segment is not one or the value is not a plain word: a value
 *  that holds a space, a quote of its own, a variable or a substitution is a
 *  computed one, and the program that reads it stays unknown. */
function assignedLiteral(segment: string): [string, string] | null {
	const text = segment.trim();
	const name = ASSIGNMENT_NAME.exec(text)?.[0].slice(0, -1);
	if (name === undefined || !isBareAssignment(text)) return null;
	const written = text.slice(name.length + 1);
	if (!written || /[\s$`]/.test(written)) return null;
	return [name, written];
}

/** `text` with the given variables filled in. Only names the same command
 *  assigned a plain word are known, so `SCC=/tmp/x/scc; $SCC --version` is
 *  read as `/tmp/x/scc --version` instead of as an unknown program. */
function expandVariables(text: string, vars: Map<string, string>): string {
	if (vars.size === 0) return text;
	return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced, plain) =>
		vars.get(braced ?? plain) ?? match,
	);
}

/** The separators after which an assignment still holds for what follows.
 *  A `(` forks the shell and a `|` ends its element, so neither carries one. */
const SAME_SHELL_SEPARATORS = new Set(["", ";", "\n", "&", "&&", "||"]);

/** The command with the variables it assigns itself filled in, so the segments
 *  that use them are judged as the command they run. Only top-level
 *  assignments that a later command in the same shell can see are used. */
function resolveAssignedVariables(command: string): string {
	const vars = new Map<string, string>();
	let resolved = "";
	let depth = 0;
	for (const part of splitTopLevel(stripHeredocs(joinContinuations(command)))) {
		const assignment = depth === 0 && SAME_SHELL_SEPARATORS.has(part.sep) ? assignedLiteral(part.text) : null;
		if (assignment) vars.set(assignment[0], assignment[1]);
		resolved += (assignment ? part.text : expandVariables(part.text, vars)) + part.sep;
		if (part.sep === "(" || part.sep === "{") depth++;
		else if (part.sep === ")" || part.sep === "}") depth = Math.max(0, depth - 1);
	}
	return resolved;
}

/** Decide what to do with a command run in `cwd`: judge each segment by the
 *  directory it will actually run in, following any `cd` ahead of it and any
 *  `git -C` / `jj -R` that names the repo itself. When the directory is only a
 *  guess and the segment would mutate a repo, ask rather than allow. */
export function decide(command: string, cwd: string): Decision {
	let decision: Decision = { kind: "allow" };
	for (const segment of splitCommandsWithDirs(resolveAssignedVariables(command), cwd)) {
		const classified = classifySegment(segment.command);
		const override = repoOverride(segment.raw, segment.cwd);
		if (override === null) {
			if (classified.kind !== "allow") {
				return findJjRoot(segment.cwd) !== null ? classified : { kind: "ask", reason: UNCLEAR_REASON };
			}
			continue;
		}
		const dir = override ?? segment.cwd;
		const hidesGit = EXEC_HIDES_GIT.test(segment.command);
		if (findJjRoot(dir) !== null) {
			if (classified.kind === "deny") return classified;
			if (hidesGit) return { kind: "ask", reason: EXEC_REASON };
			if (classified.kind === "ask") decision = classified;
			continue;
		}
		if (classified.kind !== "allow" && segment.uncertain) return { kind: "ask", reason: UNCLEAR_REASON };
		if (classified.kind === "allow" && hidesGit) {
			return { kind: "ask", reason: EXEC_REASON };
		}
	}
	return decision;
}
