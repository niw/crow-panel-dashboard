// The widget's images in the workspace, as a PBM file for each, named by the image's name.

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WidgetImageFile } from "../shared/agent-server-protocol.ts";
import { decodeBase64 } from "../shared/bitmap.ts";
import { encodePbm } from "../shared/pbm.ts";
import { IMAGE_EXTENSION, readWorkspaceImages as parseWorkspaceImages, type WorkspaceImages } from "../shared/workspace-images.ts";

// Reads the images in the directory, in the order of their names. A missing directory has none.
export async function readWorkspaceImages(directory: string): Promise<WorkspaceImages> {
    let names: string[];
    try {
        names = await readdir(directory);
    } catch {
        return { images: [], errors: [] };
    }
    return parseWorkspaceImages(
        await Promise.all(names.map(async (name) => ({ name, bytes: await readFile(join(directory, name)) }))),
    );
}

// Replaces the images in the directory with these.
export async function writeWorkspaceImages(directory: string, images: readonly WidgetImageFile[]): Promise<void> {
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });
    for (const image of images) {
        const pixels = decodeBase64(image.data) ?? new Uint8Array();
        await writeFile(
            join(directory, `${image.name}${IMAGE_EXTENSION}`),
            encodePbm({ width: image.width, height: image.height, pixels }),
        );
    }
}

// A text that is the same for the same images, to tell whether they changed.
export function imagesSignature(images: readonly WidgetImageFile[]): string {
    return JSON.stringify(
        [...images]
            .sort((left, right) => left.name.localeCompare(right.name))
            .map((image) => [image.name, image.width, image.height, image.data]),
    );
}
