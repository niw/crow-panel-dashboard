import Brush from "lucide-react/icons/brush";
import Contrast from "lucide-react/icons/contrast";
import Eraser from "lucide-react/icons/eraser";
import FileImage from "lucide-react/icons/file-image";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Save from "lucide-react/icons/save";
import Trash from "lucide-react/icons/trash";
import Undo2 from "lucide-react/icons/undo-2";
import { type PointerEvent, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import type { Bitmap } from "../../../shared/api.ts";
import {
	type BitmapPixels,
	createBitmap,
	encodeBase64,
	fitBitmapSize,
	isInk,
	isValidBitmapSize,
	resizeBitmap,
	setInk,
} from "../../../shared/bitmap.ts";
import { CANVAS_HEIGHT, CANVAS_WIDTH } from "../../../shared/canvas.ts";
import { errorMessage } from "../api.ts";
import {
	CONVERSION_MODE_LABELS,
	CONVERSION_MODES,
	type ConversionMode,
	convertPicture,
	fittedSize,
	loadPicture,
} from "../bitmap-import.ts";
import { showError, showToast } from "../toasts.ts";
import { toBitmapPixels } from "../use-bitmaps.ts";
import { paintBitmap } from "./BitmapCanvas.tsx";
import { PageSection } from "./PageSection.tsx";

type Tool = "pen" | "eraser";

const ZOOMS = [1, 2, 4, 8, 16, 24] as const;
const MAX_UNDO_STEPS = 50;
// The editor's room for the image, to choose its first zoom.
const FIT_WIDTH = 720;
const FIT_HEIGHT = 480;
// Zooms from this one show the grid of pixels.
const GRID_ZOOM = 8;

function fittingZoom(bitmap: BitmapPixels): number {
	const fitting = ZOOMS.filter((zoom) => bitmap.width * zoom <= FIT_WIDTH && bitmap.height * zoom <= FIT_HEIGHT);
	return fitting.at(-1) ?? 1;
}

function copyBitmap(bitmap: BitmapPixels): BitmapPixels {
	return { width: bitmap.width, height: bitmap.height, pixels: bitmap.pixels.slice() };
}

function invertBitmap(bitmap: BitmapPixels): BitmapPixels {
	const inverted = createBitmap(bitmap.width, bitmap.height);
	for (let y = 0; y < bitmap.height; y++) {
		for (let x = 0; x < bitmap.width; x++) {
			setInk(inverted, x, y, !isInk(bitmap, x, y));
		}
	}
	return inverted;
}

// Sets the pixels on the line between the points, so that a quick stroke has no gaps.
function paintLine(bitmap: BitmapPixels, from: [number, number], to: [number, number], isInked: boolean): void {
	const [x0, y0] = from;
	const [x1, y1] = to;
	const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
	for (let step = 0; step <= steps; step++) {
		setInk(bitmap, Math.round(x0 + ((x1 - x0) * step) / steps), Math.round(y0 + ((y1 - y0) * step) / steps), isInked);
	}
}

interface ImportState {
	picture: HTMLImageElement;
	// The image before the import, which Cancel brings back.
	original: BitmapPixels;
	width: number;
	height: number;
	mode: ConversionMode;
	threshold: number;
	isInverted: boolean;
}

// What to do with the picture to import, which the editor shows as it changes.
function ImportSettings({
	state,
	onChange,
	onApply,
	onCancel,
}: {
	state: ImportState;
	onChange: (state: ImportState) => void;
	onApply: () => void;
	onCancel: () => void;
}) {
	const modeId = useId();
	const aspect = (state.picture.naturalHeight || 1) / (state.picture.naturalWidth || 1);
	const changeWidth = (value: number) => {
		const width = Math.min(Math.max(value, 1), CANVAS_WIDTH);
		onChange({ ...state, ...fitBitmapSize(width, width * aspect) });
	};
	const changeHeight = (value: number) => {
		const height = Math.min(Math.max(value, 1), CANVAS_WIDTH);
		onChange({ ...state, ...fitBitmapSize(height / aspect, height) });
	};
	return (
		<fieldset className="fieldset rounded-box border border-base-300 p-4">
			<legend className="fieldset-legend">Import</legend>
			<div className="grid gap-3 sm:grid-cols-2">
				<div className="grid grid-cols-2 gap-2">
					<label className="flex flex-col gap-1">
						<span className="label">Width</span>
						<input
							type="number"
							className="input w-full"
							min={1}
							max={CANVAS_WIDTH}
							value={state.width}
							onChange={(event) => changeWidth(Number(event.target.value))}
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className="label">Height</span>
						<input
							type="number"
							className="input w-full"
							min={1}
							max={CANVAS_WIDTH}
							value={state.height}
							onChange={(event) => changeHeight(Number(event.target.value))}
						/>
					</label>
				</div>
				<div className="flex flex-col gap-1">
					<label className="label" htmlFor={modeId}>
						Shades
					</label>
					<select
						id={modeId}
						className="select select-sm"
						value={state.mode}
						onChange={(event) => onChange({ ...state, mode: event.target.value as ConversionMode })}
					>
						{CONVERSION_MODES.map((mode) => (
							<option key={mode} value={mode}>
								{CONVERSION_MODE_LABELS[mode]}
							</option>
						))}
					</select>
				</div>
				<label className="flex flex-col gap-1">
					<span className="label">Threshold: {state.threshold}</span>
					<input
						type="range"
						className="range range-sm"
						min={1}
						max={255}
						value={state.threshold}
						onChange={(event) => onChange({ ...state, threshold: Number(event.target.value) })}
					/>
				</label>
				<label className="label">
					<input
						type="checkbox"
						className="toggle toggle-sm"
						checked={state.isInverted}
						onChange={(event) => onChange({ ...state, isInverted: event.target.checked })}
					/>
					Ink the light parts
				</label>
			</div>
			<div className="mt-2 flex justify-end gap-2">
				<button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
					Cancel
				</button>
				<button type="button" className="btn btn-primary btn-sm" onClick={onApply}>
					Use the picture
				</button>
			</div>
		</fieldset>
	);
}

// Draws the image's pixels, or imports a picture as them, and saves them with `onSave`.
export function ImageEditor({
	image,
	onSave,
}: {
	image: Bitmap;
	onSave: (pixels: { width: number; height: number; data: string }) => Promise<void>;
}) {
	const saved = useMemo(() => toBitmapPixels(image), [image]);
	const [bitmap, setBitmap] = useState(saved);
	const [undoStack, setUndoStack] = useState<BitmapPixels[]>([]);
	const [tool, setTool] = useState<Tool>("pen");
	const [zoom, setZoom] = useState(() => fittingZoom(saved));
	const [importState, setImportState] = useState<ImportState | null>(null);
	const [resizeWidth, setResizeWidth] = useState(saved.width);
	const [resizeHeight, setResizeHeight] = useState(saved.height);
	const [isPending, startTransition] = useTransition();
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	// NOTE: A stroke paints into its own copy, which becomes the image's state when the stroke ends.
	const strokeRef = useRef<{ bitmap: BitmapPixels; last: [number, number]; isInked: boolean } | null>(null);
	const isDirty = useMemo(
		() => encodeBase64(bitmap.pixels) !== image.data || bitmap.width !== image.width,
		[bitmap, image],
	);

	useEffect(() => {
		if (canvasRef.current !== null) {
			paintBitmap(canvasRef.current, bitmap);
		}
	}, [bitmap]);

	// Replaces the image, keeping the one before it to undo.
	const change = (next: BitmapPixels) => {
		setUndoStack((stack) => [...stack.slice(-(MAX_UNDO_STEPS - 1)), bitmap]);
		setBitmap(next);
		setResizeWidth(next.width);
		setResizeHeight(next.height);
	};

	const undo = () => {
		const previous = undoStack.at(-1);
		if (previous !== undefined) {
			setUndoStack(undoStack.slice(0, -1));
			setBitmap(previous);
			setResizeWidth(previous.width);
			setResizeHeight(previous.height);
		}
	};

	const pixelAt = (event: PointerEvent<HTMLCanvasElement>): [number, number] => {
		const rect = event.currentTarget.getBoundingClientRect();
		return [
			Math.floor(((event.clientX - rect.left) / rect.width) * bitmap.width),
			Math.floor(((event.clientY - rect.top) / rect.height) * bitmap.height),
		];
	};

	const startStroke = (event: PointerEvent<HTMLCanvasElement>) => {
		if (importState !== null || event.button !== 0) {
			return;
		}
		event.currentTarget.setPointerCapture(event.pointerId);
		const point = pixelAt(event);
		const stroke = { bitmap: copyBitmap(bitmap), last: point, isInked: tool === "pen" };
		paintLine(stroke.bitmap, point, point, stroke.isInked);
		strokeRef.current = stroke;
		paintBitmap(event.currentTarget, stroke.bitmap);
	};

	const continueStroke = (event: PointerEvent<HTMLCanvasElement>) => {
		const stroke = strokeRef.current;
		if (stroke === null) {
			return;
		}
		const point = pixelAt(event);
		paintLine(stroke.bitmap, stroke.last, point, stroke.isInked);
		stroke.last = point;
		paintBitmap(event.currentTarget, stroke.bitmap);
	};

	const endStroke = () => {
		const stroke = strokeRef.current;
		strokeRef.current = null;
		if (stroke !== null) {
			change(stroke.bitmap);
		}
	};

	const updateImport = (state: ImportState) => {
		setImportState(state);
		setBitmap(convertPicture(state.picture, state));
	};

	const startImport = async (file: File) => {
		try {
			const picture = await loadPicture(file);
			const size = fittedSize(picture);
			const state: ImportState = {
				picture,
				original: bitmap,
				...size,
				mode: "threshold",
				threshold: 128,
				isInverted: false,
			};
			const converted = convertPicture(picture, state);
			setImportState(state);
			setBitmap(converted);
			setZoom(fittingZoom(converted));
		} catch (error) {
			showError(`The picture cannot be read: ${errorMessage(error)}`);
		}
	};

	const applyImport = () => {
		if (importState === null) {
			return;
		}
		setUndoStack((stack) => [...stack.slice(-(MAX_UNDO_STEPS - 1)), importState.original]);
		setResizeWidth(bitmap.width);
		setResizeHeight(bitmap.height);
		setImportState(null);
	};

	const cancelImport = () => {
		if (importState !== null) {
			setBitmap(importState.original);
			setZoom(fittingZoom(importState.original));
			setImportState(null);
		}
	};

	const save = () =>
		startTransition(async () => {
			try {
				await onSave({ width: bitmap.width, height: bitmap.height, data: encodeBase64(bitmap.pixels) });
				showToast("success", "Saved. Press Menu on a device to show it now.");
			} catch (error) {
				showError(errorMessage(error));
			}
		});

	const isImporting = importState !== null;
	const isResizable =
		isValidBitmapSize(resizeWidth, resizeHeight) && (resizeWidth !== bitmap.width || resizeHeight !== bitmap.height);

	return (
		<PageSection
			title={`${bitmap.width} × ${bitmap.height}`}
			actions={
				<div className="flex gap-2">
					<button
						type="button"
						className="btn btn-ghost btn-sm"
						disabled={!isDirty || isPending || isImporting}
						onClick={() => change(saved)}
					>
						<RotateCcw className="size-4" />
						Revert
					</button>
					<button
						type="button"
						className="btn btn-primary btn-sm"
						disabled={!isDirty || isPending || isImporting}
						onClick={save}
					>
						<Save className="size-4" />
						Save
					</button>
				</div>
			}
		>
			<div className="flex flex-wrap items-center gap-2">
				<div className="join">
					<button
						type="button"
						className={`btn join-item btn-sm ${tool === "pen" ? "btn-primary" : ""}`}
						aria-pressed={tool === "pen"}
						disabled={isImporting}
						onClick={() => setTool("pen")}
					>
						<Brush className="size-4" />
						Pen
					</button>
					<button
						type="button"
						className={`btn join-item btn-sm ${tool === "eraser" ? "btn-primary" : ""}`}
						aria-pressed={tool === "eraser"}
						disabled={isImporting}
						onClick={() => setTool("eraser")}
					>
						<Eraser className="size-4" />
						Eraser
					</button>
				</div>
				<button
					type="button"
					className="btn btn-ghost btn-sm"
					disabled={undoStack.length === 0 || isImporting}
					onClick={undo}
				>
					<Undo2 className="size-4" />
					Undo
				</button>
				<button
					type="button"
					className="btn btn-ghost btn-sm"
					disabled={isImporting}
					onClick={() => change(invertBitmap(bitmap))}
				>
					<Contrast className="size-4" />
					Invert
				</button>
				<button
					type="button"
					className="btn btn-ghost btn-sm"
					disabled={isImporting}
					onClick={() => change(createBitmap(bitmap.width, bitmap.height))}
				>
					<Trash className="size-4" />
					Clear
				</button>
				<button
					type="button"
					className="btn btn-ghost btn-sm"
					disabled={isImporting}
					onClick={() => fileRef.current?.click()}
				>
					<FileImage className="size-4" />
					Import a picture
				</button>
				<input
					ref={fileRef}
					type="file"
					accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
					className="hidden"
					onChange={(event) => {
						const file = event.target.files?.[0];
						event.target.value = "";
						if (file !== undefined) {
							void startImport(file);
						}
					}}
				/>
				<select
					className="select select-sm ml-auto w-24"
					value={zoom}
					onChange={(event) => setZoom(Number(event.target.value))}
					aria-label="Zoom"
				>
					{ZOOMS.map((option) => (
						<option key={option} value={option}>
							{option * 100}%
						</option>
					))}
				</select>
			</div>
			{importState === null ? null : (
				<ImportSettings state={importState} onChange={updateImport} onApply={applyImport} onCancel={cancelImport} />
			)}
			<div className="max-h-[32rem] overflow-auto rounded-box bg-neutral p-3">
				<div className="relative w-fit" style={{ width: bitmap.width * zoom, height: bitmap.height * zoom }}>
					<canvas
						ref={canvasRef}
						width={bitmap.width}
						height={bitmap.height}
						className={`block size-full touch-none [image-rendering:pixelated] ${isImporting ? "" : "cursor-crosshair"}`}
						aria-label="Pixels of the image"
						onPointerDown={startStroke}
						onPointerMove={continueStroke}
						onPointerUp={endStroke}
						onPointerCancel={endStroke}
					/>
					{zoom < GRID_ZOOM ? null : (
						<div
							className="pointer-events-none absolute inset-0"
							style={{
								backgroundImage:
									"linear-gradient(to right, rgb(128 128 128 / 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgb(128 128 128 / 0.35) 1px, transparent 1px)",
								backgroundSize: `${zoom}px ${zoom}px`,
							}}
						/>
					)}
				</div>
			</div>
			<div className="flex flex-wrap items-end gap-2">
				<label className="flex flex-col gap-1">
					<span className="label">Width</span>
					<input
						type="number"
						className="input input-sm w-24"
						min={1}
						max={CANVAS_WIDTH}
						value={resizeWidth}
						disabled={isImporting}
						onChange={(event) => setResizeWidth(Number(event.target.value))}
					/>
				</label>
				<label className="flex flex-col gap-1">
					<span className="label">Height</span>
					<input
						type="number"
						className="input input-sm w-24"
						min={1}
						max={CANVAS_WIDTH}
						value={resizeHeight}
						disabled={isImporting}
						onChange={(event) => setResizeHeight(Number(event.target.value))}
					/>
				</label>
				<button
					type="button"
					className="btn btn-sm"
					disabled={!isResizable || isImporting}
					onClick={() => change(resizeBitmap(bitmap, resizeWidth, resizeHeight))}
				>
					Resize
				</button>
				<p className="text-sm text-base-content/60">
					{`Resizing keeps the pixels at the top left. Images must fit within ${CANVAS_WIDTH} × ${CANVAS_HEIGHT} or ${CANVAS_HEIGHT} × ${CANVAS_WIDTH} pixels.`}
				</p>
			</div>
		</PageSection>
	);
}
