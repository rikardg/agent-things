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
