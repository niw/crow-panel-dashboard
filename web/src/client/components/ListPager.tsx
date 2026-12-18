import ChevronLeft from "lucide-react/icons/chevron-left";
import ChevronRight from "lucide-react/icons/chevron-right";
import type { PagedList } from "../use-paged-list.ts";

// Which items the page shows of how many, such as "51–100 of 120".
function rangeOf(list: PagedList<unknown>): string {
	const first = (list.page - 1) * list.pageSize + 1;
	const last = first + list.items.length - 1;
	return `${first === last ? first : `${first}–${last}`} of ${list.totalCount}`;
}

// The page numbers to offer: the first, the last, and those around the current one, with null for each gap.
function pageNumbers(page: number, pageCount: number): (number | null)[] {
	const shown = [...new Set([1, page - 1, page, page + 1, pageCount])]
		.filter((number) => number >= 1 && number <= pageCount)
		.toSorted((first, second) => first - second);
	const numbers: (number | null)[] = [];
	for (const number of shown) {
		const previous = numbers.at(-1);
		// NOTE: A gap of a single page shows that page rather than an ellipsis that takes as much room.
		if (typeof previous === "number" && number - previous === 2) numbers.push(previous + 1);
		else if (typeof previous === "number" && number - previous > 2) numbers.push(null);
		numbers.push(number);
	}
	return numbers;
}

// Which items a list shows, with the pages to go to.
export function ListPager({ list, className = "" }: { list: PagedList<unknown>; className?: string }) {
	const { pageCount } = list;
	return (
		<div className={`flex flex-wrap items-center gap-2 ${className}`}>
			<span className="text-sm text-base-content/60">{rangeOf(list)}</span>
			{pageCount > 1 && (
				<nav aria-label="Pages" className="join">
					<button
						type="button"
						className="join-item btn btn-sm"
						disabled={list.page === 1}
						onClick={() => list.goToPage(list.page - 1)}
						aria-label="Previous page"
					>
						<ChevronLeft className="size-4" />
					</button>
					{pageNumbers(list.page, pageCount).map((number, index, numbers) =>
						number === null ? (
							<span key={`after-${numbers[index - 1]}`} className="join-item btn btn-sm btn-disabled">
								…
							</span>
						) : (
							<button
								key={number}
								type="button"
								className={`join-item btn btn-sm ${number === list.page ? "btn-active" : ""}`}
								aria-current={number === list.page ? "page" : undefined}
								onClick={() => list.goToPage(number)}
							>
								{number}
							</button>
						),
					)}
					<button
						type="button"
						className="join-item btn btn-sm"
						disabled={list.page === pageCount}
						onClick={() => list.goToPage(list.page + 1)}
						aria-label="Next page"
					>
						<ChevronRight className="size-4" />
					</button>
				</nav>
			)}
		</div>
	);
}
