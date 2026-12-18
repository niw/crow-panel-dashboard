import Search from "lucide-react/icons/search";
import { type FormEvent, useState } from "react";
import { belongsToInputMethod } from "../input-method.ts";
import { usePageState, useSearchParams } from "../router.tsx";
import { searchFor } from "../use-paged-list.ts";

// Searches the list that the page shows, through the URL's `q`, when Enter is pressed or the field is cleared. The
// field opens from a button, and stays open while it is focused or holds any text.
export function SearchField() {
	const search = useSearchParams().get("q") ?? "";
	const pageState = usePageState();
	const [text, setText] = useState(search);
	const [isActive, setIsActive] = useState(false);
	// NOTE: The URL can change without the field, such as going back to an earlier search, and the field follows it.
	const [shownSearch, setShownSearch] = useState(search);
	if (search !== shownSearch) {
		setShownSearch(search);
		setText(search);
	}
	const isOpen = isActive || text !== "" || search !== "";

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (text.trim() !== search.trim()) searchFor(text, pageState);
	};

	if (!isOpen) {
		return (
			<button
				type="button"
				className="btn btn-ghost btn-sm btn-square"
				onClick={() => setIsActive(true)}
				aria-label="Search"
			>
				<Search className="size-4" />
			</button>
		);
	}
	return (
		<search className="w-full sm:w-64">
			<form onSubmit={submit}>
				<label className="input input-sm w-full">
					<Search className="size-4 opacity-60" />
					<input
						type="search"
						aria-label="Search the list"
						placeholder="Search"
						value={text}
						// NOTE: The field is only made when it opens, so focusing it on mount focuses it when it opens.
						// biome-ignore lint/a11y/noAutofocus: The user just asked for the field.
						autoFocus={search === ""}
						onChange={(event) => {
							setText(event.target.value);
							if (event.target.value === "" && search !== "") searchFor("", pageState);
						}}
						onFocus={() => setIsActive(true)}
						onBlur={() => setIsActive(false)}
						onKeyDown={(event) => {
							if (event.key === "Escape" && text === "" && !belongsToInputMethod(event.nativeEvent)) {
								event.currentTarget.blur();
							}
						}}
					/>
				</label>
			</form>
		</search>
	);
}
