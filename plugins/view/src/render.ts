export type Renderer = "mdcat" | "glow" | "raw";

/** Shown while the slot's file does not exist yet. */
export const PLACEHOLDER = "no TODO list yet";

/** mdcat first, then glow, then plain cat so the pane always shows something. */
export function pickRenderer(available: (name: string) => boolean): Renderer {
	if (available("mdcat")) return "mdcat";
	if (available("glow")) return "glow";
	return "raw";
}

export function renderCommand(renderer: Renderer, file: string, columns: number): string[] {
	switch (renderer) {
		case "mdcat":
			return ["mdcat", "--columns", String(columns), file];
		case "glow":
			return ["glow", "-s", "dark", "-w", String(columns), file];
		case "raw":
			return ["cat", file];
	}
}
