-- The devices that show screens. A device appears in the web app only after it is paired with the code that it
-- shows.
CREATE TABLE devices (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	-- DeviceConfig as JSON.
	config TEXT NOT NULL,
	last_seen_at INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	pairing_code TEXT,
	paired_at INTEGER,
	-- When the device should fetch its frame next, which tells whether it is online.
	next_fetch_at INTEGER NOT NULL DEFAULT 0,
	-- The server URL that the device was set up with, as it last fetched its screen with it.
	server_url TEXT,
	-- The version of the firmware that the device runs, and the SHA-256 of its app's ELF, which names the build as
	-- firmware_releases.app_sha256 does, as it last fetched its screen.
	firmware_version TEXT,
	firmware_sha256 TEXT
);
CREATE UNIQUE INDEX devices_pairing_code ON devices (pairing_code);

-- Widgets that someone wrote as Lua scripts, which devices can show in their slots, with the parameters and the
-- data that each script declares, as JSON, which the web app reads from the script.
CREATE TABLE widgets (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	script TEXT NOT NULL,
	definition TEXT NOT NULL DEFAULT '{"parameters":[],"data":[]}',
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

-- 1-bit images that widgets draw, with their pixels in base64. See web/shared/bitmap.ts.
CREATE TABLE images (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	width INTEGER NOT NULL,
	height INTEGER NOT NULL,
	data TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	-- The widget whose script draws the image by its name, such as its icon. The images of no widget are the ones that
	-- each slot can choose.
	widget_id TEXT
);
CREATE UNIQUE INDEX images_widget_name ON images (widget_id, name) WHERE widget_id IS NOT NULL;

-- Builds of the firmware that the web app writes to devices over USB. The images are in the platform's firmware store
-- under the release's ID.
CREATE TABLE firmware_releases (
	id TEXT PRIMARY KEY,
	version TEXT NOT NULL,
	-- The SHA-256 of the app's ELF, which names the build, so that a build is published once.
	app_sha256 TEXT NOT NULL UNIQUE,
	notes TEXT NOT NULL DEFAULT '',
	-- The images and where they go: [{ "name", "offset", "size", "sha256" }], as JSON.
	parts TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
