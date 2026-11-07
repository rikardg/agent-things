import { type ExtensionAPI, getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Markdown, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { applyAction } from "../src/actions.ts";
import { readBoard, todoPath, writeBoard } from "../src/file.ts";
import { render } from "../src/store.ts";

const PAGE = 20;

const DESCRIPTION = [
	"The session TODO list: add items, mark them done, dropped, blocked or later, show the list, renumber.",
	"Use it when the operator says 'add to TODO', 'show TODO', 'where are we', 'X is done', 'drop Y', or 'next: Z'.",
	"It is not pi-memory's `scratchpad` tool (a durable fix-later checklist) and not the `scratchpad_path`",
	"directory (throwaway files under /tmp). This list survives a restart, has stable IDs and statuses,",
	"and is stored as plain markdown the operator can edit by hand.",
].join(" ");

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "todo",
		label: "TODO list",
		description: DESCRIPTION,
		parameters: Type.Object({
			action: StringEnum(["list", "add", "done", "undo", "drop", "renumber"] as const),
			items: Type.Optional(Type.Array(Type.String({ description: "Item texts to add" }))),
			id: Type.Optional(Type.String({ description: "Item ID, e.g. D2" })),
			section: Type.Optional(Type.String({ description: "Category prefix, e.g. D" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const path = todoPath(ctx.sessionManager.getSessionId());
			const before = readBoard(path);
			const { board, text } = applyAction(before, {
				action: params.action,
				items: params.items,
				id: params.id,
				section: params.section,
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

			await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
				const lines = text.split("\n");
				const lastOffset = Math.max(0, lines.length - PAGE);
				let offset = 0;
				let cache: { width: number; lines: string[] } | undefined;

				return {
					render(width: number): string[] {
						if (cache && cache.width === width) return cache.lines;
						const visible = lines.slice(offset, offset + PAGE).map((line) => truncateToWidth(line, width));
						visible.push(theme.fg("dim", "up/down scrolls, escape closes"));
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
			});
		},
	});
}
