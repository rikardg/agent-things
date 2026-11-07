export type Status = "todo" | "active" | "done" | "blocked" | "later" | "dropped" | `blocked: ${string}`;

export interface Item {
	id: string;
	text: string;
	status: Status;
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

/** A plain status word, or `blocked: <reason>`, which carries its reason in the cell. */
export function isValidStatus(value: string): boolean {
	return STATUSES.has(value) || /^blocked: \S/.test(value);
}

const SECTION_HEADING = /^\*\*(\w+)\s*·\s*(.+?)\*\*$/;
const OTHER_HEADING = /^\*\*Other\*\*$/;
const ARCHIVE_HEADING = /^##\s+Done\b/;

function cellsOf(line: string): string[] {
	const body = line.replace(/^\|/, "").replace(/\|\s*$/, "");
	return body.split("|").map((cell) => cell.trim());
}

const ALIGNMENT = /^:?-+:?$/;

function isTableNoise(cells: string[]): boolean {
	if (cells[0] === "ID" || cells[0] === "Old ID") return true;
	return cells.every((cell) => cell === "" || ALIGNMENT.test(cell)) && cells.some((cell) => ALIGNMENT.test(cell));
}

function toItem(cells: string[]): Item {
	const [id, text = "", status = ""] = cells;
	return { id, text: text.replace(/~~/g, ""), status: isValidStatus(status) ? (status as Status) : "todo" };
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

		if (OTHER_HEADING.test(trimmed)) {
			const other: Section = { prefix: "", items: [] };
			board.sections.push(other);
			items = other.items;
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
		if (cells.length < 2 || !cells[0] || isTableNoise(cells)) continue;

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
	const hasNamed = board.sections.some((section) => section.name);
	for (const section of board.sections) {
		const heading = section.name
			? `**${section.prefix} · ${section.name}**`
			: hasNamed && section.prefix === ""
				? "**Other**"
				: null;
		lines.push("");
		if (heading) lines.push(heading, "");
		lines.push(...TABLE_HEAD, ...section.items.map(row));
	}
	if (board.archived.length > 0) {
		lines.push("", "## Done (archived at renumber)", "", "| Old ID | Item | Status | |", "|---|---|---|---|");
		lines.push(...board.archived.map(row));
	}
	return `${lines.join("\n")}\n`;
}

function clone(board: Board): Board {
	return structuredClone(board);
}

function letterIndex(id: string): number {
	const letters = id.toUpperCase();
	if (letters.length === 1) return letters.charCodeAt(0) - 65;
	return 26 + (letters.charCodeAt(0) - 65) * 26 + (letters.charCodeAt(1) - 65);
}

function letterId(index: number): string {
	if (index < 26) return String.fromCharCode(65 + index);
	const rest = index - 26;
	return String.fromCharCode(65 + Math.floor(rest / 26)) + String.fromCharCode(65 + (rest % 26));
}

/** Next free ID in a section: letters for the plain table, prefix + n otherwise. */
export function nextId(board: Board, prefix: string): string {
	const items = board.sections.find((s) => s.prefix === prefix)?.items ?? [];
	if (prefix === "") {
		const highest = items.reduce((max, item) => (/^[A-Z]+$/.test(item.id) ? Math.max(max, letterIndex(item.id)) : max), -1);
		return letterId(highest + 1);
	}
	const highest = items.reduce((max, item) => {
		const number = Number.parseInt(item.id.slice(prefix.length), 10);
		return Number.isNaN(number) ? max : Math.max(max, number);
	}, 0);
	return `${prefix}${highest + 1}`;
}

/** Append an item, creating the section when needed. Never mutates `board`. */
export function addItem(board: Board, text: string, section?: string): Board {
	const next = clone(board);
	const prefix = section ?? "";
	let target = next.sections.find((s) => s.prefix === prefix);
	if (!target) {
		target = section ? { prefix, name: section, items: [] } : { prefix, items: [] };
		next.sections.push(target);
	}
	target.items.push({ id: nextId(next, prefix), text, status: "todo" });
	return next;
}

/** Change one item's status. Never mutates `board`. */
export function setStatus(board: Board, id: string, status: Status): Board {
	if (!isValidStatus(status)) throw new Error(`unknown status: ${status}`);
	const next = clone(board);
	const item = next.sections.flatMap((s) => s.items).find((i) => i.id === id);
	if (!item) throw new Error(`unknown todo id: ${id}`);
	item.status = status;
	return next;
}

/** Archive done and dropped items, then renumber the open ones per section. */
export function renumber(board: Board): { board: Board; mapping: string[] } {
	const next = clone(board);
	const mapping: string[] = [];

	for (const section of next.sections) {
		const open: Item[] = [];
		for (const item of section.items) {
			if (item.status === "done" || item.status === "dropped") next.archived.push(item);
			else open.push(item);
		}
		section.items = open;
	}

	for (const section of next.sections) {
		section.items = section.items.map((item, index) => {
			const id = section.prefix === "" ? letterId(index) : `${section.prefix}${index + 1}`;
			if (id !== item.id) mapping.push(`${item.id} → ${id}`);
			return { ...item, id };
		});
	}

	next.sections = next.sections.filter((section) => section.items.length > 0);
	return { board: next, mapping };
}
