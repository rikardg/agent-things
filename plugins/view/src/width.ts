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

/** The width of one pane in `herdr pane layout` output, or 0 when unknown. */
export function parsePaneWidth(layout: string, paneId: string): number {
	const escaped = paneId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = new RegExp(`"pane_id":"${escaped}","rect":\\{[^}]*"width":(\\d+)`).exec(layout);
	const width = Number(match?.[1]);
	return Number.isFinite(width) ? width : 0;
}
