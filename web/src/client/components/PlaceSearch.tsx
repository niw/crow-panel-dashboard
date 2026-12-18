import Search from "lucide-react/icons/search";
import { type FormEvent, useState } from "react";
import { type Place, searchPlaces } from "../api.ts";

export function PlaceSearch({ onSelect }: { onSelect: (place: Place) => void }) {
	const [query, setQuery] = useState("");
	const [places, setPlaces] = useState<Place[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [isSearching, setIsSearching] = useState(false);

	async function search(event: FormEvent) {
		event.preventDefault();
		if (query.trim() === "") {
			return;
		}
		setIsSearching(true);
		setError(null);
		try {
			setPlaces(await searchPlaces(query.trim()));
		} catch (searchError) {
			setError(searchError instanceof Error ? searchError.message : String(searchError));
		} finally {
			setIsSearching(false);
		}
	}

	return (
		<div className="flex flex-col gap-2">
			<form className="join w-full" onSubmit={search}>
				<input
					type="search"
					className="input join-item w-full"
					placeholder="Search a place"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
				<button type="submit" className="btn join-item" disabled={isSearching} aria-label="Search">
					{isSearching ? <span className="loading loading-spinner loading-sm" /> : <Search size={16} />}
				</button>
			</form>
			{error !== null && <p className="text-error text-sm">{error}</p>}
			{places !== null && (
				<ul className="menu w-full rounded-box bg-base-200 p-1">
					{places.length === 0 && <li className="menu-disabled px-3 py-2 text-sm">No places found</li>}
					{places.map((place) => (
						<li key={`${place.latitude},${place.longitude}`}>
							<button
								type="button"
								onClick={() => {
									onSelect(place);
									setPlaces(null);
									setQuery("");
								}}
							>
								<span>{place.name}</span>
								<span className="text-base-content/60 text-xs">
									{[place.detail, place.timeZone].filter(Boolean).join(" · ")}
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
