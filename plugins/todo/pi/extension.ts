import { type ExtensionAPI, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Markdown } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { applyAction } from "../src/actions.ts";
import { readBoard, todoPath, writeBoard } from "../src/file.ts";
import { render } from "../src/store.ts";

const DESCRIPTION = [
	"The session TODO list: add items, mark them active, done, blocked, later or dropped, show the list, renumber.",
	"Use it when the operator says 'add to TODO', 'show TODO', 'where are we', 'X is done', 'T2 is blocked', 'skip A for now', or 'next: D1'.",
	"It is not pi-memory's `scratchpad` tool (a durable fix-later checklist) and not the `scratchpad_path`",
	"directory (throwaway files under /tmp). This list survives a restart, has stable IDs and statuses,",
	"and is stored as plain markdown the operator can edit by hand.",
].join(" ");

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "todo",
		label: "TODO list",
		description: DESCRIPTION,
		promptSnippet: "Manage the session TODO list: add, show, mark done/blocked/later/dropped, renumber",
		parameters: Type.Object({
			action: StringEnum(["list", "add", "done", "undo", "drop", "active", "blocked", "later", "renumber"] as const),
			items: Type.Optional(Type.Array(Type.String({ description: "Item texts to add" }))),
			id: Type.Optional(Type.String({ description: "Item ID, e.g. D2" })),
			section: Type.Optional(Type.String({ description: "Category prefix, e.g. D" })),
			reason: Type.Optional(Type.String({ description: "Why an item is blocked, for action=blocked" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const path = todoPath(ctx.sessionManager.getSessionId());
			const { board, text } = applyAction(readBoard(path), {
				action: params.action,
				items: params.items,
				id: params.id,
				section: params.section,
				reason: params.reason,
			});
			if (params.action !== "list") writeBoard(path, board);
			return { content: [{ type: "text" as const, text }], details: { action: params.action } };
		},
		renderResult(result) {
			const text = result.content.find((part) => part.type === "text")?.text ?? "";
			return new Markdown(text, 0, 0, getMarkdownTheme());
		},
	});

}
