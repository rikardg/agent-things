import { dirname, resolve } from "node:path";

export type Slot = "plan" | "todo";

export interface SlotOptions {
	todoRoot: string;
	sessionId: string;
	planDirs: string[];
}

/** Which viewer slot a written file belongs in, if any. */
export function slotFor(file: string, options: SlotOptions): Slot | undefined {
	const path = resolve(file);
	if (path === resolve(options.todoRoot, `${options.sessionId}.md`)) return "todo";
	if (!path.endsWith(".md")) return undefined;
	const dir = dirname(path);
	if (options.planDirs.some((candidate) => resolve(candidate) === dir)) return "plan";
	return undefined;
}

/** A slot stays closed until its file exists. */
export function shouldOpen(exists: boolean): boolean {
	return exists;
}

export type ViewCommand = { kind: "all" } | { kind: "close" } | { kind: "slot"; slot: Slot } | { kind: "file"; file: string };

const SLOTS: Slot[] = ["plan", "todo"];

export function parseViewArgs(arg: string): ViewCommand {
	const trimmed = arg.trim();
	if (trimmed === "") return { kind: "all" };
	if (trimmed === "close") return { kind: "close" };
	const slot = SLOTS.find((name) => name === trimmed);
	if (slot) return { kind: "slot", slot };
	return { kind: "file", file: trimmed };
}

export interface ToolEvent {
	toolName: string;
	input?: unknown;
	isError?: boolean;
}

/** Only a successful write or edit counts as writing a file. */
export function fileWritePath(event: ToolEvent): string | undefined {
	if (event.isError) return undefined;
	if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
	const input = event.input as { path?: unknown; file_path?: unknown } | undefined;
	const path = typeof input?.path === "string" ? input.path : typeof input?.file_path === "string" ? input.file_path : undefined;
	return path;
}

/** Only a successful, mutating todo call counts as starting the list. */
export function isTodoMutation(event: ToolEvent): boolean {
	if (event.isError) return false;
	if (event.toolName !== "todo") return false;
	const action = (event.input as { action?: unknown } | undefined)?.action;
	return action !== "list";
}

export interface ViewFiles {
	todoFile: string;
	todoExists: boolean;
	planFile?: string;
}

export type ViewResolution = { slot: Slot; file: string }[] | { message: string };

/** What `/view` should do, given what exists right now. */
export function resolveViewCommand(
	command: Extract<ViewCommand, { kind: "all" } | { kind: "slot" }>,
	files: ViewFiles,
): ViewResolution {
	const wanted: Slot[] = command.kind === "all" ? ["plan", "todo"] : [command.slot];
	const found: { slot: Slot; file: string }[] = [];
	const missing: Slot[] = [];

	for (const slot of wanted) {
		if (slot === "todo") {
			if (files.todoExists) found.push({ slot, file: files.todoFile });
			else missing.push(slot);
		} else if (files.planFile) {
			found.push({ slot, file: files.planFile });
		} else {
			missing.push(slot);
		}
	}

	if (found.length > 0) return found;
	if (missing.length === 2) return { message: "nothing to show yet" };
	return { message: missing[0] === "todo" ? "no todo list yet" : "no plan yet" };
}

export interface WatchState {
	todoFile: string;
	todoExists: boolean;
	/** Set only when the plan slot already has a pane on screen. */
	planLeaseFile?: string;
}

/**
 * What a file-change event should refresh: the todo slot opens itself, but a
 * plan only ever refreshes a pane the operator already asked for.
 */
export function watchRefreshes(state: WatchState): { slot: Slot; file: string }[] {
	const targets: { slot: Slot; file: string }[] = [];
	if (state.todoExists) targets.push({ slot: "todo", file: state.todoFile });
	if (state.planLeaseFile) targets.push({ slot: "plan", file: state.planLeaseFile });
	return targets;
}
