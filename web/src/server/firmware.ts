// The firmware releases: their records in the database, and their images in the platform's firmware store.

import {
	FIRMWARE_FLASH_SIZE,
	FIRMWARE_PART_NAME_PATTERN,
	FIRMWARE_SHA256_PATTERN,
	type FirmwareManifest,
	type FirmwarePart,
	type FirmwareRelease,
	type FirmwareSort,
	MAX_FIRMWARE_NOTES_LENGTH,
	MAX_FIRMWARE_VERSION_LENGTH,
	type Page,
} from "../../shared/api.ts";
import type { ListQuery } from "./list-query.ts";
import type { FirmwareStore, SqlDatabase } from "./platform.ts";

interface FirmwareReleaseRow {
	id: string;
	version: string;
	app_sha256: string;
	notes: string;
	parts: string;
	created_at: number;
}

function toRelease(row: FirmwareReleaseRow): FirmwareRelease {
	return {
		id: row.id,
		version: row.version,
		appSha256: row.app_sha256,
		notes: row.notes,
		parts: JSON.parse(row.parts) as FirmwarePart[],
		createdAt: row.created_at,
	};
}

const RELEASE_ORDERS: Record<FirmwareSort, string> = {
	published: "created_at DESC, id ASC",
	version: "version COLLATE NOCASE DESC, created_at DESC, id ASC",
};

// A page of the releases in the order. Releases have no filter, so the query's filter is ignored.
export async function listFirmwareReleases(
	database: SqlDatabase,
	query: ListQuery<"all", FirmwareSort>,
): Promise<Page<FirmwareRelease>> {
	const where = "?1 = '' OR instr(lower(version), lower(?1)) > 0 OR instr(lower(notes), lower(?1)) > 0";
	const [count, releases] = await database.batch([
		database.prepare(`SELECT COUNT(*) AS count FROM firmware_releases WHERE ${where}`).bind(query.search),
		database
			.prepare(
				`SELECT * FROM firmware_releases WHERE ${where} ORDER BY ${RELEASE_ORDERS[query.sort]} LIMIT ?2 OFFSET ?3`,
			)
			.bind(query.search, query.pageSize, (query.page - 1) * query.pageSize),
	]);
	return {
		items: ((releases?.results ?? []) as FirmwareReleaseRow[]).map(toRelease),
		page: query.page,
		pageSize: query.pageSize,
		totalCount: ((count?.results ?? [])[0] as { count: number } | undefined)?.count ?? 0,
	};
}

export async function findFirmwareRelease(database: SqlDatabase, id: string): Promise<FirmwareRelease | null> {
	const row = await database
		.prepare("SELECT * FROM firmware_releases WHERE id = ?")
		.bind(id)
		.first<FirmwareReleaseRow>();
	return row === null ? null : toRelease(row);
}

// Reads the manifest of a release, or returns why it is invalid.
export function parseFirmwareManifest(value: unknown): FirmwareManifest | string {
	if (typeof value !== "object" || value === null) {
		return "The manifest must be an object";
	}
	const { version, appSha256, notes, parts } = value as Record<string, unknown>;
	if (typeof version !== "string" || version.trim() === "" || version.length > MAX_FIRMWARE_VERSION_LENGTH) {
		return `The version must be 1 to ${MAX_FIRMWARE_VERSION_LENGTH} characters`;
	}
	if (typeof appSha256 !== "string" || !FIRMWARE_SHA256_PATTERN.test(appSha256)) {
		return "The app's SHA-256 must be 64 hexadecimal digits";
	}
	if (notes !== undefined && (typeof notes !== "string" || notes.length > MAX_FIRMWARE_NOTES_LENGTH)) {
		return `The notes must be at most ${MAX_FIRMWARE_NOTES_LENGTH} characters`;
	}
	if (!Array.isArray(parts) || parts.length === 0) {
		return "A release needs at least one image";
	}
	const names = new Set<string>();
	const manifestParts: FirmwareManifest["parts"] = [];
	for (const part of parts as unknown[]) {
		const { name, offset } = (part ?? {}) as Record<string, unknown>;
		if (typeof name !== "string" || !FIRMWARE_PART_NAME_PATTERN.test(name) || names.has(name)) {
			return "Each image needs a name of its own of letters, digits, '_', '.', and '-'";
		}
		if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset >= FIRMWARE_FLASH_SIZE) {
			return `The offset of ${name} is not in the flash`;
		}
		names.add(name);
		manifestParts.push({ name, offset });
	}
	return { version: version.trim(), appSha256, notes: notes ?? "", parts: manifestParts };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice()));
	return Array.from(digest, (value) => value.toString(16).padStart(2, "0")).join("");
}

export type CreateFirmwareResult =
	{ release: FirmwareRelease } | { error: "duplicate" } | { error: "invalid"; message: string };

// Publishes a release with the images of the manifest, which `files` has by their names.
export async function createFirmwareRelease(
	database: SqlDatabase,
	store: FirmwareStore,
	manifest: FirmwareManifest,
	files: ReadonlyMap<string, Uint8Array>,
	now: number,
): Promise<CreateFirmwareResult> {
	const existing = await database
		.prepare("SELECT id FROM firmware_releases WHERE app_sha256 = ?")
		.bind(manifest.appSha256)
		.first();
	if (existing !== null) {
		return { error: "duplicate" };
	}
	for (const { name, offset } of manifest.parts) {
		const bytes = files.get(name);
		if (bytes === undefined || bytes.length === 0) {
			return { error: "invalid", message: `The image ${name} is missing` };
		}
		if (offset + bytes.length > FIRMWARE_FLASH_SIZE) {
			return { error: "invalid", message: `The image ${name} does not fit in the flash` };
		}
	}
	const id = crypto.randomUUID();
	const parts: FirmwarePart[] = [];
	for (const { name, offset } of [...manifest.parts].sort((left, right) => left.offset - right.offset)) {
		const bytes = files.get(name) as Uint8Array;
		await store.put(id, name, bytes);
		parts.push({ name, offset, size: bytes.length, sha256: await sha256Hex(bytes) });
	}
	const row: FirmwareReleaseRow = {
		id,
		version: manifest.version,
		app_sha256: manifest.appSha256,
		notes: manifest.notes ?? "",
		parts: JSON.stringify(parts),
		created_at: now,
	};
	try {
		await database
			.prepare(
				"INSERT INTO firmware_releases (id, version, app_sha256, notes, parts, created_at) VALUES (?, ?, ?, ?, ?, ?)",
			)
			.bind(row.id, row.version, row.app_sha256, row.notes, row.parts, row.created_at)
			.run();
	} catch (cause) {
		// NOTE: The same build published at the same time fails here, after the check above passed for both.
		await store.delete(
			id,
			manifest.parts.map((part) => part.name),
		);
		throw cause;
	}
	return { release: toRelease(row) };
}

// Removes the release and its images. Returns false when there is no such release.
export async function deleteFirmwareRelease(database: SqlDatabase, store: FirmwareStore, id: string): Promise<boolean> {
	const release = await findFirmwareRelease(database, id);
	if (release === null) {
		return false;
	}
	await database.prepare("DELETE FROM firmware_releases WHERE id = ?").bind(id).run();
	await store.delete(
		id,
		release.parts.map((part) => part.name),
	);
	return true;
}
