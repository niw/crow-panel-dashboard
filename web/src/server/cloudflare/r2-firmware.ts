// The images of the firmware releases in R2, under the release's ID.

import type { FirmwareStore } from "../platform.ts";

export function r2Firmware(bucket: R2Bucket): FirmwareStore {
	return {
		async put(releaseId, name, bytes) {
			await bucket.put(`${releaseId}/${name}`, bytes);
		},
		async get(releaseId, name) {
			const object = await bucket.get(`${releaseId}/${name}`);
			return object === null ? null : { size: object.size, body: object.body };
		},
		async delete(releaseId, names) {
			await bucket.delete(names.map((name) => `${releaseId}/${name}`));
		},
	};
}
