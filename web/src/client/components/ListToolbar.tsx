import type { ReactNode } from "react";
import type { PagedList } from "../use-paged-list.ts";
import { ListPager } from "./ListPager.tsx";
import { SearchField } from "./SearchField.tsx";

// Above a list: `children`, such as its filters, and at the end the pages, as `ListFooter` offers them, and the search.
// On a phone, the pages are left to `ListFooter`, and the open search field takes a row of its own.
export function ListToolbar({ list, children }: { list: PagedList<unknown>; children?: ReactNode }) {
	const isShown = !list.isLoading && list.items.length > 0;
	return (
		<div className="flex flex-wrap items-center gap-2">
			{children}
			<div className="ml-auto flex items-center gap-2 max-sm:has-[input]:basis-full">
				{isShown && <ListPager list={list} className="max-sm:hidden" />}
				<SearchField />
			</div>
		</div>
	);
}
