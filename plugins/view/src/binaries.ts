import { accessSync, constants } from "node:fs";
import { join } from "node:path";

/** Where a split-launched pane still finds tools when PATH has been trimmed. */
export const STANDARD_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

const isExecutable = (path: string): boolean => {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
};

/**
 * Locate a program without trusting PATH alone: a kitty-launched window can
 * start with a PATH that has no /opt/homebrew/bin, which silently downgrades
 * the renderer to `cat` or kills the pane outright.
 */
export function locateBinary(name: string, extraDirs: string[] = [], executable: (path: string) => boolean = isExecutable): string | undefined {
	for (const dir of [...extraDirs, ...STANDARD_DIRS]) {
		const candidate = join(dir, name);
		if (executable(candidate)) return candidate;
	}
	return undefined;
}
