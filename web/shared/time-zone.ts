// The UTC offset of a time zone, and when it changes, so that a device can tell the local time from UTC.

const MINUTE_MS = 60 * 1000;

export function isValidTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone });
		return true;
	} catch {
		return false;
	}
}

// The time zones to choose from: UTC, which the runtime does not list, and the IANA time zones.
export function timeZoneNames(): string[] {
	return ["UTC", ...Intl.supportedValuesOf("timeZone").filter((name) => name !== "UTC")];
}
// Offsets change at most once in this period, such as for daylight saving time twice a year.
const SCAN_STEP_MS = 24 * 60 * MINUTE_MS;

// Reuse one formatter across all the days of a schedule.
function localClock(timeZone: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
	});
}

export function utcOffsetSeconds(timeZone: string, date: Date): number {
	return offsetSeconds(localClock(timeZone), date);
}

function offsetSeconds(clock: Intl.DateTimeFormat, date: Date): number {
	const parts = clock.formatToParts(date);
	const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value);
	const local = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
	const utc = Math.floor(date.getTime() / MINUTE_MS) * MINUTE_MS;
	return Math.round((local - utc) / 1000);
}

// The offsets until `horizonMs` after `now`, as [UTC seconds from which the offset applies, offset seconds].
// The first one, the offset at `now`, applies from 0, so that the schedule stays the same until the offset changes.
// Each change is found to the minute.
export function utcOffsetSchedule(timeZone: string, now: Date, horizonMs: number): [number, number][] {
	const clock = localClock(timeZone);
	const start = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
	let offset = offsetSeconds(clock, new Date(start));
	const schedule: [number, number][] = [[0, offset]];
	for (let time = start + SCAN_STEP_MS; time <= start + horizonMs; time += SCAN_STEP_MS) {
		const next = offsetSeconds(clock, new Date(time));
		if (next === offset) {
			continue;
		}
		// NOTE: Offsets change at most once in a step, so the change is between the last step and this one.
		let low = time - SCAN_STEP_MS;
		let high = time;
		while (high - low > MINUTE_MS) {
			const middle = low + Math.floor((high - low) / MINUTE_MS / 2) * MINUTE_MS;
			if (offsetSeconds(clock, new Date(middle)) === offset) {
				low = middle;
			} else {
				high = middle;
			}
		}
		schedule.push([high / 1000, next]);
		offset = next;
	}
	return schedule;
}

export interface LocalTime {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
	// 1 is Sunday.
	weekday: number;
	// The offset from UTC in seconds.
	utc_offset: number;
	// The IANA name of the time zone.
	time_zone: string;
}

export function utcOffsetAt(schedule: readonly (readonly [number, number])[], now: Date): number {
	const seconds = Math.floor(now.getTime() / 1000);
	let offset = schedule[0]?.[1] ?? 0;
	for (const [from, value] of schedule) {
		if (from <= seconds) {
			offset = value;
		}
	}
	return offset;
}

// The local time at `now` by the schedule of the time zone, as the device tells it.
export function localTime(schedule: readonly (readonly [number, number])[], timeZone: string, now: Date): LocalTime {
	const offset = utcOffsetAt(schedule, now);
	const local = new Date(now.getTime() + offset * 1000);
	return {
		year: local.getUTCFullYear(),
		month: local.getUTCMonth() + 1,
		day: local.getUTCDate(),
		hour: local.getUTCHours(),
		minute: local.getUTCMinutes(),
		second: local.getUTCSeconds(),
		weekday: local.getUTCDay() + 1,
		utc_offset: offset,
		time_zone: timeZone,
	};
}
