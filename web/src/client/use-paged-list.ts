import { useEffect, useEffectEvent, useRef } from "react";
import { useSWRConfig } from "swr";
import type { Page } from "../../shared/api.ts";
import { errorMessage, queryString } from "./api.ts";
import {
	navigate,
	type PageState,
	scrollPageContentToTop,
	usePageState,
	useScrollRestoration,
	useSearchParams,
} from "./router.tsx";
import { useVisitRead } from "./use-visit-read.ts";

export interface PagedList<Item> {
	items: Item[];
	error: string | null;
	isLoading: boolean;
	page: number;
	pageSize: number;
	totalCount: number;
	// How many pages the list has, at least 1.
	pageCount: number;
	goToPage: (page: number) => void;
}

// The page of a list that the URL's `page` names, counting from 1.
function pageNumber(text: string | null): number {
	const number = Number(text);
	return Number.isSafeInteger(number) && number >= 1 ? number : 1;
}

// The words that the URL's `q` asks a list for, trimmed.
export function useListSearch(): string {
	return useSearchParams().get("q")?.trim() ?? "";
}

// Takes the URL to another search, which a list then reads from its first page.
export function searchFor(search: string, state: PageState): void {
	changeListQuery({ q: search }, state);
}

// Takes the URL to another query of its list, such as another filter or order, keeping the rest of it. The list
// then reads from its first page. A parameter without a value or with only white space leaves the query.
export function changeListQuery(changes: Record<string, string | undefined>, state: PageState): void {
	const parameters = new URLSearchParams(window.location.search);
	parameters.delete("page");
	for (const [name, value] of Object.entries(changes)) {
		if (value === undefined || value.trim() === "") parameters.delete(name);
		else parameters.set(name, value);
	}
	navigate(urlWith(parameters), { state });
}

// The current URL on another page of its list, keeping the rest of its query, such as the search.
export function urlOfPage(page: number): string {
	const parameters = new URLSearchParams(window.location.search);
	if (page === 1) parameters.delete("page");
	else parameters.set("page", String(page));
	return urlWith(parameters);
}

function urlWith(parameters: URLSearchParams): string {
	const query = parameters.toString();
	return `${window.location.pathname}${query === "" ? "" : `?${query}`}`;
}

// Reads the page of the list at the API's `path` that the URL names, with the `query` that picks its items. A change
// of `version` reads the same page again, such as after something changed that it may show. A page past the last
// one, such as after its items left the list, gives way to the last page.
// NOTE: What the list showed stays while another page or query loads and while the same page is read again, so that
// it does not empty and grow back. It takes the spinner's place only for a page that has not loaded yet.
export function usePagedList<Item>(
	path: string,
	query: Record<string, string | undefined>,
	version = 0,
): PagedList<Item> {
	const page = pageNumber(useSearchParams().get("page"));
	const pageState = usePageState();
	const key = `${path}${queryString({ ...query, page: String(page) })}`;
	const { cache } = useSWRConfig();
	// NOTE: Going back shows the page as it was cached at once, but what came or moved meanwhile decides which of the
	// items that were in view keep their place, so the place is restored once the page is read for this showing.
	const { data, error, mutate, isRead } = useVisitRead<Page<Item>>(key, { keepPreviousData: true });
	// Whether the list shows this page rather than the one before it.
	const isCurrent = cache.get(key)?.data !== undefined;
	useScrollRestoration(isCurrent && isRead);

	const readAgain = useEffectEvent(() => void mutate());
	const readVersion = useRef(version);
	useEffect(() => {
		if (readVersion.current === version) return;
		readVersion.current = version;
		readAgain();
	}, [version]);

	// NOTE: A page that failed to load shows no items, rather than those of the page before it.
	const result = error !== undefined && !isCurrent ? undefined : data;
	const pageCount = result === undefined ? 1 : Math.max(1, Math.ceil(result.totalCount / result.pageSize));
	const isPastLastPage = isCurrent && result !== undefined && page > pageCount;
	const showLastPage = useEffectEvent(() => navigate(urlOfPage(pageCount), { replace: true }));
	// biome-ignore lint/correctness/useExhaustiveDependencies: The last page that the cache knows can be past the last page too, so each page that the list moves to is checked again.
	useEffect(() => {
		if (isPastLastPage) showLastPage();
	}, [isPastLastPage, page, pageCount]);

	return {
		items: result?.items ?? [],
		error: error === undefined ? null : errorMessage(error),
		isLoading: (!isCurrent && error === undefined) || isPastLastPage,
		page,
		pageSize: result?.pageSize ?? 0,
		totalCount: result?.totalCount ?? 0,
		pageCount,
		goToPage: (next) => {
			// NOTE: Each page is an entry of its own, so that Back returns to the one before, on the same tab.
			navigate(urlOfPage(next), { state: pageState });
			scrollPageContentToTop();
		},
	};
}
