import { useEffect, useRef } from "react";
import { type BitmapPixels, isInk } from "../../../shared/bitmap.ts";

// The colors of the e-paper, as the previews of the screen show them.
const INK = 0x1c;
const PAPER = 0xf4;

export function paintBitmap(element: HTMLCanvasElement, bitmap: BitmapPixels): void {
	const context = element.getContext("2d");
	if (context === null) {
		return;
	}
	const image = context.createImageData(bitmap.width, bitmap.height);
	for (let y = 0; y < bitmap.height; y++) {
		for (let x = 0; x < bitmap.width; x++) {
			const value = isInk(bitmap, x, y) ? INK : PAPER;
			const index = (y * bitmap.width + x) * 4;
			image.data[index] = value;
			image.data[index + 1] = value;
			image.data[index + 2] = value;
			image.data[index + 3] = 0xff;
		}
	}
	context.putImageData(image, 0, 0);
}

// The bitmap at its own size, which `className` scales with its pixels kept sharp.
export function BitmapCanvas({
	bitmap,
	className,
	label,
}: {
	bitmap: BitmapPixels;
	className?: string;
	label: string;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		if (canvasRef.current !== null) {
			paintBitmap(canvasRef.current, bitmap);
		}
	}, [bitmap]);
	return (
		<canvas
			ref={canvasRef}
			width={bitmap.width}
			height={bitmap.height}
			className={`[image-rendering:pixelated] ${className ?? ""}`}
			aria-label={label}
			role="img"
		/>
	);
}
