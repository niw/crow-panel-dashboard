import type { Bitmap, Page, Widget, WidgetSort } from "../../shared/api.ts";
import { imageIdsByName, type WidgetSource } from "../../shared/screen.ts";
import { EMPTY_DEFINITION, normalizeDefinition, type WidgetDefinition } from "../../shared/widget-definition.ts";
import { deleteWidgetImagesStatement, listWidgetImages } from "./images.ts";
import type { ListQuery } from "./list-query.ts";
import type { SqlDatabase } from "./platform.ts";

interface WidgetRow {
	id: string;
	name: string;
	script: string;
	definition: string;
	created_at: number;
	updated_at: number;
}

function parseDefinition(json: string): WidgetDefinition {
	try {
		return normalizeDefinition(JSON.parse(json)).definition;
	} catch {
		return EMPTY_DEFINITION;
	}
}

function toWidget(row: WidgetRow, images: Bitmap[]): Widget {
	return {
		id: row.id,
		name: row.name,
		script: row.script,
		definition: parseDefinition(row.definition),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		images,
	};
}

// The widgets of the rows with their images.
async function toWidgets(database: SqlDatabase, rows: readonly WidgetRow[]): Promise<Widget[]> {
	const images = await listWidgetImages(
		database,
		rows.map((row) => row.id),
	);
	return rows.map((row) => toWidget(row, images.get(row.id) ?? []));
}

const WIDGET_ORDERS: Record<WidgetSort, string> = {
	updated: "updated_at DESC, id ASC",
	name: "name COLLATE NOCASE ASC, id ASC",
};

// A page of the widgets that match the search, in the order. Widgets have no filter, so the query's filter is ignored.
export async function listWidgets(database: SqlDatabase, query: ListQuery<"all", WidgetSort>): Promise<Page<Widget>> {
	const where = "?1 = '' OR instr(lower(name), lower(?1)) > 0";
	const [count, widgets] = await database.batch([
		database.prepare(`SELECT COUNT(*) AS count FROM widgets WHERE ${where}`).bind(query.search),
		database
			.prepare(`SELECT * FROM widgets WHERE ${where} ORDER BY ${WIDGET_ORDERS[query.sort]} LIMIT ?2 OFFSET ?3`)
			.bind(query.search, query.pageSize, (query.page - 1) * query.pageSize),
	]);
	return {
		items: await toWidgets(database, (widgets?.results ?? []) as WidgetRow[]),
		page: query.page,
		pageSize: query.pageSize,
		totalCount: ((count?.results ?? [])[0] as { count: number } | undefined)?.count ?? 0,
	};
}

export async function findWidget(database: SqlDatabase, id: string): Promise<Widget | null> {
	const row = await database.prepare("SELECT * FROM widgets WHERE id = ?").bind(id).first<WidgetRow>();
	return row === null ? null : ((await toWidgets(database, [row]))[0] ?? null);
}

// The scripts, the definitions, and the images of the widgets with the IDs, for the screens of devices.
export async function findWidgetSources(
	database: SqlDatabase,
	ids: readonly string[],
): Promise<Map<string, WidgetSource>> {
	if (ids.length === 0) {
		return new Map();
	}
	const { results } = await database
		.prepare("SELECT id, script, definition FROM widgets WHERE id IN (SELECT value FROM json_each(?))")
		.bind(JSON.stringify(ids))
		.all<{ id: string; script: string; definition: string }>();
	const images = await listWidgetImages(
		database,
		results.map((row) => row.id),
	);
	return new Map(
		results.map((row) => [
			row.id,
			{
				script: row.script,
				definition: parseDefinition(row.definition),
				imageIds: imageIdsByName(images.get(row.id) ?? []),
			},
		]),
	);
}

export async function createWidget(
	database: SqlDatabase,
	widget: { name: string; script: string; definition: WidgetDefinition },
	now: number,
): Promise<Widget> {
	const row = await database
		.prepare(
			`INSERT INTO widgets (id, name, script, definition, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
             RETURNING *`,
		)
		.bind(crypto.randomUUID(), widget.name, widget.script, JSON.stringify(widget.definition), now, now)
		.first<WidgetRow>();
	if (row === null) {
		throw new Error("Failed to create a widget");
	}
	return toWidget(row, []);
}

export async function updateWidget(
	database: SqlDatabase,
	id: string,
	update: { name?: string; script?: string; definition?: WidgetDefinition },
	now: number,
): Promise<Widget | null> {
	const row = await database
		.prepare(
			`UPDATE widgets SET name = COALESCE(?2, name), script = COALESCE(?3, script),
                 definition = COALESCE(?4, definition), updated_at = ?5
             WHERE id = ?1 RETURNING *`,
		)
		.bind(
			id,
			update.name ?? null,
			update.script ?? null,
			update.definition === undefined ? null : JSON.stringify(update.definition),
			now,
		)
		.first<WidgetRow>();
	return row === null ? null : ((await toWidgets(database, [row]))[0] ?? null);
}

export async function deleteWidget(database: SqlDatabase, id: string): Promise<boolean> {
	const [result] = await database.batch([
		database.prepare("DELETE FROM widgets WHERE id = ?").bind(id),
		deleteWidgetImagesStatement(database, id),
	]);
	return (result?.meta.changes ?? 0) > 0;
}
