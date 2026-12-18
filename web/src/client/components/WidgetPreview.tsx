import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Bitmap } from "../../../shared/api.ts";
import { layoutSlotSizes, type SlotSize } from "../../../shared/layouts.ts";
import type { SlotData } from "../../../shared/lua-screen.ts";
import { buildSlot, type DashboardScreen, imageIdsByName, type ScriptValue } from "../../../shared/screen.ts";
import { utcOffsetSchedule } from "../../../shared/time-zone.ts";
import { resolveSettings, type WidgetDefinition } from "../../../shared/widget-definition.ts";
import { loadScreenData, paintScreen, renderWithLua } from "../lua-renderer.ts";
import { useBitmaps } from "../use-bitmaps.ts";
import { ParameterField } from "./ParameterField.tsx";

const RENDER_DELAY_MS = 300;
const RENDER_INTERVAL_MS = 15 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_WIDGET_ID = "preview";

const SLOT_SIZES = layoutSlotSizes();

function sizeLabel(size: SlotSize): string {
	return `${size.width} × ${size.height} (${size.layouts.join(", ")})`;
}

// The time of the previews, which moves on a little more often than the device draws a clock.
function useNow(): Date {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), RENDER_INTERVAL_MS);
		return () => clearInterval(timer);
	}, []);
	return now;
}

interface RenderInput {
	script: string;
	definition: WidgetDefinition;
	// The widget's own images.
	images: readonly Bitmap[];
	settingValues: { [key: string]: ScriptValue };
	now: Date;
}

// Draws the script into the canvas in a slot of the size, at the time in this browser's time zone, as the device does,
// with the data that this browser fetches. Returns what went wrong, or null.
function useSlotRender(canvasRef: RefObject<HTMLCanvasElement | null>, size: SlotSize, input: RenderInput) {
	const { script, definition, images, settingValues, now } = input;
	const [error, setError] = useState<string | null>(null);
	const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
	const { bitmaps } = useBitmaps(images);

	useEffect(() => {
		let isCancelled = false;
		// NOTE: The script is drawn a moment after typing stops, rather than at every key.
		const timer = setTimeout(async () => {
			const rect = { x: 0, y: 0, width: size.width, height: size.height };
			const slot = buildSlot(
				rect,
				{ widgetId: PREVIEW_WIDGET_ID, settings: settingValues },
				() => ({ script, definition, imageIds: imageIdsByName(images) }),
				now,
			);
			const screen: DashboardScreen = {
				kind: "dashboard",
				orientation: size.orientation,
				slots: [slot],
				timeZone,
				utcOffsets: utcOffsetSchedule(timeZone, now, DAY_MS),
			};
			const draw = async (data: SlotData) => {
				const rendered = await renderWithLua(screen, now, { data, bitmaps });
				if (!isCancelled && canvasRef.current !== null) {
					paintScreen(canvasRef.current, rendered, rect);
					setError(rendered.errors.get(0) ?? null);
				}
			};
			try {
				// NOTE: The widget is drawn without its data until the data loads, as the device does.
				await draw(new Map());
				const data = await loadScreenData(screen);
				if (!isCancelled && data.size > 0) {
					await draw(data);
				}
			} catch (renderError) {
				if (!isCancelled) {
					setError(renderError instanceof Error ? renderError.message : String(renderError));
				}
			}
		}, RENDER_DELAY_MS);
		return () => {
			isCancelled = true;
			clearTimeout(timer);
		};
	}, [canvasRef, size, script, definition, images, settingValues, now, timeZone, bitmaps]);

	return error;
}

// The inputs of the widget's parameters, to try values in the previews.
function ParameterFields({
	definition,
	settingValues,
	onChange,
}: {
	definition: WidgetDefinition;
	settingValues: { [key: string]: ScriptValue };
	onChange: (settingValues: { [key: string]: ScriptValue }) => void;
}) {
	const id = useId();
	if (definition.parameters.length === 0) {
		return null;
	}
	const settings = resolveSettings(definition, settingValues);
	return (
		<fieldset className="@container fieldset rounded-box border border-base-300 p-4">
			<legend className="fieldset-legend">Parameters</legend>
			{/* NOTE: The columns follow the width of the fieldset, which can be a narrow column of a page. */}
			<div className="grid gap-x-4 gap-y-1 @lg:grid-cols-2">
				{definition.parameters.map((parameter) => (
					<div key={parameter.name} className="flex flex-col gap-1">
						<ParameterField
							id={`${id}-${parameter.name}`}
							parameter={parameter}
							value={settings[parameter.name] ?? ""}
							onChange={(value) => onChange({ ...settings, [parameter.name]: value })}
						/>
					</div>
				))}
			</div>
		</fieldset>
	);
}

function RenderError({ error }: { error: string | null }) {
	return error === null ? null : (
		<div role="alert" className="alert alert-error alert-soft">
			<span className="font-mono text-xs whitespace-pre-wrap">{error}</span>
		</div>
	);
}

function SlotCanvas({
	canvasRef,
	size,
	label,
}: {
	canvasRef: RefObject<HTMLCanvasElement | null>;
	size: SlotSize;
	label: string;
}) {
	return (
		<div className="w-fit max-w-full rounded-box bg-neutral p-3 shadow-sm">
			<canvas
				ref={canvasRef}
				width={size.width}
				height={size.height}
				className="block h-auto max-w-full rounded-sm [image-rendering:pixelated]"
				aria-label={label}
			/>
		</div>
	);
}

// The widget in a slot of the size that is chosen, with the values of its parameters that are set here.
export function WidgetPreview({
	script,
	definition,
	images,
}: {
	script: string;
	definition: WidgetDefinition;
	images: readonly Bitmap[];
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [sizeKey, setSizeKey] = useState(SLOT_SIZES[0]?.key ?? "");
	const size = SLOT_SIZES.find((candidate) => candidate.key === sizeKey) ?? (SLOT_SIZES[0] as SlotSize);
	const [settingValues, setSettingValues] = useState<{ [key: string]: ScriptValue }>({});
	const now = useNow();
	const error = useSlotRender(canvasRef, size, { script, definition, images, settingValues, now });

	return (
		<div className="flex flex-col gap-3">
			<select
				className="select select-sm w-full"
				value={sizeKey}
				onChange={(event) => setSizeKey(event.target.value)}
				aria-label="Slot size"
			>
				{SLOT_SIZES.map((option) => (
					<option key={option.key} value={option.key}>
						{sizeLabel(option)}
					</option>
				))}
			</select>
			<SlotCanvas key={sizeKey} canvasRef={canvasRef} size={size} label="Preview of the widget" />
			<RenderError error={error} />
			<ParameterFields definition={definition} settingValues={settingValues} onChange={setSettingValues} />
		</div>
	);
}

function GallerySlot({ size, input }: { size: SlotSize; input: RenderInput }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const error = useSlotRender(canvasRef, size, input);
	return (
		<figure className="flex flex-col gap-2">
			<SlotCanvas canvasRef={canvasRef} size={size} label={`Preview in ${sizeLabel(size)}`} />
			<figcaption className="text-xs text-base-content/60">{sizeLabel(size)}</figcaption>
			<RenderError error={error} />
		</figure>
	);
}

// The widget in every size of slot, with the values of its parameters that are set here.
export function WidgetGallery({
	script,
	definition,
	images,
}: {
	script: string;
	definition: WidgetDefinition;
	images: readonly Bitmap[];
}) {
	const [settingValues, setSettingValues] = useState<{ [key: string]: ScriptValue }>({});
	const now = useNow();
	const input = useMemo(
		() => ({ script, definition, images, settingValues, now }),
		[script, definition, images, settingValues, now],
	);
	return (
		<div className="flex flex-col gap-4">
			<ParameterFields definition={definition} settingValues={settingValues} onChange={setSettingValues} />
			<div className="flex flex-wrap items-start gap-4">
				{SLOT_SIZES.map((size) => (
					<GallerySlot key={size.key} size={size} input={input} />
				))}
			</div>
		</div>
	);
}
