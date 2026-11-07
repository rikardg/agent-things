/** Width the viewer pane is cut at: glow's wrap width plus a margin. */
export const VIEWER_COLUMNS = 104;

/** The agent's pane never gets narrower than this. */
export const AGENT_MIN_COLUMNS = 60;

/**
 * The share of the pane the agent keeps when the viewer splits off it, so the
 * viewer ends up about VIEWER_COLUMNS wide. Clamped so the agent never drops
 * below half and the viewer never takes more than a fifth of a very wide pane.
 */
export function agentShare(paneWidth: number): number {
	if (!Number.isFinite(paneWidth) || paneWidth <= 0) return 0.5;
	return Math.min(0.8, Math.max(AGENT_MIN_COLUMNS / paneWidth, 1 - VIEWER_COLUMNS / paneWidth));
}

/** Columns to hand the renderer inside the pane. */
export function renderColumns(paneWidth: number): number {
	return Math.max(20, Math.min(paneWidth - 4, 100));
}
