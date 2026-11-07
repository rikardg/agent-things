import { type Board, addItem, type Status, renumber, render, setStatus } from "./store.ts";

export type TodoAction = "list" | "add" | "done" | "undo" | "drop" | "active" | "blocked" | "later" | "renumber";

export interface ActionParams {
	action: TodoAction;
	items?: string[];
	id?: string;
	section?: string;
	reason?: string;
}

function requireId(params: ActionParams): string {
	if (!params.id) throw new Error("action needs an id, e.g. D2");
	return params.id;
}

function requireItems(params: ActionParams): string[] {
	if (!params.items || params.items.length === 0) throw new Error("action needs items");
	return params.items;
}

function renderSection(board: Board, section?: string): string {
	if (!section) return render(board);
	const match = board.sections.find((s) => s.prefix === section);
	if (!match) return render({ sections: [], archived: [] });
	return render({ sections: [match], archived: [] });
}

/** Apply one tool action to a board, returning the new board and the text to show. */
export function applyAction(board: Board, params: ActionParams): { board: Board; text: string } {
	switch (params.action) {
		case "list":
			return { board, text: renderSection(board, params.section) };
		case "add": {
			let next = board;
			for (const text of requireItems(params)) next = addItem(next, text, params.section);
			return { board: next, text: render(next) };
		}
		case "done":
			return withStatus(board, requireId(params), "done");
		case "undo":
			return withStatus(board, requireId(params), "todo");
		case "drop":
			return withStatus(board, requireId(params), "dropped");
		case "active":
			return withStatus(board, requireId(params), "active");
		case "later":
			return withStatus(board, requireId(params), "later");
		case "blocked":
			return withStatus(board, requireId(params), params.reason ? `blocked: ${params.reason}` : "blocked");
		case "renumber": {
			const result = renumber(board);
			const prefix = result.mapping.length > 0 ? `${result.mapping.join(", ")}\n\n` : "";
			return { board: result.board, text: `${prefix}${render(result.board)}` };
		}
	}
}

function withStatus(board: Board, id: string, status: Status): { board: Board; text: string } {
	const next = setStatus(board, id, status);
	return { board: next, text: render(next) };
}
