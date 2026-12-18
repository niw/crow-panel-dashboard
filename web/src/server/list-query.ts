// Reads the query of a list request: its filters, order, search, and page.

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../../shared/api.ts";

const MAX_SEARCH_LENGTH = 100;

export interface PageRequest {
	page: number;
	pageSize: number;
}

export interface ListQuery<Filter extends string, Sort extends string> extends PageRequest {
	filter: Filter;
	sort: Sort;
	// Words to look for, or an empty string.
	search: string;
}

// The value of a parameter when it is one of the choices, or else the first choice.
function choiceOf<Choice extends string>(value: string | undefined, choices: readonly Choice[]): Choice {
	return choices.find((choice) => choice === value) ?? (choices[0] as Choice);
}

function positiveInteger(value: string | undefined, fallback: number, maximum: number): number {
	const number = Number(value);
	return Number.isSafeInteger(number) && number >= 1 ? Math.min(number, maximum) : fallback;
}

export function parseListQuery<Filter extends string, Sort extends string>(
	query: Record<string, string | undefined>,
	filterName: string,
	filters: readonly Filter[],
	sorts: readonly Sort[],
): ListQuery<Filter, Sort> {
	return {
		filter: choiceOf(query[filterName], filters),
		sort: choiceOf(query.sort, sorts),
		search: (query.q ?? "").trim().slice(0, MAX_SEARCH_LENGTH),
		page: positiveInteger(query.page, 1, Number.MAX_SAFE_INTEGER),
		pageSize: positiveInteger(query.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
	};
}
