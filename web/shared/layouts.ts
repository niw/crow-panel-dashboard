import { type DisplayOrientation, displaySize, isPortraitOrientation, type Rect } from "./canvas.ts";

export const LAYOUT_IDS = [
	"single",
	"main-side",
	"side-main",
	"halves",
	"thirds",
	"main-stack",
	"stack-main",
	"grid-four",
	"grid-six",
] as const;
export type LayoutId = (typeof LAYOUT_IDS)[number];

export interface Layout {
	id: LayoutId;
	name: string;
	portraitName?: string;
	// Slots in fractions of the canvas, so that layouts can be drawn at any size.
	slots: readonly Rect[];
}

const MAIN_FRACTION = 2 / 3;
const SIDE_FRACTION = 1 - MAIN_FRACTION;

// The slots of a grid, row by row.
function gridSlots(columns: number, rows: number): Rect[] {
	const slots: Rect[] = [];
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			slots.push({ x: column / columns, y: row / rows, width: 1 / columns, height: 1 / rows });
		}
	}
	return slots;
}

export const LAYOUTS: Readonly<Record<LayoutId, Layout>> = {
	single: { id: "single", name: "Single", slots: [{ x: 0, y: 0, width: 1, height: 1 }] },
	"main-side": {
		id: "main-side",
		name: "Main and side",
		portraitName: "Main and bottom",
		slots: [
			{ x: 0, y: 0, width: MAIN_FRACTION, height: 1 },
			{ x: MAIN_FRACTION, y: 0, width: SIDE_FRACTION, height: 1 },
		],
	},
	"side-main": {
		id: "side-main",
		name: "Side and main",
		portraitName: "Top and main",
		slots: [
			{ x: 0, y: 0, width: SIDE_FRACTION, height: 1 },
			{ x: SIDE_FRACTION, y: 0, width: MAIN_FRACTION, height: 1 },
		],
	},
	halves: {
		id: "halves",
		name: "Halves",
		slots: [
			{ x: 0, y: 0, width: 0.5, height: 1 },
			{ x: 0.5, y: 0, width: 0.5, height: 1 },
		],
	},
	thirds: {
		id: "thirds",
		name: "Thirds",
		slots: [
			{ x: 0, y: 0, width: 1 / 3, height: 1 },
			{ x: 1 / 3, y: 0, width: 1 / 3, height: 1 },
			{ x: 2 / 3, y: 0, width: 1 / 3, height: 1 },
		],
	},
	"main-stack": {
		id: "main-stack",
		name: "Main and stack",
		portraitName: "Main + 2 below",
		slots: [
			{ x: 0, y: 0, width: MAIN_FRACTION, height: 1 },
			{ x: MAIN_FRACTION, y: 0, width: SIDE_FRACTION, height: 0.5 },
			{ x: MAIN_FRACTION, y: 0.5, width: SIDE_FRACTION, height: 0.5 },
		],
	},
	"stack-main": {
		id: "stack-main",
		name: "Stack and main",
		portraitName: "2 above + main",
		slots: [
			{ x: 0, y: 0, width: SIDE_FRACTION, height: 0.5 },
			{ x: 0, y: 0.5, width: SIDE_FRACTION, height: 0.5 },
			{ x: SIDE_FRACTION, y: 0, width: MAIN_FRACTION, height: 1 },
		],
	},
	"grid-four": { id: "grid-four", name: "Grid of four", portraitName: "Four rows", slots: gridSlots(2, 2) },
	"grid-six": { id: "grid-six", name: "Grid of six", portraitName: "Six rows", slots: gridSlots(3, 2) },
};

export function isLayoutId(value: unknown): value is LayoutId {
	return typeof value === "string" && (LAYOUT_IDS as readonly string[]).includes(value);
}

export function layoutName(layoutId: LayoutId, orientation: DisplayOrientation): string {
	const { name, portraitName } = LAYOUTS[layoutId];
	return isPortraitOrientation(orientation) ? (portraitName ?? name) : name;
}

// In portrait, every slot spans the width, with a height proportional to its landscape area.
export function layoutSlots(layoutId: LayoutId, orientation: DisplayOrientation): readonly Rect[] {
	const { slots } = LAYOUTS[layoutId];
	if (!isPortraitOrientation(orientation)) {
		return slots;
	}
	let y = 0;
	return slots.map((slot) => {
		const height = slot.width * slot.height;
		const row = { x: 0, y, width: 1, height };
		y += height;
		return row;
	});
}

// Returns the slot rectangles in canvas pixels.
export function layoutSlotRects(layoutId: LayoutId, orientation: DisplayOrientation = "landscape"): Rect[] {
	const { width, height } = displaySize(orientation);
	return layoutSlots(layoutId, orientation).map((slot) => {
		const x = Math.round(slot.x * width);
		const y = Math.round(slot.y * height);
		return {
			x,
			y,
			width: Math.round((slot.x + slot.width) * width) - x,
			height: Math.round((slot.y + slot.height) * height) - y,
		};
	});
}

export interface SlotSize {
	key: string;
	width: number;
	height: number;
	orientation: DisplayOrientation;
	layouts: string[];
}

// Each distinct slot size, for the browser previews and the widget agent's checks.
export function layoutSlotSizes(): SlotSize[] {
	const sizes = new Map<string, SlotSize>();
	for (const orientation of ["landscape", "portrait"] as const) {
		for (const layoutId of LAYOUT_IDS) {
			const name = layoutName(layoutId, orientation);
			for (const { width, height } of layoutSlotRects(layoutId, orientation)) {
				const key = `${width}x${height}`;
				const size = sizes.get(key) ?? { key, width, height, orientation, layouts: [] };
				if (!size.layouts.includes(name)) {
					size.layouts.push(name);
				}
				sizes.set(key, size);
			}
		}
	}
	return [...sizes.values()];
}
