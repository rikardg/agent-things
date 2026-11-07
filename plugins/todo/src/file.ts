import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Board, parse, render } from "./store.ts";

const EMPTY: Board = { sections: [], archived: [] };

/** Where a session's list lives: PI_TODO_DIR, or ~/.pi/agent/todo. */
export function todoPath(sessionId: string, env: Record<string, string | undefined> = process.env): string {
	const root = env.PI_TODO_DIR ?? join(homedir(), ".pi", "agent", "todo");
	return join(root, `${sessionId}.md`);
}

export function readBoard(path: string): Board {
	if (!existsSync(path)) return structuredClone(EMPTY);
	return parse(readFileSync(path, "utf8"));
}

export function writeBoard(path: string, board: Board): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, render(board));
}
