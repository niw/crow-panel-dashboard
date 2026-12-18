import { type PagedList, useListSearch } from "../use-paged-list.ts";
import { ListPager } from "./ListPager.tsx";

// Below a list: a spinner while it loads, what to say when it is empty, or which items it shows with the pages to
// go to.
export function ListFooter({ list, emptyMessage }: { list: PagedList<unknown>; emptyMessage: string }) {
	const search = useListSearch();
	if (list.isLoading) {
		return (
			<div className="flex justify-center p-6">
				<span className="loading loading-spinner" />
			</div>
		);
	}
	if (list.items.length === 0) {
		return (
			<p className="p-6 text-center text-base-content/60">
				{search === "" ? emptyMessage : "Nothing matches the search."}
			</p>
		);
	}
	return <ListPager list={list} className="justify-between" />;
}
