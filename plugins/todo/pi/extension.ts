import { type ExtensionAPI, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Markdown, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { applyAction } from "../src/actions.ts";
import { readBoard, todoPath, writeBoard } from "../src/file.ts";
import { render } from "../src/store.ts";

const PAGE = 20;
const HINT = "up/down scrolls, escape closes";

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

	pi.registerCommand("todo", {
		description: "Show the session TODO list",
		handler: async (_args, ctx) => {
			const text = render(readBoard(todoPath(ctx.sessionManager.getSessionId())));
			if (ctx.mode !== "tui") {
				ctx.ui.notify(text, "info");
				return;
			}

			await ctx.ui.custom<void>(
				(tui, theme, keybindings, done) => {
					const markdown = new Markdown(text, 0, 0, getMarkdownTheme());
					let offset = 0;
					let lastOffset = 0;
					let cache: { width: number; lines: string[] } | undefined;

					return {
						render(width: number): string[] {
							if (cache && cache.width === width) return cache.lines;
							const all = markdown.render(width);
							lastOffset = Math.max(0, all.length - PAGE);
							offset = Math.min(offset, lastOffset);
							const visible = all.slice(offset, offset + PAGE);
							visible.push(truncateToWidth(theme.fg("dim", HINT), width));
							cache = { width, lines: visible };
							return visible;
						},
						handleInput(data: string): void {
							if (keybindings.matches(data, "tui.select.cancel")) {
								done();
								return;
							}
							if (keybindings.matches(data, "tui.select.up")) offset = Math.max(0, offset - 1);
							else if (keybindings.matches(data, "tui.select.down")) offset = Math.min(lastOffset, offset + 1);
							else return;
							cache = undefined;
							tui.requestRender();
						},
						invalidate(): void {
							cache = undefined;
						},
					};
				},
				{ overlay: true },
			);
		},
	});
}
