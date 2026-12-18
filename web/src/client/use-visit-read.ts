import { useEffect, useState } from "react";
import useSWR, { type SWRConfiguration, type SWRResponse, useSWRConfig } from "swr";
import { requestJson } from "./api.ts";
import { useHistoryVisit } from "./router.tsx";

// Reads the API at `key` as useSWR does, and reads it again each time its history entry is shown, telling whether
// that read is done. A page that brings its items back into view on going back, such as a list, waits for `isRead`
// rather than for the cached data, which can be in an older order. A read that failed is done too, so that the page
// comes back with what it has rather than waiting for a retry, which the person may scroll before.
// NOTE: The page can stay mounted under another page whose code is still loading, so a read counts only for the
// showing of the entry that it was made for. A read that a later one overtook, such as one for an update that came
// meanwhile, brings nothing, so only a read that succeeded or failed counts.
export function useVisitRead<Data>(
	key: string | null,
	options?: SWRConfiguration<Data>,
): SWRResponse<Data> & { isRead: boolean } {
	const { mutate } = useSWRConfig();
	const visit = useHistoryVisit();
	const [lastRead, setLastRead] = useState<string | null>(null);
	const response = useSWR<Data>(key, requestJson, {
		...options,
		revalidateOnMount: false,
		onSuccess: (data, readKey, config) => {
			setLastRead(`${visit} ${readKey}`);
			options?.onSuccess?.(data, readKey, config);
		},
		onError: (error, readKey, config) => {
			setLastRead(`${visit} ${readKey}`);
			options?.onError?.(error, readKey, config);
		},
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: Each showing of the entry reads the path again.
	useEffect(() => {
		if (key !== null) void mutate(key);
	}, [key, visit, mutate]);
	// NOTE: Spreading the response would read every one of SWR's getters, which renders again on changes nothing uses.
	return Object.assign(response, { isRead: key !== null && lastRead === `${visit} ${key}` });
}
