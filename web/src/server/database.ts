import {
	DEVICE_ONLINE_GRACE_MS,
	type Device,
	type DeviceFirmware,
	type DeviceSort,
	type DeviceStatusFilter,
	type Page,
} from "../../shared/api.ts";
import { type DeviceConfig, defaultDeviceConfig, normalizeDeviceConfig } from "../../shared/config.ts";
import type { ListQuery } from "./list-query.ts";
import type { SqlDatabase } from "./platform.ts";

interface DeviceRow {
	id: string;
	name: string;
	config: string;
	pairing_code: string | null;
	paired_at: number | null;
	last_seen_at: number;
	next_fetch_at: number;
	server_url: string | null;
	firmware_version: string | null;
	firmware_sha256: string | null;
	created_at: number;
}

// A device as the server knows it, including the ones that are not paired yet.
export interface DeviceRecord {
	device: Device;
	pairingCode: string | null;
	isPaired: boolean;
}

const PAIRING_CODE_ATTEMPTS = 10;

function parseConfig(json: string): DeviceConfig {
	try {
		return normalizeDeviceConfig(JSON.parse(json));
	} catch {
		return defaultDeviceConfig();
	}
}

function toDevice(row: DeviceRow): Device {
	return {
		id: row.id,
		name: row.name,
		config: parseConfig(row.config),
		lastSeenAt: row.last_seen_at,
		nextFetchAt: row.next_fetch_at,
		serverUrl: row.server_url,
		firmware:
			row.firmware_version === null || row.firmware_sha256 === null
				? null
				: { version: row.firmware_version, appSha256: row.firmware_sha256 },
		createdAt: row.created_at,
	};
}

function toRecord(row: DeviceRow): DeviceRecord {
	return { device: toDevice(row), pairingCode: row.pairing_code, isPaired: row.paired_at !== null };
}

function generatePairingCode(): string {
	const value = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
	return String(value % 1_000_000).padStart(6, "0");
}

const DEVICE_STATUS_CONDITIONS: Record<DeviceStatusFilter, string> = {
	// NOTE: D1 rejects a binding that the statement does not use, so every condition uses ?2.
	all: "?2 IS NOT NULL",
	online: "next_fetch_at >= ?2",
	offline: "next_fetch_at < ?2",
};

const DEVICE_ORDERS: Record<DeviceSort, string> = {
	name: "name COLLATE NOCASE ASC, id ASC",
	seen: "last_seen_at DESC, id ASC",
};

// A page of the paired devices. `now` tells which devices are online.
export async function listPairedDevices(
	database: SqlDatabase,
	query: ListQuery<DeviceStatusFilter, DeviceSort>,
	now: number,
): Promise<Page<Device>> {
	const where = `paired_at IS NOT NULL AND ${DEVICE_STATUS_CONDITIONS[query.filter]}
        AND (?1 = '' OR instr(lower(name), lower(?1)) > 0 OR instr(id, lower(?1)) > 0)`;
	const onlineSince = now - DEVICE_ONLINE_GRACE_MS;
	const [count, devices] = await database.batch([
		database.prepare(`SELECT COUNT(*) AS count FROM devices WHERE ${where}`).bind(query.search, onlineSince),
		database
			.prepare(`SELECT * FROM devices WHERE ${where} ORDER BY ${DEVICE_ORDERS[query.sort]} LIMIT ?3 OFFSET ?4`)
			.bind(query.search, onlineSince, query.pageSize, (query.page - 1) * query.pageSize),
	]);
	return {
		items: ((devices?.results ?? []) as DeviceRow[]).map(toDevice),
		page: query.page,
		pageSize: query.pageSize,
		totalCount: ((count?.results ?? [])[0] as { count: number } | undefined)?.count ?? 0,
	};
}

export async function findPairedDevice(database: SqlDatabase, id: string): Promise<Device | null> {
	const row = await database
		.prepare("SELECT * FROM devices WHERE id = ? AND paired_at IS NOT NULL")
		.bind(id)
		.first<DeviceRow>();
	return row === null ? null : toDevice(row);
}

// Records that the device fetched a frame with the server URL and the firmware that it has, registering it with the
// default config when it is new.
export async function touchDevice(
	database: SqlDatabase,
	id: string,
	name: string,
	serverUrl: string,
	firmware: DeviceFirmware | null,
	now: number,
): Promise<DeviceRecord> {
	const row = await database
		.prepare(
			`INSERT INTO devices (id, name, config, last_seen_at, server_url, firmware_version, firmware_sha256, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?4)
             ON CONFLICT (id) DO UPDATE SET last_seen_at = excluded.last_seen_at, server_url = excluded.server_url,
                 firmware_version = excluded.firmware_version, firmware_sha256 = excluded.firmware_sha256
             RETURNING *`,
		)
		.bind(
			id,
			name,
			JSON.stringify(defaultDeviceConfig()),
			now,
			serverUrl,
			firmware?.version ?? null,
			firmware?.appSha256 ?? null,
		)
		.first<DeviceRow>();
	if (row === null) {
		throw new Error(`Failed to record device ${id}`);
	}
	return toRecord(row);
}

export async function assignPairingCode(database: SqlDatabase, id: string): Promise<string> {
	for (let attempt = 0; attempt < PAIRING_CODE_ATTEMPTS; attempt++) {
		const code = generatePairingCode();
		try {
			await database.prepare("UPDATE devices SET pairing_code = ? WHERE id = ?").bind(code, id).run();
			return code;
		} catch {
			// The unique index rejected a code that another device is showing. Try another one.
		}
	}
	throw new Error("Failed to assign a pairing code");
}

// Records when the device should fetch its frame next, which tells whether it is online.
export async function recordNextFetch(database: SqlDatabase, id: string, nextFetchAt: number): Promise<void> {
	await database.prepare("UPDATE devices SET next_fetch_at = ? WHERE id = ?").bind(nextFetchAt, id).run();
}

// Pairs the device that showed the code since `seenSince`, and returns it.
export async function pairDevice(
	database: SqlDatabase,
	code: string,
	seenSince: number,
	now: number,
): Promise<Device | null> {
	const row = await database
		.prepare(
			`UPDATE devices SET paired_at = ?3, pairing_code = NULL
             WHERE pairing_code = ?1 AND paired_at IS NULL AND last_seen_at >= ?2
             RETURNING *`,
		)
		.bind(code, seenSince, now)
		.first<DeviceRow>();
	return row === null ? null : toDevice(row);
}

// Pairs the device without a code, registering it when it has not fetched a frame yet.
export async function claimDevice(database: SqlDatabase, id: string, name: string, now: number): Promise<Device> {
	const row = await database
		.prepare(
			`INSERT INTO devices (id, name, config, paired_at, last_seen_at, created_at) VALUES (?1, ?2, ?3, ?4, 0, ?4)
             ON CONFLICT (id) DO UPDATE SET paired_at = ?4, pairing_code = NULL
             RETURNING *`,
		)
		.bind(id, name, JSON.stringify(defaultDeviceConfig()), now)
		.first<DeviceRow>();
	if (row === null) {
		throw new Error(`Failed to claim device ${id}`);
	}
	return toDevice(row);
}

// Unpairs the device, which then shows a new pairing code. Its config is kept.
export async function unpairDevice(database: SqlDatabase, id: string): Promise<boolean> {
	const result = await database
		.prepare("UPDATE devices SET paired_at = NULL, pairing_code = NULL WHERE id = ? AND paired_at IS NOT NULL")
		.bind(id)
		.run();
	return result.meta.changes > 0;
}

export async function updatePairedDevice(
	database: SqlDatabase,
	id: string,
	update: { name?: string; config?: DeviceConfig },
): Promise<Device | null> {
	const row = await database
		.prepare(
			`UPDATE devices SET name = COALESCE(?2, name), config = COALESCE(?3, config)
             WHERE id = ?1 AND paired_at IS NOT NULL
             RETURNING *`,
		)
		.bind(id, update.name ?? null, update.config === undefined ? null : JSON.stringify(update.config))
		.first<DeviceRow>();
	return row === null ? null : toDevice(row);
}
