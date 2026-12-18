const relativeTimeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
	const seconds = Math.round((timestamp - now) / 1000);
	if (Math.abs(seconds) < 60) {
		return relativeTimeFormat.format(seconds, "second");
	}
	const minutes = Math.round(seconds / 60);
	if (Math.abs(minutes) < 60) {
		return relativeTimeFormat.format(minutes, "minute");
	}
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 24) {
		return relativeTimeFormat.format(hours, "hour");
	}
	return relativeTimeFormat.format(Math.round(hours / 24), "day");
}

const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function formatDateTime(timestamp: number): string {
	return dateTimeFormat.format(timestamp);
}

// A size in bytes, such as "2.0 MB".
export function formatSize(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1)} KB`;
	}
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
