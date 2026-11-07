/** How often the pane looks at the file; fast enough to feel live, slow enough to be free. */
export const POLL_MS = 250;

/** Repaint on any change, including the file appearing or being deleted. */
export function shouldRepaint(previousMtime: number | undefined, nextMtime: number | undefined): boolean {
	return previousMtime !== nextMtime;
}
