import Check from "lucide-react/icons/check";
import Search from "lucide-react/icons/search";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { timeZoneNames } from "../../../shared/time-zone.ts";
import { searchPlaces } from "../api.ts";
import { belongsToInputMethod } from "../input-method.ts";

const TIME_ZONES = timeZoneNames();
const MAX_MATCHES = 100;

interface Option {
	value: string;
	label: string;
	isCity?: boolean;
}

interface Props {
	id?: string;
	value: string;
	onChange: (value: string) => void;
	// The label of the option for "", which the picker offers only when this is given.
	emptyLabel?: string;
	searchCities?: boolean;
}

async function cityOptions([, query]: readonly [string, string]): Promise<Option[]> {
	const cities = new Map<string, Option>();
	for (const { name, detail, timeZone } of await searchPlaces(query)) {
		if (!timeZone) continue;
		const city = [name, detail].filter(Boolean).join(", ");
		cities.set(`${city}:${timeZone}`, { label: city, value: timeZone, isCity: true });
	}
	return [...cities.values()];
}

function useCityOptions(query: string) {
	const [debounced, setDebounced] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(query), 350);
		return () => clearTimeout(timer);
	}, [query]);
	const enabled = query.length >= 2 && !query.includes("/");
	const { data, error } = useSWR(enabled && debounced === query ? ["city-time-zones", query] : null, cityOptions, {
		revalidateOnFocus: false,
		shouldRetryOnError: false,
	});
	return { cities: data ?? [], loading: enabled && !data && !error, failed: Boolean(error) };
}

// Lowercase, with spaces in place of underscores, so that "new york" finds "America/New_York".
function searchKey(text: string): string {
	return text.toLowerCase().replaceAll("_", " ");
}

function matchingOptions(options: readonly Option[], query: string): Option[] {
	const key = searchKey(query.trim());
	if (key === "") {
		return options.slice(0, MAX_MATCHES);
	}
	return options.filter((option) => searchKey(option.label).includes(key)).slice(0, MAX_MATCHES);
}

// A time zone field that lists the time zones that match what is typed in it.
export function TimeZonePicker({ id, value, onChange, emptyLabel, searchCities }: Props) {
	const listRef = useRef<HTMLUListElement>(null);
	const options = useMemo<Option[]>(
		() => [
			...(emptyLabel === undefined ? [] : [{ value: "", label: emptyLabel }]),
			...TIME_ZONES.map((timeZone) => ({ value: timeZone, label: timeZone })),
		],
		[emptyLabel],
	);
	const selectedLabel = options.find((option) => option.value === value)?.label ?? value;
	// The text being typed, or null while the field shows the selected time zone.
	const [query, setQuery] = useState<string | null>(null);
	const [activeIndex, setActiveIndex] = useState(0);
	const { cities, loading, failed } = useCityOptions(searchCities ? (query?.trim() ?? "") : "");
	const matches = query === null ? [] : [...matchingOptions(options, query), ...cities];
	const isOpen = query !== null;

	useEffect(() => {
		if (isOpen) {
			listRef.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" });
		}
	}, [isOpen, activeIndex]);

	const open = (text: string) => {
		setQuery(text);
		setActiveIndex(0);
	};
	const select = (option: Option) => {
		onChange(option.value);
		setQuery(null);
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (belongsToInputMethod(event.nativeEvent)) return;
		switch (event.key) {
			case "ArrowDown":
			case "ArrowUp": {
				event.preventDefault();
				if (!isOpen) {
					open("");
					return;
				}
				const step = event.key === "ArrowDown" ? 1 : -1;
				setActiveIndex((index) => Math.min(Math.max(index + step, 0), Math.max(matches.length - 1, 0)));
				return;
			}
			case "Enter": {
				// NOTE: Enter picks the highlighted time zone rather than submitting the form around the field.
				if (isOpen) {
					event.preventDefault();
					const option = matches[activeIndex];
					if (option !== undefined) {
						select(option);
					}
				}
				return;
			}
			case "Escape":
				if (isOpen) {
					event.preventDefault();
					setQuery(null);
				}
				return;
		}
	};

	return (
		<div className={`dropdown w-full ${isOpen ? "dropdown-open" : ""}`}>
			<label className="input w-full">
				<Search className="size-4 opacity-50" />
				<input
					id={id}
					type="text"
					className="grow"
					autoComplete="off"
					spellCheck={false}
					placeholder={searchCities ? "Search a city or time zone" : "Search a time zone"}
					value={query ?? selectedLabel}
					onFocus={(event) => event.target.select()}
					onClick={() => {
						if (!isOpen) {
							open("");
						}
					}}
					onChange={(event) => open(event.target.value)}
					onBlur={() => setQuery(null)}
					onKeyDown={handleKeyDown}
				/>
			</label>
			{isOpen ? (
				<ul
					ref={listRef}
					className="menu dropdown-content z-20 mt-1 max-h-72 w-full flex-nowrap overflow-y-auto rounded-box bg-base-100 p-2 shadow"
				>
					{matches.map((option, index) => (
						<li key={`${option.label}:${option.value}`}>
							<button
								type="button"
								tabIndex={-1}
								className={index === activeIndex ? "menu-active" : undefined}
								// NOTE: Choosing on mouse down keeps the field from losing focus and closing the list first.
								onMouseDown={(event) => {
									event.preventDefault();
									select(option);
								}}
								onMouseEnter={() => setActiveIndex(index)}
							>
								<span className="min-w-0 wrap-anywhere">
									{option.label}
									{option.isCity && <span className="block text-xs text-base-content/70">{option.value}</span>}
								</span>
								{option.value === value ? <Check className="ms-auto size-4" /> : null}
							</button>
						</li>
					))}
					{(loading || failed || matches.length === 0) && (
						<li className="menu-disabled px-3 py-2 text-sm" role="status">
							{loading
								? "Searching cities…"
								: failed
									? "City search failed. Try a time zone ID."
									: "No time zones found"}
						</li>
					)}
				</ul>
			) : null}
		</div>
	);
}
