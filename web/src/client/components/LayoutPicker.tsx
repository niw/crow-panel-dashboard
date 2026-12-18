import { type DisplayOrientation, displaySize, isPortraitOrientation } from "../../../shared/canvas.ts";
import { LAYOUT_IDS, type LayoutId, layoutName, layoutSlots } from "../../../shared/layouts.ts";

function LayoutDiagram({ layoutId, orientation }: { layoutId: LayoutId; orientation: DisplayOrientation }) {
	const size = displaySize(orientation);
	const width = size.width / 8;
	const height = size.height / 8;
	return (
		<svg
			viewBox={`0 0 ${width} ${height}`}
			className={isPortraitOrientation(orientation) ? "h-16 w-auto" : "h-auto w-full"}
			aria-hidden="true"
		>
			{layoutSlots(layoutId, orientation).map((slot) => (
				<rect
					key={`${slot.x}-${slot.y}`}
					x={slot.x * width + 1}
					y={slot.y * height + 1}
					width={slot.width * width - 2}
					height={slot.height * height - 2}
					rx={2}
					className="fill-current opacity-30"
				/>
			))}
		</svg>
	);
}

export function LayoutPicker({
	value,
	orientation,
	onChange,
}: {
	value: LayoutId;
	orientation: DisplayOrientation;
	onChange: (layout: LayoutId) => void;
}) {
	return (
		<div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
			{LAYOUT_IDS.map((layoutId) => (
				<button
					key={layoutId}
					type="button"
					className={`btn h-auto flex-col gap-1 py-2 ${layoutId === value ? "btn-primary" : "btn-soft"}`}
					onClick={() => onChange(layoutId)}
					aria-pressed={layoutId === value}
				>
					<LayoutDiagram layoutId={layoutId} orientation={orientation} />
					<span className="text-xs text-wrap">{layoutName(layoutId, orientation)}</span>
				</button>
			))}
		</div>
	);
}
