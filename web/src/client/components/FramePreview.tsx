import { useEffect, useMemo, useRef, useState } from "react";
import type { Widget } from "../../../shared/api.ts";
import { displaySize, isPortraitOrientation } from "../../../shared/canvas.ts";
import type { DeviceConfig } from "../../../shared/config.ts";
import type { SlotData } from "../../../shared/lua-screen.ts";
import { buildScreen, imageIdsByName } from "../../../shared/screen.ts";
import { loadScreenData, paintScreen, renderWithLua } from "../lua-renderer.ts";
import { useBitmaps } from "../use-bitmaps.ts";

const NO_DATA: SlotData = new Map();

// The device draws the clock every minute, and the preview a little more often.
const RENDER_INTERVAL_MS = 15 * 1000;

function useNow(intervalMs: number): Date {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), intervalMs);
		return () => clearInterval(timer);
	}, [intervalMs]);
	return now;
}

// Draws the screen with the same scripts as the device, so that it matches what the device shows.
// The data of the slots is fetched from this browser.
export function FramePreview({ config, widgets }: { config: DeviceConfig; widgets: readonly Widget[] }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const { width, height } = displaySize(config.orientation);
	const isPortrait = isPortraitOrientation(config.orientation);
	const now = useNow(RENDER_INTERVAL_MS);
	const widgetImages = useMemo(() => widgets.flatMap((widget) => widget.images), [widgets]);
	const { bitmaps, screenImages } = useBitmaps(widgetImages);
	const screen = useMemo(() => {
		const sources = new Map(
			widgets.map((widget) => [widget.id, { ...widget, imageIds: imageIdsByName(widget.images) }]),
		);
		return buildScreen(config, new Date(), (widgetId) => sources.get(widgetId), screenImages);
	}, [config, widgets, screenImages]);
	// NOTE: The screen is drawn without its data until the data loads, as the device does, so that a slow or
	// failing URL does not keep the preview empty.
	const [loaded, setLoaded] = useState<{ screen: typeof screen; data: SlotData } | null>(null);
	const data = loaded?.screen === screen ? loaded.data : NO_DATA;
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let isCancelled = false;
		loadScreenData(screen).then((loadedData) => {
			if (!isCancelled) {
				setLoaded({ screen, data: loadedData });
			}
		});
		return () => {
			isCancelled = true;
		};
	}, [screen]);

	useEffect(() => {
		let isCancelled = false;
		renderWithLua(screen, now, { data, bitmaps })
			.then((rendered) => {
				if (isCancelled || canvasRef.current === null) {
					return;
				}
				paintScreen(canvasRef.current, rendered, { x: 0, y: 0, width, height });
				setError(null);
			})
			.catch((renderError: unknown) => {
				if (!isCancelled) {
					setError(renderError instanceof Error ? renderError.message : String(renderError));
				}
			});
		return () => {
			isCancelled = true;
		};
	}, [screen, data, now, bitmaps, width, height]);

	return (
		<div className="flex flex-col gap-2">
			<div className={`rounded-box bg-neutral p-3 shadow-sm ${isPortrait ? "max-w-full self-center" : ""}`}>
				<canvas
					ref={canvasRef}
					width={width}
					height={height}
					className={`block h-auto rounded-sm [image-rendering:pixelated] ${isPortrait ? "max-h-[70vh] max-w-full" : "w-full"}`}
					aria-label="Preview of the display"
				/>
			</div>
			{error === null ? null : <p className="text-sm text-error">The preview failed: {error}</p>}
		</div>
	);
}
