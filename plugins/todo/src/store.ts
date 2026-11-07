export type Status = "todo" | "active" | "done" | "blocked" | "later" | "dropped";

export interface Item {
	id: string;
	text: string;
	status: Status;
	note?: string;
}

/** `prefix` is "" for the plain-letter table; `name` is absent when the table has no heading. */
export interface Section {
	prefix: string;
	name?: string;
	items: Item[];
}

export interface Board {
	sections: Section[];
	archived: Item[];
}

const STATUSES = new Set<string>(["todo", "active", "done", "blocked", "later", "dropped"]);

const SECTION_HEADING = /^\*\*(\w+)\s*·\s*(.+?)\*\*$/;
const ARCHIVE_HEADING = /^##\s+Done\b/;

function cellsOf(line: string): string[] {
	const body = line.replace(/^\|/, "").replace(/\|\s*$/, "");
	return body.split("|").map((cell) => cell.trim());
}

function isTableNoise(cells: string[]): boolean {
	return cells[0] === "ID" || cells[0] === "Old ID" || cells.every((cell) => /^-+$/.test(cell));
}

function toItem(cells: string[]): Item {
	const [id, text, status = ""] = cells;
	const item: Item = { id, text: text.replace(/~~/g, ""), status: STATUSES.has(status) ? (status as Status) : "todo" };
	return item;
}

export function parse(markdown: string): Board {
	const board: Board = { sections: [], archived: [] };
	let items: Item[] | null = null;

	for (const line of markdown.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;

		if (ARCHIVE_HEADING.test(trimmed)) {
			items = board.archived;
			continue;
		}

		const heading = trimmed.match(SECTION_HEADING);
		if (heading) {
			const section: Section = { prefix: heading[1], name: heading[2].trim(), items: [] };
			board.sections.push(section);
			items = section.items;
			continue;
		}

		if (!trimmed.startsWith("|")) continue;
		const cells = cellsOf(trimmed);
		if (!cells[0] || isTableNoise(cells)) continue;

		if (items === null) {
			const plain: Section = { prefix: "", items: [] };
			board.sections.push(plain);
			items = plain.items;
		}
		items.push(toItem(cells));
	}

	return board;
}

const MARKS: Partial<Record<Status, string>> = { done: "✅", dropped: "☁️" };

function row(item: Item): string {
	const mark = MARKS[item.status] ?? "";
	const text = MARKS[item.status] ? `~~${item.text}~~` : item.text;
	return `| ${item.id} | ${text} | ${item.status} |${mark ? ` ${mark} ` : " "}|`;
}

const TABLE_HEAD = ["| ID | Item | Status | |", "|---|---|---|---|"];

export function render(board: Board): string {
	const lines = ["# TODO"];
	for (const section of board.sections) {
		lines.push("");
		if (section.name) lines.push(`**${section.prefix} · ${section.name}**`, "");
		lines.push(...TABLE_HEAD, ...section.items.map(row));
	}
	if (board.archived.length > 0) {
		lines.push("", "## Done (archived at renumber)", "", "| Old ID | Item | Status | |", "|---|---|---|---|");
		lines.push(...board.archived.map(row));
	}
	return `${lines.join("\n")}\n`;
}
