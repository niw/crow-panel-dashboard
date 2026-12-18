import type { ScriptValue } from "../../../shared/script-value.ts";
import { type Location, normalizeLocation, type Parameter } from "../../../shared/widget-definition.ts";
import { useAllImages } from "../api.ts";
import { PlaceSearch } from "./PlaceSearch.tsx";
import { TimeZonePicker } from "./TimeZonePicker.tsx";

const MAX_LOCATION_NAME_LENGTH = 60;

interface Props<Value extends Parameter> {
	id: string;
	parameter: Value;
	// The value of the parameter in the settings, which is valid for it.
	value: ScriptValue;
	onChange: (value: ScriptValue) => void;
}

function parseCoordinate(value: string, limit: number): number | null {
	const number = Number.parseFloat(value);
	return Number.isFinite(number) ? Math.min(Math.max(number, -limit), limit) : null;
}

function LocationField({ id, parameter, value, onChange }: Props<Extract<Parameter, { type: "location" }>>) {
	const location = normalizeLocation(value, parameter.default);
	const change = (update: Partial<Location>) => onChange({ ...location, ...update });
	return (
		<>
			<span className="label">{parameter.label}</span>
			<PlaceSearch
				onSelect={(place) =>
					change({
						name: place.name.slice(0, MAX_LOCATION_NAME_LENGTH),
						latitude: place.latitude,
						longitude: place.longitude,
						time_zone: place.timeZone,
					})
				}
			/>
			<label className="label" htmlFor={`${id}-name`}>
				Name
			</label>
			<input
				id={`${id}-name`}
				className="input w-full"
				maxLength={MAX_LOCATION_NAME_LENGTH}
				value={location.name}
				onChange={(event) => change({ name: event.target.value })}
			/>
			<div className="grid grid-cols-2 gap-2">
				<div className="flex flex-col gap-1">
					<label className="label" htmlFor={`${id}-latitude`}>
						Latitude
					</label>
					<input
						id={`${id}-latitude`}
						type="number"
						className="input w-full"
						step="0.0001"
						min={-90}
						max={90}
						value={location.latitude}
						onChange={(event) => {
							const latitude = parseCoordinate(event.target.value, 90);
							if (latitude !== null && latitude !== location.latitude) {
								change({ latitude, time_zone: undefined });
							}
						}}
					/>
				</div>
				<div className="flex flex-col gap-1">
					<label className="label" htmlFor={`${id}-longitude`}>
						Longitude
					</label>
					<input
						id={`${id}-longitude`}
						type="number"
						className="input w-full"
						step="0.0001"
						min={-180}
						max={180}
						value={location.longitude}
						onChange={(event) => {
							const longitude = parseCoordinate(event.target.value, 180);
							if (longitude !== null && longitude !== location.longitude) {
								change({ longitude, time_zone: undefined });
							}
						}}
					/>
				</div>
			</div>
			<label className="label" htmlFor={`${id}-zone`}>
				Time zone
			</label>
			<TimeZonePicker
				id={`${id}-zone`}
				value={location.time_zone ?? ""}
				onChange={(zone) => change({ time_zone: zone || undefined })}
				emptyLabel="Not set"
			/>
		</>
	);
}

function ImageField({ id, parameter, value, onChange }: Props<Extract<Parameter, { type: "image" }>>) {
	const { data: page } = useAllImages();
	const images = page?.items ?? [];
	const isMissing = value !== "" && page !== undefined && !images.some((image) => image.id === value);
	return (
		<>
			<label className="label" htmlFor={id}>
				{parameter.label}
			</label>
			<select
				id={id}
				className="select w-full"
				value={String(value)}
				onChange={(event) => onChange(event.target.value)}
			>
				<option value="">None</option>
				{images.map((image) => (
					<option key={image.id} value={image.id}>
						{image.name} ({image.width} × {image.height})
					</option>
				))}
				{isMissing ? (
					<option value={String(value)} disabled>
						Deleted image
					</option>
				) : null}
			</select>
		</>
	);
}

// The input of a parameter of a widget, by its type.
export function ParameterField({ id, parameter, value, onChange }: Props<Parameter>) {
	switch (parameter.type) {
		case "string":
			return (
				<>
					<label className="label" htmlFor={id}>
						{parameter.label}
					</label>
					<input
						id={id}
						className="input w-full"
						maxLength={parameter.maxLength}
						value={String(value)}
						onChange={(event) => onChange(event.target.value)}
					/>
				</>
			);
		case "text":
			return (
				<>
					<label className="label" htmlFor={id}>
						{parameter.label}
					</label>
					<textarea
						id={id}
						className="textarea w-full"
						rows={3}
						maxLength={parameter.maxLength}
						value={String(value)}
						onChange={(event) => onChange(event.target.value)}
					/>
				</>
			);
		case "number":
			return (
				<>
					<label className="label" htmlFor={id}>
						{parameter.label}
					</label>
					<input
						id={id}
						type="number"
						className="input w-full"
						min={parameter.minimum}
						max={parameter.maximum}
						step={parameter.step}
						value={Number(value)}
						onChange={(event) => {
							const number = Number.parseFloat(event.target.value);
							if (Number.isFinite(number)) {
								onChange(Math.min(Math.max(number, parameter.minimum), parameter.maximum));
							}
						}}
					/>
				</>
			);
		case "boolean":
			return (
				<label className="label">
					<input
						type="checkbox"
						className="toggle toggle-sm"
						checked={value === true}
						onChange={(event) => onChange(event.target.checked)}
					/>
					{parameter.label}
				</label>
			);
		case "choice":
			return (
				<>
					<label className="label" htmlFor={id}>
						{parameter.label}
					</label>
					<select
						id={id}
						className="select w-full"
						value={String(value)}
						onChange={(event) => onChange(event.target.value)}
					>
						{parameter.options.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				</>
			);
		case "time_zone":
			return (
				<>
					<label className="label" htmlFor={id}>
						{parameter.label}
					</label>
					<TimeZonePicker
						id={id}
						value={String(value)}
						onChange={onChange}
						emptyLabel="The device's time zone"
						searchCities
					/>
				</>
			);
		case "location":
			return <LocationField id={id} parameter={parameter} value={value} onChange={onChange} />;
		case "image":
			return <ImageField id={id} parameter={parameter} value={value} onChange={onChange} />;
	}
}
