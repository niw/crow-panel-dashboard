import { useMemo } from "react";
import type { Bitmap } from "../../shared/api.ts";
import { type BitmapLookup, type BitmapPixels, decodeBase64 } from "../../shared/bitmap.ts";
import type { ScreenImageLookup } from "../../shared/screen.ts";
import { useAllImages } from "./api.ts";

export function toBitmapPixels(image: Bitmap): BitmapPixels {
	return { width: image.width, height: image.height, pixels: decodeBase64(image.data) ?? new Uint8Array() };
}

const NO_IMAGES: readonly Bitmap[] = [];

// The images for the previews, which slots choose and the widgets have: their pixels to draw, and their sizes and
// versions for the screen.
export function useBitmaps(widgetImages: readonly Bitmap[] = NO_IMAGES): {
	bitmaps: BitmapLookup;
	screenImages: ScreenImageLookup;
} {
	const { data: page } = useAllImages();
	return useMemo(() => {
		const images = new Map([...(page?.items ?? []), ...widgetImages].map((image) => [image.id, image]));
		const pixels = new Map([...images.values()].map((image) => [image.id, toBitmapPixels(image)]));
		return {
			bitmaps: (id) => pixels.get(id),
			screenImages: (id) => {
				const image = images.get(id);
				return image === undefined ? undefined : { width: image.width, height: image.height, version: image.updatedAt };
			},
		};
	}, [page, widgetImages]);
}
