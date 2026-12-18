import { type Bitmap, type BitmapSort, MAX_WIDGET_IMAGES, type Page } from "../../shared/api.ts";
import type { ScreenImage } from "../../shared/screen.ts";
import type { ListQuery } from "./list-query.ts";
import type { SqlDatabase, SqlStatement } from "./platform.ts";

interface ImageRow {
	id: string;
	// The widget that the image belongs to, or null for an image that each slot can choose.
	widget_id: string | null;
	name: string;
	width: number;
	height: number;
	data: string;
	created_at: number;
	updated_at: number;
}

function toBitmap(row: ImageRow): Bitmap {
	return {
		id: row.id,
		name: row.name,
		width: row.width,
		height: row.height,
		data: row.data,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

const IMAGE_ORDERS: Record<BitmapSort, string> = {
	updated: "updated_at DESC, id ASC",
	name: "name COLLATE NOCASE ASC, id ASC",
};

// A page of the images that slots can choose, in the order. Images have no filter, so the query's filter is ignored.
export async function listImages(database: SqlDatabase, query: ListQuery<"all", BitmapSort>): Promise<Page<Bitmap>> {
	const where = "widget_id IS NULL AND (?1 = '' OR instr(lower(name), lower(?1)) > 0)";
	const [count, images] = await database.batch([
		database.prepare(`SELECT COUNT(*) AS count FROM images WHERE ${where}`).bind(query.search),
		database
			.prepare(`SELECT * FROM images WHERE ${where} ORDER BY ${IMAGE_ORDERS[query.sort]} LIMIT ?2 OFFSET ?3`)
			.bind(query.search, query.pageSize, (query.page - 1) * query.pageSize),
	]);
	return {
		items: ((images?.results ?? []) as ImageRow[]).map(toBitmap),
		page: query.page,
		pageSize: query.pageSize,
		totalCount: ((count?.results ?? [])[0] as { count: number } | undefined)?.count ?? 0,
	};
}

// An image that slots can choose.
export async function findImage(database: SqlDatabase, id: string): Promise<Bitmap | null> {
	const row = await database
		.prepare("SELECT * FROM images WHERE id = ? AND widget_id IS NULL")
		.bind(id)
		.first<ImageRow>();
	return row === null ? null : toBitmap(row);
}

// Any image, such as one of a widget, whose pixels a device fetches.
export async function findAnyImage(database: SqlDatabase, id: string): Promise<Bitmap | null> {
	const row = await database.prepare("SELECT * FROM images WHERE id = ?").bind(id).first<ImageRow>();
	return row === null ? null : toBitmap(row);
}

// The sizes and the versions of the images with the IDs, for the screens of devices.
export async function findScreenImages(
	database: SqlDatabase,
	ids: readonly string[],
): Promise<Map<string, ScreenImage>> {
	if (ids.length === 0) {
		return new Map();
	}
	const { results } = await database
		.prepare("SELECT id, width, height, updated_at FROM images WHERE id IN (SELECT value FROM json_each(?))")
		.bind(JSON.stringify(ids))
		.all<{ id: string; width: number; height: number; updated_at: number }>();
	return new Map(results.map((row) => [row.id, { width: row.width, height: row.height, version: row.updated_at }]));
}

export async function createImage(
	database: SqlDatabase,
	image: { name: string; width: number; height: number; data: string },
	now: number,
): Promise<Bitmap> {
	const row = await database
		.prepare(
			`INSERT INTO images (id, name, width, height, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
             RETURNING *`,
		)
		.bind(crypto.randomUUID(), image.name, image.width, image.height, image.data, now, now)
		.first<ImageRow>();
	if (row === null) {
		throw new Error("Failed to create an image");
	}
	return toBitmap(row);
}

export async function updateImage(
	database: SqlDatabase,
	id: string,
	update: { name?: string; pixels?: { width: number; height: number; data: string } },
	now: number,
): Promise<Bitmap | null> {
	const row = await database
		.prepare(
			`UPDATE images SET name = COALESCE(?2, name), width = COALESCE(?3, width), height = COALESCE(?4, height),
                 data = COALESCE(?5, data), updated_at = ?6
             WHERE id = ?1 AND widget_id IS NULL RETURNING *`,
		)
		.bind(
			id,
			update.name ?? null,
			update.pixels?.width ?? null,
			update.pixels?.height ?? null,
			update.pixels?.data ?? null,
			now,
		)
		.first<ImageRow>();
	return row === null ? null : toBitmap(row);
}

export async function deleteImage(database: SqlDatabase, id: string): Promise<boolean> {
	const result = await database.prepare("DELETE FROM images WHERE id = ? AND widget_id IS NULL").bind(id).run();
	return result.meta.changes > 0;
}

export interface ImagePixels {
	width: number;
	height: number;
	data: string;
}

// The images of each of the widgets, in the order of their names.
export async function listWidgetImages(
	database: SqlDatabase,
	widgetIds: readonly string[],
): Promise<Map<string, Bitmap[]>> {
	const images = new Map<string, Bitmap[]>(widgetIds.map((id) => [id, []]));
	if (widgetIds.length === 0) {
		return images;
	}
	const { results } = await database
		.prepare("SELECT * FROM images WHERE widget_id IN (SELECT value FROM json_each(?)) ORDER BY name")
		.bind(JSON.stringify(widgetIds))
		.all<ImageRow>();
	for (const row of results) {
		images.get(row.widget_id ?? "")?.push(toBitmap(row));
	}
	return images;
}

// Why the widget cannot have an image of the name, or null when it can.
async function widgetImageNameError(
	database: SqlDatabase,
	widgetId: string,
	name: string,
	imageId: string | null,
): Promise<string | null> {
	const row = await database
		.prepare("SELECT id FROM images WHERE widget_id = ? AND name = ? AND id IS NOT ?")
		.bind(widgetId, name, imageId)
		.first();
	return row === null ? null : `The widget already has an image named ${name}`;
}

// Adds an image to the widget, or returns why it cannot.
export async function createWidgetImage(
	database: SqlDatabase,
	widgetId: string,
	image: { name: string } & ImagePixels,
	now: number,
): Promise<Bitmap | string> {
	const count = await database
		.prepare("SELECT COUNT(*) AS count FROM images WHERE widget_id = ?")
		.bind(widgetId)
		.first<{ count: number }>();
	if ((count?.count ?? 0) >= MAX_WIDGET_IMAGES) {
		return `A widget has at most ${MAX_WIDGET_IMAGES} images`;
	}
	const nameError = await widgetImageNameError(database, widgetId, image.name, null);
	if (nameError !== null) {
		return nameError;
	}
	const row = await database
		.prepare(
			`INSERT INTO images (id, widget_id, name, width, height, data, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
		)
		.bind(crypto.randomUUID(), widgetId, image.name, image.width, image.height, image.data, now, now)
		.first<ImageRow>();
	if (row === null) {
		throw new Error("Failed to create an image");
	}
	return toBitmap(row);
}

// Changes an image of the widget, or returns why it cannot, or null when the widget has no such image.
export async function updateWidgetImage(
	database: SqlDatabase,
	widgetId: string,
	imageId: string,
	update: { name?: string; pixels?: ImagePixels },
	now: number,
): Promise<Bitmap | string | null> {
	if (update.name !== undefined) {
		const nameError = await widgetImageNameError(database, widgetId, update.name, imageId);
		if (nameError !== null) {
			return nameError;
		}
	}
	const row = await database
		.prepare(
			`UPDATE images SET name = COALESCE(?3, name), width = COALESCE(?4, width), height = COALESCE(?5, height),
                 data = COALESCE(?6, data), updated_at = ?7
             WHERE id = ?1 AND widget_id = ?2 RETURNING *`,
		)
		.bind(
			imageId,
			widgetId,
			update.name ?? null,
			update.pixels?.width ?? null,
			update.pixels?.height ?? null,
			update.pixels?.data ?? null,
			now,
		)
		.first<ImageRow>();
	return row === null ? null : toBitmap(row);
}

export async function deleteWidgetImage(database: SqlDatabase, widgetId: string, imageId: string): Promise<boolean> {
	const result = await database
		.prepare("DELETE FROM images WHERE id = ? AND widget_id = ?")
		.bind(imageId, widgetId)
		.run();
	return result.meta.changes > 0;
}

// Makes the widget's images these, by name: adds the new ones, changes the ones whose pixels differ, which keep their
// IDs, and removes the rest. Images that stay the same keep their versions, so that devices do not fetch them again.
export async function replaceWidgetImages(
	database: SqlDatabase,
	widgetId: string,
	images: readonly ({ name: string } & ImagePixels)[],
	now: number,
): Promise<void> {
	const existing = new Map(
		((await listWidgetImages(database, [widgetId])).get(widgetId) ?? []).map((image) => [image.name, image]),
	);
	const statements: SqlStatement[] = [];
	const names = new Set<string>();
	for (const image of images) {
		names.add(image.name);
		const current = existing.get(image.name);
		if (current === undefined) {
			statements.push(
				database
					.prepare(
						`INSERT INTO images (id, widget_id, name, width, height, data, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
					)
					.bind(crypto.randomUUID(), widgetId, image.name, image.width, image.height, image.data, now, now),
			);
		} else if (current.width !== image.width || current.height !== image.height || current.data !== image.data) {
			statements.push(
				database
					.prepare("UPDATE images SET width = ?, height = ?, data = ?, updated_at = ? WHERE id = ?")
					.bind(image.width, image.height, image.data, now, current.id),
			);
		}
	}
	for (const image of existing.values()) {
		if (!names.has(image.name)) {
			statements.push(database.prepare("DELETE FROM images WHERE id = ?").bind(image.id));
		}
	}
	if (statements.length > 0) {
		await database.batch(statements);
	}
}

// The statement that removes the widget's images, to run with the removal of the widget.
export function deleteWidgetImagesStatement(database: SqlDatabase, widgetId: string): SqlStatement {
	return database.prepare("DELETE FROM images WHERE widget_id = ?").bind(widgetId);
}
