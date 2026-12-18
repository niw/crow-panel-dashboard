import Search from "lucide-react/icons/search";
import { useDeferredValue, useState } from "react";
import { MINIMUM_DATA_REFRESH_SECONDS } from "../../../shared/widget-definition.ts";

interface ReferenceEntry {
	signature: string;
	description: string;
}

interface ReferenceGroup {
	title: string;
	entries: ReferenceEntry[];
}

// What a script gets, as main/script.c and web/shared/lua-screen.ts provide it.
const REFERENCE: ReferenceGroup[] = [
	{
		title: "Script",
		entries: [
			{
				signature: "function render(slot, time, settings, data)",
				description:
					"The device calls it to draw the widget: when the screen or the data changes, and every update seconds. Drawing outside the slot is cut off.",
			},
			{ signature: "slot", description: "{x, y, width, height} of the slot, in pixels." },
			{
				signature: "images",
				description:
					"The global table of the widget's own images by their names, from its Images tab, such as images.sun for draw.image. An image that the widget does not have is nil.",
			},
			{
				signature: "time",
				description:
					"The slot's local time as {year, month, day, hour, minute, second, weekday, utc_offset, time_zone}, where weekday 1 is Sunday, utc_offset is the seconds from UTC, and time_zone is the IANA name such as \"Asia/Tokyo\". The slot uses the device's time zone unless a time_zone parameter sets it.",
			},
			{ signature: "settings", description: "The value of each parameter by its name." },
			{
				signature: "data",
				description:
					"Parsed responses by source name, or nil when the widget declares no data. A source that has not loaded is missing. JSON null values are left out.",
			},
			{
				signature: "XML element = {name, attributes?, text?, children?}",
				description:
					"An XML response is its root element. Names keep their namespace prefixes. Attributes are strings by name, text is trimmed direct text and CDATA, and children are elements in document order.",
			},
		],
	},
	{
		title: "Definition",
		entries: [
			{
				signature: "widget = { parameters = {...}, data = {...} }",
				description:
					"The global table that declares what the widget takes. The web app reads it when the script is saved.",
			},
			{
				signature: "update = 60",
				description:
					"Draws the widget again every so many seconds, from 5 to 86400, at the boundaries of the local time, such as each minute for 60 or midnight for 86400. Without it, the widget is drawn again only when its settings or data change. Each wake costs power, so use the longest that works.",
			},
			{
				signature: '{ name = "key", type = "string", label = "Label", default = "" }',
				description: "A parameter, which each slot sets. name is letters, digits, and underscores.",
			},
			{
				signature: 'data = { feed = { url = "https://…/feed.xml", format = "xml", refresh = 900 } }',
				description: `Data the device fetches every refresh seconds, at least ${MINIMUM_DATA_REFRESH_SECONDS}, up to 256 KiB. The URL takes the values of the settings in braces. The default format is "json". Use "xml" for UTF-8 XML, RSS, or Atom.`,
			},
		],
	},
	{
		title: "Parameter types",
		entries: [
			{ signature: '"string"', description: "One line of text. max_length sets its length, 500 by default." },
			{ signature: '"text"', description: "Text of several lines. max_length sets its length." },
			{ signature: '"number"', description: "A number between minimum and maximum, by step." },
			{ signature: '"boolean"', description: "A toggle, true or false." },
			{
				signature: '"choice"',
				description: 'One of options, such as { { value = "small", label = "Small" } }, as its value.',
			},
			{
				signature: '"time_zone"',
				description:
					'Search by city or time zone. The value is an IANA name such as "Asia/Tokyo", or "" for the device\'s zone. The first time_zone parameter without sets_time = false sets the slot\'s time.',
			},
			{
				signature: '"location"',
				description:
					"Search by city for {name, latitude, longitude, time_zone, utc_offset}. The IANA zone and offset in seconds may be nil for coordinates alone. The offset follows daylight saving at render time. Use a location per city for a world clock.",
			},
			{
				signature: '"image"',
				description: 'One of the images, as its ID for draw.image, or "" for none.',
			},
		],
	},
	{
		title: "Drawing",
		entries: [
			{
				signature: "draw.text(font, x, y, text, [align], [color]) → width",
				description: "Draws the text with its baseline at y, and returns its width.",
			},
			{ signature: "draw.measure(font, text) → width", description: "The width of the text in the font." },
			{ signature: "draw.cap_height(font)", description: "The height of the capital letters of the font." },
			{ signature: "draw.line_height(font)", description: "The distance between lines of the font." },
			{ signature: "draw.rect(x, y, width, height, [color])", description: "Fills a rectangle." },
			{
				signature: "draw.line(x0, y0, x1, y1, [thickness], [color])",
				description: "Draws a line, 1 pixel thick by default.",
			},
			{ signature: "draw.circle(x, y, radius, [color])", description: "Fills a circle." },
			{
				signature: "draw.image(image, x, y, [color])",
				description:
					"Draws the ink of an image, of an image parameter or of images, with its top left at (x, y), and leaves the rest. An image that is not set draws nothing.",
			},
			{
				signature: "draw.image_size(image) → {width, height}",
				description: "The size of the image, or nil when it is not set.",
			},
		],
	},
	{
		title: "Values",
		entries: [
			{
				signature: '"tiny", "small", "medium", "large", "clock"',
				description: "The fonts. Large and clock have only digits and a few symbols. Text is ASCII only.",
			},
			{ signature: '"left", "center", "right"', description: "The aligns of text. Left is the default." },
			{ signature: '"black", "white"', description: "The colors. Black is the default." },
			{ signature: "Coordinates", description: "Integers, from the top left of the screen." },
		],
	},
	{
		title: "Lua",
		entries: [
			{
				signature: "Libraries",
				description: "The basic, string, table, math, and utf8 libraries of Lua 5.4.",
			},
			{
				signature: "Limits",
				description:
					"A script has at most 32,768 characters. It stops after 512 KB of memory, or 2,000,000 instructions in each call.",
			},
		],
	},
];

function matches(entry: ReferenceEntry, query: string): boolean {
	return `${entry.signature} ${entry.description}`.toLowerCase().includes(query);
}

// The functions and values that a script gets, to search while writing one. It fills the height that it has.
export function ScriptReference() {
	const [query, setQuery] = useState("");
	const deferredQuery = useDeferredValue(query.trim().toLowerCase());
	const groups = REFERENCE.map((group) => ({
		...group,
		entries: group.entries.filter((entry) => matches(entry, deferredQuery)),
	})).filter((group) => group.entries.length > 0);

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			<search className="shrink-0">
				<label className="input input-sm w-full">
					<Search className="size-4 opacity-60" />
					<input
						type="search"
						aria-label="Search the reference"
						placeholder="Search"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</label>
			</search>
			<div className="flex min-h-0 flex-1 flex-col gap-4 scroll-panel">
				{groups.length === 0 ? (
					<p className="text-sm text-base-content/60">Nothing matches.</p>
				) : (
					groups.map((group) => (
						<section key={group.title} className="flex flex-col gap-2">
							<h3 className="text-xs font-semibold tracking-wide text-base-content/60 uppercase">{group.title}</h3>
							<dl className="flex flex-col gap-2">
								{group.entries.map((entry) => (
									<div key={entry.signature}>
										<dt className="font-mono text-xs break-words">{entry.signature}</dt>
										<dd className="text-sm text-base-content/70">{entry.description}</dd>
									</div>
								))}
							</dl>
						</section>
					))
				)}
			</div>
		</div>
	);
}
