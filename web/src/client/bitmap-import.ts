import { type BitmapPixels, createBitmap, fitBitmapSize, setInk } from "../../shared/bitmap.ts";

// How shades become ink and paper: by the threshold alone, by spreading each pixel's error to its neighbors with
// Floyd-Steinberg's or Atkinson's weights, or by an 8 x 8 Bayer pattern around the threshold.
export const CONVERSION_MODES = ["threshold", "floyd-steinberg", "atkinson", "ordered"] as const;
export type ConversionMode = (typeof CONVERSION_MODES)[number];

export const CONVERSION_MODE_LABELS: Readonly<Record<ConversionMode, string>> = {
	threshold: "Threshold",
	"floyd-steinberg": "Floyd-Steinberg",
	atkinson: "Atkinson",
	ordered: "Ordered",
};

// The neighbors that get a share of a pixel's error, as [x offset, y offset, weight], and the sum that the weights
// are shares of. Atkinson's spreads 6/8 of the error, which keeps more contrast.
const DIFFUSIONS: Readonly<Partial<Record<ConversionMode, { divisor: number; weights: [number, number, number][] }>>> =
	{
		"floyd-steinberg": {
			divisor: 16,
			weights: [
				[1, 0, 7],
				[-1, 1, 3],
				[0, 1, 5],
				[1, 1, 1],
			],
		},
		atkinson: {
			divisor: 8,
			weights: [
				[1, 0, 1],
				[2, 0, 1],
				[-1, 1, 1],
				[0, 1, 1],
				[1, 1, 1],
				[0, 2, 1],
			],
		},
	};

// The 8 x 8 Bayer matrix, whose values from 0 to 63 spread the threshold over each block.
const BAYER_SIZE = 8;
const BAYER: readonly number[] = (() => {
	const matrix: number[] = [];
	for (let y = 0; y < BAYER_SIZE; y++) {
		for (let x = 0; x < BAYER_SIZE; x++) {
			let value = 0;
			for (let bit = 0, xc = x, yc = y; bit < 3; bit++, xc >>= 1, yc >>= 1) {
				value = (value << 2) | (((xc ^ yc) & 1) << 1) | (yc & 1);
			}
			matrix.push(value);
		}
	}
	return matrix;
})();

export interface ConversionOptions {
	width: number;
	height: number;
	mode: ConversionMode;
	// The lightness from 0 to 255 below which a pixel becomes ink.
	threshold: number;
	// Whether light pixels become ink instead of dark ones.
	isInverted: boolean;
}

// The size of an SVG that does not tell its own.
const FALLBACK_SIZE = 64;

// Loads a picture such as a PNG, a JPEG, or an SVG.
export async function loadPicture(file: Blob): Promise<HTMLImageElement> {
	const url = URL.createObjectURL(file);
	try {
		const picture = new Image();
		picture.src = url;
		await picture.decode();
		return picture;
	} finally {
		URL.revokeObjectURL(url);
	}
}

// The picture's size made to fit in an image, keeping its proportions.
export function fittedSize(picture: HTMLImageElement): { width: number; height: number } {
	return fitBitmapSize(picture.naturalWidth || FALLBACK_SIZE, picture.naturalHeight || FALLBACK_SIZE);
}

// Draws the picture at the size on white, and returns the lightness of each pixel from 0 to 255.
function lightnessOf(picture: HTMLImageElement, width: number, height: number): Float32Array {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d", { willReadFrequently: true });
	if (context === null) {
		throw new Error("The browser cannot draw the picture");
	}
	context.fillStyle = "#fff";
	context.fillRect(0, 0, width, height);
	context.imageSmoothingQuality = "high";
	context.drawImage(picture, 0, 0, width, height);
	const { data } = context.getImageData(0, 0, width, height);
	const lightness = new Float32Array(width * height);
	for (let index = 0; index < lightness.length; index++) {
		lightness[index] =
			0.299 * (data[index * 4] ?? 0) + 0.587 * (data[index * 4 + 1] ?? 0) + 0.114 * (data[index * 4 + 2] ?? 0);
	}
	return lightness;
}

// Turns the picture into ink and paper by the mode.
export function convertPicture(picture: HTMLImageElement, options: ConversionOptions): BitmapPixels {
	const { width, height, mode, threshold, isInverted } = options;
	const lightness = lightnessOf(picture, width, height);
	if (isInverted) {
		for (let index = 0; index < lightness.length; index++) {
			lightness[index] = 255 - (lightness[index] ?? 0);
		}
	}
	const diffusion = DIFFUSIONS[mode];
	const bitmap = createBitmap(width, height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const index = y * width + x;
			const value = lightness[index] ?? 0;
			const bayer = BAYER[(y % BAYER_SIZE) * BAYER_SIZE + (x % BAYER_SIZE)] ?? 0;
			const pixelThreshold =
				mode === "ordered" ? threshold + ((bayer + 0.5) / (BAYER_SIZE * BAYER_SIZE) - 0.5) * 255 : threshold;
			const isInked = value < pixelThreshold;
			setInk(bitmap, x, y, isInked);
			if (diffusion === undefined) {
				continue;
			}
			const error = value - (isInked ? 0 : 255);
			for (const [offsetX, offsetY, weight] of diffusion.weights) {
				const targetX = x + offsetX;
				const targetY = y + offsetY;
				if (targetX >= 0 && targetX < width && targetY < height) {
					const target = targetY * width + targetX;
					lightness[target] = (lightness[target] ?? 0) + (error * weight) / diffusion.divisor;
				}
			}
		}
	}
	return bitmap;
}
