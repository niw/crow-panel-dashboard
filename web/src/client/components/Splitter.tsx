import type { PointerEvent } from "react";

interface SplitterProps {
	// "vertical" is a vertical bar between side-by-side panes, and "horizontal" is a bar between stacked panes.
	orientation: "vertical" | "horizontal";
	onDragStart?: () => void;
	// Receives the pointer's clientX for a vertical bar, or its clientY for a horizontal one, many times a second.
	// It sizes the panes on their elements, and onDragEnd keeps the size, so that a drag does not render the panes.
	onDrag: (position: number) => void;
	onDragEnd: () => void;
	onDoubleClick?: () => void;
	title?: string;
	className?: string;
}

// The bar that moves the boundary between two panes, shared by every resizable boundary in the app so that they
// look and respond alike.
export function Splitter({
	orientation,
	onDragStart,
	onDrag,
	onDragEnd,
	onDoubleClick,
	title,
	className = "",
}: SplitterProps) {
	const vertical = orientation === "vertical";

	const startDrag = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		event.preventDefault();
		const handle = event.currentTarget;
		handle.setPointerCapture(event.pointerId);
		// NOTE: The body styles keep the resize cursor and stop text selection while the pointer is over other panes.
		const { cursor, userSelect } = document.body.style;
		document.body.style.cursor = vertical ? "col-resize" : "row-resize";
		document.body.style.userSelect = "none";
		onDragStart?.();
		const move = (moveEvent: globalThis.PointerEvent) => onDrag(vertical ? moveEvent.clientX : moveEvent.clientY);
		const end = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", end);
			handle.removeEventListener("pointercancel", end);
			document.body.style.cursor = cursor;
			document.body.style.userSelect = userSelect;
			onDragEnd();
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", end);
		handle.addEventListener("pointercancel", end);
	};

	return (
		<div
			aria-hidden
			className={`relative z-10 shrink-0 touch-none bg-base-300 transition-colors after:absolute after:content-[''] hover:bg-primary active:bg-primary ${
				vertical
					? "w-px cursor-col-resize after:inset-y-0 after:-inset-x-1 pointer-coarse:after:-inset-x-3"
					: "h-px cursor-row-resize after:inset-x-0 after:-inset-y-1 pointer-coarse:after:-inset-y-3"
			} ${className}`}
			title={title}
			onPointerDown={startDrag}
			onDoubleClick={onDoubleClick}
		/>
	);
}

export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
