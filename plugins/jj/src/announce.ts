/** The one line that tells an agent this checkout is jj-managed. */
export function announcement(): string {
	return [
		"This checkout is jj-managed: drive it with `jj` commands, not `git`.",
		"`git` writes (add, commit, stash) are refused, and fetches ask first.",
		"The `jj` skill has the git-to-jj command mapping, how to describe a change",
		"without an editor, and the conflict-resolution workflow.",
	].join(" ");
}
