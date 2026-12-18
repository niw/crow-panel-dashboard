export type RouteParameters = Record<string, string>;

// Matches a pattern such as "/devices/:deviceId" against the whole path, or returns null. A pattern that ends in "/*"
// also matches the paths below it, and names the rest of the path, such as "a/b", as "*". A path that does
// not decode, such as one with a bare "%" typed into the address, matches nothing.
export function matchPath(pattern: string, pathname: string): RouteParameters | null {
	const patternParts = pattern.split("/");
	const pathParts = pathname.split("/");
	const hasRest = patternParts.at(-1) === "*";
	const fixedParts = hasRest ? patternParts.slice(0, -1) : patternParts;
	if (hasRest ? pathParts.length < fixedParts.length : pathParts.length !== fixedParts.length) return null;
	const parameters: RouteParameters = {};
	for (const [index, part] of fixedParts.entries()) {
		const value = pathParts[index] ?? "";
		if (part.startsWith(":")) {
			const decoded = decodePart(value);
			if (decoded === null || decoded === "") return null;
			parameters[part.slice(1)] = decoded;
		} else if (part !== value) {
			return null;
		}
	}
	if (hasRest) {
		const rest = pathParts.slice(fixedParts.length).map(decodePart);
		if (rest.includes(null)) return null;
		parameters["*"] = rest.join("/");
	}
	return parameters;
}

function decodePart(part: string): string | null {
	try {
		return decodeURIComponent(part);
	} catch {
		return null;
	}
}

// The part of a path that a pattern matches before its "/*", which names one page whatever the rest is.
export function pagePath(pattern: string, pathname: string): string {
	if (!pattern.endsWith("/*")) return pathname;
	return pathname
		.split("/")
		.slice(0, pattern.split("/").length - 1)
		.join("/");
}
