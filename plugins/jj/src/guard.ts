import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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
